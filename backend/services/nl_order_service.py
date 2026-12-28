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
import meritz_client
from services import auth_service, llm_service, market_data_service, meritz_stock_master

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
    "1-1) companyNameGuess는 반드시 영문 공식 회사명으로 적어(한글을 그대로 쓰면 안 됨) - 이건 나중에 "
    "영문 종목 검색에 그대로 쓰일 값이라 한글이면 검색이 안 돼. "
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

# orderType도 같은 문제가 있다 ("시장가로 사줘"인데 LIMIT으로, 가격도 없는데 LIMIT으로 내놓는 사례 확인됨).
# "시장가"/"지정가" 키워드가 있으면 그걸 그대로 따르고, 키워드도 없고 가격도 전혀 못 찾았으면 지정가가
# 성립할 수 없으니(얼마에 지정할지 모름) MARKET으로 본다.
_MARKET_KEYWORD_RE = re.compile(r"시장가")
_LIMIT_KEYWORD_RE = re.compile(r"지정가")

# side(매수/매도)는 반대로 나오면 실제 돈이 걸린 방향이 뒤집히는 가장 위험한 필드라, 확률적으로
# 가끔 틀리는 걸 용인할 수 없다(같은 문장을 6번 돌려서 1번 SELL/5번 BUY가 나온 사례 확인됨).
# "팔아"/"매도" vs "매수"/"사줘" 류의 명확한 키워드가 있으면 LLM 판단 없이 그걸로 바로 확정한다.
_SELL_KEYWORD_RE = re.compile(r"매도|팔아")
_BUY_KEYWORD_RE = re.compile(r"매수|사줘|사줄|사주세요")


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


# 종목"명"(예: 카카오) -> 코드 매핑은 사람이 유지보수해야 하는 데이터라 일부러 안 한다(LLM 추측에 맡김).
# 대신 사용자가 코드/티커를 문장에 "직접 숫자/영문으로" 썼는데 LLM이 그걸 옮겨적다 틀리는 경우(오탈자,
# 자릿수 누락 등)는 그냥 원문에서 그대로 다시 찾아오면 되므로, 그 경우만 정규식으로 보정한다.
_KR_CODE_RE = re.compile(r"\b\d{6}\b")
_US_TICKER_RE = re.compile(r"\b[A-Z]{1,5}\b")
_TICKER_STOPWORDS = {"BUY", "SELL", "MARKET", "LIMIT", "KRW", "USD", "NASDAQ", "NYSE", "AMEX", "TOSS", "AI"}


def _extract_symbol_fallback(text: str) -> Optional[str]:
    m = _KR_CODE_RE.search(text)
    if m:
        return m.group(0)
    for m in _US_TICKER_RE.finditer(text.upper()):
        word = m.group(0)
        if word not in _TICKER_STOPWORDS:
            return word
    return None


