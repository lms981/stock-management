import os
import json
import asyncio
import logging
from datetime import datetime, timedelta
from typing import Dict, Any, Optional
from http_utils import send_request  # 공통 요청 함수

logger = logging.getLogger(__name__)

TOKEN_EXPIRY_MARGIN_SECONDS = 60

# 메리츠 API는 거의 모든 호출에 발신 단말의 MAC 주소를 요구한다 (12자리 대문자 16진수, 없으면
# IGW50024로 거부됨). 사용자별 값이 아니라 "이 백엔드 서버"의 물리 네트워크 인터페이스 MAC 주소이므로
# 사용자 자격증명과 달리 전역 설정으로 둔다.
_raw_mac = os.getenv("MERITZ_MAC_ADDRESS")
MERITZ_MAC_ADDRESS = _raw_mac.upper() if _raw_mac else None

MERITZ_CONCURRENCY_LIMIT = 3
_meritz_semaphore = asyncio.Semaphore(MERITZ_CONCURRENCY_LIMIT)

# 메리츠는 API 계열마다 성공 rsp_cd가 다르다 (공통 규격 문서 기준).
# 0000=시세, 0001=주문접수, 5620=예약주문접수, 5762=다음페이지있음(계좌),
# 5766=조회완료(계좌·주문), 5820/5822=조회자료없음(계좌/입출금) - 전부 "성공"으로 취급해야 한다.
OK_CODES = {"0000", "0001", "5620", "5762", "5766", "5820", "5822"}


# 1. 토큰 발급 및 관리를 전담하는 클래스 (토스의 TossTokenManager와 동일한 패턴)
class MeritzTokenManager:
    def __init__(self, client_id: Optional[str] = None, client_secret: Optional[str] = None):
        self.base_url = os.getenv("MERITZ_BASE_URL", "https://openapi.imeritz.com:9443")
        self.client_id = client_id or os.getenv("MERITZ_CLIENT_ID")
        self.client_secret = client_secret or os.getenv("MERITZ_API_KEY")
        self.access_token: Optional[str] = None
        self.expires_at: Optional[datetime] = None
        self._refresh_lock = asyncio.Lock()

    async def get_access_token(self) -> Optional[str]:
        if not self.client_id or not self.client_secret:
            logger.error(
                f"[MeritzAPI] 인증 키 누락! client_id={self.client_id}, "
                f"client_secret={'있음' if self.client_secret else '없음'}"
            )
            return None

        res = await send_request(
            method="POST",
            url=f"{self.base_url}/oauth2/token",
            headers={"content-type": "application/x-www-form-urlencoded"},
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "scope": "login",
            },
        )

        if res.get("status") == "ERROR":
            logger.error(f"[MeritzAPI] 토큰 발급 실패: {res}")
            return None

        token = res.get("access_token")
        if not token:
            logger.error(f"[MeritzAPI] 응답에 access_token이 없습니다. 전체 응답: {res}")
            return None

        self.access_token = token
        expires_in = int(res.get("expires_in") or 3600)
        self.expires_at = datetime.utcnow() + timedelta(seconds=expires_in - TOKEN_EXPIRY_MARGIN_SECONDS)
        logger.info("[MeritzAPI] access_token 발급 성공!")
        return self.access_token

    def _is_expired(self) -> bool:
        return self.expires_at is None or datetime.utcnow() >= self.expires_at

    async def ensure_token(self, invalid_token: Optional[str] = None) -> Optional[str]:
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
token_manager = MeritzTokenManager()
BASE_URL = os.getenv("MERITZ_BASE_URL", "https://openapi.imeritz.com:9443")


def _manager(manager: Optional[MeritzTokenManager]) -> MeritzTokenManager:
    return manager or token_manager


