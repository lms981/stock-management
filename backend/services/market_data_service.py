# services/market_data_service.py
from datetime import date
from typing import Any, Dict
from http_utils import send_request
from services.classification_service import FMP_API_KEY, FMP_BASE_URL


def _premium_reason(result: Any) -> str:
    if isinstance(result, dict) and result.get("code") == 402:
        return "PREMIUM_REQUIRED"
    return "UNAVAILABLE"


# 배당(분배금) 내역 - 개별주는 무료 플랜에서 제공되지만, ETF는 FMP 무료 플랜에서 제공하지 않음
async def get_dividends(symbol: str, limit: int = 12) -> Dict[str, Any]:
    if not FMP_API_KEY:
        return {"available": False, "reason": "NO_API_KEY", "dividends": []}

    result = await send_request(
        "GET", f"{FMP_BASE_URL}/dividends", params={"symbol": symbol, "apikey": FMP_API_KEY}
    )
    if isinstance(result, list):
        return {"available": True, "dividends": result[:limit]}

    return {"available": False, "reason": _premium_reason(result), "dividends": []}


# 실적 발표 이력 + 다가오는 실적 발표일 (ETF는 실적이 없어 history/next가 비어있음)
async def get_earnings(symbol: str) -> Dict[str, Any]:
    if not FMP_API_KEY:
        return {"available": False, "reason": "NO_API_KEY", "next": None, "history": []}

    result = await send_request(
        "GET", f"{FMP_BASE_URL}/earnings", params={"symbol": symbol, "apikey": FMP_API_KEY}
    )
    if not isinstance(result, list):
        return {"available": False, "reason": _premium_reason(result), "next": None, "history": []}

    today = date.today().isoformat()
    upcoming = sorted([e for e in result if e.get("date", "") >= today], key=lambda e: e["date"])
    past = sorted([e for e in result if e.get("date", "") < today], key=lambda e: e["date"], reverse=True)

    return {
        "available": True,
        "next": upcoming[0] if upcoming else None,
        "history": past[:8],
    }
