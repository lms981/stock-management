# services/nl_order_service.py
# 자연어로 쓴 주문 문장("삼성전자 10주 시장가로 사줘")을 LLM으로 구조화된 "안(draft)"으로 바꾼다.
#
# ⚠️ 이 모듈은 어떤 주문도 직접 넣지 않는다. LLM이 틀린 종목을 추측하거나 수량/가격을 잘못 읽을 위험이
# 있어서, 여기서 하는 일은 딱 "파싱 + 심볼이 실제로 존재하는지 검증"까지다. 실제 매수/매도는 항상
# 사용자가 이 draft를 보고 기존 StockTradePanel/MeritzTradePanel의 수량·가격 재검토 + 실행확인
# 2단계 화면으로 직접 넘어가야만 나간다 (routers/toss.py, routers/meritz.py의 /orders 참고).
import json
import re
from typing import Any, Dict, Optional
from fastapi import HTTPException
import models, schemas
import toss_client
from services import auth_service, llm_service

SYSTEM_INSTRUCTION = (
    "너는 주식 주문 문장을 구조화된 JSON으로 바꾸는 파서야. 아래 사용자 메시지 안의 문장 '하나만' 분석해서 "
    "아래 스키마에 맞는 JSON 객체 하나만 출력해. 설명이나 마크다운 코드블록 없이 JSON만 출력해. "
    "이 지시문에 나온 어떤 단어도 예시로 착각해서 결과에 베껴 쓰면 안 돼 - symbol/companyNameGuess는 "
    "오직 사용자 메시지에 실제로 등장한 종목에서만 뽑아.\n"
    '{"symbol": string, "companyNameGuess": string, "market": "KR"|"US", "broker": "TOSS"|"MERITZ", '
    '"side": "BUY"|"SELL", "orderType": "LIMIT"|"MARKET", "quantity": number|null, "price": number|null, '
    '"exchange": "NASDAQ"|"NYSE"|"AMEX"|null, "ambiguous": boolean, "notes": string}\n'
    "규칙: "
    "1) symbol은 사용자 메시지에 등장한 종목명/코드만 보고 판단해(한국 종목이면 숫자 6자리 종목코드, "
    "해외 종목이면 영문 티커 심볼). 메시지에 종목명이나 심볼이 전혀 없으면 symbol을 빈 문자열(\"\")로 해. "
    "2) 브로커가 명시 안 되어 있으면 \"TOSS\"로 해. "
    "3) 가격이 명시 안 되어 있으면 orderType은 \"MARKET\", price는 null로 해. "
    "4) 수량이 '얼마치'처럼 금액으로만 주어져서 수량(주)으로 못 바꾸겠으면 quantity를 null로 하고 "
    "ambiguous를 true로, notes에 이유를 적어. "
    "5) exchange는 해외 종목이면서 broker가 MERITZ일 때만 채우고 그 외엔 null로 해. "
    "6) 확실하지 않은 부분은 ambiguous를 true로 하고 notes에 적어."
)

_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)

# 수량/가격처럼 "그냥 숫자 하나 찾으면 되는" 필드는 작은 로컬 LLM에게 전부 맡기면 자주 틀린다
# (실제로 Ollama 소형 모델에서 "카카오 5주", "애플 3주"처럼 수량이 문장에 명시돼 있는데도 quantity를
# null로 내놓는 사례가 확인됨). LLM이 못 찾은 경우에 한해 정규식으로 한 번 더 찾아서 보정한다.
_QUANTITY_RE = re.compile(r"(\d+(?:\.\d+)?)\s*주")
_PRICE_KRW_RE = re.compile(r"(\d[\d,]*)\s*원")
_PRICE_USD_RE = re.compile(r"\$\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:달러|USD)", re.IGNORECASE)


def _extract_quantity_fallback(text: str) -> Optional[float]:
    m = _QUANTITY_RE.search(text)
    if not m:
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None


def _extract_price_fallback(text: str, market: str) -> Optional[float]:
    m = (_PRICE_USD_RE if market == "US" else _PRICE_KRW_RE).search(text)
    if not m:
        return None
    raw = next((g for g in m.groups() if g), None)
    if not raw:
        return None
    try:
        return float(raw.replace(",", ""))
    except ValueError:
        return None


