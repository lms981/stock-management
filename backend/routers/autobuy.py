# routers/autobuy.py
import json
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import models
import schemas
from database import get_db
from services import auth_service, autobuy_service
from toss_client import get_us_market_calendar

router = APIRouter(prefix="/api/v1/autobuy", tags=["autobuy"])


def _to_response(plan: models.AutoBuyPlan) -> schemas.AutoBuyPlanResponse:
    return schemas.AutoBuyPlanResponse(
        id=plan.id,
        symbol=plan.symbol,
        name=plan.name,
        buyMode=plan.buy_mode,
        amountUsd=plan.amount_usd,
        quantity=plan.quantity,
        broker=plan.broker or "TOSS",
        frequency=plan.frequency,
        weekday=plan.weekday,
        dayOfMonth=plan.day_of_month,
        intervalDays=plan.interval_days,
        scheduleTime=plan.schedule_time,
        splitFeeFree=plan.split_fee_free,
        enabled=plan.enabled,
        lastRunDate=plan.last_run_date,
        createdAt=plan.created_at,
    )


def _to_run_entry(run: models.AutoBuyRun) -> schemas.AutoBuyRunEntry:
    return schemas.AutoBuyRunEntry(
        id=run.id,
        planId=run.plan_id,
        symbol=run.symbol,
        executedAt=run.executed_at,
        trigger=run.trigger,
        status=run.status,
        details=json.loads(run.details),
    )


# AMOUNT(소수점) 모드는 정규장 시간에만 유효 - 오늘 기준 정규장 시간대로 소프트 검증한다.
# (서머타임 경계가 날마다 미세하게 바뀔 수 있어 실제 실행 시점에는 autobuy_service.execute_plan이 다시 정확히 검사)
async def _validate_amount_schedule_time(schedule_time: str, manager) -> None:
    result = await get_us_market_calendar(manager=manager)
    if result.get("status") == "ERROR":
        return
    today = result.get("result", {}).get("today", {})
    regular = today.get("regularMarket")
    if not regular:
        return  # 오늘이 휴장일이면 검증 스킵

    start_hm = regular["startTime"][11:16]
    end_hm = regular["endTime"][11:16]
    if start_hm <= end_hm:
        in_range = start_hm <= schedule_time <= end_hm
    else:  # 자정을 넘어가는 구간 (예: 22:30 ~ 05:00)
        in_range = schedule_time >= start_hm or schedule_time <= end_hm

    if not in_range:
        raise HTTPException(
            status_code=400,
            detail=f"금액(소수점) 매수는 정규장 시간({start_hm}~{end_hm}, 오늘 기준)에만 가능합니다.",
        )


