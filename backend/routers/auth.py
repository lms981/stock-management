# backend/routers/auth.py
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from database import get_db
from services import auth_service
import schemas, security, models

router = APIRouter(prefix="/api/v1/auth", tags=["Auth"])


def _to_profile(user: models.User) -> schemas.UserProfileResponse:
    return schemas.UserProfileResponse(
        id=user.id,
        username=user.username,
        email=user.email,
        hasTossCredentials=bool(user.toss_client_id_encrypted and user.toss_api_key_encrypted),
    )


@router.post("/login", response_model=schemas.TokenResponse)
def login(payload: schemas.LoginRequest, db: Session = Depends(get_db)):
    user = auth_service.authenticate(db, payload.username, payload.password)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    return schemas.TokenResponse(access_token=security.create_access_token(user.id))


@router.get("/me", response_model=schemas.UserProfileResponse)
def read_me(current_user: models.User = Depends(auth_service.get_current_user)):
    return _to_profile(current_user)


# 개인 토스 API 키 등록 (암호화되어 users 테이블에 저장됨)
@router.put("/toss-credentials", response_model=schemas.UserProfileResponse)
def update_toss_credentials(
    payload: schemas.TossCredentialsUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.toss_client_id_encrypted = security.encrypt_value(payload.toss_client_id)
    current_user.toss_api_key_encrypted = security.encrypt_value(payload.toss_api_key)
    db.commit()
    db.refresh(current_user)
    return _to_profile(current_user)


@router.delete("/toss-credentials", response_model=schemas.UserProfileResponse)
def clear_toss_credentials(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.toss_client_id_encrypted = None
    current_user.toss_api_key_encrypted = None
    db.commit()
    db.refresh(current_user)
    return _to_profile(current_user)
