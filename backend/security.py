# backend/security.py
import os
import datetime
from typing import Optional
import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken

JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_MINUTES = 60 * 24 * 7  # 7일

_ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")
_fernet: Optional[Fernet] = Fernet(_ENCRYPTION_KEY.encode()) if _ENCRYPTION_KEY else None


# ---- 비밀번호 해싱 ----

def hash_password(plain_password: str) -> str:
    return bcrypt.hashpw(plain_password.encode(), bcrypt.gensalt()).decode()


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode(), hashed_password.encode())
    except ValueError:
        return False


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


# ---- JWT 발급/검증 ----
# ⚠️ Mock 구현: 현재는 로컬 비밀키로 직접 서명/검증합니다.
# 나중에 Keycloak을 연동하면 create_access_token()은 더 이상 쓰지 않고,
# decode_access_token()만 Keycloak의 공개키(JWKS)로 검증하도록 교체하면 됩니다.
# 토큰 payload 형태(sub=user_id)는 그대로 유지되도록 설계했습니다.

def create_access_token(user_id: int) -> str:
    if not JWT_SECRET_KEY:
        raise RuntimeError("JWT_SECRET_KEY가 설정되지 않았습니다. .env를 확인하세요.")
    now = datetime.datetime.utcnow()
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + datetime.timedelta(minutes=JWT_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> Optional[int]:
    if not JWT_SECRET_KEY:
        return None
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        return int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
