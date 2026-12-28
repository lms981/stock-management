# services/exchange_service.py
import datetime as dt
import time
from sqlalchemy.orm import Session
from fastapi import HTTPException
from typing import List, Optional
import models, schemas
import toss_client
import meritz_client

MERITZ_FOREX_IMPORT_START_DATE = "20200101"  # 메리츠 환전 내역 조회 시작 기준일 (계좌 개설일보다 충분히 이른 날짜)

# 메리츠 실시간 환전 적용환율(매수/매도 평균) 캐시 - 시장 전체 환율이라 사용자 구분 없이 공유해도 되고,
# Dashboard가 짧은 주기(최소 10초)로 폴링하므로 매 요청마다 메리츠 API를 부르지 않도록 짧게 캐싱한다.
_meritz_rate_cache: dict = {"rate": None, "fetched_at": None}
MERITZ_RATE_CACHE_TTL_SECONDS = 20


async def get_live_usd_krw_rate(manager: Optional[meritz_client.MeritzTokenManager]) -> Optional[float]:
    now = time.time()
    cached_rate = _meritz_rate_cache["rate"]
    if cached_rate is not None and now - _meritz_rate_cache["fetched_at"] < MERITZ_RATE_CACHE_TTL_SECONDS:
        return cached_rate

    result = await meritz_client.get_forex_applied_rate("USD", manager=manager)
    if meritz_client.is_error(result):
        return cached_rate

    data = result.get("data") or {}
    buy = float(data.get("tltr_aply_byrt") or 0)
    sell = float(data.get("tltr_aply_slrt") or 0)
    if buy <= 0 or sell <= 0:
        return cached_rate

    rate = (buy + sell) / 2
    _meritz_rate_cache["rate"] = rate
    _meritz_rate_cache["fetched_at"] = now
    return rate


# 이 함수를 호출하는 시점엔 auth_service.get_current_user가 이미 실제 유저를 찾았거나 생성해뒀어야 하므로,
# 여기서 못 찾으면 잘못된 user_id가 넘어온 것 - 조용히 새 유저를 만들지 않고 바로 에러를 낸다.
def _get_user(db: Session, user_id: int) -> models.User:
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    return user


# krw_balance/usd_balance는 토스/메리츠 동기화분(toss_*/meritz_*)과 직접입력분(manual_*)의 합으로
# 유지되는 파생값이라, 셋 중 하나를 바꾼 뒤엔 항상 이 함수로 재계산해야 한다.
def _recompute_totals(user: models.User) -> None:
    user.krw_balance = (user.toss_krw_balance or 0) + (user.meritz_krw_balance or 0) + (user.manual_krw_balance or 0)
    user.usd_balance = (user.toss_usd_balance or 0) + (user.meritz_usd_balance or 0) + (user.manual_usd_balance or 0)


def process_exchange(db: Session, exchange_data: schemas.ExchangeRequest, user_id: int) -> schemas.ExchangeExecuteResponse:
    user = _get_user(db, user_id)

    # 환전은 토스 계좌 밖에서(또는 수동으로) 일어나는 행위로 취급해 수동자산 쪽을 증감시킨다.
    if exchange_data.from_currency == "KRW" and exchange_data.to_currency == "USD":
        user.manual_krw_balance -= exchange_data.from_amount
        user.manual_usd_balance += exchange_data.to_amount
        user.total_krw_withdraw += exchange_data.from_amount
    elif exchange_data.from_currency == "USD" and exchange_data.to_currency == "KRW":
        user.manual_usd_balance -= exchange_data.from_amount
        user.manual_krw_balance += exchange_data.to_amount
        user.total_krw_deposit += exchange_data.to_amount
    else:
        raise HTTPException(status_code=400, detail="KRW/USD 환전만 지원합니다.")
    _recompute_totals(user)

    history = models.ExchangeHistory(
        user_id=user_id,
        from_currency=exchange_data.from_currency,
        to_currency=exchange_data.to_currency,
        from_amount=exchange_data.from_amount,
        to_amount=exchange_data.to_amount,
        exchange_rate=exchange_data.exchange_rate,
    )

    db.add(history)
    db.commit()
    db.refresh(user)
    db.refresh(history)

    return schemas.ExchangeExecuteResponse(user=user, history=history)


