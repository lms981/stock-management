# services/scheduler_service.py
import asyncio
import calendar
import datetime
import logging
from typing import Optional
from database import SessionLocal
import models
from services import auth_service, db_portfolio_service, rebalance_service, autobuy_service, snapshot_service, daily_summary_service

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 60
REBALANCE_CHECK_INTERVAL_SECONDS = 60
AUTOBUY_CHECK_INTERVAL_SECONDS = 60
SNAPSHOT_CHECK_INTERVAL_SECONDS = 3600  # 하루 1건만 저장하면 되므로 1시간마다 확인
DAILY_SUMMARY_CHECK_INTERVAL_SECONDS = 60
KST_OFFSET = datetime.timedelta(hours=9)

_task: Optional[asyncio.Task] = None
_meritz_sync_task: Optional[asyncio.Task] = None
_rebalance_task: Optional[asyncio.Task] = None
_autobuy_task: Optional[asyncio.Task] = None
_snapshot_task: Optional[asyncio.Task] = None
_daily_summary_task: Optional[asyncio.Task] = None


async def _sync_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                # 토스 API를 연동해둔 유저만 대상으로 함 (연동 안 한 유저는 매번 에러가 날 뿐이라 애초에 제외)
                users = (
                    db.query(models.User)
                    .filter(
                        models.User.toss_client_id_encrypted.isnot(None),
                        models.User.toss_api_key_encrypted.isnot(None),
                    )
                    .all()
                )
                for user in users:
                    try:
                        manager = auth_service.get_user_toss_manager(user)
                        result = await db_portfolio_service.db_sync_toss_portfolio(db, user_id=user.id, manager=manager)
                        if result.get("status") == "ERROR":
                            logger.warning(f"[HoldingsSync] user={user.id} 자동 동기화 실패: {result.get('message')}")
                    except Exception as e:
                        logger.error(f"[HoldingsSync] user={user.id} 동기화 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[HoldingsSync] 동기화 루프 중 예외 발생: {e}")

        await asyncio.sleep(SYNC_INTERVAL_SECONDS)


# 토스와 동일한 패턴으로, 메리츠 API를 연동해둔 유저만 대상으로 60초마다 보유종목을 동기화한다.
async def _meritz_sync_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                users = (
                    db.query(models.User)
                    .filter(
                        models.User.meritz_client_id_encrypted.isnot(None),
                        models.User.meritz_api_key_encrypted.isnot(None),
                    )
                    .all()
                )
                for user in users:
                    try:
                        manager = auth_service.get_user_meritz_manager(user)
                        result = await db_portfolio_service.db_sync_meritz_portfolio(db, user_id=user.id, manager=manager)
                        if result.get("status") == "ERROR":
                            logger.warning(f"[HoldingsSync] user={user.id} 메리츠 자동 동기화 실패: {result.get('message')}")
                    except Exception as e:
                        logger.error(f"[HoldingsSync] user={user.id} 메리츠 동기화 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[HoldingsSync] 메리츠 동기화 루프 중 예외 발생: {e}")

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
                users = (
                    db.query(models.User)
                    .filter(models.User.rebalance_mode != "OFF", models.User.rebalance_schedule_time.isnot(None))
                    .all()
                )
                for user in users:
                    try:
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
                            plan = await rebalance_service.compute_plan(db, user)
                            await rebalance_service.execute_plan(db, user, plan, mode=user.rebalance_mode, trigger="SCHEDULED")
                            user.rebalance_last_run_date = today_str
                            db.commit()
                    except Exception as e:
                        logger.error(f"[Rebalance] user={user.id} 예약 실행 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[Rebalance] 예약 실행 루프 중 예외 발생: {e}")

        await asyncio.sleep(REBALANCE_CHECK_INTERVAL_SECONDS)


