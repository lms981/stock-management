import httpx
import os
import logging
from typing import Dict, Any, Optional

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class TossAPIClient:
    def __init__(self):
        # 공식 토스 투자 API 베이스 URL
        self.base_url = "https://openapi.tossinvest.com"
        # .env 파일에 typo가 있어 두 가지 모두 체크
        self.client_id = os.getenv("TOSS_CLIENNT_ID") or os.getenv("TOSS_CLIENT_ID")
        self.client_secret = os.getenv("TOSS_API_KEY") 
        self.access_token: Optional[str] = None
        
        logger.info(f"TossAPIClient initialized with base_url: {self.base_url}, client_id: {self.client_id}, secret present: {bool(self.client_secret)}")

    async def get_access_token(self) -> Optional[str]:
        """
        토스 API 토큰을 발급받습니다.
        """
        if not self.client_id or not self.client_secret:
            logger.error(f"Client ID or Secret is missing. Client ID: {self.client_id}, Secret: {'present' if self.client_secret else 'missing'}")
            return None

        async with httpx.AsyncClient() as client:
            try:
                # 공식 토큰 엔드포인트
                response = await client.post(
                    f"{self.base_url}/oauth2/token",
                    data={
                        "grant_type": "client_credentials",
                        "client_id": self.client_id,
                        "client_secret": self.client_secret
                    },
                    timeout=5.0
                )
                response.raise_for_status()
                token_data = response.json()
                self.access_token = token_data.get("access_token")
                logger.info("Successfully acquired access token.")
                return self.access_token
            except httpx.HTTPError as e:
                logger.error(f"Error fetching Toss access token: {e}")
                if e.response is not None:
                    logger.error(f"Response status: {e.response.status_code}")
                    logger.error(f"Response body: {e.response.text}")
                return None
            except Exception as e:
                logger.error(f"Unexpected error fetching Toss access token: {e}")
                return None

    async def get_accounts(self) -> Dict[str, Any]:
        """
        토스 API를 통해 계좌 리스트를 조회합니다.
        """
        if not self.access_token:
            await self.get_access_token()
            
        if not self.access_token:
            return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

        async with httpx.AsyncClient() as client:
            try:
                logger.info("Fetching Toss accounts...")
                # 공식 API v1 계좌 목록 엔드포인트
                response = await client.get(
                    f"{self.base_url}/api/v1/accounts", 
                    headers={"Authorization": f"Bearer {self.access_token}"},
                    timeout=5.0
                )
                response.raise_for_status()
                logger.info("Successfully fetched Toss accounts.")
                return response.json()
            except httpx.HTTPError as e:
                logger.error(f"Error fetching Toss accounts: {e}")
                if e.response is not None:
                    logger.error(f"Response status: {e.response.status_code}")
                    logger.error(f"Response body: {e.response.text}")
                return {"status": "ERROR", "message": str(e)}
            except Exception as e:
                logger.error(f"Unexpected error fetching Toss accounts: {e}")
                return {"status": "ERROR", "message": str(e)}

    async def get_holdings(self, account_seq: str, symbol: Optional[str] = None) -> Dict[str, Any]:
        """
        특정 계좌의 보유 종목 정보를 조회합니다. (symbol 옵션)
        """
        if not self.access_token:
            await self.get_access_token()

        url = f"{self.base_url}/api/v1/holdings"
        params = {}
        if symbol:
            params["symbol"] = symbol

        async with httpx.AsyncClient() as client:
            try:
                logger.info(f"Fetching holdings for {'symbol ' + symbol if symbol else 'all symbols'} on account {account_seq}...")
                response = await client.get(
                    url,
                    params=params,
                    headers={
                        "Authorization": f"Bearer {self.access_token}",
                        "X-Tossinvest-Account": account_seq
                    },
                    timeout=5.0
                )
                
                response.raise_for_status()
                return response.json()
            except httpx.HTTPError as e:
                logger.error(f"Error fetching holdings: {e}")
                if e.response is not None:
                    logger.error(f"Response status: {e.response.status_code}")
                    logger.error(f"Response body: {e.response.text}")
                return {"status": "ERROR", "message": str(e)}
            except Exception as e:
                logger.error(f"Unexpected error fetching holdings: {e}")
                return {"status": "ERROR", "message": str(e)}

# 싱글톤 인스턴스
toss_client = TossAPIClient()
