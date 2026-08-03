# services/snapshot_service.py
import datetime
from typing import List, Optional, Tuple
from sqlalchemy.orm import Session

import models
import schemas
from services import fx_service

KST_OFFSET = datetime.timedelta(hours=9)


def _today_kst_str() -> str:
    return (datetime.datetime.utcnow() + KST_OFFSET).date().isoformat()


async def _compute_value_krw(db: Session, user: models.User) -> Tuple[float, float]:
    assets = db.query(models.Asset).filter(models.Asset.user_id == user.id).all()
    rate, _ = await fx_service.get_usd_krw_rate()

    assets_value_krw = 0.0
    for asset in assets:
        fx = rate if asset.currency == "USD" else 1.0
        assets_value_krw += asset.quantity * asset.last_price * fx

    cash_value_krw = user.krw_balance + user.usd_balance * rate
    return assets_value_krw, cash_value_krw


# 오늘 날짜 스냅샷이 이미 있으면 아무것도 하지 않는다 (스케줄러가 하루에 여러 번 깨어나도 중복 저장 방지)
async def take_snapshot_if_needed(db: Session, user: models.User) -> Optional[models.PortfolioSnapshot]:
    today = _today_kst_str()
    existing = (
        db.query(models.PortfolioSnapshot)
        .filter(models.PortfolioSnapshot.user_id == user.id, models.PortfolioSnapshot.date == today)
        .first()
    )
    if existing:
        return None

    assets_value_krw, cash_value_krw = await _compute_value_krw(db, user)
    snapshot = models.PortfolioSnapshot(
        user_id=user.id,
        date=today,
        total_value_krw=assets_value_krw + cash_value_krw,
        assets_value_krw=assets_value_krw,
        cash_value_krw=cash_value_krw,
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return snapshot


def get_history(db: Session, user_id: int, days: int = 90) -> List[schemas.PortfolioSnapshotEntry]:
    rows = (
        db.query(models.PortfolioSnapshot)
        .filter(models.PortfolioSnapshot.user_id == user_id)
        .order_by(models.PortfolioSnapshot.date.desc())
        .limit(days)
        .all()
    )
    return [
        schemas.PortfolioSnapshotEntry(
            date=row.date,
            totalValueKrw=row.total_value_krw,
            assetsValueKrw=row.assets_value_krw,
            cashValueKrw=row.cash_value_krw,
        )
        for row in reversed(rows)
    ]
