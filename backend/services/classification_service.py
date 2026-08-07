# services/classification_service.py
import os
from datetime import datetime, timedelta
from typing import Optional, List
from sqlalchemy.orm import Session
import models
from http_utils import send_request

FMP_API_KEY = os.getenv("FMP_API_KEY")
FMP_BASE_URL = "https://financialmodelingprep.com/stable"
CACHE_STALE_DAYS = 30

# 설명 텍스트에서 기초지수/전략을 키워드로 추론 (완전히 정확하진 않음 - 수동 태그로 덮어쓰기 가능)
INDEX_KEYWORDS = [
    ("S&P 500", ["s&p 500", "s&p500", "sp 500", "sp500"]),
    ("나스닥 100", ["nasdaq-100", "nasdaq 100", "nasdaq100"]),
    ("나스닥", ["nasdaq"]),
    ("러셀 2000", ["russell 2000"]),
    ("다우존스", ["dow jones"]),
]

STRATEGY_KEYWORDS = [
    ("커버드콜", ["covered call", "buy-write", "buy write"]),
    ("옵션 인컴", ["option income", "premium income"]),
    ("배당", ["dividend"]),
    ("레버리지", ["leveraged", " 2x ", " 3x "]),
]


def _infer_tags(text: str, keyword_map) -> List[str]:
    text_lower = f" {(text or '').lower()} "
    return [label for label, keywords in keyword_map if any(k in text_lower for k in keywords)]


def _tags_to_str(tags: List[str]) -> str:
    return ",".join(tags)


def _str_to_tags(value: Optional[str]) -> List[str]:
    return [t for t in (value or "").split(",") if t]


async def _fetch_fmp_profile(symbol: str) -> Optional[dict]:
    if not FMP_API_KEY:
        return None
    result = await send_request(
        "GET",
        f"{FMP_BASE_URL}/profile",
        params={"symbol": symbol, "apikey": FMP_API_KEY},
    )
    if isinstance(result, list) and result:
        return result[0]
    return None


async def get_or_fetch_classification(db: Session, symbol: str) -> models.SymbolClassification:
    existing = db.query(models.SymbolClassification).filter(models.SymbolClassification.symbol == symbol).first()

    # 사용자가 수동으로 지정한 값(분류/섹터 등)은 API 갱신으로 덮어쓰지 않는다.
    # 로고는 사용자가 직접 입력하는 값이 아니라서, MANUAL이어도 비어있으면 계속 채워 넣는다.
    if existing and existing.source == "MANUAL":
        if not existing.logo_url:
            profile = await _fetch_fmp_profile(symbol)
            if profile and profile.get("image"):
                existing.logo_url = profile["image"]
                db.commit()
                db.refresh(existing)
        return existing

    is_stale = (
        not existing
        or existing.updated_at is None
        or existing.updated_at < datetime.utcnow() - timedelta(days=CACHE_STALE_DAYS)
    )
    if existing and not is_stale:
        return existing

    profile = await _fetch_fmp_profile(symbol)
    if not profile:
        if existing:
            return existing
        # 조회 실패(키 없음/네트워크 오류)는 DB에 저장하지 않는다 - 저장해버리면
        # updated_at이 "지금"이 되어 나중에 API 키가 생겨도 30일간 재시도되지 않는 문제가 생김.
        # 저장하지 않은 임시 객체를 반환해서 다음 요청 때 다시 시도하게 한다.
        return models.SymbolClassification(symbol=symbol, asset_type="UNKNOWN", source="API", updated_at=None)

    description = profile.get("description") or ""
    industry = (profile.get("industry") or "").upper()
    asset_type = "ETF" if (profile.get("isEtf") or "ETF" in industry) else "STOCK"
    sector = profile.get("sector") or None
    benchmark_matches = _infer_tags(description, INDEX_KEYWORDS)
    strategy_matches = _infer_tags(description, STRATEGY_KEYWORDS)
    benchmark_index = benchmark_matches[0] if benchmark_matches else None
    logo_url = profile.get("image") or None

    if existing:
        existing.asset_type = asset_type
        existing.sector = sector
        existing.benchmark_index = benchmark_index
        existing.strategy_tags = _tags_to_str(strategy_matches)
        existing.logo_url = logo_url
        existing.source = "API"
        existing.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(existing)
        return existing

    new_row = models.SymbolClassification(
        symbol=symbol,
        asset_type=asset_type,
        sector=sector,
        benchmark_index=benchmark_index,
        strategy_tags=_tags_to_str(strategy_matches),
        logo_url=logo_url,
        source="API",
        updated_at=datetime.utcnow(),
    )
    db.add(new_row)
    db.commit()
    db.refresh(new_row)
    return new_row


def set_manual_classification(
    db: Session,
    symbol: str,
    asset_type: Optional[str],
    sector: Optional[str],
    benchmark_index: Optional[str],
    strategy_tags: Optional[List[str]],
) -> models.SymbolClassification:
    existing = db.query(models.SymbolClassification).filter(models.SymbolClassification.symbol == symbol).first()
    if not existing:
        existing = models.SymbolClassification(symbol=symbol)
        db.add(existing)

    if asset_type is not None:
        existing.asset_type = asset_type
    if sector is not None:
        existing.sector = sector
    if benchmark_index is not None:
        existing.benchmark_index = benchmark_index
    if strategy_tags is not None:
        existing.strategy_tags = _tags_to_str(strategy_tags)

    existing.source = "MANUAL"
    existing.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(existing)
    return existing