def is_error(result: Dict[str, Any]) -> bool:
    """메리츠는 오류를 종류와 무관하게 전부 HTTP 500으로 내려서(공통규격 문서) http_utils가
    이미 status="ERROR"로 바꿔준 경우가 대부분이지만, 문서가 권장하는 대로 rsp_cd 기준으로도 판정한다.
    rsp_cd는 API 계열마다 성공 코드가 달라(OK_CODES) "0001"만 성공으로 보면 계좌/보유종목 조회가
    전부 오탐 처리된다."""
    if result.get("status") == "ERROR":
        return True
    rsp_cd = result.get("rsp_cd")
    return bool(rsp_cd) and rsp_cd not in OK_CODES


def _is_auth_error(result: Dict[str, Any]) -> bool:
    # 메리츠는 토큰 만료/무효도 HTTP 500으로 내려오고, 본문이 파싱 안 된 raw text로 message에 담긴다.
    # (EGW00121=무효한 토큰, EGW00123=만료된 토큰 - 공통규격 문서 기준)
    if result.get("status") != "ERROR":
        return False
    message = str(result.get("message") or "")
    return "EGW00121" in message or "EGW00123" in message


def _normalize_error(result: Dict[str, Any]) -> Dict[str, Any]:
    """http_utils는 HTTP 500 에러의 본문을 파싱 없이 raw text로 message에 그대로 담는데, 메리츠는
    그 본문 자체가 {"rsp_cd": ..., "rsp_msg": "한글 메시지", ...} JSON이다. 라우터들이 rsp_msg를
    우선해 보여주도록 되어 있으므로, 여기서 파싱해 rsp_cd/rsp_msg를 꺼내 둔다 (안 하면 코드가 섞인
    JSON 원문 전체가 에러 메시지로 그대로 노출된다)."""
    if result.get("status") != "ERROR" or result.get("rsp_msg"):
        return result
    message = result.get("message")
    if not isinstance(message, str):
        return result
    try:
        body = json.loads(message)
    except ValueError:
        return result
    if isinstance(body, dict) and body.get("rsp_msg"):
        result = {**result, **body}
    return result


async def _authorized_request(
    manager: Optional[MeritzTokenManager],
    method: str,
    url: str,
    has_body: bool = False,
    **kwargs: Any,
) -> Dict[str, Any]:
    """인증이 필요한 메리츠 API 요청 공통 처리. mac_address 헤더를 모든 요청에 주입하고,
    401(토큰 무효/만료) 응답을 받으면 토큰을 재발급해 한 번 재시도한다."""
    mgr = _manager(manager)
    token = await mgr.ensure_token()
    if not token:
        return {"status": "ERROR", "message": "Failed to authenticate with Meritz API."}
    if not MERITZ_MAC_ADDRESS:
        return {"status": "ERROR", "message": "MERITZ_MAC_ADDRESS가 설정되지 않았습니다. .env를 확인하세요."}

    def _headers(tok: str) -> Dict[str, str]:
        h = {"authorization": f"Bearer {tok}", "mac_address": MERITZ_MAC_ADDRESS}
        if has_body:
            h["content-type"] = "application/json; charset=utf-8"
        return h

    async with _meritz_semaphore:
        result = await send_request(method=method, url=url, headers=_headers(token), **kwargs)

    if _is_auth_error(result):
        token = await mgr.ensure_token(invalid_token=token)
        if not token:
            return result
        async with _meritz_semaphore:
            result = await send_request(method=method, url=url, headers=_headers(token), **kwargs)

    return _normalize_error(result)


# 2. 독립된 개별 함수들 - manager를 생략하면 전역(.env) 자격증명을 사용

# ---- 계좌/잔고 (국내) ----

async def get_holdings(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """내 계좌 종목별 평가(보유종목) 조회. 계좌가 토큰(앱키)에 귀속되어 있어 별도 계좌 지정이 불필요하다."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/accounts/v1/me/holdings", params={"nthn_rmnd_incu_yn": "N"}
    )


async def get_deposit(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """내 계좌 예수금 상세 조회 (원화 현금/매수가능금액)."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/accounts/v1/me/deposit")


