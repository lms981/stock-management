import os
import asyncio
import logging
from datetime import datetime, timedelta
from typing import Dict, Any, Optional
from http_utils import send_request  # 공통 요청 함수

logger = logging.getLogger(__name__)

# 만료 시각 몇 초 전부터는 캐시된 토큰을 쓰지 않고 미리 재발급 (여유분)
TOKEN_EXPIRY_MARGIN_SECONDS = 60

# accountSeq 캐시 유효 시간 - 계좌 구성은 거의 바뀌지 않으므로 넉넉하게 잡는다
ACCOUNT_SEQ_CACHE_SECONDS = 300

# 종목 하나를 열기만 해도 캔들/호가/주문내역/조건부주문/매도가능수량 등이 한꺼번에 나가면서
# 토스 rate limit(429)에 걸리는 문제가 있어, 실제 토스로 나가는 동시 요청 수 자체를 제한한다.
# (초과분은 실패시키지 않고 큐에서 순서대로 대기했다가 나간다)
TOSS_CONCURRENCY_LIMIT = 3
_toss_semaphore = asyncio.Semaphore(TOSS_CONCURRENCY_LIMIT)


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
        # 동시에 여러 요청이 만료 임박 토큰을 보고 각자 재발급을 시도하면, 토스 정책상
        # 새 토큰 발급이 이전 토큰을 즉시 무효화해 서로의 토큰을 무효화시키는 레이스가 생긴다.
        # 락으로 재발급을 한 번에 하나만 실행하도록 직렬화한다.
        self._refresh_lock = asyncio.Lock()
        # 계좌 목록(accountSeq)은 거의 바뀌지 않는데, 계좌가 필요한 엔드포인트마다 각자
        # GET /accounts 를 호출해 종목 하나 열 때도 중복 호출이 여러 번 겹쳐 rate limit에
        # 걸리기 쉬웠다. 짧게 캐싱하고 조회도 락으로 직렬화해 동시 요청이 한 번만 호출하게 한다.
        self._account_seq: Optional[int] = None
        self._account_seq_fetched_at: Optional[datetime] = None
        self._account_seq_lock = asyncio.Lock()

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

    async def ensure_token(self, invalid_token: Optional[str] = None) -> Optional[str]:
        """토큰이 없거나 만료됐으면 새로 발급받고, 토큰 값을 반환.

        invalid_token: 호출자가 이 토큰으로 API를 호출했더니 invalid-token 에러를 받았다는 뜻.
        재발급은 락으로 직렬화하며, 락 획득 후 현재 캐시된 토큰이 invalid_token과 이미 달라졌다면
        (동시에 몰린 다른 요청이 이미 재발급을 끝낸 것) 재발급 없이 그 값을 그대로 재사용한다.
        force_refresh를 단순 bool로 두면 동시에 여러 요청이 각자 재발급을 강행해 서로의 새 토큰을
        연쇄적으로 무효화시키는 문제가 있어, "내가 무효라고 확인한 토큰"을 직접 비교하는 방식으로 바꿨다.
        """
        if invalid_token is None and self.access_token and not self._is_expired():
            return self.access_token

        async with self._refresh_lock:
            if invalid_token is not None:
                if self.access_token and self.access_token != invalid_token:
                    return self.access_token
            elif self.access_token and not self._is_expired():
                return self.access_token
            await self.get_access_token()
        return self.access_token


# 전역(.env 기반) 토큰 매니저 싱글톤 - 사용자별 키가 없을 때 fallback으로 사용
token_manager = TossTokenManager()
BASE_URL = "https://openapi.tossinvest.com"


def _manager(manager: Optional[TossTokenManager]) -> TossTokenManager:
    return manager or token_manager


def _is_invalid_token_error(result: Dict[str, Any]) -> bool:
    # client credentials 발급 정책상 같은 client_id로 새 토큰을 발급받으면 이전 토큰이 즉시 무효화될 수 있어서,
    # 만료 시각과 무관하게 API가 "invalid-token"을 반환하면 캐시된 토큰을 버리고 재발급 후 한 번 재시도한다.
    if result.get("status") != "ERROR":
        return False
    message = result.get("message") or ""
    return "invalid-token" in message


async def _authorized_request(
    manager: Optional[TossTokenManager],
    method: str,
    url: str,
    extra_headers: Optional[Dict[str, str]] = None,
    **kwargs: Any,
) -> Dict[str, Any]:
    """인증이 필요한 토스 API 요청 공통 처리. invalid-token 응답을 받으면 토큰을 재발급해 한 번 재시도한다.
    실제 HTTP 호출은 _toss_semaphore로 동시 개수를 제한해 rate limit(429)을 예방한다."""
    mgr = _manager(manager)
    token = await mgr.ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Toss API."}

    headers = {"Authorization": f"Bearer {token}", **(extra_headers or {})}
    async with _toss_semaphore:
        result = await send_request(method=method, url=url, headers=headers, **kwargs)

    if _is_invalid_token_error(result):
        token = await mgr.ensure_token(invalid_token=token)
        if not token:
            return result
        headers = {"Authorization": f"Bearer {token}", **(extra_headers or {})}
        async with _toss_semaphore:
            result = await send_request(method=method, url=url, headers=headers, **kwargs)

    return result


