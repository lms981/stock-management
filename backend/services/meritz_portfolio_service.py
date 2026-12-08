from typing import Any, Dict, List, Optional
from meritz_client import MeritzTokenManager, get_holdings, get_overseas_holdings


def _strip_domestic_prefix(iscd: str) -> str:
    # 메리츠 국내 종목코드는 "A005930"처럼 "A" 접두어가 붙는다. 토스는 접두어 없이 "005930"을 쓰므로
    # Asset.symbol을 동일하게 맞춰야 두 브로커의 같은 종목이 올바르게 합산(MIXED)된다.
    return iscd[1:] if iscd.startswith("A") else iscd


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
        if qty <= 0:
            continue
        items.append({
            "symbol": _strip_domestic_prefix(h.get("iscd", "")),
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
            "symbol": h.get("ovrs_stck_symb_iscd") or h.get("iscd"),
            "name": h.get("isnm"),
            "quantity": qty,
            "average_purchase_price": h.get("avrg_unpr"),
            "last_price": h.get("psnt_prc"),
            "currency": h.get("crcd") or "USD",
            # 해외 보유종목 응답에는 당일 등락률에 해당하는 필드가 없어 비워둔다 (필요하면 현재가 조회로 보강).
            "daily_change_rate": None,
        })

    return {"status": "SUCCESS", "data": items}
