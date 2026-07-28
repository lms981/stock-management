# services/exchange_service.py
from sqlalchemy.orm import Session
from models import User, ExchangeHistory
import models, schemas

def process_exchange(db: Session, exchange_data: schemas.ExchangeRequest, user_id: int = 1):
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise ValueError("유저를 찾을 수 없습니다.")

    # 1. KRW -> USD 환전 시 (원화 출금)
    if exchange_data.from_currency == "KRW" and exchange_data.to_currency == "USD":
        user.krw_balance -= exchange_data.from_amount
        user.usd_balance += exchange_data.to_amount
        user.total_krw_withdraw += exchange_data.from_amount  # 원화 출금 누적

    # 2. USD -> KRW 환전 시 (원화 입금)
    elif exchange_data.from_currency == "USD" and exchange_data.to_currency == "KRW":
        user.usd_balance -= exchange_data.from_amount
        user.krw_balance += exchange_data.to_amount
        user.total_krw_deposit += exchange_data.to_amount    # 원화 입금 누적

    # 3. 환전 히스토리 기록
    history = models.ExchangeHistory(
        user_id=user_id,
        from_currency=exchange_data.from_currency,
        to_currency=exchange_data.to_currency,
        from_amount=exchange_data.from_amount,
        to_amount=exchange_data.to_amount,
        exchange_rate=exchange_data.exchange_rate
    )

    db.add(history)
    db.commit()
    db.refresh(user)
    db.refresh(history)

    return {"user": user, "history": history}