def get_exchange_history(db: Session, user_id: int) -> List[models.ExchangeHistory]:
    return (
        db.query(models.ExchangeHistory)
        .filter(models.ExchangeHistory.user_id == user_id)
        .order_by(models.ExchangeHistory.created_at.desc())
        .all()
    )


def get_user_balance(db: Session, user_id: int) -> models.User:
    return _get_user(db, user_id)


# 환전 기록 삭제 - 기록만 지우고 잔액은 자동으로 되돌리지 않음
# (잔액은 이후 "현금 잔액 설정"이나 "토스에서 현금 가져오기"로 덮어써졌을 수 있어서,
#  옛 기록 기준으로 자동 역산하면 오히려 최신 잔액을 어긋나게 만들 수 있음)
def delete_exchange_history(db: Session, user_id: int, history_id: int) -> None:
    history = (
        db.query(models.ExchangeHistory)
        .filter(models.ExchangeHistory.id == history_id, models.ExchangeHistory.user_id == user_id)
        .first()
    )
    if not history:
        raise HTTPException(status_code=404, detail="환전 기록을 찾을 수 없습니다.")

    db.delete(history)
    db.commit()


# 보유 중인 실제 현금을 직접 입력/수정 (환전을 거치지 않고 수동자산 잔액을 그대로 설정. 토스 잔액은 건드리지 않음)
def set_cash_balance(db: Session, payload: schemas.CashBalanceUpdate, user_id: int) -> models.User:
    user = _get_user(db, user_id)

    if payload.krw_balance is not None:
        user.manual_krw_balance = payload.krw_balance
    if payload.usd_balance is not None:
        user.manual_usd_balance = payload.usd_balance
    _recompute_totals(user)

    db.commit()
    db.refresh(user)
    return user


# 토스 실제 예수금(현금)을 가져와 토스 잔액에 반영 - "토스 동기화" 시 함께 호출됨. 수동자산은 건드리지 않음.
async def sync_cash_from_toss(db: Session, user_id: int, manager: Optional[toss_client.TossTokenManager] = None) -> Optional[models.User]:
    account_seq = await toss_client.get_primary_account_seq(manager=manager)
    if not account_seq:
        return None

    krw_result = await toss_client.get_buying_power(account_seq, "KRW", manager=manager)
    usd_result = await toss_client.get_buying_power(account_seq, "USD", manager=manager)

    if krw_result.get("status") == "ERROR" or usd_result.get("status") == "ERROR":
        return None

    user = _get_user(db, user_id)
    user.toss_krw_balance = float(krw_result["result"]["cashBuyingPower"])
    user.toss_usd_balance = float(usd_result["result"]["cashBuyingPower"])
    _recompute_totals(user)
    db.commit()
    db.refresh(user)
    return user


# 메리츠 실제 예수금(원화)+외화잔고(달러)를 가져와 메리츠 잔액에 반영. 수동자산은 건드리지 않음.
#
# 매도 후 결제 대기 중(T+2)인 돈도 "주문가능금액"에는 이미 포함된다(메리츠가 같은 날 재매매를
# 허용함) - 그래서 KRW/USD 둘 다 "현재 예수금"이 아니라 "주문가능금액" 계열 필드를 쓴다. 출금은
# 결제가 끝나야 가능하지만(get_meritz_settlement의 pendingKrw/pendingUsd가 그 차액), 이 앱의
# 총자산/리밸런싱 계산 목적상 "지금 거래에 쓸 수 있는 돈"이 더 정확한 숫자라고 판단했다.
async def sync_cash_from_meritz(db: Session, user_id: int, manager: Optional[meritz_client.MeritzTokenManager] = None) -> Optional[models.User]:
    deposit_result = await meritz_client.get_deposit(manager=manager)
    buying_power_result = await meritz_client.get_overseas_buying_power(manager=manager)

    if deposit_result.get("status") == "ERROR" or buying_power_result.get("status") == "ERROR":
        return None

    usd_amount = 0.0
    for row in buying_power_result.get("data", []) or []:
        if row.get("crcd") == "USD":
            usd_amount = float(row.get("oder_crnc_oder_able_camt") or 0)
            break

    deposit_data = deposit_result.get("data") or {}
    user = _get_user(db, user_id)
    user.meritz_krw_balance = float(deposit_data.get("oder_able_cash_amt") or 0)
    user.meritz_usd_balance = usd_amount
    _recompute_totals(user)
    db.commit()
    db.refresh(user)
    return user