@router.get("/plans", response_model=List[schemas.AutoBuyPlanResponse])
def read_plans(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    plans = db.query(models.AutoBuyPlan).filter(models.AutoBuyPlan.user_id == current_user.id).all()
    return [_to_response(p) for p in plans]


@router.post("/plans", response_model=schemas.AutoBuyPlanResponse)
async def create_plan(
    payload: schemas.AutoBuyPlanCreate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    if payload.broker == "MERITZ" and (payload.buyMode == "AMOUNT" or not payload.symbol.isdigit()):
        raise HTTPException(status_code=400, detail="메리츠 해외주식(또는 금액 기반 소수점 매수)은 거래소 지정이 필요해 자동매수를 지원하지 않습니다.")

    if payload.buyMode == "AMOUNT":
        manager = auth_service.get_user_toss_manager(current_user)
        await _validate_amount_schedule_time(payload.scheduleTime, manager)

    plan = models.AutoBuyPlan(
        user_id=current_user.id,
        symbol=payload.symbol,
        name=payload.name,
        buy_mode=payload.buyMode,
        amount_usd=payload.amountUsd,
        quantity=payload.quantity,
        broker=payload.broker,
        frequency=payload.frequency,
        weekday=payload.weekday,
        day_of_month=payload.dayOfMonth,
        interval_days=payload.intervalDays,
        schedule_time=payload.scheduleTime,
        split_fee_free=payload.splitFeeFree,
        enabled=payload.enabled,
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return _to_response(plan)


@router.put("/plans/{plan_id}", response_model=schemas.AutoBuyPlanResponse)
async def update_plan(
    plan_id: int,
    payload: schemas.AutoBuyPlanUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    plan = db.query(models.AutoBuyPlan).filter(
        models.AutoBuyPlan.id == plan_id, models.AutoBuyPlan.user_id == current_user.id
    ).first()
    if not plan:
        raise HTTPException(status_code=404, detail="플랜을 찾을 수 없습니다.")

    if payload.broker == "MERITZ" and (payload.buyMode == "AMOUNT" or not payload.symbol.isdigit()):
        raise HTTPException(status_code=400, detail="메리츠 해외주식(또는 금액 기반 소수점 매수)은 거래소 지정이 필요해 자동매수를 지원하지 않습니다.")

    if payload.buyMode == "AMOUNT":
        manager = auth_service.get_user_toss_manager(current_user)
        await _validate_amount_schedule_time(payload.scheduleTime, manager)

    plan.symbol = payload.symbol
    plan.name = payload.name
    plan.buy_mode = payload.buyMode
    plan.amount_usd = payload.amountUsd
    plan.quantity = payload.quantity
    plan.broker = payload.broker
    plan.frequency = payload.frequency
    plan.weekday = payload.weekday
    plan.day_of_month = payload.dayOfMonth
    plan.interval_days = payload.intervalDays
    plan.schedule_time = payload.scheduleTime
    plan.split_fee_free = payload.splitFeeFree
    plan.enabled = payload.enabled

    db.commit()
    db.refresh(plan)
    return _to_response(plan)


@router.delete("/plans/{plan_id}")
def delete_plan(
    plan_id: int,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    plan = db.query(models.AutoBuyPlan).filter(
        models.AutoBuyPlan.id == plan_id, models.AutoBuyPlan.user_id == current_user.id
    ).first()
    if not plan:
        raise HTTPException(status_code=404, detail="플랜을 찾을 수 없습니다.")
    db.delete(plan)
    db.commit()
    return {"status": "success"}


# ============================================================
# ⚠️ 실제 토스 계좌에 매수 주문이 나가는 민감한 API입니다.
# ============================================================
@router.post("/plans/{plan_id}/run", response_model=schemas.AutoBuyRunEntry)
async def run_plan_now(
    plan_id: int,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    plan = db.query(models.AutoBuyPlan).filter(
        models.AutoBuyPlan.id == plan_id, models.AutoBuyPlan.user_id == current_user.id
    ).first()
    if not plan:
        raise HTTPException(status_code=404, detail="플랜을 찾을 수 없습니다.")

    run = await autobuy_service.execute_plan(db, current_user, plan, trigger="MANUAL")
    return _to_run_entry(run)


@router.get("/runs", response_model=List[schemas.AutoBuyRunEntry])
def read_runs(
    plan_id: Optional[int] = None,
    limit: int = Query(20, ge=1, le=100),
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(models.AutoBuyRun).filter(models.AutoBuyRun.user_id == current_user.id)
    if plan_id is not None:
        query = query.filter(models.AutoBuyRun.plan_id == plan_id)
    runs = query.order_by(models.AutoBuyRun.executed_at.desc()).limit(limit).all()
    return [_to_run_entry(r) for r in runs]


@router.delete("/runs/{run_id}")
def delete_run(
    run_id: int,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    run = db.query(models.AutoBuyRun).filter(
        models.AutoBuyRun.id == run_id, models.AutoBuyRun.user_id == current_user.id
    ).first()
    if not run:
        raise HTTPException(status_code=404, detail="실행 이력을 찾을 수 없습니다.")
    db.delete(run)
    db.commit()
    return {"status": "success"}
