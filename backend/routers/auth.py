# backend/routers/auth.py
from fastapi import APIRouter, Depends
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
        hasMeritzCredentials=bool(user.meritz_client_id_encrypted and user.meritz_api_key_encrypted),
        isAdmin=getattr(user, "is_admin", False),
    )


# 로그인 자체는 Keycloak이 전담한다 (프론트가 Keycloak 로그인 페이지로 리다이렉트).
# 이 엔드포인트는 발급받은 액세스 토큰으로 내 프로필(관리자 여부 포함)을 조회하는 용도.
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


# 개인 메리츠 API 키 등록 (암호화되어 users 테이블에 저장됨)
@router.put("/meritz-credentials", response_model=schemas.UserProfileResponse)
def update_meritz_credentials(
    payload: schemas.MeritzCredentialsUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.meritz_client_id_encrypted = security.encrypt_value(payload.meritz_client_id)
    current_user.meritz_api_key_encrypted = security.encrypt_value(payload.meritz_api_key)
    db.commit()
    db.refresh(current_user)
    return _to_profile(current_user)


@router.delete("/meritz-credentials", response_model=schemas.UserProfileResponse)
def clear_meritz_credentials(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.meritz_client_id_encrypted = None
    current_user.meritz_api_key_encrypted = None
    db.commit()
    db.refresh(current_user)
    return _to_profile(current_user)
