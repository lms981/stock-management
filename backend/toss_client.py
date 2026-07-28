import os
import logging
from typing import Dict, Any, Optional
from http_utils import send_request  # 공통 요청 함수

logger = logging.getLogger(__name__)


# 1. 토큰 발급 및 관리를 전담하는 클래스
class TossTokenManager:
    def __init__(self):
        self.base_url = "https://openapi.tossinvest.com"
        self.client_id = os.getenv("TOSS_CLIENT_ID") or os.getenv("TOSS_CLIENNT_ID")
        self.client_secret = os.getenv("TOSS_API_KEY") or os.getenv("TOSS_CLIENT_SECRET")
        self.access_token: Optional[str] = None

    async def get_access_token(self) -> Optional[str]:
        if not self.client_id or not self.client_secret:
            logger.error(
                f"[TossAPI] 인증 키 누락! client_id={self.client_id}, "
                f"client_secret={'있음' if self.client_secret else '없음'}"
            )
            return None

        res = await send_request(
            method="POST",
            url=f"{self.base_url}/oauth2/token",
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret
            }
        )

        if res.get("status") == "ERROR":
            logger.error(f"[TossAPI] 토큰 발급 실패: {res}")
            return None

        token = res.get("access_token")
        if not token:
            logger.error(f"[TossAPI] 응답에 access_token이 없습니다. 전체 응답: {res}")
            return None

        self.access_token = token
        logger.info("[TossAPI] access_token 발급 성공!")
        return self.access_token

    async def ensure_token(self) -> Optional[str]:
        """토큰이 없으면 발급받고, 토큰 값을 반환"""
        if not self.access_token:
            await self.get_access_token()
        return self.access_token


# 토큰 매니저 싱글톤 인스턴스
token_manager = TossTokenManager()
BASE_URL = "https://openapi.tossinvest.com"


# 2. 독립된 개별 함수들

async def get_accounts() -> Dict[str, Any]:
    """토스 API를 통해 계좌 리스트를 조회합니다."""
    token = await token_manager.ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/accounts",
        headers={"Authorization": f"Bearer {token}"}
    )


async def get_holdings(account_seq: str, symbol: Optional[str] = None) -> Dict[str, Any]:
    """특정 계좌의 보유 종목 정보를 조회합니다."""
    token = await token_manager.ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": account_seq
    }
    params = {"symbol": symbol} if symbol else None

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/holdings",
        headers=headers,
        params=params
    )