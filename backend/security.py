# backend/security.py
import os
from typing import Any, Optional
import jwt
from cryptography.fernet import Fernet, InvalidToken

_ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")
_fernet: Optional[Fernet] = Fernet(_ENCRYPTION_KEY.encode()) if _ENCRYPTION_KEY else None


# ---- 대칭키 암호화 (토스 API 키 등 민감정보 저장용) ----

def encrypt_value(plain_text: str) -> str:
    if not _fernet:
        raise RuntimeError("ENCRYPTION_KEY가 설정되지 않았습니다. .env를 확인하세요.")
    return _fernet.encrypt(plain_text.encode()).decode()


def decrypt_value(cipher_text: str) -> Optional[str]:
    if not _fernet or not cipher_text:
        return None
    try:
        return _fernet.decrypt(cipher_text.encode()).decode()
    except InvalidToken:
        return None


# ---- Keycloak 액세스 토큰 검증 ----
# 로그인/토큰 발급은 Keycloak이 전담하고, 여기서는 Keycloak의 공개키(JWKS)로 서명만 검증한다.
KEYCLOAK_URL = os.getenv("KEYCLOAK_URL", "http://172.30.1.30:8180")
KEYCLOAK_REALM = os.getenv("KEYCLOAK_REALM", "portfolio-engine")
KEYCLOAK_CLIENT_ID = os.getenv("KEYCLOAK_CLIENT_ID", "portfolio-engine-frontend")
KEYCLOAK_ISSUER = f"{KEYCLOAK_URL}/realms/{KEYCLOAK_REALM}"

_jwk_client = jwt.PyJWKClient(f"{KEYCLOAK_ISSUER}/protocol/openid-connect/certs")


def decode_access_token(token: str) -> Optional[dict[str, Any]]:
    """Keycloak이 발급한 RS256 액세스 토큰을 검증하고 클레임을 반환한다 (유효하지 않으면 None)."""
    try:
        signing_key = _jwk_client.get_signing_key_from_jwt(token)
        # Keycloak 기본 액세스 토큰의 aud는 클라이언트 ID가 아니라 "account"라, 대신 azp(요청한 클라이언트)로 확인한다.
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=KEYCLOAK_ISSUER,
            options={"verify_aud": False},
            leeway=60,  # 백엔드와 Keycloak 서버 간 시계 오차 허용 (iat/exp 검증 시)
        )
        if claims.get("azp") != KEYCLOAK_CLIENT_ID:
            return None
        return claims
    except jwt.PyJWTError:
        return None
