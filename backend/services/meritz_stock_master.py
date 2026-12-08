# services/meritz_stock_master.py
# 메리츠 Open API가 공개로 제공하는 종목정보 마스터 파일(.mst)을 받아 "한글 종목명 -> 코드/거래소"
# 로컬 조회 테이블을 만든다. 자연어 주문에서 LLM에게 종목코드/영문명을 추측시키는 대신(틀리기 쉬움 -
# 예: "엔비디아"를 "엔브리지"로 착각한 사례 확인됨) 메리츠가 실제로 거래 지원하는 종목의 공식 한글명을
# 사용자 문장에서 그대로 찾아 매칭한다. 네트워크/모델에 의존하지 않는 가장 신뢰도 높은 1차 수단이라
# nl_order_service가 이 모듈을 LLM 호출보다 먼저 쓴다.
import logging
from typing import Dict, Optional, Tuple
import httpx

logger = logging.getLogger(__name__)

_BASE_URL = "https://openapi.imeritz.com/stock-info/download"

# 국내(코스피/코스닥) 고정폭 포맷 - 바이트 오프셋: [0:6]=종목코드, [9:21]=ISIN, [21:61]=종목명(40바이트,
# EUC-KR). 뒤쪽 필드들(시가총액순위/등락률 등)은 우리 용도(코드/이름 매칭)에 필요 없어서 파싱하지 않는다.
_KR_CODE_END = 6
_KR_NAME_START = 21
_KR_NAME_END = 61

# 해외 포맷은 백틱(`) 구분 텍스트: 거래소약어`티커`한글명`영문명`...
_OVERSEAS_EXCHANGE_SHORT_TO_NAME = {"OQ": "NASDAQ", "NY": "NYSE", "AX": "AMEX"}

_kr_name_to_code: Dict[str, str] = {}
_overseas_name_to_entry: Dict[str, Tuple[str, str]] = {}  # 한글명 -> (심볼, 거래소)
_overseas_symbol_to_exchange: Dict[str, str] = {}  # 심볼 -> 거래소 (라이브 감지 API를 대체)
_loaded = False


def _parse_kr_file(data: bytes) -> Dict[str, str]:
    result: Dict[str, str] = {}
    for line in data.split(b"\n"):
        if len(line) < _KR_NAME_END:
            continue
        code = line[:_KR_CODE_END].decode("ascii", errors="ignore").strip()
        name = line[_KR_NAME_START:_KR_NAME_END].decode("euc-kr", errors="ignore").strip()
        if code and name:
            result[name] = code
    return result


def _parse_overseas_file(data: bytes) -> Tuple[Dict[str, Tuple[str, str]], Dict[str, str]]:
    by_name: Dict[str, Tuple[str, str]] = {}
    symbol_to_exchange: Dict[str, str] = {}
    for line in data.split(b"\n"):
        fields = line.split(b"`")
        if len(fields) < 4:
            continue
        exchange = _OVERSEAS_EXCHANGE_SHORT_TO_NAME.get(fields[0].decode("ascii", errors="ignore").strip())
        symbol = fields[1].decode("ascii", errors="ignore").strip()
        korean_name = fields[2].decode("euc-kr", errors="ignore").strip()
        if not symbol or not exchange:
            continue
        symbol_to_exchange.setdefault(symbol, exchange)
        if korean_name:
            by_name[korean_name] = (symbol, exchange)
    return by_name, symbol_to_exchange


async def _fetch(path: str) -> bytes:
    async with httpx.AsyncClient() as client:
        resp = await client.get(f"{_BASE_URL}/{path}", timeout=30.0)
        resp.raise_for_status()
        return resp.content


async def refresh() -> None:
    """서버 시작 시 한 번 불러온다. 공개 다운로드라 메리츠 API 인증(토큰/MAC)이 필요 없다."""
    global _kr_name_to_code, _overseas_name_to_entry, _overseas_symbol_to_exchange, _loaded
    try:
        kospi = await _fetch("kospi")
        kosdaq = await _fetch("kosdaq")
        exst = await _fetch("exst")
    except Exception as e:
        logger.error(f"[MeritzStockMaster] 종목정보 파일을 받지 못했습니다: {e}")
        return

    kr_map = _parse_kr_file(kospi)
    kr_map.update(_parse_kr_file(kosdaq))
    overseas_by_name, overseas_symbol_to_exchange = _parse_overseas_file(exst)

    _kr_name_to_code = kr_map
    _overseas_name_to_entry = overseas_by_name
    _overseas_symbol_to_exchange = overseas_symbol_to_exchange
    _loaded = True
    logger.info(
        f"[MeritzStockMaster] 로드 완료 - 국내 {len(kr_map)}종목, 해외 {len(overseas_by_name)}종목(한글명 기준)"
    )


def lookup_kr_by_name(text: str) -> Optional[str]:
    """문장(text) 안에 메리츠 공식 한글 종목명이 등장하면 그 코드를 반환한다. 여러 종목명이 동시에
    부분일치하면(예: "삼성전자"와 "삼성전자우") 더 길게(구체적으로) 일치하는 쪽을 우선한다."""
    best_name, best_code = None, None
    for name, code in _kr_name_to_code.items():
        if name and name in text:
            if best_name is None or len(name) > len(best_name):
                best_name, best_code = name, code
    return best_code


def lookup_overseas_by_name(text: str) -> Optional[Tuple[str, str]]:
    best_name, best_entry = None, None
    for name, entry in _overseas_name_to_entry.items():
        if name and name in text:
            if best_name is None or len(name) > len(best_name):
                best_name, best_entry = name, entry
    return best_entry


def lookup_overseas_exchange(symbol: str) -> Optional[str]:
    return _overseas_symbol_to_exchange.get(symbol.upper())


def is_loaded() -> bool:
    return _loaded