# 결제가 끝나야만 가능한 "출금"과, 결제 전에도 되는 "거래(주문)"는 메리츠에서 서로 다른 금액이다.
# meritz_krw_balance/meritz_usd_balance(총자산에 들어가는 값)는 이미 "주문가능금액" 기준이라 매도
# 대금이 바로 반영되지만, 그중 일부는 아직 출금은 안 되는 돈이다 - 그 차액만 따로 보여준다.
# 실시간 조회 전용이라 DB에 저장하지 않는다(매일 영업일 기준으로 저절로 바뀌는 값이라 캐싱 무의미).
async def get_meritz_settlement(manager: Optional[meritz_client.MeritzTokenManager] = None) -> schemas.MeritzSettlementResponse:
    deposit_result = await meritz_client.get_deposit(manager=manager)
    if meritz_client.is_error(deposit_result):
        raise HTTPException(status_code=502, detail=deposit_result.get("rsp_msg") or deposit_result.get("message", "예수금 정보를 가져오지 못했습니다."))

    deposit_data = deposit_result.get("data") or {}
    orderable_krw = float(deposit_data.get("oder_able_cash_amt") or 0)
    withdrawable_krw = float(deposit_data.get("drng_able_amt") or 0)

    orderable_usd = 0.0
    pending_usd = 0.0
    buying_power_result = await meritz_client.get_overseas_buying_power(manager=manager)
    if not meritz_client.is_error(buying_power_result):
        for row in buying_power_result.get("data") or []:
            if row.get("crcd") == "USD":
                orderable_usd = float(row.get("oder_crnc_oder_able_camt") or 0)
                pending_usd = float(row.get("camt") or 0)  # 재매매가능금액 = 거래는 되지만 아직 출금 안 되는 금액
                break

    return schemas.MeritzSettlementResponse(
        orderableKrw=orderable_krw,
        withdrawableKrw=withdrawable_krw,
        pendingKrw=orderable_krw - withdrawable_krw,
        orderableUsd=orderable_usd,
        withdrawableUsd=orderable_usd - pending_usd,
        pendingUsd=pending_usd,
    )


# 메리츠 환전 내역을 API로 가져와 exchange_histories에 추가한다. 기존 수동 입력 기록과는
# 절대 비교/매칭하지 않고(토스+메리츠 자금을 섞어 쓴 환전도 있어 1:1로 안 맞을 수 있음),
# 메리츠 쪽 기록만 external_id 기준으로 중복 없이 별도로 쌓는다.
# 메리츠 API는 한 번에 최대 30건만 내려주고(tr_cont로 더보기 안내는 되지만 헤더/파라미터로는
# 다음 페이지를 못 당겨와서), 마지막 건의 날짜를 다음 조회 시작일로 밀어가며 반복 조회한다.
async def import_meritz_forex_history(db: Session, user_id: int, manager: Optional[meritz_client.MeritzTokenManager] = None) -> schemas.ForexImportResponse:
    end_date = dt.datetime.utcnow().strftime("%Y%m%d")
    cursor = MERITZ_FOREX_IMPORT_START_DATE

    rows = []
    seen_keys = set()
    for _ in range(50):  # 안전장치: 최대 50페이지(1500건)까지만
        result = await meritz_client.get_forex_history(cursor, end_date, manager=manager)
        if meritz_client.is_error(result):
            raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "메리츠 환전 내역 조회에 실패했습니다."))

        page = result.get("data") or []
        for row in page:
            key = (row.get("aplt_date"), row.get("aplt_srno"))
            if key in seen_keys:
                continue
            seen_keys.add(key)
            rows.append(row)

        if len(page) < 30:
            break
        cursor = page[-1]["tr_date"]

    existing_ids = {
        r[0]
        for r in db.query(models.ExchangeHistory.external_id)
        .filter(models.ExchangeHistory.user_id == user_id, models.ExchangeHistory.external_id.isnot(None))
        .all()
    }

    imported = 0
    skipped = 0
    for row in rows:
        external_id = f"meritz_{row['aplt_date']}_{row['aplt_srno']}"
        if external_id in existing_ids:
            skipped += 1
            continue

        is_buy = row.get("mnec_clcd") == "1"  # 1=매수(원화->외화), 2=매도(외화->원화)
        krw_amount = float(row["tr_amt"])
        frcr_amount = float(row["frcr_tr_amt"])

        db.add(models.ExchangeHistory(
            user_id=user_id,
            from_currency="KRW" if is_buy else "USD",
            to_currency="USD" if is_buy else "KRW",
            from_amount=krw_amount if is_buy else frcr_amount,
            to_amount=frcr_amount if is_buy else krw_amount,
            exchange_rate=float(row["aply_exrt"]),
            created_at=dt.datetime.strptime(row["aplt_date"] + row["aplt_hour"], "%Y%m%d%H%M%S"),
            source="MERITZ_API",
            external_id=external_id,
        ))
        existing_ids.add(external_id)
        imported += 1

    db.commit()
    return schemas.ForexImportResponse(importedCount=imported, skippedCount=skipped)


