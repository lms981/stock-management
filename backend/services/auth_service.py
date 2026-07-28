# services/auth_service.py
import os
from typing import Optional
from sqlalchemy.orm import Session
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

import models
import security
from database import get_db
from toss_client import TossTokenManager, token_manager as _global_toss_manager

MOCK_USERNAME = os.getenv("MOCK_LOGIN_USERNAME", "admin")
MOCK_PASSWORD = os.getenv("MOCK_LOGIN_PASSWORD")

# 기존에 자산/현금 데이터가 이미 쌓여있는 단일 사용자(id=1)를 로그인 계정으로 승격시킨다.
# 진짜 멀티유저 가입 플로우는 없음 - mock 로그인 전용. Keycloak 연동 시 이 파일의 인증 로직만 교체될 예정.
DEFAULT_USER_ID = 1

bearer_scheme = HTTPBearer(auto_error=False)


def ensure_mock_user(db: Session) -> models.User:
    """Mock 로그인은 .env의 MOCK_LOGIN_USERNAME/PASSWORD가 유일한 출처이므로,
    기존 값(예: 예전에 다른 이름으로 만들어졌던 계정)과 상관없이 항상 이 값으로 맞춘다."""
    user = db.query(models.User).filter(models.User.id == DEFAULT_USER_ID).first()
    if not user:
        user = models.User(id=DEFAULT_USER_ID, email="user@local", username=MOCK_USERNAME)
        db.add(user)

    dirty = False
    if MOCK_USERNAME and user.username != MOCK_USERNAME:
        user.username = MOCK_USERNAME
        dirty = True
    if MOCK_PASSWORD and not (user.password_hash and security.verify_password(MOCK_PASSWORD, user.password_hash)):
        user.password_hash = security.hash_password(MOCK_PASSWORD)
        dirty = True

    if dirty or user.id is None:
        db.commit()
        db.refresh(user)

    return user


def authenticate(db: Session, username: str, password: str) -> Optional[models.User]:
    ensure_mock_user(db)
    user = db.query(models.User).filter(models.User.username == username).first()
    if not user or not user.password_hash:
        return None
    if not security.verify_password(password, user.password_hash):
        return None
    return user


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="인증이 필요합니다.")

    user_id = security.decode_access_token(credentials.credentials)
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="유효하지 않거나 만료된 토큰입니다.")

    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="사용자를 찾을 수 없습니다.")

    return user


# 사용자별 TossTokenManager 캐시. 매 요청마다 새로 만들면 access_token 캐싱이 안 돼서
# 요청마다(그리고 팝업 열 때 여러 API를 동시에 부를 때 병렬로) OAuth 토큰을 매번 새로 발급받게 되고,
# 이게 첫 조회 실패 후 재시도하면 성공하는 것처럼 보이는 원인이었다 (레이스/일시적 지연).
_personal_manager_cache: dict[int, TossTokenManager] = {}


def get_user_toss_manager(user: models.User) -> TossTokenManager:
    """사용자가 개인 토스 API 키를 등록했으면 그걸로, 아니면 .env의 전역 키로 매니저를 만든다.
    두 경우 모두 access_token이 캐시된 매니저 인스턴스를 재사용한다."""
    client_id = security.decrypt_value(user.toss_client_id_encrypted) if user.toss_client_id_encrypted else None
    client_secret = security.decrypt_value(user.toss_api_key_encrypted) if user.toss_api_key_encrypted else None

    if not (client_id and client_secret):
        return _global_toss_manager  # .env 전역 키 - 이미 캐시된 싱글톤 재사용

    cached = _personal_manager_cache.get(user.id)
    if cached and cached.client_id == client_id and cached.client_secret == client_secret:
        return cached

    manager = TossTokenManager(client_id=client_id, client_secret=client_secret)
    _personal_manager_cache[user.id] = manager
    return manager
