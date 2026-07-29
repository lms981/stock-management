# services/dividend_service.py
from typing import List
from sqlalchemy.orm import Session
from fastapi import HTTPException
import models, schemas


def create_dividend_history(db: Session, payload: schemas.DividendHistoryCreate, user_id: int = 1) -> models.DividendHistory:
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


def get_dividend_history(db: Session, user_id: int = 1) -> List[models.DividendHistory]:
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
