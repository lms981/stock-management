# backend/routers/meritz.py
import asyncio
from datetime import datetime, timedelta
from typing import Any, Dict, Optional
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import models
from database import get_db
from services import auth_service
from services.meritz_portfolio_service import _strip_overseas_suffix
import meritz_client

router = APIRouter()

KST_OFFSET = timedelta(hours=9)


def _today_kst_str() -> str:
    return (datetime.utcnow() + KST_OFFSET).strftime("%Y%m%d")


# 종목 캔들(일봉/분봉) 조회 - 읽기 전용
@router.get("/candles/{symbol}")
async def read_candles(
    symbol: str,
    overseas: bool = Query(False),
    mrkt_cls_code: str = Query("OQ", description="해외만 사용 - 거래소 구분 (OVERSEAS_MARKET_CLS_CODES 참고)"),
    interval: str = Query("1d", pattern="^(1d|1m)$", description="1d=일봉, 1m=분봉"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    if overseas:
        if interval == "1m":
            result = await meritz_client.get_overseas_minute_candles(symbol, mrkt_cls_code=mrkt_cls_code, manager=manager)
        else:
            result = await meritz_client.get_overseas_candles(symbol, mrkt_cls_code=mrkt_cls_code, manager=manager)
    else:
        if interval == "1m":
            result = await meritz_client.get_minute_candles(symbol, manager=manager)
        else:
            result = await meritz_client.get_candles(symbol, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "캔들 데이터를 가져오지 못했습니다."))
    return result.get("data", [])


# 매수/매도 호가 조회 - 읽기 전용
@router.get("/orderbook/{symbol}")
async def read_orderbook(
    symbol: str,
    overseas: bool = Query(False),
    mrkt_cls_code: str = Query("OQ"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    if overseas:
        result = await meritz_client.get_overseas_orderbook(symbol, mrkt_cls_code=mrkt_cls_code, manager=manager)
    else:
        result = await meritz_client.get_orderbook(symbol, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "호가 정보를 가져오지 못했습니다."))
    return result.get("data", {})


# 현재가 + 전일대비등락률 조회 - 메리츠 현재가 응답에 등락률(prdy_ctrt)이 바로 포함되어 있어 토스처럼 별도 계산이 필요 없음
@router.get("/quote/{symbol}")
async def read_quote(
    symbol: str,
    overseas: bool = Query(False),
    mrkt_cls_code: str = Query("OQ"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    if overseas:
        result = await meritz_client.get_overseas_prices(symbol, mrkt_cls_code=mrkt_cls_code, manager=manager)
    else:
        result = await meritz_client.get_prices(symbol, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=404, detail=result.get("rsp_msg") or result.get("message", "종목의 현재가를 가져오지 못했습니다."))

    data = result.get("data") or {}
    price_field = "prpr" if overseas else "stck_prpr"
    return {
        "symbol": symbol,
        "currency": "USD" if overseas else "KRW",
        "lastPrice": float(data.get(price_field) or 0),
        "changeRatePct": float(data["prdy_ctrt"]) if data.get("prdy_ctrt") not in (None, "") else None,
    }


# 등락률 상위 조회 (국내) - 읽기 전용
@router.get("/rankings/price-change")
async def read_price_change_ranking(
    div_cls_code: str = Query("7", description="7=상승률, 8=하락률, 0=상한가, 4=하한가 등"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.get_price_change_ranking(div_cls_code=div_cls_code, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "랭킹 정보를 가져오지 못했습니다."))
    return result.get("data", [])


# 해외주식 거래량 상위 조회 - 읽기 전용
@router.get("/rankings/overseas-volume")
async def read_overseas_volume_ranking(
    ntnl_code: str = Query("US"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.get_overseas_volume_ranking(ntnl_code=ntnl_code, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "랭킹 정보를 가져오지 못했습니다."))
    return result.get("data", [])


# 특정 종목의 매도 가능 수량 조회 - 메리츠는 전용 API가 없어 DB에 동기화된 보유수량으로 대체 (참고용)
@router.get("/sellable-quantity/{symbol}")
def read_sellable_quantity(
    symbol: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    asset = db.query(models.Asset).filter(models.Asset.user_id == current_user.id, models.Asset.symbol == symbol).first()
    return {"symbol": symbol, "sellableQuantity": (asset.meritz_quantity or 0.0) if asset else 0.0}


# 국내 현금 매수 가능 수량 조회 (메리츠가 가격·수수료까지 반영해 직접 계산한 값을 그대로 씀).
# 메리츠는 정수 주수만 거래 가능해 이미 정수로 내려온다. 해외는 종목별 추정 API가 없어
# /api/v1/exchange/meritz-settlement의 orderableUsd를 가격으로 나눠 프론트에서 직접 계산한다.
@router.get("/buying-power/{symbol}")
async def read_buying_power(
    symbol: str,
    price: str = Query(...),
    orderType: str = Query(..., pattern="^(LIMIT|MARKET)$"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    oder_cls_code = "05" if orderType == "MARKET" else "01"
    oder_unpr = "0" if orderType == "MARKET" else price
    result = await meritz_client.get_buying_power(symbol, oder_unpr, oder_cls_code=oder_cls_code, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "매수 가능 금액을 가져오지 못했습니다."))
    data = result.get("data") or {}
    return {"symbol": symbol, "buyableQuantity": int(data.get("cash_oder_able_qty") or 0)}


# 해외종목 상장 거래소 자동 감지 - 실제 감지 로직은 meritz_client.detect_overseas_exchange 참고
# (nl_order_service의 자연어 주문도 이 함수를 그대로 공유해서 씀).
@router.get("/detect-exchange/{symbol}")
async def detect_exchange(symbol: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    matches = await meritz_client.detect_overseas_exchange(symbol, manager=manager)
    return {"matches": matches}


# ============================================================
# ⚠️ 아래는 실제 매수/매도를 실행하는 민감한 API입니다.
# 메리츠 Open API 명세(meritzapi.json)의 필드명을 그대로 받습니다 (symbol/side 같은 앱 공통 스키마로
# 변환하지 않음 - 국내/해외, 주문구분코드/거래소코드가 토스와 전혀 달라 잘못된 변환이 더 위험하다고 판단).
# ============================================================

@router.post("/orders")
async def place_order(
    side: str = Query(..., pattern="^(BUY|SELL)$"),
    overseas: bool = Query(False),
    order_payload: Dict[str, Any] = Body(...),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    if overseas:
        result = await meritz_client.create_overseas_order(side, order_payload, manager=manager)
    else:
        result = await meritz_client.create_order(side, order_payload, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "주문 생성에 실패했습니다."))
    return result.get("data", result)


@router.post("/orders/cancel")
async def cancel_order_endpoint(
    overseas: bool = Query(False),
    order_payload: Dict[str, Any] = Body(...),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    if overseas:
        result = await meritz_client.cancel_overseas_order(order_payload, manager=manager)
    else:
        result = await meritz_client.cancel_order(order_payload, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "주문 취소에 실패했습니다."))
    return result.get("data", result)


# 국내주식 주문내역 조회 - 메리츠는 하루 단위로만 조회되므로(oder_date), 기본값은 오늘(KST)
@router.get("/orders")
async def read_orders(
    oder_date: Optional[str] = Query(None, description="YYYYMMDD, 미지정 시 오늘(KST)"),
    symbol: Optional[str] = None,
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.list_orders(oder_date or _today_kst_str(), symbol=symbol, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "주문 내역 조회에 실패했습니다."))
    return result.get("data", [])


# 해외주식 당일 주문체결내역 조회
@router.get("/orders/overseas-today")
async def read_overseas_orders_today(current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.list_overseas_orders(manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "주문 내역 조회에 실패했습니다."))
    return result.get("data", [])


# 종목별 주문내역(최근) - 토스처럼 "오늘"에 한정하지 않고 최근 주문을 보여준다. 국내는 메리츠 API가
# 하루 단위로만 조회돼서(list_orders) 최근 N일을 동시에 조회해 합치고, 해외는 기간 조회 API가
# 있지만 종목 필터가 없어 받아온 뒤 거래소 접미사를 떼고 종목코드로 걸러낸다.
_DOMESTIC_HISTORY_LOOKBACK_DAYS = 14
_OVERSEAS_HISTORY_LOOKBACK_DAYS = 90
_MAX_HISTORY_ROWS = 20


@router.get("/orders/history")
async def read_orders_history(
    symbol: str = Query(...),
    overseas: bool = Query(False),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    today = datetime.utcnow() + KST_OFFSET

    if overseas:
        start = (today - timedelta(days=_OVERSEAS_HISTORY_LOOKBACK_DAYS)).strftime("%Y%m%d")
        end = today.strftime("%Y%m%d")
        rows: list = []
        tr_cont, tr_cont_key = None, None
        for _ in range(5):  # 안전장치: 최대 5페이지(150건)
            result = await meritz_client.list_overseas_orders_history(start, end, tr_cont=tr_cont, tr_cont_key=tr_cont_key, manager=manager)
            if meritz_client.is_error(result):
                raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "주문 내역 조회에 실패했습니다."))
            page = result.get("data") or []
            rows.extend(r for r in page if _strip_overseas_suffix(r.get("iscd") or "") == symbol)
            if result.get("tr_cont") != "1":
                break
            tr_cont, tr_cont_key = "1", result.get("tr_cont_key")
        rows.sort(key=lambda r: r.get("cntg_ymdh") or r.get("oder_exec_ymdh") or "", reverse=True)
        return rows[:_MAX_HISTORY_ROWS]

    dates = [(today - timedelta(days=i)).strftime("%Y%m%d") for i in range(_DOMESTIC_HISTORY_LOOKBACK_DAYS)]
    results = await asyncio.gather(*(meritz_client.list_orders(d, symbol=symbol, manager=manager) for d in dates))
    rows = []
    for d, result in zip(dates, results):
        if meritz_client.is_error(result):
            continue  # 휴장일 등으로 조회할 자료가 없는 날은 조용히 건너뜀
        for row in result.get("data") or []:
            row["_oder_date"] = d  # 이 응답엔 날짜 필드가 없어 조회에 쓴 날짜를 직접 붙여준다
            rows.append(row)
    rows.sort(key=lambda r: (r["_oder_date"], str(r.get("oder_pros_sta_time") or "")), reverse=True)
    return rows[:_MAX_HISTORY_ROWS]


# ============================================================
# 환전 - 토스엔 없는 기능. 적용환율 조회 -> 신청 2단계로 분리되어 있다 (적용환율 조회에서 받은 환율을
# 그대로 신청에 넘겨야 함, meritz_client.apply_forex_exchange 문서 참고).
# ============================================================

@router.get("/forex/applied-rate")
async def read_forex_applied_rate(
    crcd: str = Query("USD"),
    mnec_clcd: str = Query("1", pattern="^[12]$", description="1=외화 매수(원화→외화), 2=외화 매도(외화→원화)"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.get_forex_applied_rate(crcd, mnec_clcd=mnec_clcd, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "적용환율 조회에 실패했습니다."))
    return result.get("data", {})


# ⚠️ 실제 자산에 영향을 주는 민감한 API입니다.
@router.post("/forex/exchanges")
async def apply_forex_exchange_endpoint(
    exchange_payload: Dict[str, Any],
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.apply_forex_exchange(exchange_payload, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=400, detail=result.get("rsp_msg") or result.get("message", "환전 신청에 실패했습니다."))
    return result.get("data", result)


@router.get("/forex/history")
async def read_forex_history(
    iqry_sta_date: str = Query(..., description="YYYYMMDD"),
    iqry_fin_date: str = Query(..., description="YYYYMMDD"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_meritz_manager(current_user)
    result = await meritz_client.get_forex_history(iqry_sta_date, iqry_fin_date, manager=manager)
    if meritz_client.is_error(result):
        raise HTTPException(status_code=502, detail=result.get("rsp_msg") or result.get("message", "환전 내역 조회에 실패했습니다."))
    return result.get("data", [])
