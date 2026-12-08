# services/market_data_service.py
import json
from datetime import date, datetime, timedelta
from typing import Any, Dict, List
from sqlalchemy.orm import Session
import models
from http_utils import send_request
from services.classification_service import FMP_API_KEY, FMP_BASE_URL

FMP_CACHE_STALE_HOURS = 24


# 회사(영문)명으로 심볼을 찾는다 - 자연어 주문에서 LLM이 지어낼 수 있는 종목코드를 직접 "검색"으로
# 대신 확인하는 용도 (nl_order_service 참고). 결과의 symbol은 국내 종목이면 "005930.KS"처럼
# 거래소 접미사가 붙어서 온다(.KS=코스피, .KQ=코스닥) - 호출부에서 접미사를 떼고 써야 한다.
async def search_symbol_by_name(query: str) -> List[Dict[str, Any]]:
    if not FMP_API_KEY or not query.strip():
        return []
    result = await send_request("GET", f"{FMP_BASE_URL}/search-name", params={"query": query, "apikey": FMP_API_KEY})
    return result if isinstance(result, list) else []


def _premium_reason(result: Any) -> str:
    if isinstance(result, dict) and result.get("code") == 402:
        return "PREMIUM_REQUIRED"
    return "UNAVAILABLE"


# 배당/실적처럼 분기 단위로만 바뀌는 종목별 FMP 응답을 DB에 캐싱 (하루 250콜 한도를 아끼기 위함)
# NO_API_KEY는 키를 나중에 추가할 수 있는 일시적 상태라 캐싱하지 않고, 그 외 실패(예: 프리미엄 필요)는
# 해당 종목의 안정적인 특성이라 캐싱해서 반복 호출을 막는다.
def _get_fmp_cache(db: Session, kind: str, symbol: str) -> Any:
    cached = (
        db.query(models.FmpDataCache)
        .filter(models.FmpDataCache.kind == kind, models.FmpDataCache.symbol == symbol)
        .first()
    )
    is_fresh = bool(
        cached and cached.updated_at and cached.updated_at > datetime.utcnow() - timedelta(hours=FMP_CACHE_STALE_HOURS)
    )
    return json.loads(cached.data) if is_fresh else None


def _save_fmp_cache(db: Session, kind: str, symbol: str, payload: Dict[str, Any]) -> None:
    cached = (
        db.query(models.FmpDataCache)
        .filter(models.FmpDataCache.kind == kind, models.FmpDataCache.symbol == symbol)
        .first()
    )
    serialized = json.dumps(payload)
    if cached:
        cached.data = serialized
        cached.updated_at = datetime.utcnow()
    else:
        db.add(models.FmpDataCache(kind=kind, symbol=symbol, data=serialized, updated_at=datetime.utcnow()))
    db.commit()


# 배당(분배금) 내역 - 개별주는 무료 플랜에서 제공되지만, ETF는 FMP 무료 플랜에서 제공하지 않음
async def get_dividends(db: Session, symbol: str, limit: int = 12) -> Dict[str, Any]:
    cached = _get_fmp_cache(db, "dividends", symbol)
    if cached is not None:
        cached["dividends"] = cached["dividends"][:limit]
        return cached

    if not FMP_API_KEY:
        return {"available": False, "reason": "NO_API_KEY", "dividends": []}

    result = await send_request(
        "GET", f"{FMP_BASE_URL}/dividends", params={"symbol": symbol, "apikey": FMP_API_KEY}
    )
    if isinstance(result, list):
        payload = {"available": True, "dividends": result}
        _save_fmp_cache(db, "dividends", symbol, payload)
        return {**payload, "dividends": result[:limit]}

    payload = {"available": False, "reason": _premium_reason(result), "dividends": []}
    _save_fmp_cache(db, "dividends", symbol, payload)
    return payload


# 실적 발표 이력 + 다가오는 실적 발표일 (ETF는 실적이 없어 history/next가 비어있음)
async def get_earnings(db: Session, symbol: str) -> Dict[str, Any]:
    cached = _get_fmp_cache(db, "earnings", symbol)
    if cached is not None:
        return cached

    if not FMP_API_KEY:
        return {"available": False, "reason": "NO_API_KEY", "next": None, "history": []}

    result = await send_request(
        "GET", f"{FMP_BASE_URL}/earnings", params={"symbol": symbol, "apikey": FMP_API_KEY}
    )
    if not isinstance(result, list):
        payload = {"available": False, "reason": _premium_reason(result), "next": None, "history": []}
        _save_fmp_cache(db, "earnings", symbol, payload)
        return payload

    today = date.today().isoformat()
    upcoming = sorted([e for e in result if e.get("date", "") >= today], key=lambda e: e["date"])
    past = sorted([e for e in result if e.get("date", "") < today], key=lambda e: e["date"], reverse=True)

    payload = {
        "available": True,
        "next": upcoming[0] if upcoming else None,
        "history": past[:8],
    }
    _save_fmp_cache(db, "earnings", symbol, payload)
    return payload
