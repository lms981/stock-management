# services/scheduler_service.py
import asyncio
import logging
from typing import Optional
from database import SessionLocal
import models
from services import auth_service, db_portfolio_service

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 60
DEFAULT_USER_ID = 1

_task: Optional[asyncio.Task] = None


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


def start():
    global _task
    if _task is None:
        _task = asyncio.create_task(_sync_loop())


def stop():
    global _task
    if _task is not None:
        _task.cancel()
        _task = None