# 회사 "이름"만 주어졌을 때(코드/티커가 아니라)는 LLM의 기억보다 FMP 종목 검색이 훨씬 믿을 만하다 -
# 작은 로컬 모델은 "카카오"의 종목코드(035720)를 그냥 지어내지만, "카카오"를 영문명(Kakao)으로
# 바꾸는 건 훨씬 쉬워한다. 그 영문명으로 실제 검색을 해서 진짜 코드를 가져온다(이름→코드를 외워서
# 하드코딩해두는 대신, 매번 실제 데이터에서 찾아오는 쪽을 택함).
def _pick_fmp_match(results: list, market: str) -> Optional[str]:
    for r in results:
        symbol = str(r.get("symbol") or "")
        if market == "KR" and r.get("currency") == "KRW" and r.get("exchange") in ("KSC", "KOE"):
            return symbol.split(".")[0]
        if market == "US" and r.get("currency") == "USD" and r.get("exchange") in ("NASDAQ", "NYSE", "AMEX"):
            return symbol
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

    provisional_market = str(parsed.get("market") or "KR").upper()
    if provisional_market not in ("KR", "US"):
        provisional_market = "KR"

    symbol = str(parsed.get("symbol") or "").strip().upper()
    # 종목 해석 우선순위: ① 문장에 직접 쓴 코드/티커(정규식, LLM이 옮겨적다 틀릴 수 있어서 원문을 다시
    # 신뢰) ② 메리츠 공식 종목정보(.mst)에 있는 한글명이 문장에 그대로 있는 경우(네트워크/LLM 번역 없이
    # 가장 정확 - meritz_stock_master 참고) ③ 그래도 못 찾으면 LLM이 번역한 영문명으로 FMP 검색.
    master_exchange = None
    symbol_from_text = _extract_symbol_fallback(text)
    if symbol_from_text:
        symbol = symbol_from_text
    else:
        kr_match = meritz_stock_master.lookup_kr_by_name(text)
        overseas_match = meritz_stock_master.lookup_overseas_by_name(text)
        if kr_match and overseas_match:
            if provisional_market == "US":
                symbol, master_exchange = overseas_match
            else:
                symbol = kr_match
        elif kr_match:
            symbol = kr_match
        elif overseas_match:
            symbol, master_exchange = overseas_match
        else:
            company_name_guess = parsed.get("companyNameGuess")
            if isinstance(company_name_guess, str) and company_name_guess.strip():
                fmp_results = await market_data_service.search_symbol_by_name(company_name_guess.strip())
                fmp_symbol = _pick_fmp_match(fmp_results, provisional_market)
                if fmp_symbol:
                    symbol = fmp_symbol
    if not symbol:
        raise HTTPException(status_code=502, detail="문장에서 종목을 찾지 못했습니다. 종목명을 더 명확히 적어주세요.")

    side = _one_of(parsed.get("side"), ("BUY", "SELL"), "BUY")
    if _SELL_KEYWORD_RE.search(text):
        side = "SELL"
    elif _BUY_KEYWORD_RE.search(text):
        side = "BUY"
    broker = _one_of(parsed.get("broker"), ("TOSS", "MERITZ"), "TOSS")
    order_type = _one_of(parsed.get("orderType"), ("LIMIT", "MARKET"), "MARKET")

    quantity = parsed.get("quantity")
    price = parsed.get("price")
    # 수량/가격/거래소는 각자 독립적으로 애매할 수 있어서, 사유를 하나씩 모아둔다("ambiguous=False;
    # notes=None"으로 한쪽을 고쳤다고 다른 쪽 사유까지 같이 지워버리면 안 됨). LLM이 자체적으로
    # 매긴 ambiguous/notes는 안 믿는다 - 아래 수량/가격/거래소 각각을 직접 검증해서 issues를 채운다.
    issues = []

    if not isinstance(quantity, (int, float)):
        fallback_quantity = _extract_quantity_fallback(text)
        if fallback_quantity is not None:
            quantity = fallback_quantity
        else:
            issues.append("수량을 확인하지 못했습니다. 직접 입력해주세요.")

    price_from_text = _extract_price_fallback(text, provisional_market)
    if _MARKET_KEYWORD_RE.search(text):
        order_type = "MARKET"
    elif _LIMIT_KEYWORD_RE.search(text):
        order_type = "LIMIT"
    elif price_from_text is None and not isinstance(price, (int, float)):
        order_type = "MARKET"  # 키워드도 없고 가격도 전혀 없으면 지정가가 성립하지 않음

    if order_type == "LIMIT":
        if not isinstance(price, (int, float)) and price_from_text is not None:
            price = price_from_text
        if not isinstance(price, (int, float)):
            issues.append("지정가를 확인하지 못했습니다. 직접 입력해주세요.")
    else:
        price = None  # 시장가는 가격이 없다 (LLM이 헷갈려서 값을 넣었어도 무시)

    # exchange는 "해외 종목 + 메리츠" 조합에서만 의미가 있고, 틀리면 다른 종목으로 체결될 수 있는
    # 위험한 값이라(MeritzTradePanel의 기존 경고 참고) LLM 추측을 쓰지 않는다. 메리츠 종목정보(.mst)에
    # 이미 심볼별 상장 거래소가 들어있어 그걸 먼저 쓰고(네트워크 호출 없이 즉시 확정 - provisional_market을
    # LLM이 잘못 KR로 적었어도 이 조회 자체가 "해외 종목이 맞다"는 독립적인 증거라 영향받지 않음),
    # 거기 없는 심볼일 때만(그리고 market이 US로 보일 때만) 메리츠 API로 실측 조회해서 보정한다.
    exchange = None
    if broker == "MERITZ":
        exchange = master_exchange or meritz_stock_master.lookup_overseas_exchange(symbol)
        if not exchange and provisional_market == "US":
            try:
                manager = auth_service.get_user_meritz_manager(user)
                matches = await meritz_client.detect_overseas_exchange(symbol, manager=manager)
            except HTTPException:
                matches = []
            if len(matches) == 1:
                exchange = matches[0]
            elif len(matches) > 1:
                issues.append("여러 거래소에 중복 상장되어 있어 자동으로 거래소를 정하지 못했습니다. 직접 선택해주세요.")
            else:
                issues.append("거래소를 자동으로 확인하지 못했습니다. 직접 선택해주세요.")

    ambiguous = bool(issues)
    notes = " / ".join(issues) if issues else None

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

    # market도 exchange와 같은 이유로 LLM 추측을 곧이곧대로 믿지 않는다 - 토스 실제 조회로 currency가
    # 검증됐으면(verified) 그걸 그대로 market으로 쓴다. 기존엔 "parsed.get(market) or ..."라서 LLM이
    # "KR"이라고 (틀리게) 적으면 truthy라 뒤의 currency 보정이 아예 발동을 안 해, currency=USD로
    # 검증까지 해놓고도 market="KR"로 나가 메리츠 국내 주문 엔드포인트로 잘못 제출되는 버그가 있었다.
    if verified and currency in ("KRW", "USD"):
        market = "US" if currency == "USD" else "KR"
    else:
        market = str(parsed.get("market") or provisional_market).upper()
        if market not in ("KR", "US"):
            market = provisional_market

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
