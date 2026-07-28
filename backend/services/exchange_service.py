# services/exchange_service.py
from sqlalchemy.orm import Session
from fastapi import HTTPException
from typing import List, Optional
import models, schemas
import toss_client

DEFAULT_USERNAME = "Minseong"
DEFAULT_EMAIL = "user@local"


def _get_or_create_user(db: Session, user_id: int = 1) -> models.User:
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if user:
        return user

    user = models.User(id=user_id, email=DEFAULT_EMAIL, username=DEFAULT_USERNAME)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def process_exchange(db: Session, exchange_data: schemas.ExchangeRequest, user_id: int = 1) -> schemas.ExchangeExecuteResponse:
    user = _get_or_create_user(db, user_id)

    if exchange_data.from_currency == "KRW" and exchange_data.to_currency == "USD":
        user.krw_balance -= exchange_data.from_amount
        user.usd_balance += exchange_data.to_amount
        user.total_krw_withdraw += exchange_data.from_amount
    elif exchange_data.from_currency == "USD" and exchange_data.to_currency == "KRW":
        user.usd_balance -= exchange_data.from_amount
        user.krw_balance += exchange_data.to_amount
        user.total_krw_deposit += exchange_data.to_amount
    else:
        raise HTTPException(status_code=400, detail="KRW/USD 환전만 지원합니다.")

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


def get_exchange_history(db: Session, user_id: int = 1) -> List[models.ExchangeHistory]:
    return (
        db.query(models.ExchangeHistory)
        .filter(models.ExchangeHistory.user_id == user_id)
        .order_by(models.ExchangeHistory.created_at.desc())
        .all()
    )


def get_user_balance(db: Session, user_id: int = 1) -> models.User:
    return _get_or_create_user(db, user_id)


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


# 보유 중인 실제 현금을 직접 입력/수정 (환전을 거치지 않고 잔액을 그대로 설정)
def set_cash_balance(db: Session, payload: schemas.CashBalanceUpdate, user_id: int = 1) -> models.User:
    user = _get_or_create_user(db, user_id)

    if payload.krw_balance is not None:
        user.krw_balance = payload.krw_balance
    if payload.usd_balance is not None:
        user.usd_balance = payload.usd_balance

    db.commit()
    db.refresh(user)
    return user


# 토스 실제 예수금(현금)을 가져와 잔액에 반영 - "토스 동기화" 시 함께 호출됨
async def sync_cash_from_toss(db: Session, user_id: int = 1, manager: Optional[toss_client.TossTokenManager] = None) -> Optional[models.User]:
    account_seq = await toss_client.get_primary_account_seq(manager=manager)
    if not account_seq:
        return None

    krw_result = await toss_client.get_buying_power(account_seq, "KRW", manager=manager)
    usd_result = await toss_client.get_buying_power(account_seq, "USD", manager=manager)

    if krw_result.get("status") == "ERROR" or usd_result.get("status") == "ERROR":
        return None

    user = _get_or_create_user(db, user_id)
    user.krw_balance = float(krw_result["result"]["cashBuyingPower"])
    user.usd_balance = float(usd_result["result"]["cashBuyingPower"])
    db.commit()
    db.refresh(user)
    return user
