import os
import logging
from datetime import datetime, timedelta
from typing import Dict, Any, Optional
from http_utils import send_request  # 공통 요청 함수

logger = logging.getLogger(__name__)

# 만료 시각 몇 초 전부터는 캐시된 토큰을 쓰지 않고 미리 재발급 (여유분)
TOKEN_EXPIRY_MARGIN_SECONDS = 60


# 1. 토큰 발급 및 관리를 전담하는 클래스
# client_id/client_secret을 직접 넘기면 그 값을 쓰고, 안 넘기면 .env의 전역 값을 사용합니다.
# (사용자별 암호화 저장된 토스 키가 있으면 그걸로 매니저를 만들어 함수에 전달 - services/auth_service.py 참고)
class TossTokenManager:
    def __init__(self, client_id: Optional[str] = None, client_secret: Optional[str] = None):
        self.base_url = "https://openapi.tossinvest.com"
        self.client_id = client_id or os.getenv("TOSS_CLIENT_ID") or os.getenv("TOSS_CLIENNT_ID")
        self.client_secret = client_secret or os.getenv("TOSS_API_KEY") or os.getenv("TOSS_CLIENT_SECRET")
        self.access_token: Optional[str] = None
        self.expires_at: Optional[datetime] = None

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
        expires_in = res.get("expires_in") or 3600
        self.expires_at = datetime.utcnow() + timedelta(seconds=expires_in - TOKEN_EXPIRY_MARGIN_SECONDS)
        logger.info("[TossAPI] access_token 발급 성공!")
        return self.access_token

    def _is_expired(self) -> bool:
        return self.expires_at is None or datetime.utcnow() >= self.expires_at

    async def ensure_token(self) -> Optional[str]:
        """토큰이 없거나 만료됐으면 새로 발급받고, 토큰 값을 반환"""
        if not self.access_token or self._is_expired():
            await self.get_access_token()
        return self.access_token


# 전역(.env 기반) 토큰 매니저 싱글톤 - 사용자별 키가 없을 때 fallback으로 사용
token_manager = TossTokenManager()
BASE_URL = "https://openapi.tossinvest.com"


def _manager(manager: Optional[TossTokenManager]) -> TossTokenManager:
    return manager or token_manager


# 2. 독립된 개별 함수들
# 모든 함수는 manager를 생략하면 전역(.env) 자격증명을 쓰고,
# 특정 사용자의 TossTokenManager를 넘기면 그 사용자의 토스 계정으로 동작합니다.

async def get_accounts(manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """토스 API를 통해 계좌 리스트를 조회합니다."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/accounts",
        headers={"Authorization": f"Bearer {token}"}
    )


async def get_holdings(account_seq: str, symbol: Optional[str] = None, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """특정 계좌의 보유 종목 정보를 조회합니다."""
    token = await _manager(manager).ensure_token()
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


async def get_buying_power(account_seq: int, currency: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """계좌의 실제 현금 기반 매수 가능 금액(예수금)을 조회합니다."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": str(account_seq),
    }

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/buying-power",
        headers=headers,
        params={"currency": currency},
    )


async def get_candles(
    symbol: str,
    interval: str = "1d",
    count: int = 100,
    before: Optional[str] = None,
    adjusted: bool = True,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """종목의 캔들(OHLC) 차트 데이터를 조회합니다. 계좌 정보 없이 조회 가능."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    params: Dict[str, Any] = {
        "symbol": symbol,
        "interval": interval,
        "count": min(max(count, 1), 200),
        "adjusted": adjusted,
    }
    if before:
        params["before"] = before

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/candles",
        headers={"Authorization": f"Bearer {token}"},
        params=params
    )


async def get_stocks(symbols: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """종목 기본 정보(이름/시장/통화/상장상태 등)를 조회합니다. symbols는 콤마로 구분, 최대 200건."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/stocks",
        headers={"Authorization": f"Bearer {token}"},
        params={"symbols": symbols},
    )


async def get_prices(symbols: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """종목의 현재가를 조회합니다. symbols는 콤마로 구분, 최대 200건."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/prices",
        headers={"Authorization": f"Bearer {token}"},
        params={"symbols": symbols},
    )


async def get_rankings(
    type: str,
    market_country: str,
    duration: str = "realtime",
    exclude_investment_caution: bool = False,
    count: int = 50,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """거래대금/거래량/급등락 등 주식 랭킹을 조회합니다 (자유 텍스트 종목 검색은 토스 API에 없음 - 랭킹/정확한 심볼 조회만 지원)."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/rankings",
        headers={"Authorization": f"Bearer {token}"},
        params={
            "type": type,
            "marketCountry": market_country,
            "duration": duration,
            "excludeInvestmentCaution": exclude_investment_caution,
            "count": min(max(count, 1), 100),
        },
    )


async def get_primary_account_seq(manager: Optional[TossTokenManager] = None) -> Optional[int]:
    """계좌가 여러 개일 수 있으나, 이 앱은 단일 계좌 기준으로 동작하므로 첫 번째 계좌를 사용합니다."""
    accounts_data = await get_accounts(manager=manager)
    if accounts_data.get("status") == "ERROR":
        return None
    accounts = accounts_data.get("result", [])
    if not accounts:
        return None
    return accounts[0].get("accountSeq")


async def create_order(account_seq: int, order_payload: Dict[str, Any], manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """매수/매도 주문을 생성합니다.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다. 반드시 사용자가 직접 검증 후 사용하세요.
    order_payload 예시 (수량 기반, 국내 지정가 매수):
        {"symbol": "005930", "side": "BUY", "orderType": "LIMIT", "quantity": "10", "price": "70000"}
    order_payload 예시 (해외 소수점 시장가 매수, 금액 기반):
        {"symbol": "AAPL", "side": "BUY", "orderType": "MARKET", "orderAmount": "100.5"}
    """
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": str(account_seq),
    }

    return await send_request(
        method="POST",
        url=f"{BASE_URL}/api/v1/orders",
        headers=headers,
        json_body=order_payload,
    )


async def cancel_order(account_seq: int, order_id: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """주문을 취소합니다."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": str(account_seq),
    }

    return await send_request(
        method="POST",
        url=f"{BASE_URL}/api/v1/orders/{order_id}/cancel",
        headers=headers,
    )


async def get_order(account_seq: int, order_id: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """주문 상세(체결 여부/상태)를 조회합니다."""
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": str(account_seq),
    }

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/orders/{order_id}",
        headers=headers,
    )


async def list_orders(
    account_seq: int,
    status: str,
    symbol: Optional[str] = None,
    limit: int = 20,
    cursor: Optional[str] = None,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """주문 내역을 조회합니다.

    status: "OPEN"(체결 대기 중) 또는 "CLOSED"(체결/취소/거부 완료) - Toss API 필수 파라미터.
    """
    token = await _manager(manager).ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tossinvest-Account": str(account_seq),
    }
    params: Dict[str, Any] = {"status": status, "limit": min(max(limit, 1), 100)}
    if symbol:
        params["symbol"] = symbol
    if cursor:
        params["cursor"] = cursor

    return await send_request(
        method="GET",
        url=f"{BASE_URL}/api/v1/orders",
        headers=headers,
        params=params,
    )
