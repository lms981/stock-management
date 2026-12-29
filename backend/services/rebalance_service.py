# services/rebalance_service.py
import asyncio
import json
import math
import logging
import datetime
from typing import Any, Dict, List, Optional
from fastapi import HTTPException
from sqlalchemy.orm import Session

import models
import security
from services import auth_service, fx_service, slack_service, discord_service
from services.autobuy_service import split_amount, FEE_FREE_THRESHOLD_USD, ORDER_CALL_DELAY_SECONDS
from toss_client import TossTokenManager, create_order, get_primary_account_seq, get_sellable_quantity
import meritz_client

logger = logging.getLogger(__name__)

FEE_RATE = 0.001  # 9.9달러 초과 해외주식 매수/매도 수수료율 (매수/매도 동일, 사용자 확인값)

# 매도 주문 직후 매수를 바로 쏘면 매도 체결/정산이 반영되기 전이라 매수가능금액이 아직 안 늘어나
# "매수 가능 금액 부족"이 날 수 있어서, 매도 완료 후 다음 주문 전에 잠깐 대기한다 (경험적 값 - 필요시 조정).
SELL_SETTLEMENT_DELAY_SECONDS = 2.0

# 개별 종목의 리밸런싱 계산 결과 - action(NONE/BUY/SELL)과 필요 거래금액(원화)까지 포함하는 순수 계산 결과.
# execute_plan()이 이 dict에 orderId/error/result 등을 덧붙여 그대로 로그에 저장한다.
async def compute_plan(db: Session, user: models.User) -> List[Dict[str, Any]]:
    assets = db.query(models.Asset).filter(models.Asset.user_id == user.id).all()
    targets = db.query(models.RebalanceTarget).filter(models.RebalanceTarget.user_id == user.id).all()
    if not targets:
        return []

    rate, _ = await fx_service.get_usd_krw_rate()

    asset_info: Dict[str, Dict[str, Any]] = {}
    total_value_krw = 0.0
    for asset in assets:
        fx = rate if asset.currency == "USD" else 1.0
        toss_quantity = asset.toss_quantity or 0.0
        meritz_quantity = asset.meritz_quantity or 0.0
        full_value_krw = asset.quantity * asset.last_price * fx
        # "증권사 연동 자산"(토스+메리츠, 수동입력 제외) 가치 - scope=TOSS_ONLY일 때 비중 계산의 분자/분모로 쓰임
        broker_value_krw = (toss_quantity + meritz_quantity) * asset.last_price * fx
        value_krw = full_value_krw if user.rebalance_scope == "ALL_ASSETS" else broker_value_krw

        asset_info[asset.symbol] = {
            "name": asset.name,
            "currency": asset.currency,
            "lastPrice": asset.last_price,
            "tossQuantity": toss_quantity,
            "meritzQuantity": meritz_quantity,
            "valueKrw": value_krw,
        }
        total_value_krw += value_krw

    # My Stock 화면의 비중 계산과 맞추기 위해 현금도 분모에 포함한다 (scope에 따라 증권사연동분만/전체 구분은 종목과 동일하게 적용).
    if user.rebalance_scope == "ALL_ASSETS":
        cash_value_krw = (user.krw_balance or 0.0) + (user.usd_balance or 0.0) * rate
    else:
        cash_value_krw = (
            (user.toss_krw_balance or 0.0) + (user.meritz_krw_balance or 0.0)
            + ((user.toss_usd_balance or 0.0) + (user.meritz_usd_balance or 0.0)) * rate
        )
    total_value_krw += cash_value_krw

    plan: List[Dict[str, Any]] = []
    for target in targets:
        # "CASH"는 실제 종목이 아니라 현금 비중을 보여주기/맞추기 위한 예약 심볼 - 매수/매도 대상이 아니라
        # 항상 action=NONE으로 정보성 표시만 한다 (드리프트/목표 비중 합계 검증용).
        if target.symbol == "CASH":
            cash_weight_pct = (cash_value_krw / total_value_krw * 100) if total_value_krw > 0 else 0.0
            plan.append({
                "symbol": "CASH",
                "name": "현금",
                "currency": None,
                "lastPrice": None,
                "broker": target.broker or "TOSS",
                "brokerQuantity": 0.0,
                "currentWeightPct": round(cash_weight_pct, 2),
                "targetWeightPct": target.target_weight_pct,
                "driftPct": round(cash_weight_pct - target.target_weight_pct, 2),
                "action": "NONE",
                "tradeValueKrw": 0.0,
                "note": None,
                "estimatedQuantity": None,
                "estimatedFeeKrw": None,
                "tradeValueUsd": None,
            })
            continue

        info = asset_info.get(target.symbol, {
            "name": None, "currency": None, "lastPrice": None,
            "tossQuantity": 0.0, "meritzQuantity": 0.0, "valueKrw": 0.0,
        })
        broker = target.broker or "TOSS"
        # 매도 가능 상한은 "이 타겟이 지정한 증권사"에 실제로 보유한 수량만큼으로 제한한다.
        # (토스+메리츠 합산 보유라도, 메리츠로 지정된 타겟은 메리츠 계좌 보유분만 팔 수 있음)
        broker_qty = info["meritzQuantity"] if broker == "MERITZ" else info["tossQuantity"]
        fx_local = rate if info["currency"] == "USD" else 1.0
        broker_value_krw = broker_qty * (info["lastPrice"] or 0) * fx_local

        current_value_krw = info["valueKrw"]
        current_weight_pct = (current_value_krw / total_value_krw * 100) if total_value_krw > 0 else 0.0
        drift_pct = current_weight_pct - target.target_weight_pct
        target_value_krw = total_value_krw * target.target_weight_pct / 100

        item: Dict[str, Any] = {
            "symbol": target.symbol,
            "name": info["name"],
            "currency": info["currency"],
            "lastPrice": info["lastPrice"],
            "broker": broker,
            "brokerQuantity": broker_qty,
            "currentWeightPct": round(current_weight_pct, 2),
            "targetWeightPct": target.target_weight_pct,
            "driftPct": round(drift_pct, 2),
            "action": "NONE",
            "tradeValueKrw": 0.0,
            "note": None,
        }

        if abs(drift_pct) >= user.rebalance_drift_threshold_pct:
            delta_krw = target_value_krw - current_value_krw
            if delta_krw > 0:
                item["action"] = "BUY"
                item["tradeValueKrw"] = round(delta_krw, 2)
            else:
                sell_value = min(abs(delta_krw), broker_value_krw)
                if sell_value > 0:
                    item["action"] = "SELL"
                    item["tradeValueKrw"] = round(sell_value, 2)
                    if abs(delta_krw) - broker_value_krw > 1:
                        item["note"] = f"수동/타 증권사 보유분이 섞여 있어 {broker} 계좌에서 매도 가능한 수량이 부족해 일부만 조정됩니다."
                elif broker_value_krw <= 0:
                    item["note"] = f"{broker} 계좌에 매도할 보유 수량이 없어 조정하지 못했습니다."

        # 슬랙 알림에 "몇 주 매수/매도" 상세를 보여주기 위한 예상 수량 (실제 주문 수량과 동일한 방식으로 계산)
        item["estimatedQuantity"] = None
        if item["action"] in ("BUY", "SELL") and info["lastPrice"]:
            fx = rate if info["currency"] == "USD" else 1.0
            price_krw = info["lastPrice"] * fx
            if price_krw > 0:
                raw_qty = item["tradeValueKrw"] / price_krw
                qty = round(raw_qty, 4) if info["currency"] == "USD" else math.floor(raw_qty)
                item["estimatedQuantity"] = qty if qty > 0 else None

        # 해외주식 매수/매도 예상 수수료 - 9.9달러 이하(분할 옵션을 켰거나 애초에 소액)면 무료, 아니면 0.1%
        # 국내주식은 이 정책 대상이 아니라 항상 None (수수료 미표시)
        item["estimatedFeeKrw"] = None
        item["tradeValueUsd"] = None
        if item["action"] in ("BUY", "SELL") and info["currency"] == "USD" and rate:
            usd_amount = item["tradeValueKrw"] / rate
            item["tradeValueUsd"] = round(usd_amount, 2)
            fee_free = bool(user.rebalance_split_fee_free) or usd_amount <= FEE_FREE_THRESHOLD_USD
            item["estimatedFeeKrw"] = 0.0 if fee_free else round(item["tradeValueKrw"] * FEE_RATE, 2)

        plan.append(item)

    return plan