async def get_valuation(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """내 계좌 자산평가 조회."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/accounts/v1/me/valuation")


async def get_transactions(
    from_date: str,
    to_date: Optional[str] = None,
    sort: str = "ASC",
    tr_cont: Optional[str] = None,
    tr_cont_key: Optional[str] = None,
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """내 계좌 입출금·거래내역 조회 (매매/배당/이자/입출금 등 적요코드로 구분). 한 페이지에 10건,
    더 있으면 응답의 tr_cont="1"이고 tr_cont_key가 내려오는데 그대로 다음 요청에 넣으면 이어서 조회된다."""
    params: Dict[str, Any] = {"from": from_date, "sort": sort}
    if to_date:
        params["to"] = to_date
    if tr_cont:
        params["tr_cont"] = tr_cont
        params["tr_cont_key"] = tr_cont_key
    return await _authorized_request(manager, "GET", f"{BASE_URL}/accounts/v1/me/transactions", params=params)


# ---- 시세 (국내) ----

async def get_prices(symbol: str, mrkt_div_code: str = "TJ", manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """현재가 조회. mrkt_div_code: J(KRX)/NJ(NXT)/TJ(통합, 기본값)."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/prices",
        params={"mrkt_div_code": mrkt_div_code, "iscd": symbol},
    )


async def get_candles(
    symbol: str,
    mrkt_div_code: str = "TJ",
    count: int = 100,
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """일봉 시세추이 조회. count는 응답 전체를 받은 뒤 앱에서 최근 N개로 잘라 쓴다 (API 자체엔 count 파라미터가 없음)."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/candles/days",
        params={"mrkt_div_code": mrkt_div_code, "iscd": symbol, "mod_stpr_cls_code": "0"},
    )


async def get_minute_candles(
    symbol: str,
    mrkt_div_code: str = "TJ",
    hour_cls_code: str = "60",
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """분봉 시세추이 조회. hour_cls_code는 봉 간격(초) - 60=1분. 한 번에 최대 40건만 내려온다."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/candles/minutes",
        params={"mrkt_div_code": mrkt_div_code, "iscd": symbol, "hour_cls_code": hour_cls_code},
    )


async def get_orderbook(symbol: str, mrkt_div_code: str = "TJ", manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """매수/매도 호가 조회."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/orderbook",
        params={"mrkt_div_code": mrkt_div_code, "iscd": symbol},
    )


async def get_price_change_ranking(
    div_cls_code: str = "7",
    mrkt_div_code: str = "TJ",
    rank_sort_cls_code: str = "0",
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """등락률 상위 조회. div_cls_code: 7=상승률(기본), 8=하락률, 0=상한가, 4=하한가 등."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/rankings/price-change",
        params={"mrkt_div_code": mrkt_div_code, "div_cls_code": div_cls_code, "rank_sort_cls_code": rank_sort_cls_code},
    )


# ---- 주문 (국내) ----

