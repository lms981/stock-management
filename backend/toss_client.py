import os
import logging
from typing import Dict, Any, Optional
from http_utils import send_request  # 작성하신 공통 요청 함수

logger = logging.getLogger(__name__)

class TossAPIClient:
    def __init__(self):
        self.base_url = "https://openapi.tossinvest.com"
        # .env 파일에 작성된 정확한 키 이름으로 불러오기
        self.client_id = os.getenv("TOSS_CLIENT_ID") or os.getenv("TOSS_CLIENNT_ID")
        self.client_secret = os.getenv("TOSS_API_KEY") or os.getenv("TOSS_CLIENT_SECRET")
        self.access_token: Optional[str] = None

    async def get_access_token(self) -> Optional[str]:
        # 1. 키 값이 없는 경우 즉시 로그 출력
        if not self.client_id or not self.client_secret:
            logger.error(
                f"[TossAPI] 인증 키 누락! client_id={self.client_id}, "
                f"client_secret={'있음' if self.client_secret else '없음'}"
            )
            return None

        # 2. 토큰 요청
        res = await send_request(
            method="POST",
            url=f"{self.base_url}/oauth2/token",
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret
            }
        )

        # 3. 응답 에러 확인
        if res.get("status") == "ERROR":
            logger.error(f"[TossAPI] 토큰 발급 실패: {res}")
            return None

        # 4. access_token 추출
        token = res.get("access_token")
        if not token:
            logger.error(f"[TossAPI] 응답에 access_token이 없습니다. 전체 응답: {res}")
            return None

        self.access_token = token
        logger.info("[TossAPI] access_token 발급 성공!")
        return self.access_token

    async def _ensure_token(self) -> bool:
        """토큰 존재 여부를 확인하고 없으면 발급받는 헬퍼 함수"""
        if not self.access_token:
            await self.get_access_token()
        return bool(self.access_token)


    async def get_accounts(self) -> Dict[str, Any]:
        if not await self._ensure_token():
            return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

        return await send_request(
            method="GET",
            url=f"{self.base_url}/api/v1/accounts",
            headers={"Authorization": f"Bearer {self.access_token}"}
        )


    async def get_holdings(self, account_seq: str, symbol: Optional[str] = None) -> Dict[str, Any]:
        if not await self._ensure_token():
            return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

        headers = {
            "Authorization": f"Bearer {self.access_token}",
            "X-Tossinvest-Account": account_seq
        }
        params = {"symbol": symbol} if symbol else None

        return await send_request(
            method="GET",
            url=f"{self.base_url}/api/v1/holdings",
            headers=headers,
            params=params
        )





toss_client = TossAPIClient()
