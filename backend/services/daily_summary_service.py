# services/daily_summary_service.py
import datetime
from sqlalchemy.orm import Session

import models
import security
from services import slack_service, discord_service, snapshot_service

KST_OFFSET = datetime.timedelta(hours=9)


def _today_kst_str() -> str:
    return (datetime.datetime.utcnow() + KST_OFFSET).date().isoformat()


# 유저가 켜둔 시각(KST)이 지났고 오늘 아직 안 보냈으면 총자산 요약을 Slack/Discord로 보낸다.
async def send_summary_if_due(db: Session, user: models.User) -> None:
    has_webhook = user.slack_webhook_url_encrypted or user.discord_webhook_url_encrypted
    if not user.daily_summary_enabled or not user.daily_summary_time or not has_webhook:
        return

    today = _today_kst_str()
    if user.daily_summary_last_sent_date == today:
        return

    now_kst = datetime.datetime.utcnow() + KST_OFFSET
    if now_kst.strftime("%H:%M") < user.daily_summary_time:
        return

    # 총자산은 스냅샷 저장 타이밍과 무관하게 지금 시점 값으로 새로 계산 (그래야 "오늘" 숫자가 정확함)
    assets_value_krw, cash_value_krw = await snapshot_service._compute_value_krw(db, user)
    total_today = assets_value_krw + cash_value_krw

    yesterday_snapshot = (
        db.query(models.PortfolioSnapshot)
        .filter(models.PortfolioSnapshot.user_id == user.id, models.PortfolioSnapshot.date < today)
        .order_by(models.PortfolioSnapshot.date.desc())
        .first()
    )
    if yesterday_snapshot and yesterday_snapshot.total_value_krw:
        change_krw = total_today - yesterday_snapshot.total_value_krw
        change_pct = change_krw / yesterday_snapshot.total_value_krw * 100
    else:
        change_krw = None
        change_pct = None

    if user.slack_webhook_url_encrypted:
        webhook_url = security.decrypt_value(user.slack_webhook_url_encrypted)
        if webhook_url:
            await slack_service.send_daily_summary_notification(webhook_url, total_today, change_krw, change_pct)
    if user.discord_webhook_url_encrypted:
        webhook_url = security.decrypt_value(user.discord_webhook_url_encrypted)
        if webhook_url:
            await discord_service.send_daily_summary_notification(webhook_url, total_today, change_krw, change_pct)

    user.daily_summary_last_sent_date = today
    db.commit()
