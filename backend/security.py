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
# KEYCLOAK_URL은 콤마로 여러 개 등록 가능 (예: LAN IP + Tailscale IP) - 브라우저가 어느 주소로
# Keycloak에 로그인했든(그 주소가 토큰의 issuer가 됨) 등록된 주소 중 하나면 정상 토큰으로 인정한다.
# JWKS(공개키) 조회 자체는 항상 첫 번째 주소로 하는데, 이건 백엔드 컨테이너 -> Keycloak 서버 간
# 통신이라 브라우저가 어디서 접속했는지와 무관하게 항상 같은(가장 안정적으로 닿는) 주소면 됨.
# 환경(로컬/사내망/배포)마다 주소가 다르므로 기본값을 두지 않고 .env(KEYCLOAK_URL)에서 반드시 읽는다.
if not os.getenv("KEYCLOAK_URL"):
    raise RuntimeError("KEYCLOAK_URL이 설정되지 않았습니다. backend/.env를 확인하세요.")
KEYCLOAK_URLS = [u.strip() for u in os.getenv("KEYCLOAK_URL", "").split(",") if u.strip()]
KEYCLOAK_REALM = os.getenv("KEYCLOAK_REALM", "portfolio-engine")
KEYCLOAK_CLIENT_ID = os.getenv("KEYCLOAK_CLIENT_ID", "portfolio-engine-frontend")
KEYCLOAK_ISSUERS = {f"{url}/realms/{KEYCLOAK_REALM}" for url in KEYCLOAK_URLS}

_jwk_client = jwt.PyJWKClient(f"{KEYCLOAK_URLS[0]}/realms/{KEYCLOAK_REALM}/protocol/openid-connect/certs")


def decode_access_token(token: str) -> Optional[dict[str, Any]]:
    """Keycloak이 발급한 RS256 액세스 토큰을 검증하고 클레임을 반환한다 (유효하지 않으면 None)."""
    try:
        signing_key = _jwk_client.get_signing_key_from_jwt(token)
        # Keycloak 기본 액세스 토큰의 aud는 클라이언트 ID가 아니라 "account"라, 대신 azp(요청한 클라이언트)로 확인한다.
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            options={"verify_aud": False, "verify_iss": False},
            leeway=60,  # 백엔드와 Keycloak 서버 간 시계 오차 허용 (iat/exp 검증 시)
        )
        if claims.get("iss") not in KEYCLOAK_ISSUERS:
            return None
        if claims.get("azp") != KEYCLOAK_CLIENT_ID:
            return None
        return claims
    except jwt.PyJWTError:
        return None
