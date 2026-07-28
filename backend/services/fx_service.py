# services/fx_service.py
import time
from typing import Tuple
from fastapi import HTTPException
from http_utils import send_request

RATE_API_URL = "https://open.er-api.com/v6/latest/USD"
CACHE_TTL_SECONDS = 3600  # 1시간 캐시 (무료 환율 API 호출 최소화)

_cache = {"rate": None, "fetched_at": None}


async def get_usd_krw_rate() -> Tuple[float, float]:
    """(rate, fetched_at_epoch)를 반환. 캐시가 신선하면 재사용하고,
    API 호출이 실패해도 이전에 성공한 값이 있으면 그걸 재사용한다."""
    now = time.time()
    if (
        _cache["rate"] is not None
        and _cache["fetched_at"] is not None
        and now - _cache["fetched_at"] < CACHE_TTL_SECONDS
    ):
        return _cache["rate"], _cache["fetched_at"]

    result = await send_request("GET", RATE_API_URL)
    rate = None
    if isinstance(result, dict) and result.get("result") == "success":
        rate = result.get("rates", {}).get("KRW")

    if rate:
        _cache["rate"] = float(rate)
        _cache["fetched_at"] = now
        return _cache["rate"], _cache["fetched_at"]

    if _cache["rate"] is not None:
        return _cache["rate"], _cache["fetched_at"]

    raise HTTPException(status_code=503, detail="환율 정보를 가져오지 못했습니다.")
