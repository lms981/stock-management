from typing import Any, Dict, List, Optional
from meritz_client import MeritzTokenManager, get_holdings, get_overseas_holdings


def _strip_domestic_prefix(iscd: str) -> str:
    # 메리츠 국내 종목코드는 "A005930"처럼 "A" 접두어가 붙는다. 토스는 접두어 없이 "005930"을 쓰므로
    # Asset.symbol을 동일하게 맞춰야 두 브로커의 같은 종목이 올바르게 합산(MIXED)된다.
    return iscd[1:] if iscd.startswith("A") else iscd


# 해외 보유종목 응답의 iscd/ovrs_stck_symb_iscd는 종종 "GPIQ.OQ"처럼 거래소구분코드(mrkt_cls_code)가
# 접미사로 붙어서 내려온다 (어느 필드가 붙어서 오는지 일관되지 않아 둘 다 방어적으로 벗겨낸다).
# 토스는 접미사 없는 순수 티커("GPIQ")를 쓰므로, 맞춰주지 않으면 같은 종목이 별도 Asset row로 쪼개진다.
_OVERSEAS_SUFFIXES = {"OQ", "NY", "AX", "HK", "SH", "SZ", "JP"}


def _strip_overseas_suffix(symbol: str) -> str:
    if "." in symbol:
        base, _, suffix = symbol.rpartition(".")
        if suffix.upper() in _OVERSEAS_SUFFIXES:
            return base
    return symbol


def _domestic_daily_change_rate(item: Dict[str, Any]) -> Optional[float]:
    # 보유종목 응답엔 토스의 dailyProfitLoss.rate처럼 바로 쓸 수 있는 "오늘 등락률" 필드가 없어
    # 전일종가(prdy_last_prc) 대비 전일종가대비(prdy_clpr_vrss)로 근사 계산한다.
    try:
        prdy_last_prc = float(item.get("prdy_last_prc") or 0)
        prdy_clpr_vrss = float(item.get("prdy_clpr_vrss") or 0)
        if prdy_last_prc == 0:
            return None
        return prdy_clpr_vrss / prdy_last_prc * 100
    except (TypeError, ValueError):
        return None


def _overseas_daily_change_rate(item: Dict[str, Any]) -> Optional[float]:
    # 해외 보유종목 응답도 등락률 필드가 따로 없어, 전일대비 등락금액(prdy_vrss_rsfl_crnc_prc, 부호
    # 포함)과 현재가(psnt_prc)로 전일종가를 역산해 등락률을 근사 계산한다.
    try:
        change = float(item.get("prdy_vrss_rsfl_crnc_prc") or 0)
        last = float(item.get("psnt_prc") or 0)
        prev_close = last - change
        if prev_close == 0:
            return None
        return change / prev_close * 100
    except (TypeError, ValueError):
        return None


async def sync_meritz_portfolio(manager: Optional[MeritzTokenManager] = None) -> Dict[str, Any]:
    """메리츠 국내+해외 보유종목을 db_portfolio_service가 기대하는 공통 형태로 정규화해서 반환."""
    domestic_result = await get_holdings(manager=manager)
    if domestic_result.get("status") == "ERROR":
        return {"status": "ERROR", "message": domestic_result.get("message", "메리츠 국내 보유종목 조회에 실패했습니다.")}

    overseas_result = await get_overseas_holdings(manager=manager)
    if overseas_result.get("status") == "ERROR":
        return {"status": "ERROR", "message": overseas_result.get("message", "메리츠 해외 보유종목 조회에 실패했습니다.")}

    items: List[Dict[str, Any]] = []

    for h in domestic_result.get("data", []) or []:
        qty = float(h.get("rmnd_qty") or 0)
        iscd = h.get("iscd") or ""
        # 이 계좌의 "국내" 보유종목 응답에 해외 ETF가 거래소접미사("GPIQ.OQ")가 붙은 채로 같이 섞여
        # 내려온다 (해외 보유종목 조회에 이미 정확한 통화/수량으로 잡혀 있으니 여기서는 건너뛴다).
        # 실제 국내 종목코드("A005930")는 "."을 포함하지 않으므로 이 조건으로 구분한다.
        if qty <= 0 or "." in iscd:
            continue
        items.append({
            "symbol": _strip_domestic_prefix(iscd),
            "name": h.get("isnm"),
            "quantity": qty,
            "average_purchase_price": h.get("byng_unpr"),
            "last_price": h.get("psnt_prc"),
            "currency": "KRW",
            "daily_change_rate": _domestic_daily_change_rate(h),
        })

    for h in overseas_result.get("data", []) or []:
        qty = float(h.get("rmnd_dqty") or 0)
        if qty <= 0:
            continue
        items.append({
            "symbol": _strip_overseas_suffix(h.get("ovrs_stck_symb_iscd") or h.get("iscd") or ""),
            "name": h.get("isnm"),
            "quantity": qty,
            "average_purchase_price": h.get("avrg_unpr"),
            "last_price": h.get("psnt_prc"),
            "currency": h.get("crcd") or "USD",
            "daily_change_rate": _overseas_daily_change_rate(h),
            # 상장 거래소 코드 - Trade/My Stocks에서 재매수·매도 시 거래소를 자동으로 맞추는 데 사용.
            "exchange_code": h.get("ovrs_exch_vndr_idno"),
        })

    return {"status": "SUCCESS", "data": items}