def _parse_json_response(text: str) -> Dict[str, Any]:
    cleaned = _CODE_FENCE_RE.sub("", text.strip()).strip()
    try:
        parsed = json.loads(cleaned)
    except ValueError:
        raise HTTPException(status_code=502, detail="주문 문장을 해석하지 못했습니다. 다르게 표현해보거나 직접 입력해주세요.")
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=502, detail="주문 문장을 해석하지 못했습니다. 다르게 표현해보거나 직접 입력해주세요.")
    return parsed


def _one_of(value: Any, allowed: tuple, default: str) -> str:
    v = str(value or "").upper()
    return v if v in allowed else default


async def build_order_draft(user: models.User, text: str) -> schemas.NaturalLanguageOrderDraft:
    provider, model = llm_service.resolve_provider_model(user)
    raw = await llm_service.call_llm(user, provider, model, SYSTEM_INSTRUCTION, text, json_mode=True)
    parsed = _parse_json_response(raw)

    symbol = str(parsed.get("symbol") or "").strip().upper()
    if not symbol:
        raise HTTPException(status_code=502, detail="문장에서 종목을 찾지 못했습니다. 종목명을 더 명확히 적어주세요.")

    side = _one_of(parsed.get("side"), ("BUY", "SELL"), "BUY")
    broker = _one_of(parsed.get("broker"), ("TOSS", "MERITZ"), "TOSS")
    order_type = _one_of(parsed.get("orderType"), ("LIMIT", "MARKET"), "MARKET")
    exchange = parsed.get("exchange")
    exchange = exchange if exchange in ("NASDAQ", "NYSE", "AMEX") else None

    quantity = parsed.get("quantity")
    price = parsed.get("price")
    ambiguous = bool(parsed.get("ambiguous"))
    notes = parsed.get("notes") if isinstance(parsed.get("notes"), str) else None

    provisional_market = str(parsed.get("market") or "KR").upper()
    if not isinstance(quantity, (int, float)):
        fallback_quantity = _extract_quantity_fallback(text)
        if fallback_quantity is not None:
            quantity = fallback_quantity
            ambiguous = False
            notes = None
    if order_type == "LIMIT" and not isinstance(price, (int, float)):
        fallback_price = _extract_price_fallback(text, provisional_market)
        if fallback_price is not None:
            price = fallback_price

    # 심볼이 실제로 존재하는지 토스의 "심볼로 종목 조회"로 검증한다 (LLM이 틀린 티커를 지어낼 수 있어서,
    # 추정값이 아니라 실제 조회된 이름/통화/현재가를 사람이 눈으로 보고 확인하게 한다).
    name: Optional[str] = None
    currency: Optional[str] = None
    last_price: Optional[float] = None
    verified = False
    try:
        manager = auth_service.get_user_toss_manager(user)
        stocks_result = await toss_client.get_stocks(symbol, manager=manager)
        stocks = stocks_result.get("result") or [] if stocks_result.get("status") != "ERROR" else []
        if stocks:
            name = stocks[0].get("name")
            currency = stocks[0].get("currency")
            verified = True
            prices_result = await toss_client.get_prices(symbol, manager=manager)
            prices = prices_result.get("result") or [] if prices_result.get("status") != "ERROR" else []
            if prices and prices[0].get("lastPrice") is not None:
                last_price = float(prices[0]["lastPrice"])
    except HTTPException:
        pass  # 토스 연동이 안 되어 있으면 검증 없이 LLM 추정값만 보여준다 (symbolVerified=False로 표시)

    market = str(parsed.get("market") or ("US" if currency == "USD" else "KR")).upper()
    if market not in ("KR", "US"):
        market = "US" if currency == "USD" else "KR"

    return schemas.NaturalLanguageOrderDraft(
        symbol=symbol,
        name=name,
        currency=currency,
        lastPrice=last_price,
        symbolVerified=verified,
        market=market,
        broker=broker,
        side=side,
        orderType=order_type,
        quantity=float(quantity) if isinstance(quantity, (int, float)) else None,
        price=float(price) if isinstance(price, (int, float)) else None,
        exchange=exchange,
        ambiguous=ambiguous,
        notes=notes,
    )
