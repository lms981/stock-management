# backend/routers/admin.py
from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from services import auth_service
import models, schemas

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


# 가입한(=Keycloak으로 한 번이라도 로그인한) 사용자 목록 - 관리자만 조회 가능
# 리밸런싱/자동매수/토스 동기화 상태까지 같이 보여줘서, 여러 명이 쓸 때 누구한테 문제가 있는지 한눈에 확인할 수 있게 함
@router.get("/users", response_model=List[schemas.AdminUserResponse])
def list_users(db: Session = Depends(get_db), _: models.User = Depends(auth_service.require_admin)):
    users = db.query(models.User).order_by(models.User.id).all()

    plans = db.query(models.AutoBuyPlan).all()
    plan_counts: dict[int, dict[str, int]] = {}
    for plan in plans:
        counts = plan_counts.setdefault(plan.user_id, {"enabled": 0, "total": 0})
        counts["total"] += 1
        if plan.enabled:
            counts["enabled"] += 1

    return [
        schemas.AdminUserResponse(
            id=u.id,
            username=u.username,
            email=u.email,
            createdAt=u.created_at,
            hasTossCredentials=bool(u.toss_client_id_encrypted and u.toss_api_key_encrypted),
            hasMeritzCredentials=bool(u.meritz_client_id_encrypted and u.meritz_api_key_encrypted),
            lastTossSyncAt=u.last_toss_sync_at,
            rebalanceMode=u.rebalance_mode or "OFF",
            autoBuyEnabledCount=plan_counts.get(u.id, {"enabled": 0})["enabled"],
            autoBuyTotalCount=plan_counts.get(u.id, {"total": 0})["total"],
        )
        for u in users
    ]
