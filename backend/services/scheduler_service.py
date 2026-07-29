# services/scheduler_service.py
import asyncio
import datetime
import logging
from typing import Optional
from database import SessionLocal
import models
from services import auth_service, db_portfolio_service, rebalance_service

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 60
REBALANCE_CHECK_INTERVAL_SECONDS = 60
DEFAULT_USER_ID = 1
KST_OFFSET = datetime.timedelta(hours=9)

_task: Optional[asyncio.Task] = None
_rebalance_task: Optional[asyncio.Task] = None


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


# 매 분마다 깨어나서, 사용자가 설정한 시각(KST)이 지났고 오늘 아직 실행 안 했으면 리밸런싱을 1회 실행한다.
async def _rebalance_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                user = db.query(models.User).filter(models.User.id == DEFAULT_USER_ID).first()
                if user and user.rebalance_mode != "OFF" and user.rebalance_schedule_time:
                    now_kst = datetime.datetime.utcnow() + KST_OFFSET
                    today_str = now_kst.strftime("%Y-%m-%d")
                    current_hm = now_kst.strftime("%H:%M")

                    already_ran_today = user.rebalance_last_run_date == today_str
                    if not already_ran_today and current_hm >= user.rebalance_schedule_time:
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


def start():
    global _task, _rebalance_task
    if _task is None:
        _task = asyncio.create_task(_sync_loop())
    if _rebalance_task is None:
        _rebalance_task = asyncio.create_task(_rebalance_loop())


def stop():
    global _task, _rebalance_task
    if _task is not None:
        _task.cancel()
        _task = None
    if _rebalance_task is not None:
        _rebalance_task.cancel()
        _rebalance_task = None
