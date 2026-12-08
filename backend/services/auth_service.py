# services/auth_service.py
from typing import Optional
from sqlalchemy.orm import Session
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

import models
import security
from database import get_db
from toss_client import TossTokenManager
from meritz_client import MeritzTokenManager

bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="인증이 필요합니다.")

    claims = security.decode_access_token(credentials.credentials)
    if claims is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="유효하지 않거나 만료된 토큰입니다.")

    sub = claims.get("sub")
    user = db.query(models.User).filter(models.User.keycloak_sub == sub).first()
    if not user:
        # Keycloak으로 처음 로그인한 사용자를 자동으로 생성한다 (JIT 프로비저닝).
        username = claims.get("preferred_username") or sub
        email = claims.get("email") or f"{username}@keycloak.local"
        user = models.User(keycloak_sub=sub, username=username, email=email)
        db.add(user)
        db.commit()
        db.refresh(user)

    # DB에는 저장하지 않는 요청 범위 속성 - Keycloak realm role 기반 관리자 여부.
    user.is_admin = "admin" in claims.get("realm_access", {}).get("roles", [])
    return user


def require_admin(current_user: models.User = Depends(get_current_user)) -> models.User:
    if not getattr(current_user, "is_admin", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="관리자만 접근할 수 있습니다.")
    return current_user


# 사용자별 TossTokenManager 캐시. 매 요청마다 새로 만들면 access_token 캐싱이 안 돼서
# 요청마다(그리고 팝업 열 때 여러 API를 동시에 부를 때 병렬로) OAuth 토큰을 매번 새로 발급받게 되고,
# 이게 첫 조회 실패 후 재시도하면 성공하는 것처럼 보이는 원인이었다 (레이스/일시적 지연).
_personal_manager_cache: dict[int, TossTokenManager] = {}


def get_user_toss_manager(user: models.User) -> TossTokenManager:
    """사용자가 등록한 개인 토스 API 키로 매니저를 만든다. access_token이 캐시된 매니저 인스턴스를 재사용한다."""
    client_id = security.decrypt_value(user.toss_client_id_encrypted) if user.toss_client_id_encrypted else None
    client_secret = security.decrypt_value(user.toss_api_key_encrypted) if user.toss_api_key_encrypted else None

    if not (client_id and client_secret):
        raise HTTPException(status_code=400, detail="토스 API가 연동되어 있지 않습니다. 설정에서 토스 API 키를 등록해주세요.")

    cached = _personal_manager_cache.get(user.id)
    if cached and cached.client_id == client_id and cached.client_secret == client_secret:
        return cached

    manager = TossTokenManager(client_id=client_id, client_secret=client_secret)
    _personal_manager_cache[user.id] = manager
    return manager


# 사용자별 MeritzTokenManager 캐시 - 토스와 동일한 이유로 캐싱 (별도 dict로 분리)
_personal_meritz_manager_cache: dict[int, MeritzTokenManager] = {}


def get_user_meritz_manager(user: models.User) -> MeritzTokenManager:
    """사용자가 등록한 개인 메리츠 API 키로 매니저를 만든다. access_token이 캐시된 매니저 인스턴스를 재사용한다."""
    client_id = security.decrypt_value(user.meritz_client_id_encrypted) if user.meritz_client_id_encrypted else None
    client_secret = security.decrypt_value(user.meritz_api_key_encrypted) if user.meritz_api_key_encrypted else None

    if not (client_id and client_secret):
        raise HTTPException(status_code=400, detail="메리츠 API가 연동되어 있지 않습니다. 설정에서 메리츠 API 키를 등록해주세요.")

    cached = _personal_meritz_manager_cache.get(user.id)
    if cached and cached.client_id == client_id and cached.client_secret == client_secret:
        return cached

    manager = MeritzTokenManager(client_id=client_id, client_secret=client_secret)
    _personal_meritz_manager_cache[user.id] = manager
    return manager
