# services/dividend_service.py
import datetime as dt
from typing import List, Optional
from sqlalchemy.orm import Session
from fastapi import HTTPException
import models, schemas
import meritz_client
import toss_client
from services.meritz_portfolio_service import _strip_domestic_prefix, _strip_overseas_suffix

MERITZ_TRANSACTIONS_IMPORT_START_DATE = "20200101"  # 메리츠 거래내역 조회 시작 기준일 (계좌 개설일보다 충분히 이른 날짜)


def create_dividend_history(db: Session, payload: schemas.DividendHistoryCreate, user_id: int) -> models.DividendHistory:
    history = models.DividendHistory(
        user_id=user_id,
        symbol=payload.symbol.upper(),
        name=payload.name,
        amount=payload.amount,
        currency=payload.currency,
        shares=payload.shares,
        paid_at=payload.paid_at,
        memo=payload.memo,
    )
    db.add(history)
    db.commit()
    db.refresh(history)
    return history


def get_dividend_history(db: Session, user_id: int) -> List[models.DividendHistory]:
    return (
        db.query(models.DividendHistory)
        .filter(models.DividendHistory.user_id == user_id)
        .order_by(models.DividendHistory.paid_at.desc())
        .all()
    )


def delete_dividend_history(db: Session, user_id: int, history_id: int) -> None:
    history = (
        db.query(models.DividendHistory)
        .filter(models.DividendHistory.id == history_id, models.DividendHistory.user_id == user_id)
        .first()
    )
    if not history:
        raise HTTPException(status_code=404, detail="배당금 기록을 찾을 수 없습니다.")

    db.delete(history)
    db.commit()


def _normalize_meritz_symbol(iscd: str) -> str:
    if "." in iscd:
        return _strip_overseas_suffix(iscd)
    return _strip_domestic_prefix(iscd)


async def _fetch_meritz_dividend_rows(manager: Optional[meritz_client.MeritzTokenManager]) -> List[dict]:
    rows = []
    tr_cont = None
    tr_cont_key = None
    for _ in range(300):  # 안전장치: 최대 300페이지(3000건)까지만
        result = await meritz_client.get_transactions(
            MERITZ_TRANSACTIONS_IMPORT_START_DATE,
            to_date=dt.datetime.utcnow().strftime("%Y%m%d"),
            sort="ASC",
            tr_cont=tr_cont,
            tr_cont_key=tr_cont_key,
            manager=manager,
        )
        if meritz_client.is_error(result):
            raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "메리츠 거래내역 조회에 실패했습니다."))

        page = result.get("data") or []
        rows.extend(r for r in page if r.get("smcd_name") == "배당금")

        if result.get("tr_cont") != "1":
            break
        tr_cont = "1"
        tr_cont_key = result.get("tr_cont_key")
    return rows


def _import_meritz_dividends(db: Session, user_id: int, rows: List[dict], existing_ids: set) -> "tuple[int, int]":
    imported = 0
    skipped = 0
    for row in rows:
        external_id = f"meritz_div_{row['tr_date']}_{row['tran_srno']}"
        if external_id in existing_ids:
            skipped += 1
            continue

        frcr = float(row.get("frcr_tr_amt") or 0)
        if frcr > 0:
            currency, amount = "USD", frcr
        else:
            currency, amount = "KRW", float(row.get("tr_amt") or 0)

        db.add(models.DividendHistory(
            user_id=user_id,
            symbol=_normalize_meritz_symbol(row.get("iscd") or "") or "UNKNOWN",
            name=row.get("kor_isnm") or None,
            amount=amount,
            currency=currency,
            paid_at=dt.datetime.strptime(row["tr_date"], "%Y%m%d"),
            source="MERITZ_API",
            external_id=external_id,
        ))
        existing_ids.add(external_id)
        imported += 1
    return imported, skipped


async def _fetch_toss_dividend_rows(manager: Optional[toss_client.TossTokenManager]) -> List[dict]:
    account_seq = await toss_client.get_primary_account_seq(manager=manager)
    if not account_seq:
        return []

    rows = []
    cursor = None
    for _ in range(100):  # 안전장치: 최대 100페이지(10000건)까지만
        result = await toss_client.get_transactions(
            account_seq, transaction_types="DIVIDEND", cursor=cursor, limit=100, manager=manager,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=result.get("message", "토스 거래내역 조회에 실패했습니다."))

        payload = result.get("result") or {}
        rows.extend(payload.get("transactions") or [])
        if not payload.get("hasNext"):
            break
        cursor = payload.get("nextCursor")
    return rows


def _import_toss_dividends(db: Session, user_id: int, rows: List[dict], existing_ids: set) -> "tuple[int, int]":
    imported = 0
    skipped = 0
    for row in rows:
        external_id = f"toss_div_{row['transactionTime']}"
        if external_id in existing_ids:
            skipped += 1
            continue

        db.add(models.DividendHistory(
            user_id=user_id,
            symbol=(row.get("symbol") or "UNKNOWN").upper(),
            name=None,
            amount=float(row["netAmount"]),
            currency=row["currency"],
            paid_at=dt.datetime.strptime(row["settlementDate"], "%Y-%m-%d"),
            source="TOSS_API",
            external_id=external_id,
        ))
        existing_ids.add(external_id)
        imported += 1
    return imported, skipped


# 메리츠·토스 API로 배당금 내역을 가져와 dividend_histories에 추가한다 (연동된 증권사만, 연동 안 된 쪽은 건너뜀).
# 기존 수동 입력 기록과는 비교/매칭하지 않고 external_id 기준으로 중복 없이 별도로 쌓는다.
async def import_dividend_history(
    db: Session,
    user_id: int,
    meritz_manager: Optional[meritz_client.MeritzTokenManager],
    toss_manager: Optional[toss_client.TossTokenManager],
) -> schemas.DividendImportResponse:
    existing_ids = {
        r[0]
        for r in db.query(models.DividendHistory.external_id)
        .filter(models.DividendHistory.user_id == user_id, models.DividendHistory.external_id.isnot(None))
        .all()
    }

    imported = 0
    skipped = 0
    if meritz_manager is not None:
        rows = await _fetch_meritz_dividend_rows(meritz_manager)
        i, s = _import_meritz_dividends(db, user_id, rows, existing_ids)
        imported += i
        skipped += s
    if toss_manager is not None:
        rows = await _fetch_toss_dividend_rows(toss_manager)
        i, s = _import_toss_dividends(db, user_id, rows, existing_ids)
        imported += i
        skipped += s

    db.commit()
    return schemas.DividendImportResponse(importedCount=imported, skippedCount=skipped)