# 2. 독립된 개별 함수들
# 모든 함수는 manager를 생략하면 전역(.env) 자격증명을 쓰고,
# 특정 사용자의 TossTokenManager를 넘기면 그 사용자의 토스 계정으로 동작합니다.

async def get_accounts(manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """토스 API를 통해 계좌 리스트를 조회합니다."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/api/v1/accounts")


async def get_holdings(account_seq: str, symbol: Optional[str] = None, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """특정 계좌의 보유 종목 정보를 조회합니다."""
    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/holdings",
        extra_headers={"X-Tossinvest-Account": account_seq},
        params={"symbol": symbol} if symbol else None,
    )


async def get_buying_power(account_seq: int, currency: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """계좌의 실제 현금 기반 매수 가능 금액(예수금)을 조회합니다."""
    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/buying-power",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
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
    params: Dict[str, Any] = {
        "symbol": symbol,
        "interval": interval,
        "count": min(max(count, 1), 200),
        "adjusted": adjusted,
    }
    if before:
        params["before"] = before

    return await _authorized_request(manager, "GET", f"{BASE_URL}/api/v1/candles", params=params)


async def get_stocks(symbols: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """종목 기본 정보(이름/시장/통화/상장상태 등)를 조회합니다. symbols는 콤마로 구분, 최대 200건."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/api/v1/stocks", params={"symbols": symbols})


async def get_prices(symbols: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """종목의 현재가를 조회합니다. symbols는 콤마로 구분, 최대 200건."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/api/v1/prices", params={"symbols": symbols})


async def get_rankings(
    type: str,
    market_country: str,
    duration: str = "realtime",
    exclude_investment_caution: bool = False,
    count: int = 50,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """거래대금/거래량/급등락 등 주식 랭킹을 조회합니다 (자유 텍스트 종목 검색은 토스 API에 없음 - 랭킹/정확한 심볼 조회만 지원)."""
    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/rankings",
        params={
            "type": type,
            "marketCountry": market_country,
            "duration": duration,
            "excludeInvestmentCaution": exclude_investment_caution,
            "count": min(max(count, 1), 100),
        },
    )


async def get_sellable_quantity(account_seq: int, symbol: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """특정 종목의 매도 가능 수량을 조회합니다."""
    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/sellable-quantity",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        params={"symbol": symbol},
    )


async def get_transactions(
    account_seq: int,
    transaction_types: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    cursor: Optional[str] = None,
    limit: int = 100,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """계좌 거래내역 조회 (매매·입출금·환전·배당·이자·수수료·증권 입출고).
    transaction_types는 콤마로 구분(예: "DIVIDEND"), 미지정 시 전체 유형. from/to는 YYYY-MM-DD(결제일 기준)."""
    params: Dict[str, Any] = {"limit": limit}
    if transaction_types:
        params["transactionTypes"] = transaction_types
    if from_date:
        params["from"] = from_date
    if to_date:
        params["to"] = to_date
    if cursor:
        params["cursor"] = cursor
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/api/v1/transactions",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        params=params,
    )


async def get_orderbook(symbol: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """종목의 매수/매도 호가 및 잔량을 조회합니다. 계좌 정보 없이 조회 가능."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/api/v1/orderbook", params={"symbol": symbol})


