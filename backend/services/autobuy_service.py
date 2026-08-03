# services/autobuy_service.py
import asyncio
import calendar
import json
import logging
import math
import datetime
from typing import Any, Dict, List, Optional
from sqlalchemy.orm import Session

import models
import security
from services import slack_service
from toss_client import TossTokenManager, create_order, get_primary_account_seq, get_us_market_calendar

logger = logging.getLogger(__name__)

KST_OFFSET = datetime.timedelta(hours=9)
FEE_FREE_THRESHOLD_USD = 9.9  # 이 금액 이하 해외주식 소수점 주문은 수수료 무료 (토스증권 정책)
ORDER_CALL_DELAY_SECONDS = 0.35  # 분할 주문을 연속으로 쏠 때 토스 API rate limit(429) 방지용 간격


def _today_kst() -> datetime.date:
    return (datetime.datetime.utcnow() + KST_OFFSET).date()


# 오늘이 이 플랜의 실행일인지 판정 (시각은 별도로 스케줄러에서 확인)
def matches_schedule(plan: models.AutoBuyPlan, today: datetime.date) -> bool:
    if plan.frequency == "DAILY":
        return True
    if plan.frequency == "WEEKLY":
        return today.weekday() == plan.weekday
    if plan.frequency == "MONTHLY":
        last_day = calendar.monthrange(today.year, today.month)[1]
        target_day = min(plan.day_of_month, last_day)  # 짧은 달은 말일로 클램프
        return today.day == target_day
    if plan.frequency == "CUSTOM_DAYS":
        if not plan.last_run_date:
            return True
        last_run = datetime.datetime.strptime(plan.last_run_date, "%Y-%m-%d").date()
        return (today - last_run).days >= plan.interval_days
    return False


# 정규장 상태 확인 - 토스 API가 그날그날 정확한 정규장 시작/종료 시각(서머타임 반영)과
# 휴장일 여부를 알려주므로 직접 서머타임 계산을 하지 않는다.
async def get_regular_session_status(manager: Optional[TossTokenManager]) -> str:
    """'OPEN'(정규장 중), 'HOLIDAY'(휴장일), 'CLOSED'(정규장 시간 아님) 중 하나를 반환합니다."""
    result = await get_us_market_calendar(manager=manager)
    if result.get("status") == "ERROR":
        return "CLOSED"  # 조회 실패 시 보수적으로 매수하지 않음

    days = result.get("result", {})
    # 정규장은 22:30~05:00(KST)처럼 자정을 넘어가므로, 새벽 시간대의 "지금"은 오늘이 아니라
    # previousBusinessDay 세션에 걸쳐 있을 수 있다. 세 영업일(전일/당일/익일)을 모두 확인한다.
    sessions = [
        days.get(key, {}).get("regularMarket")
        for key in ("previousBusinessDay", "today", "nextBusinessDay")
    ]
    sessions = [s for s in sessions if s]

    if sessions:
        now = datetime.datetime.now(datetime.datetime.fromisoformat(sessions[0]["startTime"]).tzinfo)
        for session in sessions:
            start = datetime.datetime.fromisoformat(session["startTime"])
            end = datetime.datetime.fromisoformat(session["endTime"])
            if start <= now <= end:
                return "OPEN"

    return "HOLIDAY" if not days.get("today", {}).get("regularMarket") else "CLOSED"


# 수수료 무료 구간(9.9달러) 이하로 총액을 균등 분할
def split_amount(total: float, threshold: float = FEE_FREE_THRESHOLD_USD) -> List[float]:
    if total <= threshold:
        return [round(total, 2)]
    count = math.ceil(total / threshold)
    base = round(total / count, 2)
    amounts = [base] * count
    amounts[-1] = round(total - base * (count - 1), 2)  # 반올림 오차는 마지막 건에서 보정
    return amounts


def _is_insufficient_balance_error(message: Optional[str]) -> bool:
    if not message:
        return False
    keywords = ["잔고", "예수금", "매수 가능", "buying power", "insufficient"]
    return any(k in message for k in keywords)


def _record_order_result(items: List[Dict[str, Any]], base: Dict[str, Any], result: Dict[str, Any]) -> None:
    item = dict(base)
    if result.get("status") == "ERROR":
        item["error"] = result.get("message", "주문 실패")
    else:
        item["orderId"] = result.get("result", {}).get("orderId")
    items.append(item)


async def _finalize(
    db: Session,
    user: models.User,
    plan: models.AutoBuyPlan,
    trigger: str,
    status: str,
    items: List[Dict[str, Any]],
) -> models.AutoBuyRun:
    plan.last_run_date = _today_kst().isoformat()

    run = models.AutoBuyRun(
        user_id=user.id,
        plan_id=plan.id,
        symbol=plan.symbol,
        executed_at=datetime.datetime.utcnow(),
        trigger=trigger,
        status=status,
        details=json.dumps(items, ensure_ascii=False),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    if status in ("SUCCESS", "PARTIAL_ERROR") and user.slack_webhook_url_encrypted:
        webhook_url = security.decrypt_value(user.slack_webhook_url_encrypted)
        if webhook_url:
            await slack_service.send_autobuy_notification(webhook_url, plan.symbol, plan.name, status, items)

    return run


async def execute_plan(
    db: Session,
    user: models.User,
    manager: Optional[TossTokenManager],
    plan: models.AutoBuyPlan,
    trigger: str,
) -> models.AutoBuyRun:
    items: List[Dict[str, Any]] = []

    if plan.buy_mode == "AMOUNT":
        session_status = await get_regular_session_status(manager)
        if session_status != "OPEN":
            status = "SKIPPED_HOLIDAY" if session_status == "HOLIDAY" else "SKIPPED_OFF_HOURS"
            return await _finalize(db, user, plan, trigger, status, items)

    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        items.append({"error": "연동된 토스 계좌를 찾을 수 없습니다."})
        return await _finalize(db, user, plan, trigger, "ERROR", items)

    if plan.buy_mode == "AMOUNT":
        amounts = split_amount(plan.amount_usd) if plan.split_fee_free else [round(plan.amount_usd, 2)]
        for i, amount in enumerate(amounts):
            payload = {"symbol": plan.symbol, "side": "BUY", "orderType": "MARKET", "orderAmount": str(amount)}
            result = await create_order(account_seq, payload, manager=manager)
            _record_order_result(items, {"amount": amount}, result)
            if i < len(amounts) - 1:
                await asyncio.sleep(ORDER_CALL_DELAY_SECONDS)
    else:  # QUANTITY
        qty = plan.quantity
        qty_str = str(int(qty)) if qty == int(qty) else str(qty)
        payload = {"symbol": plan.symbol, "side": "BUY", "orderType": "MARKET", "quantity": qty_str}
        result = await create_order(account_seq, payload, manager=manager)
        _record_order_result(items, {"quantity": qty}, result)

    success_count = sum(1 for i in items if i.get("orderId"))
    if success_count == len(items):
        status = "SUCCESS"
    elif success_count > 0:
        status = "PARTIAL_ERROR"
    elif any(_is_insufficient_balance_error(i.get("error")) for i in items):
        status = "SKIPPED_INSUFFICIENT_BALANCE"
    else:
        status = "ERROR"

    return await _finalize(db, user, plan, trigger, status, items)