async def get_buying_power(
    symbol: str, oder_unpr: str, oder_cls_code: str = "01", manager: Optional[MeritzTokenManager] = None
) -> Dict[str, Any]:
    """주문가능금액/수량 조회. 시장가 계열(05/12/13/61/71/84)은 oder_unpr에 반드시 "0"을 넣어야 한다."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/trading/v1/orders/estimate",
        params={"iscd": symbol, "oder_unpr": oder_unpr, "oder_cls_code": oder_cls_code},
    )


async def create_order(side: str, order_payload: Dict[str, Any], manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """국내주식 매수/매도 주문.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다.
    side: "BUY" 또는 "SELL".
    order_payload 예시 (지정가 매수):
        {"iscd": "A005930", "oder_unpr": "70000", "odqt": "10", "oder_cls_code": "01",
         "oder_cond_cls_code": "0", "orgl_oder_no": 0, "whol_rctf_cncl_yn": "N", "exch_kind_code": "01"}
    """
    path = "buy" if side == "BUY" else "sell"
    return await _authorized_request(
        manager, "POST", f"{BASE_URL}/trading/v1/orders/{path}", has_body=True, json_body=order_payload
    )


async def cancel_order(order_payload: Dict[str, Any], manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """국내주식 주문 취소.

    order_payload 예시:
        {"iscd": "A005930", "orgl_oder_no": 140, "whol_rctf_cncl_yn": "Y", "exch_kind_code": "01"}
    """
    return await _authorized_request(
        manager, "POST", f"{BASE_URL}/trading/v1/orders/cancel", has_body=True, json_body=order_payload
    )


async def list_orders(
    oder_date: str,
    deal_cls_code: str = "0",
    cntg_cls_code: str = "0",
    symbol: Optional[str] = None,
    sort_stnd_code: str = "1",
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """주문내역 조회. 하루 단위로만 조회되므로(oder_date, YYYYMMDD), 기간 조회는 호출부에서 날짜별로 반복 호출해야 한다.
    sort_stnd_code: "1"=역순(최근 먼저, 기본값), "2"=주문순."""
    params: Dict[str, Any] = {
        "oder_date": oder_date, "deal_cls_code": deal_cls_code, "cntg_cls_code": cntg_cls_code,
        "sort_stnd_code": sort_stnd_code,
    }
    if symbol:
        params["iscd"] = symbol
    return await _authorized_request(manager, "GET", f"{BASE_URL}/trading/v1/orders/history", params=params)


# ---- 계좌/잔고 (해외) ----

async def get_overseas_holdings(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 잔고 조회."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/accounts/v1/me/overseas/holdings")


async def get_overseas_currencies(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 외화잔고 조회."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/accounts/v1/me/overseas/currencies")


# ---- 시세 (해외) ----

# 거래소 코드: 해외 거래소 조회(/reference/v1/overseas/exchanges) 기준 주요 거래소만 하드코딩
OVERSEAS_EXCHANGE_CODES = {
    "NYSE": "0321",
    "NASDAQ": "0537",
    "AMEX": "0066",
    "HK": "0104",
    "SH": "0215",
    "TOKYO": "0106",
}
OVERSEAS_MARKET_CLS_CODES = {
    "NASDAQ": "OQ",
    "NYSE": "NY",
    "AMEX": "AX",
    "HK": "HK",
    "SH": "SH",
    "SZ": "SZ",
    "JP": "JP",
}


async def get_overseas_prices(
    symbol: str, mrkt_cls_code: str = "OQ", dely_rltm_cls_code: str = "1", manager: Optional[MeritzTokenManager] = None
) -> Dict[str, Any]:
    """해외주식 현재가 조회. mrkt_cls_code는 OVERSEAS_MARKET_CLS_CODES 참고.
    dely_rltm_cls_code: 홍콩/상하이/심천은 "1"(지연)만 허용, 그 외엔 "0"(실시간)도 가능."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/overseas/prices",
        params={"mrkt_div_code": "OV", "mrkt_cls_code": mrkt_cls_code, "iscd": symbol, "dely_rltm_cls_code": dely_rltm_cls_code},
    )


# 해외종목 상장 거래소 자동 감지 - 전용 검색 API가 없어서, 틀린 거래소로 조회하면 오류 없이 가격이
# 0으로 오는 특성(공통 규격 문서 "거래소 코드 혼용" 참고)을 이용해 나스닥/뉴욕/아멕스를 동시에 조회해본다.
# routers/meritz.py의 /detect-exchange 엔드포인트와 nl_order_service(자연어 주문의 exchange 결정)가
# 공유해서 쓴다 - 둘 다 "LLM/사용자 입력의 거래소 추측"보다 이 실측값을 신뢰해야 한다.
_DETECT_EXCHANGE_CODES = {"NASDAQ": "OQ", "NYSE": "NY", "AMEX": "AX"}