async def get_us_market_calendar(date: Optional[str] = None, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """미국 시장의 dayMarket/preMarket/regularMarket/afterMarket 운영시간(KST)을 조회합니다.
    휴장일이면 4개 세션이 모두 null. date 미지정 시 오늘(미국 현지 기준) 기준으로 전일/당일/익일 정보를 반환합니다."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/api/v1/market-calendar/US",
        params={"date": date} if date else None,
    )


async def get_primary_account_seq(manager: Optional[TossTokenManager] = None) -> Optional[int]:
    """계좌가 여러 개일 수 있으나, 이 앱은 단일 계좌 기준으로 동작하므로 첫 번째 계좌를 사용합니다.

    계좌 목록이 필요한 엔드포인트마다 매번 GET /accounts 를 새로 호출하면 종목 하나만 열어도
    동시 요청이 여러 번 겹쳐 rate limit에 걸리기 쉬우므로 짧게 캐싱한다. 캐시가 없을 때 동시에
    여러 요청이 몰리는 경우도 락으로 직렬화해 실제 API 호출은 한 번만 나가게 한다.
    """
    mgr = _manager(manager)
    now = datetime.utcnow()

    def _cached() -> Optional[int]:
        if mgr._account_seq is None or mgr._account_seq_fetched_at is None:
            return None
        if now - mgr._account_seq_fetched_at >= timedelta(seconds=ACCOUNT_SEQ_CACHE_SECONDS):
            return None
        return mgr._account_seq

    cached = _cached()
    if cached is not None:
        return cached

    async with mgr._account_seq_lock:
        cached = _cached()
        if cached is not None:
            return cached

        # 배포 직후 콜드스타트 등으로 첫 호출만 일시적으로 실패하는 경우가 있어(토큰 캐시가
        # 비어있는 상태에서의 네트워크 지연 등), 자동매수 스케줄러처럼 재시도 없이 바로 실패
        # 처리되는 호출부를 위해 여기서 짧게 한 번 재시도한다.
        accounts_data = await get_accounts(manager=manager)
        if accounts_data.get("status") == "ERROR":
            await asyncio.sleep(1)
            accounts_data = await get_accounts(manager=manager)
        if accounts_data.get("status") == "ERROR":
            return None
        accounts = accounts_data.get("result", [])
        if not accounts:
            return None

        account_seq = accounts[0].get("accountSeq")
        mgr._account_seq = account_seq
        mgr._account_seq_fetched_at = now
        return account_seq


async def create_order(account_seq: int, order_payload: Dict[str, Any], manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """매수/매도 주문을 생성합니다.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다. 반드시 사용자가 직접 검증 후 사용하세요.
    order_payload 예시 (수량 기반, 국내 지정가 매수):
        {"symbol": "005930", "side": "BUY", "orderType": "LIMIT", "quantity": "10", "price": "70000"}
    order_payload 예시 (해외 소수점 시장가 매수, 금액 기반):
        {"symbol": "AAPL", "side": "BUY", "orderType": "MARKET", "orderAmount": "100.5"}
    """
    return await _authorized_request(
        manager,
        "POST",
        f"{BASE_URL}/api/v1/orders",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        json_body=order_payload,
    )


async def cancel_order(account_seq: int, order_id: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """주문을 취소합니다."""
    return await _authorized_request(
        manager,
        "POST",
        f"{BASE_URL}/api/v1/orders/{order_id}/cancel",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        json_body={},  # 바디 없이 POST하면 Content-Type이 안 붙어 토스 API가 415로 거부한다
    )


async def get_order(account_seq: int, order_id: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """주문 상세(체결 여부/상태)를 조회합니다."""
    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/orders/{order_id}",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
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
    params: Dict[str, Any] = {"status": status, "limit": min(max(limit, 1), 100)}
    if symbol:
        params["symbol"] = symbol
    if cursor:
        params["cursor"] = cursor

    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/orders",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        params=params,
    )


async def create_conditional_order(account_seq: int, order_payload: Dict[str, Any], manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """조건주문(SINGLE)을 생성합니다. 감시가(triggerPrice)에 도달하면 자동으로 매수/매도 주문이 생성됩니다.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다.
    order_payload 예시:
        {"symbol": "005930", "type": "SINGLE", "quantity": "100", "orderType": "LIMIT",
         "expireDate": "2026-09-10", "first": {"orderSide": "SELL", "triggerPrice": "295", "orderPrice": "295"}}
    """
    return await _authorized_request(
        manager,
        "POST",
        f"{BASE_URL}/api/v1/conditional-orders",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        json_body=order_payload,
    )


async def list_conditional_orders(
    account_seq: int,
    status: str,
    symbol: Optional[str] = None,
    cursor: Optional[str] = None,
    limit: int = 20,
    manager: Optional[TossTokenManager] = None,
) -> Dict[str, Any]:
    """조건주문 목록을 조회합니다. status: "OPEN"(감시/대기 중) 또는 "CLOSED"(완료/만료) - 토스 API 필수 파라미터."""
    params: Dict[str, Any] = {"status": status, "limit": min(max(limit, 1), 100)}
    if symbol:
        params["symbol"] = symbol
    if cursor:
        params["cursor"] = cursor

    return await _authorized_request(
        manager,
        "GET",
        f"{BASE_URL}/api/v1/conditional-orders",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
        params=params,
    )


async def cancel_conditional_order(account_seq: int, conditional_order_id: str, manager: Optional[TossTokenManager] = None) -> Dict[str, Any]:
    """조건주문을 취소합니다."""
    return await _authorized_request(
        manager,
        "DELETE",
        f"{BASE_URL}/api/v1/conditional-orders/{conditional_order_id}",
        extra_headers={"X-Tossinvest-Account": str(account_seq)},
    )
