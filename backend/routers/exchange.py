# backend/routers/exchange.py
import time
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List, Tuple
from database import get_db
from services import exchange_service, fx_service, auth_service
import schemas, models

router = APIRouter(prefix="/api/v1/exchange", tags=["Exchange"])

KST_OFFSET = timedelta(hours=9)


def _today_kst_str() -> str:
    return (datetime.utcnow() + KST_OFFSET).date().isoformat()


# 메리츠가 연동돼 있으면 실시간 환전 적용환율(매수/매도 평균)을 우선 쓰고, 연동이 없거나
# 조회가 실패하면 fx_service의 (1시간 캐시) 환율로 조용히 폴백한다.
async def _get_live_rate(current_user: models.User) -> Tuple[float, float]:
    fallback_rate, fallback_fetched_at = await fx_service.get_usd_krw_rate()
    try:
        manager = auth_service.get_user_meritz_manager(current_user)
    except HTTPException:
        return fallback_rate, fallback_fetched_at

    meritz_rate = await exchange_service.get_live_usd_krw_rate(manager)
    if meritz_rate:
        return meritz_rate, time.time()
    return fallback_rate, fallback_fetched_at

@router.post("/execute", response_model=schemas.ExchangeExecuteResponse)
def execute_exchange(exchange_data: schemas.ExchangeRequest, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return exchange_service.process_exchange(db, exchange_data, user_id=current_user.id)

@router.get("/history", response_model=List[schemas.ExchangeHistoryResponse])
def read_exchange_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return exchange_service.get_exchange_history(db, user_id=current_user.id)

@router.delete("/history/{history_id}", status_code=204)
def delete_exchange_history(history_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    exchange_service.delete_exchange_history(db, user_id=current_user.id, history_id=history_id)

@router.get("/balance", response_model=schemas.UserBalanceResponse)
def read_balance(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return exchange_service.get_user_balance(db, user_id=current_user.id)

@router.put("/balance", response_model=schemas.UserBalanceResponse)
def update_balance(payload: schemas.CashBalanceUpdate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return exchange_service.set_cash_balance(db, payload, user_id=current_user.id)

# 토스 실제 예수금(현금)을 가져와 잔액을 덮어씀
@router.post("/sync-cash", response_model=schemas.UserBalanceResponse)
async def sync_cash(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    user = await exchange_service.sync_cash_from_toss(db, user_id=current_user.id, manager=manager)
    if user is None:
        raise HTTPException(status_code=400, detail="토스 계좌에서 현금 정보를 가져오지 못했습니다.")
    return user

# 메리츠 실제 예수금(현금)을 가져와 잔액을 덮어씀
@router.post("/sync-cash-meritz", response_model=schemas.UserBalanceResponse)
async def sync_cash_meritz(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    user = await exchange_service.sync_cash_from_meritz(db, user_id=current_user.id, manager=manager)
    if user is None:
        raise HTTPException(status_code=400, detail="메리츠 계좌에서 현금 정보를 가져오지 못했습니다.")
    return user

# 메리츠 환전 내역을 API로 가져와 exchange_histories에 추가 (기존 수동 입력 기록과는 매칭/비교하지 않고 별도로 쌓음)
@router.post("/import-meritz-history", response_model=schemas.ForexImportResponse)
async def import_meritz_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    return await exchange_service.import_meritz_forex_history(db, user_id=current_user.id, manager=manager)

# 토스 거래내역(환전)을 API로 가져와 exchange_histories에 추가 (기존 수동 입력 기록과는 매칭/비교하지 않고 별도로 쌓음)
@router.post("/import-toss-history", response_model=schemas.ForexImportResponse)
async def import_toss_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    return await exchange_service.import_toss_forex_history(db, user_id=current_user.id, manager=manager)

# 메리츠 국내주식 매도/매수 후 결제(T+2) 대기 중인 금액 - 읽기 전용, 잔액에 반영하지 않고 그냥 보여주기만 함
@router.get("/meritz-settlement", response_model=schemas.MeritzSettlementResponse)
async def read_meritz_settlement(current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    return await exchange_service.get_meritz_settlement(manager=manager)

# 대시보드/환전 화면에 쓰이는 환율. 오늘 날짜로 수동 설정을 해뒀으면 그 값을 우선 적용하고,
# 아니면(날짜가 지났으면 자동으로) 실시간 API 값을 그대로 쓴다.
@router.get("/rate", response_model=schemas.ExchangeRateResponse)
async def read_usd_krw_rate(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    live_rate, fetched_at = await _get_live_rate(current_user)

    is_override = current_user.manual_usd_krw_rate is not None and current_user.manual_usd_krw_rate_date == _today_kst_str()
    effective_rate = current_user.manual_usd_krw_rate if is_override else live_rate

    return schemas.ExchangeRateResponse(
        base="USD",
        quote="KRW",
        rate=effective_rate,
        fetchedAt=datetime.fromtimestamp(fetched_at),
        isManualOverride=is_override,
        liveRate=live_rate,
    )

@router.put("/rate/override", response_model=schemas.ExchangeRateResponse)
async def set_manual_rate(
    payload: schemas.ExchangeRateOverrideUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    current_user.manual_usd_krw_rate = payload.rate
    current_user.manual_usd_krw_rate_date = _today_kst_str()
    db.commit()
    live_rate, fetched_at = await _get_live_rate(current_user)
    return schemas.ExchangeRateResponse(
        base="USD",
        quote="KRW",
        rate=payload.rate,
        fetchedAt=datetime.fromtimestamp(fetched_at),
        isManualOverride=True,
        liveRate=live_rate,
    )

@router.delete("/rate/override", response_model=schemas.ExchangeRateResponse)
async def clear_manual_rate(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    current_user.manual_usd_krw_rate = None
    current_user.manual_usd_krw_rate_date = None
    db.commit()
    live_rate, fetched_at = await _get_live_rate(current_user)
    return schemas.ExchangeRateResponse(
        base="USD",
        quote="KRW",
        rate=live_rate,
        fetchedAt=datetime.fromtimestamp(fetched_at),
        isManualOverride=False,
        liveRate=live_rate,
    )
