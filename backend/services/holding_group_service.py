# services/holding_group_service.py
from typing import List
from sqlalchemy.orm import Session
from fastapi import HTTPException
import models, schemas


def create_group(db: Session, name: str, user_id: int = 1) -> models.HoldingGroup:
    group = models.HoldingGroup(user_id=user_id, name=name)
    db.add(group)
    db.commit()
    db.refresh(group)
    return group


def get_groups(db: Session, user_id: int = 1) -> List[models.HoldingGroup]:
    return (
        db.query(models.HoldingGroup)
        .filter(models.HoldingGroup.user_id == user_id)
        .order_by(models.HoldingGroup.created_at)
        .all()
    )


def update_group(db: Session, group_id: int, name: str, user_id: int = 1) -> models.HoldingGroup:
    group = (
        db.query(models.HoldingGroup)
        .filter(models.HoldingGroup.id == group_id, models.HoldingGroup.user_id == user_id)
        .first()
    )
    if not group:
        raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")

    group.name = name
    db.commit()
    db.refresh(group)
    return group


# 그룹을 삭제하면 소속됐던 종목들은 미분류(group_id=None) 상태로 돌아간다
def delete_group(db: Session, group_id: int, user_id: int = 1) -> None:
    group = (
        db.query(models.HoldingGroup)
        .filter(models.HoldingGroup.id == group_id, models.HoldingGroup.user_id == user_id)
        .first()
    )
    if not group:
        raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")

    db.query(models.Asset).filter(
        models.Asset.user_id == user_id, models.Asset.group_id == group_id
    ).update({"group_id": None})
    db.delete(group)
    db.commit()