def _order_quantity_str(value: float, allow_fraction: bool, round_down: bool = False) -> Optional[str]:
    if allow_fraction:
        # round_down=True는 매도 가능 수량 등 "절대 넘으면 안 되는" 상한에 맞출 때 사용 - round()는
        # 소수 4자리에서 올림될 수 있어(예: 0.83335 -> 0.8334) 실제 매도가능수량을 근소하게 초과해
        # "매도 가능 수량 부족" 에러가 날 수 있으므로, 이 경우엔 반드시 내림한다.
        qty = math.floor(value * 10000) / 10000 if round_down else round(value, 4)
        return str(qty) if qty > 0 else None
    qty = math.floor(value)
    return str(qty) if qty > 0 else None


# 분할된 여러 주문(payloads)을 순서대로 넣고(호출 사이 딜레이 포함) 결과를 요약해서 돌려준다.
async def _submit_order_group(account_seq: int, payloads: List[Dict[str, Any]], manager: Optional[TossTokenManager]) -> Dict[str, Any]:
    order_ids: List[str] = []
    last_error: Optional[str] = None
    for i, payload in enumerate(payloads):
        try:
            result = await create_order(account_seq, payload, manager=manager)
            if result.get("status") == "ERROR":
                last_error = result.get("message", "주문 실패")
            else:
                order_id = result.get("result", {}).get("orderId")
                if order_id:
                    order_ids.append(order_id)
        except Exception as e:
            last_error = str(e)
        if i < len(payloads) - 1:
            await asyncio.sleep(ORDER_CALL_DELAY_SECONDS)
    return {"orderIds": order_ids, "error": last_error, "total": len(payloads)}


