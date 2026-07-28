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
