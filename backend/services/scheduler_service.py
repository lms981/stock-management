# services/scheduler_service.py
import asyncio
import calendar
import datetime
import logging
from typing import Optional
from database import SessionLocal
import models
from services import auth_service, db_portfolio_service, rebalance_service, autobuy_service

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 60
REBALANCE_CHECK_INTERVAL_SECONDS = 60
AUTOBUY_CHECK_INTERVAL_SECONDS = 60
DEFAULT_USER_ID = 1
KST_OFFSET = datetime.timedelta(hours=9)

_task: Optional[asyncio.Task] = None
_rebalance_task: Optional[asyncio.Task] = None
_autobuy_task: Optional[asyncio.Task] = None


async def _sync_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                user = db.query(models.User).filter(models.User.id == DEFAULT_USER_ID).first()
                if user:
                    manager = auth_service.get_user_toss_manager(user)
                    result = await db_portfolio_service.db_sync_toss_portfolio(db, user_id=user.id, manager=manager)
                    if result.get("status") == "ERROR":
                        logger.warning(f"[HoldingsSync] 자동 동기화 실패: {result.get('message')}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[HoldingsSync] 자동 동기화 중 예외 발생: {e}")

        await asyncio.sleep(SYNC_INTERVAL_SECONDS)


# 마지막 실행일에 사용자가 설정한 개월 수(interval_months)를 더한 날짜를 반환한다 (예: 1/31 + 1개월 -> 2/28)
def _add_months(d: datetime.date, months: int) -> datetime.date:
    month_index = d.month - 1 + months
    year = d.year + month_index // 12
    month = month_index % 12 + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return datetime.date(year, month, day)


# 매 분마다 깨어나서, 사용자가 설정한 시각(KST)이 지났고 마지막 실행일로부터 설정한 주기(개월)가 지났으면 리밸런싱을 1회 실행한다.
async def _rebalance_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                user = db.query(models.User).filter(models.User.id == DEFAULT_USER_ID).first()
                if user and user.rebalance_mode != "OFF" and user.rebalance_schedule_time:
                    now_kst = datetime.datetime.utcnow() + KST_OFFSET
                    today = now_kst.date()
                    today_str = today.strftime("%Y-%m-%d")
                    current_hm = now_kst.strftime("%H:%M")

                    if user.rebalance_last_run_date:
                        last_run = datetime.datetime.strptime(user.rebalance_last_run_date, "%Y-%m-%d").date()
                        due = today >= _add_months(last_run, user.rebalance_interval_months or 1)
                    else:
                        due = True

                    if due and current_hm >= user.rebalance_schedule_time:
                        manager = auth_service.get_user_toss_manager(user)
                        plan = await rebalance_service.compute_plan(db, user)
                        await rebalance_service.execute_plan(db, user, manager, plan, mode=user.rebalance_mode, trigger="SCHEDULED")
                        user.rebalance_last_run_date = today_str
                        db.commit()
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[Rebalance] 예약 실행 중 예외 발생: {e}")

        await asyncio.sleep(REBALANCE_CHECK_INTERVAL_SECONDS)


# 매 분마다 깨어나서, 켜져 있는 자동매수 플랜 중 오늘이 실행일이고 시각이 지났는데 아직 실행 안 한 것을 실행한다.
async def _autobuy_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                user = db.query(models.User).filter(models.User.id == DEFAULT_USER_ID).first()
                if user:
                    now_kst = datetime.datetime.utcnow() + KST_OFFSET
                    today_str = now_kst.strftime("%Y-%m-%d")
                    current_hm = now_kst.strftime("%H:%M")

                    plans = (
                        db.query(models.AutoBuyPlan)
                        .filter(models.AutoBuyPlan.user_id == user.id, models.AutoBuyPlan.enabled == True)  # noqa: E712
                        .all()
                    )
                    manager = None
                    for plan in plans:
                        if plan.last_run_date == today_str:
                            continue
                        if current_hm < plan.schedule_time:
                            continue
                        if not autobuy_service.matches_schedule(plan, now_kst.date()):
                            continue
                        if manager is None:
                            manager = auth_service.get_user_toss_manager(user)
                        await autobuy_service.execute_plan(db, user, manager, plan, trigger="SCHEDULED")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[AutoBuy] 예약 실행 중 예외 발생: {e}")

        await asyncio.sleep(AUTOBUY_CHECK_INTERVAL_SECONDS)


def start():
    global _task, _rebalance_task, _autobuy_task
    if _task is None:
        _task = asyncio.create_task(_sync_loop())
    if _rebalance_task is None:
        _rebalance_task = asyncio.create_task(_rebalance_loop())
    if _autobuy_task is None:
        _autobuy_task = asyncio.create_task(_autobuy_loop())


def stop():
    global _task, _rebalance_task, _autobuy_task
    if _task is not None:
        _task.cancel()
        _task = None
    if _rebalance_task is not None:
        _rebalance_task.cancel()
        _rebalance_task = None
    if _autobuy_task is not None:
        _autobuy_task.cancel()
        _autobuy_task = None