async def detect_overseas_exchange(symbol: str, manager: Optional[MeritzTokenManager] = None) -> list:
    names = list(_DETECT_EXCHANGE_CODES.keys())
    results = await asyncio.gather(
        *(get_overseas_prices(symbol, mrkt_cls_code=code, manager=manager) for code in _DETECT_EXCHANGE_CODES.values())
    )
    matches = []
    for name, result in zip(names, results):
        if is_error(result):
            continue
        data = result.get("data") or {}
        try:
            if float(data.get("prpr") or 0) > 0:
                matches.append(name)
        except (TypeError, ValueError):
            continue
    return matches


async def get_overseas_candles(
    symbol: str, mrkt_cls_code: str = "OQ", dely_rltm_cls_code: str = "1", manager: Optional[MeritzTokenManager] = None
) -> Dict[str, Any]:
    """해외주식 일봉 시세추이 조회."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/overseas/candles/days",
        params={
            "mrkt_div_code": "OV", "mrkt_cls_code": mrkt_cls_code, "iscd": symbol,
            "dely_rltm_cls_code": dely_rltm_cls_code, "mod_stpr_cls_code": "0",
        },
    )


async def get_overseas_minute_candles(
    symbol: str,
    mrkt_cls_code: str = "OQ",
    dely_rltm_cls_code: str = "1",
    hour_cls_code: str = "60",
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """해외주식 분봉 시세추이 조회. hour_cls_code는 봉 간격(초) - 60=1분. 한 번에 최대 40건만 내려온다."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/overseas/candles/minutes",
        params={
            "mrkt_div_code": "OV", "mrkt_cls_code": mrkt_cls_code, "iscd": symbol,
            "dely_rltm_cls_code": dely_rltm_cls_code, "hour_cls_code": hour_cls_code,
        },
    )


async def get_overseas_orderbook(
    symbol: str, mrkt_cls_code: str = "OQ", dely_rltm_cls_code: str = "0", manager: Optional[MeritzTokenManager] = None
) -> Dict[str, Any]:
    """해외주식 호가 조회. dely_rltm_cls_code 기본값이 다른 해외 API와 달리 "0"(실시간)인 이유:
    메리츠 문서에 "지연(1)으로 조회하면 미국 종목의 호가·잔량이 모두 0으로 내려온다"고 명시돼 있어서다.
    이 앱이 지원하는 나스닥/뉴욕/아멕스는 실시간 조회가 허용되는 거래소라 기본값을 바꿔도 안전하다
    (홍콩/상하이/심천은 지연만 허용되지만 이 앱에서 다루지 않음)."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/overseas/orderbook",
        params={"mrkt_div_code": "OV", "mrkt_cls_code": mrkt_cls_code, "iscd": symbol, "dely_rltm_cls_code": dely_rltm_cls_code},
    )


async def get_overseas_volume_ranking(
    ntnl_code: str = "US", dely_rltm_cls_code: str = "1", date1: str = "0", manager: Optional[MeritzTokenManager] = None
) -> Dict[str, Any]:
    """해외주식 거래량 상위 조회. 미국 외 국가는 dely_rltm_cls_code="1"(지연)만 허용."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/market/v1/overseas/rankings/volume",
        params={"dely_rltm_cls_code": dely_rltm_cls_code, "ntnl_code": ntnl_code, "date1": date1},
    )


# ---- 주문 (해외) ----

async def get_overseas_buying_power(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 주문가능금액 조회."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/trading/v1/overseas/orders/estimate")