# 매 분마다 깨어나서, 켜져 있는 자동매수 플랜 중 오늘이 실행일이고 시각이 지났는데 아직 실행 안 한 것을 실행한다.
async def _autobuy_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                now_kst = datetime.datetime.utcnow() + KST_OFFSET
                today_str = now_kst.strftime("%Y-%m-%d")
                current_hm = now_kst.strftime("%H:%M")

                plans = db.query(models.AutoBuyPlan).filter(models.AutoBuyPlan.enabled == True).all()  # noqa: E712
                user_cache: dict[int, models.User] = {}

                for plan in plans:
                    try:
                        if plan.last_run_date == today_str:
                            continue
                        if current_hm < plan.schedule_time:
                            continue
                        if not autobuy_service.matches_schedule(plan, now_kst.date()):
                            continue

                        user = user_cache.get(plan.user_id)
                        if user is None:
                            user = db.query(models.User).filter(models.User.id == plan.user_id).first()
                            if user is None:
                                continue
                            user_cache[plan.user_id] = user

                        await autobuy_service.execute_plan(db, user, plan, trigger="SCHEDULED")
                    except Exception as e:
                        logger.error(f"[AutoBuy] plan={plan.id} (user={plan.user_id}) 예약 실행 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[AutoBuy] 예약 실행 루프 중 예외 발생: {e}")

        await asyncio.sleep(AUTOBUY_CHECK_INTERVAL_SECONDS)


# 매 시간마다 깨어나서, 오늘 날짜 스냅샷이 아직 없으면 총자산(주식 평가금액 + 현금)을 저장한다.
async def _snapshot_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                users = db.query(models.User).all()
                for user in users:
                    try:
                        await snapshot_service.take_snapshot_if_needed(db, user)
                    except Exception as e:
                        logger.error(f"[Snapshot] user={user.id} 스냅샷 저장 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[Snapshot] 스냅샷 루프 중 예외 발생: {e}")

        await asyncio.sleep(SNAPSHOT_CHECK_INTERVAL_SECONDS)


# 매 분마다 깨어나서, 켜져 있는 유저 중 설정한 시각(KST)이 지났고 오늘 아직 안 보냈으면 자산 요약을 Slack으로 보낸다.
async def _daily_summary_loop():
    while True:
        try:
            db = SessionLocal()
            try:
                users = (
                    db.query(models.User)
                    .filter(models.User.daily_summary_enabled == True, models.User.daily_summary_time.isnot(None))  # noqa: E712
                    .all()
                )
                for user in users:
                    try:
                        await daily_summary_service.send_summary_if_due(db, user)
                    except Exception as e:
                        logger.error(f"[DailySummary] user={user.id} 요약 발송 중 예외 발생: {e}")
            finally:
                db.close()
        except Exception as e:
            logger.error(f"[DailySummary] 요약 루프 중 예외 발생: {e}")

        await asyncio.sleep(DAILY_SUMMARY_CHECK_INTERVAL_SECONDS)


def start():
    global _task, _meritz_sync_task, _rebalance_task, _autobuy_task, _snapshot_task, _daily_summary_task
    if _task is None:
        _task = asyncio.create_task(_sync_loop())
    if _meritz_sync_task is None:
        _meritz_sync_task = asyncio.create_task(_meritz_sync_loop())
    if _rebalance_task is None:
        _rebalance_task = asyncio.create_task(_rebalance_loop())
    if _autobuy_task is None:
        _autobuy_task = asyncio.create_task(_autobuy_loop())
    if _snapshot_task is None:
        _snapshot_task = asyncio.create_task(_snapshot_loop())
    if _daily_summary_task is None:
        _daily_summary_task = asyncio.create_task(_daily_summary_loop())


def stop():
    global _task, _meritz_sync_task, _rebalance_task, _autobuy_task, _snapshot_task, _daily_summary_task
    if _task is not None:
        _task.cancel()
        _task = None
    if _meritz_sync_task is not None:
        _meritz_sync_task.cancel()
        _meritz_sync_task = None
    if _rebalance_task is not None:
        _rebalance_task.cancel()
        _rebalance_task = None
    if _autobuy_task is not None:
        _autobuy_task.cancel()
        _autobuy_task = None
    if _snapshot_task is not None:
        _snapshot_task.cancel()
        _snapshot_task = None
    if _daily_summary_task is not None:
        _daily_summary_task.cancel()
        _daily_summary_task = None