# 토스 거래내역(EXCHANGE_IN/EXCHANGE_OUT)에서 환전 내역을 가져와 exchange_histories에 추가한다.
# 환전 한 건이 "받은 통화 입금"/"낸 통화 출금" 두 행으로 내려오므로, 체결시각이 가장 가까운 IN-OUT
# 쌍을 찾아 하나의 환전 기록으로 합친다. 메리츠 쪽과 마찬가지로 기존 수동 입력 기록과는 매칭하지 않고
# external_id 기준으로 중복 없이 별도로 쌓는다.
def _pair_toss_exchanges(rows: list) -> list:
    parsed = sorted(
        ({**r, "_time": dt.datetime.fromisoformat(r["transactionTime"])} for r in rows),
        key=lambda r: r["_time"],
    )
    used = [False] * len(parsed)
    pairs = []
    for i, r in enumerate(parsed):
        if used[i] or r["transactionType"] != "EXCHANGE_IN":
            continue
        best_j, best_diff = None, None
        for j, o in enumerate(parsed):
            if used[j] or o["transactionType"] != "EXCHANGE_OUT":
                continue
            diff = abs((o["_time"] - r["_time"]).total_seconds())
            if diff > 60:
                continue
            if best_diff is None or diff < best_diff:
                best_diff, best_j = diff, j
        if best_j is not None:
            used[i] = True
            used[best_j] = True
            pairs.append((r, parsed[best_j]))
    return pairs


async def import_toss_forex_history(db: Session, user_id: int, manager: Optional[toss_client.TossTokenManager] = None) -> schemas.ForexImportResponse:
    account_seq = await toss_client.get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="토스 계좌 정보를 가져오지 못했습니다.")

    rows = []
    cursor = None
    for _ in range(100):  # 안전장치: 최대 100페이지(10000건)까지만
        result = await toss_client.get_transactions(
            account_seq, transaction_types="EXCHANGE_IN,EXCHANGE_OUT", cursor=cursor, limit=100, manager=manager,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=result.get("message", "토스 거래내역 조회에 실패했습니다."))
        payload = result.get("result") or {}
        rows.extend(payload.get("transactions") or [])
        if not payload.get("hasNext"):
            break
        cursor = payload.get("nextCursor")

    existing_ids = {
        r[0]
        for r in db.query(models.ExchangeHistory.external_id)
        .filter(models.ExchangeHistory.user_id == user_id, models.ExchangeHistory.external_id.isnot(None))
        .all()
    }

    imported = 0
    skipped = 0
    for in_row, out_row in _pair_toss_exchanges(rows):
        external_id = f"toss_fx_{in_row['transactionTime']}"
        if external_id in existing_ids:
            skipped += 1
            continue

        to_amount = float(in_row["amount"])
        from_amount = float(out_row["amount"])
        rate = in_row.get("exchangeRate") or out_row.get("exchangeRate")
        exchange_rate = float(rate) if rate else (from_amount / to_amount if to_amount else 0)

        db.add(models.ExchangeHistory(
            user_id=user_id,
            from_currency=out_row["currency"],
            to_currency=in_row["currency"],
            from_amount=from_amount,
            to_amount=to_amount,
            exchange_rate=exchange_rate,
            created_at=in_row["_time"].astimezone(dt.timezone.utc).replace(tzinfo=None),
            source="TOSS_API",
            external_id=external_id,
        ))
        existing_ids.add(external_id)
        imported += 1

    db.commit()
    return schemas.ForexImportResponse(importedCount=imported, skippedCount=skipped)