async def create_overseas_order(side: str, order_payload: Dict[str, Any], manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 매수/매도 주문.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다.
    order_payload 예시 (나스닥 지정가 매수):
        {"ovrs_stck_symb_iscd": "AAPL", "ovrs_exch_vndr_idno": "0537", "oder_cls_code": "01",
         "oder_cond_cls_code": "0", "odqt": "1", "ovrs_stck_oder_prc": "150.00"}
    """
    path = "buy" if side == "BUY" else "sell"
    return await _authorized_request(
        manager, "POST", f"{BASE_URL}/trading/v1/overseas/orders/{path}", has_body=True, json_body=order_payload
    )


async def cancel_overseas_order(order_payload: Dict[str, Any], manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 주문 취소.

    order_payload 예시:
        {"oder_date": "20260818", "orgl_oder_no": 140, "oder_cls_code": "01", "odqt": "1"}
    """
    return await _authorized_request(
        manager, "POST", f"{BASE_URL}/trading/v1/overseas/orders/cancel", has_body=True, json_body=order_payload
    )


async def list_overseas_orders(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """해외주식 당일 주문체결내역 조회."""
    return await _authorized_request(manager, "GET", f"{BASE_URL}/trading/v1/overseas/orders/today")


async def list_overseas_orders_history(
    oder_sta_date: str,
    oder_fin_date: str,
    cntg_cls_code: str = "0",
    seln_byov_clcd: str = "0",
    tr_cont: Optional[str] = None,
    tr_cont_key: Optional[str] = None,
    manager: Optional[MeritzTokenManager] = None,
) -> Dict[str, Any]:
    """해외주식 주문체결내역 조회 (기간). 종목 필터가 없어 호출부에서 iscd로 걸러야 한다.
    한 페이지에 30건, 더 있으면 tr_cont="1"+응답의 tr_cont_key로 이어서 조회."""
    params: Dict[str, Any] = {
        "oder_sta_date": oder_sta_date, "oder_fin_date": oder_fin_date,
        "cntg_cls_code": cntg_cls_code, "seln_byov_clcd": seln_byov_clcd,
    }
    if tr_cont:
        params["tr_cont"] = tr_cont
        params["tr_cont_key"] = tr_cont_key
    return await _authorized_request(manager, "GET", f"{BASE_URL}/trading/v1/overseas/orders/history", params=params)


# ---- 환전 ----

async def get_forex_applied_rate(crcd: str, mnec_clcd: str = "1", manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """환전 적용환율 조회. apply_forex_exchange 호출 전에 반드시 이 값을 먼저 받아와야 한다.
    mnec_clcd는 필수 파라미터지만 응답엔 매수(tltr_aply_byrt)·매도(tltr_aply_slrt) 환율이 항상 둘 다 내려온다.
    mnec_clcd: "1"=외화 매수(원화→외화), "2"=외화 매도(외화→원화)."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/forex/v1/rates/applied", params={"crcd": crcd, "mnec_clcd": mnec_clcd}
    )


async def apply_forex_exchange(exchange_payload: Dict[str, Any], manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """실시간 환전신청.

    ⚠️ 실제 자산에 영향을 주는 민감한 API입니다. exrt_stnd_time/iqry_exrt는 반드시
    get_forex_applied_rate 응답의 exrt_stnd_time / tltr_aply_byrt(매수)·tltr_aply_slrt(매도) 값을 그대로 넣어야 한다.
    exchange_payload 예시 (원화 → 달러):
        {"mnec_clcd": "1", "wncr_amt": "1000000", "frcr_amt": "0", "crcd": "USD",
         "exrt_stnd_time": "...", "iqry_exrt": "..."}
    """
    return await _authorized_request(
        manager, "POST", f"{BASE_URL}/forex/v1/exchanges", has_body=True, json_body=exchange_payload
    )


async def get_forex_history(iqry_sta_date: str, iqry_fin_date: str, manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """환전 내역 조회."""
    return await _authorized_request(
        manager, "GET", f"{BASE_URL}/forex/v1/exchanges/history",
        params={"iqry_sta_date": iqry_sta_date, "iqry_fin_date": iqry_fin_date},
    )


async def get_forex_rates(stnd_date: str, crcd: Optional[str] = None, manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """고시환율 조회."""
    params: Dict[str, Any] = {"stnd_date": stnd_date}
    if crcd:
        params["crcd"] = crcd
    return await _authorized_request(manager, "GET", f"{BASE_URL}/forex/v1/rates", params=params)
