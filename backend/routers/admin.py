# backend/routers/admin.py
from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from services import auth_service
import models, schemas

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


# 가입한(=Keycloak으로 한 번이라도 로그인한) 사용자 목록 - 관리자만 조회 가능
@router.get("/users", response_model=List[schemas.AdminUserResponse])
def list_users(db: Session = Depends(get_db), _: models.User = Depends(auth_service.require_admin)):
    users = db.query(models.User).order_by(models.User.id).all()
    return [
        schemas.AdminUserResponse(
            id=u.id,
            username=u.username,
            email=u.email,
            createdAt=u.created_at,
            hasTossCredentials=bool(u.toss_client_id_encrypted and u.toss_api_key_encrypted),
        )
        for u in users
    ]