# 메리츠 국내주식 주문 버전 - side("BUY"/"SELL")별로 buy/sell 엔드포인트가 분리되어 있어 토스와 다른 함수로 분리.
async def _submit_order_group_meritz(side: str, payloads: List[Dict[str, Any]], manager: Optional[meritz_client.MeritzTokenManager]) -> Dict[str, Any]:
    order_ids: List[str] = []
    last_error: Optional[str] = None
    for i, payload in enumerate(payloads):
        try:
            result = await meritz_client.create_order(side, payload, manager=manager)
            if meritz_client.is_error(result):
                last_error = result.get("rsp_msg") or result.get("message") or "주문 실패"
            else:
                order_no = (result.get("data") or {}).get("oder_no")
                if order_no:
                    order_ids.append(str(order_no))
        except Exception as e:
            last_error = str(e)
        if i < len(payloads) - 1:
            await asyncio.sleep(ORDER_CALL_DELAY_SECONDS)
    return {"orderIds": order_ids, "error": last_error, "total": len(payloads)}


# 타겟이 지정한 증권사의 실행 컨텍스트(토큰 매니저 + 토스의 경우 계좌 식별자)를 준비한다.
# 연동이 안 돼 있으면 auth_service가 HTTPException을 던지므로 호출부에서 그대로 item["error"]로 흡수한다.
async def _get_broker_context(user: models.User, broker: str) -> Dict[str, Any]:
    if broker == "MERITZ":
        return {"broker": "MERITZ", "manager": auth_service.get_user_meritz_manager(user)}
    manager = auth_service.get_user_toss_manager(user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise RuntimeError("연동된 토스 계좌를 찾을 수 없습니다.")
    return {"broker": "TOSS", "manager": manager, "account_seq": account_seq}


async def execute_plan(
    db: Session,
    user: models.User,
    plan: List[Dict[str, Any]],
    mode: str,
    trigger: str,
) -> models.RebalanceRun:
    actionable = [item for item in plan if item["action"] in ("BUY", "SELL")]
    # 매도를 먼저 처리해 현금을 확보한 뒤 매수해야 매수 가능 금액 부족을 피할 수 있어서,
    # SELL을 항상 앞에 두고 그 안에서는 드리프트가 큰 순서로 정렬한다.
    actionable.sort(key=lambda item: (0 if item["action"] == "SELL" else 1, -abs(item["driftPct"])))

    if mode == "AUTO" and actionable:
        rate, _ = await fx_service.get_usd_krw_rate()
        cap = user.rebalance_trade_cap_krw
        running_total = 0.0
        broker_ctx_cache: Dict[str, Dict[str, Any]] = {}

        for item in actionable:
            if cap is not None and running_total + item["tradeValueKrw"] > cap:
                item["result"] = "SKIPPED_CAP"
                continue

            broker = item.get("broker") or "TOSS"
            try:
                ctx = broker_ctx_cache.get(broker)
                if ctx is None:
                    ctx = await _get_broker_context(user, broker)
                    broker_ctx_cache[broker] = ctx

                is_usd = item["currency"] == "USD"
                if broker == "MERITZ" and is_usd:
                    # 메리츠 해외주식은 주문 시 거래소 코드(NYSE/NASDAQ 등)가 필요한데 자동 판단할 방법이 없어
                    # 자동 리밸런싱 대상에서 제외한다 (Trade 화면에서 거래소를 직접 선택해 수동 주문은 가능).
                    item["error"] = "메리츠 해외주식은 거래소 지정이 필요해 자동 매수/매도를 지원하지 않습니다."
                    continue

                # 분할(9.9달러 이하) 매수/매도는 토스 해외주식에만 의미가 있음 (국내는 소수점 거래 자체가 없음)
                use_split = is_usd and bool(user.rebalance_split_fee_free)

                if broker == "TOSS":
                    account_seq = ctx["account_seq"]
                    if item["action"] == "BUY":
                        if is_usd:
                            amount = round(item["tradeValueKrw"] / rate, 2)
                            amounts = split_amount(amount) if use_split else [amount]
                            payloads = [
                                {"symbol": item["symbol"], "side": "BUY", "orderType": "MARKET", "orderAmount": str(a)}
                                for a in amounts
                                if a > 0
                            ]
                        else:
                            qty_str = _order_quantity_str(item["tradeValueKrw"] / item["lastPrice"], allow_fraction=False)
                            payloads = (
                                [{"symbol": item["symbol"], "side": "BUY", "orderType": "MARKET", "quantity": qty_str}]
                                if qty_str
                                else []
                            )
                    else:  # SELL - 매도 가능 수량을 실시간으로 다시 확인해서 절대 초과 매도하지 않는다
                        sellable_result = await get_sellable_quantity(account_seq, item["symbol"], manager=ctx["manager"])
                        sellable_qty = (
                            float(sellable_result.get("result", {}).get("sellableQuantity", 0))
                            if sellable_result.get("status") != "ERROR" else 0.0
                        )
                        # 목표 비중 0%(완전 청산)면 수량을 우리 쪽에서 반올림/내림 가공하지 않고 토스가
                        # 알려준 매도가능수량을 그대로 써서 전량매도한다 (My Stock 전량매도 버튼과 동일 방식).
                        # 가공하면 아주 미세한 잔량이 남아 "매도 가능 수량 부족"이나 "최소 잔여 주문 수량"
                        # 오류가 날 수 있다. 분할매도(9.9달러 이하 무료 옵션)를 켠 경우는 여러 건으로 쪼개야 해서
                        # 이 방식을 적용할 수 없어 기존 계산 방식을 그대로 쓴다.
                        full_liquidation = item["targetWeightPct"] == 0 and item["brokerQuantity"] >= sellable_qty and not use_split
                        if full_liquidation:
                            # 국내주식은 소수점 거래가 없으므로 정수 문자열로("10.0"이 아니라 "10")
                            qty_str = (str(sellable_qty) if is_usd else str(int(sellable_qty))) if sellable_qty > 0 else None
                            payloads = (
                                [{"symbol": item["symbol"], "side": "SELL", "orderType": "MARKET", "quantity": qty_str}]
                                if qty_str
                                else []
                            )
                        else:
                            raw_qty = min(item["tradeValueKrw"] / item["lastPrice"], sellable_qty, item["brokerQuantity"])
                            if use_split:
                                value_chunks = split_amount(raw_qty * item["lastPrice"])
                                payloads = []
                                for chunk_value in value_chunks:
                                    qty_str = _order_quantity_str(chunk_value / item["lastPrice"], allow_fraction=True, round_down=True)
                                    if qty_str:
                                        payloads.append({"symbol": item["symbol"], "side": "SELL", "orderType": "MARKET", "quantity": qty_str})
                            else:
                                qty_str = _order_quantity_str(raw_qty, allow_fraction=is_usd, round_down=True)
                                payloads = (
                                    [{"symbol": item["symbol"], "side": "SELL", "orderType": "MARKET", "quantity": qty_str}]
                                    if qty_str
                                    else []
                                )

                    if not payloads:
                        item["result"] = "SKIPPED_ZERO_QTY"
                        continue

                    outcome = await _submit_order_group(account_seq, payloads, ctx["manager"])

                else:  # MERITZ - 국내주식만 (해외는 위에서 이미 걸러짐)
                    meritz_iscd = f"A{item['symbol']}"
                    if item["action"] == "BUY":
                        qty_str = _order_quantity_str(item["tradeValueKrw"] / item["lastPrice"], allow_fraction=False)
                        side = "BUY"
                    else:
                        # 매도가능수량 조회 API가 없어 DB에 동기화된 메리츠 보유수량(brokerQuantity)을 상한으로 쓴다.
                        raw_qty = min(item["tradeValueKrw"] / item["lastPrice"], item["brokerQuantity"])
                        qty_str = _order_quantity_str(raw_qty, allow_fraction=False)
                        side = "SELL"

                    payloads = (
                        [{
                            "iscd": meritz_iscd,
                            "oder_unpr": "0",
                            "odqt": qty_str,
                            "oder_cls_code": "05",       # 시장가
                            "oder_cond_cls_code": "0",   # 일반
                            "orgl_oder_no": 0,
                            "whol_rctf_cncl_yn": "N",
                            "exch_kind_code": "01",      # KRX
                        }]
                        if qty_str
                        else []
                    )

                    if not payloads:
                        item["result"] = "SKIPPED_ZERO_QTY"
                        continue

                    outcome = await _submit_order_group_meritz(side, payloads, ctx["manager"])

                if outcome["orderIds"]:
                    item["orderId"] = outcome["orderIds"][0]
                    running_total += item["tradeValueKrw"]
                    if len(outcome["orderIds"]) < outcome["total"]:
                        partial_note = f"분할 주문 {outcome['total']}건 중 {len(outcome['orderIds'])}건만 체결됨"
                        item["note"] = f"{item['note']} · {partial_note}" if item.get("note") else partial_note
                    if item["action"] == "SELL":
                        await asyncio.sleep(SELL_SETTLEMENT_DELAY_SECONDS)
                else:
                    item["error"] = outcome["error"] or "주문 실패"
            except HTTPException as e:  # 해당 증권사가 연동되어 있지 않음
                item["error"] = str(e.detail)
            except Exception as e:  # 개별 종목 실패는 나머지 실행을 막지 않는다
                logger.error(f"[Rebalance] {item['symbol']} 주문 처리 중 예외: {e}")
                item["error"] = str(e)

    if not actionable:
        status = "NO_ACTION"
    elif mode != "AUTO":
        status = "NOTIFIED"
    else:
        errors = [i for i in actionable if i.get("error")]
        if not errors:
            status = "EXECUTED"
        elif len(errors) == len(actionable):
            status = "ERROR"
        else:
            status = "PARTIAL_ERROR"

    run = models.RebalanceRun(
        user_id=user.id,
        executed_at=datetime.datetime.utcnow(),
        mode=mode,
        trigger=trigger,
        status=status,
        details=json.dumps(plan, ensure_ascii=False),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    if user.slack_webhook_url_encrypted:
        webhook_url = security.decrypt_value(user.slack_webhook_url_encrypted)
        if webhook_url:
            await slack_service.send_rebalance_notification(webhook_url, mode, trigger, status, plan)
    if user.discord_webhook_url_encrypted:
        webhook_url = security.decrypt_value(user.discord_webhook_url_encrypted)
        if webhook_url:
            await discord_service.send_rebalance_notification(webhook_url, mode, trigger, status, plan)

    return run
