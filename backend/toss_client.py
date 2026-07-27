import httpx
import os
from typing import Dict, Any

class TossAPIClient:
    def __init__(self):
        # 환경 변수에서 URL 로드 또는 기본값 설정
        self.base_url = os.getenv("TOSS_API_BASE_URL", "https://api.toss.im/v1")
        # 실제 환경에서는 secret manager나 안전한 방법으로 관리해야 함
        self.api_key = os.getenv("TOSS_API_KEY") 

    async def get_account_info(self) -> Dict[str, Any]:
        """
        토스 API를 통해 실시간 계좌 정보를 조회합니다.
        """
        if not self.api_key:
            # API 키가 없는 경우 테스트용 데이터 반환
            return {
                "status": "TEST_MODE",
                "syncedAt": "2026-07-28T05:00:00Z",
                "accountNumber": "123-***-5678",
                "cashBalanceKrw": 5000000,
                "cashBalanceUsd": 1200.50
            }

        async with httpx.AsyncClient() as client:
            try:
                response = await client.get(
                    f"{self.base_url}/account", 
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    timeout=5.0
                )
                response.raise_for_status()
                return response.json()
            except httpx.HTTPError as e:
                # 에러 핸들링 (로그 기록 등)
                print(f"Error fetching Toss account info: {e}")
                return {"status": "ERROR", "message": str(e)}

# 싱글톤 인스턴스
toss_client = TossAPIClient()
