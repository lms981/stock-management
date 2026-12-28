import asyncio
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
import services
import schemas, models
from services import auth_service
from toss_client import (
    get_candles,
    get_primary_account_seq,
    create_order,
    cancel_order,
    get_order,
    list_orders,
    get_stocks,
    get_prices,
    get_rankings,
    get_sellable_quantity,
    get_buying_power,
    get_holdings,
    get_orderbook,
    create_conditional_order,
    list_conditional_orders,
    cancel_conditional_order,
)

router = APIRouter()

@router.get("/sync")
async def sync_toss_portfolio(current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    return await services.portfolio_service.sync_toss_portfolio(manager=manager)

@router.post("/auth/token")
async def get_toss_access_token():
    return await services.portfolio_service.get_toss_access_token()

# 종목 캔들(OHLC) 차트 데이터 조회 - 읽기 전용, 계좌 정보 불필요
@router.get("/candles/{symbol}")
async def read_candles(
    symbol: str,
    interval: str = Query("1d", pattern="^(1m|1d)$"),
    count: int = Query(100, ge=1, le=200),
    before: Optional[str] = None,
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_toss_manager(current_user)
    result = await get_candles(symbol, interval=interval, count=count, before=before, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "캔들 데이터를 가져오지 못했습니다."))
    return result.get("result", result)


# 매수/매도 호가 및 잔량 조회 - 읽기 전용, 계좌 정보 불필요
@router.get("/orderbook/{symbol}")
async def read_orderbook(symbol: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    result = await get_orderbook(symbol, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "호가 정보를 가져오지 못했습니다."))
    return result.get("result", result)


# 임의 심볼(보유 여부 무관)의 실시간가 + 등락률 조회.
# 토스 /api/v1/prices 응답에는 등락률 필드가 없어서, 실시간가 대비 전일 종가(1일봉 캔들)로 직접 계산한다.
# (휴장일 등으로 당일 캔들이 아직 없으면 최근 두 캔들 간 등락률이 되어 실제와 다를 수 있음)
@router.get("/quote/{symbol}")
async def read_quote(symbol: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    prices_result, candles_result = await asyncio.gather(
        get_prices(symbol, manager=manager),
        get_candles(symbol, interval="1d", count=2, manager=manager),
    )
    if prices_result.get("status") == "ERROR" or not prices_result.get("result"):
        raise HTTPException(status_code=404, detail="종목의 현재가를 가져오지 못했습니다.")

    price_info = prices_result["result"][0]
    last_price = float(price_info["lastPrice"])

    candles = candles_result.get("result", {}).get("candles", []) if candles_result.get("status") != "ERROR" else []
    change_rate_pct = None
    if len(candles) >= 2:
        prev_close = float(candles[1]["closePrice"])
        if prev_close > 0:
            change_rate_pct = (last_price - prev_close) / prev_close * 100

    return {
        "symbol": price_info["symbol"],
        "currency": price_info["currency"],
        "lastPrice": last_price,
        "changeRatePct": change_rate_pct,
    }


# 정확한 심볼로 종목 조회 (토스 API는 종목명 자유 검색을 지원하지 않아, 심볼 조회 + 랭킹 목록으로 대신함)
@router.get("/stocks")
async def read_stocks(
    symbols: str = Query(..., description="콤마로 구분된 심볼. 예: AAPL,005930"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_toss_manager(current_user)
    stocks_result, prices_result = await asyncio.gather(
        get_stocks(symbols, manager=manager),
        get_prices(symbols, manager=manager),
    )
    if stocks_result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=stocks_result.get("message", "종목 정보를 가져오지 못했습니다."))

    price_map = {p["symbol"]: p for p in prices_result.get("result", [])} if prices_result.get("status") != "ERROR" else {}

    return [
        {**stock, "lastPrice": price_map.get(stock["symbol"], {}).get("lastPrice")}
        for stock in stocks_result.get("result", [])
    ]


# 거래대금/거래량/급등락 랭킹 조회 (종목명은 /stocks로 별도 조회해 함께 붙여줌)
@router.get("/rankings")
async def read_rankings(
    type: str = Query(..., pattern="^(MARKET_TRADING_AMOUNT|MARKET_TRADING_VOLUME|TOP_GAINERS|TOP_LOSERS|TOSS_SECURITIES_TRADING_AMOUNT|TOSS_SECURITIES_TRADING_VOLUME)$"),
    marketCountry: str = Query(..., pattern="^(KR|US)$"),
    duration: str = Query("realtime", pattern="^(realtime|1d|1w|1mo|3mo|6mo|1y)$"),
    count: int = Query(50, ge=1, le=100),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_toss_manager(current_user)
    result = await get_rankings(type, marketCountry, duration=duration, count=count, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "랭킹 정보를 가져오지 못했습니다."))

    rankings = result.get("result", {}).get("rankings", [])
    if not rankings:
        return []

    symbols = ",".join(r["symbol"] for r in rankings)
    stocks_result = await get_stocks(symbols, manager=manager)
    name_map = {s["symbol"]: s["name"] for s in stocks_result.get("result", [])} if stocks_result.get("status") != "ERROR" else {}

    return [{**r, "name": name_map.get(r["symbol"], r["symbol"])} for r in rankings]


# 특정 종목의 매도 가능 수량 조회 - 매도 주문 전 참고용
@router.get("/sellable-quantity/{symbol}")
async def read_sellable_quantity(symbol: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await get_sellable_quantity(account_seq, symbol, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "매도 가능 수량을 가져오지 못했습니다."))
    return result.get("result", result)


# 매수 가능 금액(현금) 조회 - 최대 매수 수량은 프론트에서 (이 금액 / 가격)으로 계산
@router.get("/buying-power")
async def read_buying_power(currency: str = Query(..., pattern="^(KRW|USD)$"), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await get_buying_power(account_seq, currency, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "매수 가능 금액을 가져오지 못했습니다."))
    return result.get("result", result)


# 오늘 하루 주식 평가손익(환율 변동 제외, 순수 주가 등락분) - 토스가 계좌 단위로 이미 집계해서 내려줌
@router.get("/daily-profit-loss")
async def read_daily_profit_loss(current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await get_holdings(str(account_seq), None, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail=result.get("message", "보유 종목 정보를 가져오지 못했습니다."))

    daily = result.get("result", {}).get("dailyProfitLoss", {})
    amount = daily.get("amount", {})
    return {
        "amountKrw": float(amount.get("krw") or 0),
        "amountUsd": float(amount.get("usd") or 0),
        "rate": float(daily.get("rate") or 0),
    }


# ============================================================
# ⚠️ 아래는 실제 매수/매도를 실행하는 민감한 API입니다.
# 코드는 토스증권 Open API 공식 스펙(https://openapi.tossinvest.com)에 맞춰 구현되어 있지만,
# 실제 주문 실행 테스트는 반드시 사용자가 소액으로 직접 진행해야 합니다.
# ============================================================

@router.post("/orders")
async def place_order(order: schemas.OrderCreate, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    payload = order.model_dump(exclude_none=True)
    result = await create_order(account_seq, payload, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "주문 생성에 실패했습니다."))
    return result.get("result", result)

@router.post("/orders/{order_id}/cancel")
async def cancel_order_endpoint(order_id: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await cancel_order(account_seq, order_id, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "주문 취소에 실패했습니다."))
    return result.get("result", result)

@router.get("/orders/{order_id}")
async def read_order(order_id: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await get_order(account_seq, order_id, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "주문 조회에 실패했습니다."))
    return result.get("result", result)

@router.get("/orders")
async def read_orders(
    symbol: Optional[str] = None,
    status: Optional[str] = Query(None, pattern="^(OPEN|CLOSED)$"),
    limit: int = Query(20, ge=1, le=100),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    if status:
        result = await list_orders(account_seq, status=status, symbol=symbol, limit=limit, manager=manager)
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=400, detail=result.get("message", "주문 내역 조회에 실패했습니다."))
        return result.get("result", result)

    # status 미지정 시 대기중(OPEN) + 완료(CLOSED) 주문을 함께 조회해서 시간순으로 합쳐 반환
    open_result, closed_result = await asyncio.gather(
        list_orders(account_seq, status="OPEN", symbol=symbol, limit=limit, manager=manager),
        list_orders(account_seq, status="CLOSED", symbol=symbol, limit=limit, manager=manager),
    )
    for r in (open_result, closed_result):
        if r.get("status") == "ERROR":
            raise HTTPException(status_code=400, detail=r.get("message", "주문 내역 조회에 실패했습니다."))

    orders = open_result.get("result", {}).get("orders", []) + closed_result.get("result", {}).get("orders", [])
    orders.sort(key=lambda o: o.get("orderedAt", ""), reverse=True)
    return {"orders": orders[:limit], "nextCursor": closed_result.get("result", {}).get("nextCursor"), "hasNext": closed_result.get("result", {}).get("hasNext", False)}


# ============================================================
# ⚠️ 조건주문(SINGLE) - "이 가격 되면 자동 매수/매도" 예약 주문.
# 감시가(triggerPrice)에 도달하면 실제 주문이 자동 생성되는 민감한 API입니다.
# ============================================================

@router.post("/conditional-orders")
async def place_conditional_order(order: schemas.ConditionalOrderCreate, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    # 앱 스키마(flat)를 토스 API의 조건주문 스펙(SINGLE: {type, first: {orderSide, triggerPrice, orderPrice}})으로 변환
    payload = {
        "symbol": order.symbol,
        "type": "SINGLE",
        "quantity": order.quantity,
        "orderType": order.orderType,
        "expireDate": order.expireDate.isoformat(),
        "confirmHighValueOrder": order.confirmHighValueOrder,
        "first": {
            "orderSide": order.orderSide,
            "triggerPrice": order.triggerPrice,
            **({"orderPrice": order.orderPrice} if order.orderPrice else {}),
        },
    }
    if order.clientOrderId:
        payload["clientOrderId"] = order.clientOrderId

    result = await create_conditional_order(account_seq, payload, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "조건주문 생성에 실패했습니다."))
    return result.get("result", result)


@router.get("/conditional-orders")
async def read_conditional_orders(
    status: str = Query(..., pattern="^(OPEN|CLOSED)$"),
    symbol: Optional[str] = None,
    limit: int = Query(20, ge=1, le=100),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await list_conditional_orders(account_seq, status=status, symbol=symbol, limit=limit, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "조건주문 목록 조회에 실패했습니다."))
    return result.get("result", result)


@router.delete("/conditional-orders/{conditional_order_id}")
async def cancel_conditional_order_endpoint(conditional_order_id: str, current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    account_seq = await get_primary_account_seq(manager=manager)
    if not account_seq:
        raise HTTPException(status_code=400, detail="연동된 토스 계좌를 찾을 수 없습니다.")

    result = await cancel_conditional_order(account_seq, conditional_order_id, manager=manager)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message", "조건주문 취소에 실패했습니다."))
    return {"status": "success"}
