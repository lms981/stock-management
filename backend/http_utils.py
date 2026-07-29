import httpx
import logging
from typing import Dict, Any, Optional

logger = logging.getLogger(__name__)

async def send_request(
    method: str,
    url: str,
    headers: Optional[Dict[str, str]] = None,
    params: Optional[Dict[str, Any]] = None,
    data: Optional[Dict[str, Any]] = None,
    json_body: Optional[Dict[str, Any]] = None,
    timeout: float = 5.0
) -> Dict[str, Any]:
    """공통 HTTP 요청 처리 함수 (httpx 안전 처리 포함)

    data: application/x-www-form-urlencoded 로 전송 (예: OAuth 토큰 발급)
    json_body: application/json 으로 전송 (예: 대부분의 REST API 바디)
    """
    async with httpx.AsyncClient() as client:
        try:
            response = await client.request(
                method=method,
                url=url,
                headers=headers,
                params=params,
                data=data,
                json=json_body,
                timeout=timeout
            )
            response.raise_for_status()
            # 204 No Content 등 바디가 없는 성공 응답은 .json() 파싱이 실패하므로 별도 처리
            if response.status_code == 204 or not response.content:
                return {"status": "SUCCESS"}
            return response.json()

        except httpx.HTTPStatusError as e:
            # 4xx, 5xx 등 응답 코드가 에러인 경우 (e.response 가 존재함)
            logger.error(f"HTTP Status Error ({e.response.status_code}): {e.response.text}")
            return {
                "status": "ERROR",
                "code": e.response.status_code,
                "message": e.response.text
            }
        except httpx.RequestError as e:
            # ConnectError, Timeout 등 네트워크/DNS 연결 자체 실패 (e.response 가 없음!)
            logger.error(f"Network Request Error: {e}")
            return {
                "status": "ERROR",
                "code": "NETWORK_ERROR",
                "message": "API 서버에 연결할 수 없습니다."
            }
        except Exception as e:
            logger.error(f"Unexpected Error: {e}")
            return {
                "status": "ERROR",
                "code": "UNKNOWN_ERROR",
                "message": str(e)
            }