# services/market_data_service.py
import json
from datetime import date, datetime, timedelta
from typing import Any, Dict
from sqlalchemy.orm import Session
import models
from http_utils import send_request
from services.classification_service import FMP_API_KEY, FMP_BASE_URL

INDEX_CACHE_STALE_HOURS = 12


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


# 지수 일봉 차트 - 실제 선물(ES=F, NQ=F)과 분봉/일중 차트는 현재 FMP 플랜에서 제공되지 않아
# 대체로 기초 지수의 일봉 데이터를 제공 (나스닥100 지수 ^NDX도 현재 플랜에서 미제공이라 제외)
INDEX_SYMBOLS = {
    "SP500": "^GSPC",
    "NASDAQ": "^IXIC",
}

# 일봉은 하루 한 번만 갱신되므로 DB에 캐싱해두고 재사용 (매 요청마다 FMP를 호출하지 않음)
async def get_index_history(db: Session, index: str, limit: int = 90) -> Dict[str, Any]:
    fmp_symbol = INDEX_SYMBOLS.get(index)
    if not fmp_symbol:
        return {"available": False, "reason": "UNKNOWN_INDEX", "candles": []}

    cached = db.query(models.IndexHistoryCache).filter(models.IndexHistoryCache.index == index).first()
    is_fresh = bool(
        cached and cached.updated_at and cached.updated_at > datetime.utcnow() - timedelta(hours=INDEX_CACHE_STALE_HOURS)
    )
    if is_fresh:
        return {"available": True, "candles": json.loads(cached.data)[:limit]}

    if not FMP_API_KEY:
        if cached:
            return {"available": True, "candles": json.loads(cached.data)[:limit]}
        return {"available": False, "reason": "NO_API_KEY", "candles": []}

    result = await send_request(
        "GET", f"{FMP_BASE_URL}/historical-price-eod/full", params={"symbol": fmp_symbol, "apikey": FMP_API_KEY}
    )
    if not isinstance(result, list):
        # API 호출이 실패해도 캐시가 있으면 오래된 값이라도 보여준다
        if cached:
            return {"available": True, "candles": json.loads(cached.data)[:limit]}
        return {"available": False, "reason": _premium_reason(result), "candles": []}

    candles = [
        {
            "timestamp": bar["date"],
            "openPrice": str(bar["open"]),
            "highPrice": str(bar["high"]),
            "lowPrice": str(bar["low"]),
            "closePrice": str(bar["close"]),
            "volume": str(bar.get("volume", 0)),
            "currency": "INDEX",
        }
        for bar in result
    ]

    serialized = json.dumps(candles)
    if cached:
        cached.data = serialized
        cached.updated_at = datetime.utcnow()
    else:
        db.add(models.IndexHistoryCache(index=index, data=serialized, updated_at=datetime.utcnow()))
    db.commit()

    return {"available": True, "candles": candles[:limit]}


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
