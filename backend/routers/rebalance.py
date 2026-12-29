# routers/rebalance.py
import json
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import models
import schemas
import security
from database import get_db
from services import auth_service, rebalance_service

router = APIRouter(prefix="/api/v1/rebalance", tags=["rebalance"])


@router.get("/targets", response_model=List[schemas.RebalanceTargetResponse])
async def read_targets(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    plan = await rebalance_service.compute_plan(db, current_user)
    return [
        schemas.RebalanceTargetResponse(
            symbol=item["symbol"],
            name=item["name"],
            currency=item["currency"],
            broker=item.get("broker", "TOSS"),
            currentWeightPct=item["currentWeightPct"],
            targetWeightPct=item["targetWeightPct"],
            driftPct=item["driftPct"],
            action=item["action"],
            tradeValueKrw=item["tradeValueKrw"],
            tradeValueUsd=item["tradeValueUsd"],
            estimatedQuantity=item["estimatedQuantity"],
            estimatedFeeKrw=item["estimatedFeeKrw"],
            note=item["note"],
        )
        for item in plan
    ]


@router.put("/targets", response_model=List[schemas.RebalanceTargetResponse])
async def update_targets(
    payload: schemas.RebalanceTargetsUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    symbols = [t.symbol for t in payload.targets]
    if len(symbols) != len(set(symbols)):
        raise HTTPException(status_code=400, detail="같은 종목을 중복해서 지정할 수 없습니다.")

    db.query(models.RebalanceTarget).filter(models.RebalanceTarget.user_id == current_user.id).delete()
    for t in payload.targets:
        db.add(models.RebalanceTarget(user_id=current_user.id, symbol=t.symbol, target_weight_pct=t.targetWeightPct, broker=t.broker))
    db.commit()

    plan = await rebalance_service.compute_plan(db, current_user)
    return [
        schemas.RebalanceTargetResponse(
            symbol=item["symbol"],
            name=item["name"],
            currency=item["currency"],
            broker=item.get("broker", "TOSS"),
            currentWeightPct=item["currentWeightPct"],
            targetWeightPct=item["targetWeightPct"],
            driftPct=item["driftPct"],
            action=item["action"],
            tradeValueKrw=item["tradeValueKrw"],
            tradeValueUsd=item["tradeValueUsd"],
            estimatedQuantity=item["estimatedQuantity"],
            estimatedFeeKrw=item["estimatedFeeKrw"],
            note=item["note"],
        )
        for item in plan
    ]


@router.get("/settings", response_model=schemas.RebalanceSettingsResponse)
def read_settings(current_user: models.User = Depends(auth_service.get_current_user)):
    return schemas.RebalanceSettingsResponse(
        mode=current_user.rebalance_mode,
        scope=current_user.rebalance_scope,
        driftThresholdPct=current_user.rebalance_drift_threshold_pct,
        tradeCapKrw=current_user.rebalance_trade_cap_krw,
        scheduleTime=current_user.rebalance_schedule_time,
        intervalMonths=current_user.rebalance_interval_months or 1,
        splitFeeFree=current_user.rebalance_split_fee_free or False,
        hasSlackWebhook=bool(current_user.slack_webhook_url_encrypted),
        hasDiscordWebhook=bool(current_user.discord_webhook_url_encrypted),
    )


@router.put("/settings", response_model=schemas.RebalanceSettingsResponse)
def update_settings(
    payload: schemas.RebalanceSettingsUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    if payload.mode is not None:
        current_user.rebalance_mode = payload.mode
    if payload.scope is not None:
        current_user.rebalance_scope = payload.scope
    if payload.driftThresholdPct is not None:
        current_user.rebalance_drift_threshold_pct = payload.driftThresholdPct
    if payload.tradeCapKrw is not None:
        current_user.rebalance_trade_cap_krw = payload.tradeCapKrw
    if payload.scheduleTime is not None:
        current_user.rebalance_schedule_time = payload.scheduleTime
    if payload.intervalMonths is not None:
        current_user.rebalance_interval_months = payload.intervalMonths
    if payload.splitFeeFree is not None:
        current_user.rebalance_split_fee_free = payload.splitFeeFree
    if payload.slackWebhookUrl is not None:
        current_user.slack_webhook_url_encrypted = (
            security.encrypt_value(payload.slackWebhookUrl) if payload.slackWebhookUrl else None
        )
    if payload.discordWebhookUrl is not None:
        current_user.discord_webhook_url_encrypted = (
            security.encrypt_value(payload.discordWebhookUrl) if payload.discordWebhookUrl else None
        )

    db.commit()
    db.refresh(current_user)
    return schemas.RebalanceSettingsResponse(
        mode=current_user.rebalance_mode,
        scope=current_user.rebalance_scope,
        driftThresholdPct=current_user.rebalance_drift_threshold_pct,
        tradeCapKrw=current_user.rebalance_trade_cap_krw,
        scheduleTime=current_user.rebalance_schedule_time,
        intervalMonths=current_user.rebalance_interval_months or 1,
        splitFeeFree=current_user.rebalance_split_fee_free or False,
        hasSlackWebhook=bool(current_user.slack_webhook_url_encrypted),
        hasDiscordWebhook=bool(current_user.discord_webhook_url_encrypted),
    )


# ============================================================
# ⚠️ AUTO 모드에서는 실제 토스 계좌에 매수/매도 주문이 나갑니다.
# ============================================================
@router.post("/run", response_model=schemas.RebalanceRunEntry)
async def run_now(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.rebalance_mode == "OFF":
        raise HTTPException(status_code=400, detail="리밸런싱이 꺼져 있습니다. 설정에서 알림만 또는 자동실행을 켜주세요.")

    plan = await rebalance_service.compute_plan(db, current_user)
    run = await rebalance_service.execute_plan(db, current_user, plan, mode=current_user.rebalance_mode, trigger="MANUAL")
    return schemas.RebalanceRunEntry(
        id=run.id,
        executedAt=run.executed_at,
        mode=run.mode,
        trigger=run.trigger,
        status=run.status,
        details=json.loads(run.details),
    )


@router.get("/runs", response_model=List[schemas.RebalanceRunEntry])
def read_runs(
    limit: int = Query(20, ge=1, le=100),
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    runs = (
        db.query(models.RebalanceRun)
        .filter(models.RebalanceRun.user_id == current_user.id)
        .order_by(models.RebalanceRun.executed_at.desc())
        .limit(limit)
        .all()
    )
    return [
        schemas.RebalanceRunEntry(
            id=run.id,
            executedAt=run.executed_at,
            mode=run.mode,
            trigger=run.trigger,
            status=run.status,
            details=json.loads(run.details),
        )
        for run in runs
    ]


@router.delete("/runs/{run_id}")
def delete_run(
    run_id: int,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    run = db.query(models.RebalanceRun).filter(
        models.RebalanceRun.id == run_id, models.RebalanceRun.user_id == current_user.id
    ).first()
    if not run:
        raise HTTPException(status_code=404, detail="실행 이력을 찾을 수 없습니다.")
    db.delete(run)
    db.commit()
    return {"status": "success"}
