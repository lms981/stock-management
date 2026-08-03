# services/slack_service.py
import logging
from typing import Any, Dict, List, Optional
import httpx

logger = logging.getLogger(__name__)

STATUS_LABELS = {
    "NO_ACTION": "변경 없음",
    "NOTIFIED": "알림만 발송",
    "EXECUTED": "실행 완료",
    "PARTIAL_ERROR": "일부 실패",
    "ERROR": "실패",
}

TRIGGER_LABELS = {"SCHEDULED": "예약 실행", "MANUAL": "수동 실행"}


def _format_message(mode: str, trigger: str, status: str, items: List[Dict[str, Any]]) -> str:
    header = [
        f"*리밸런싱 결과* ({TRIGGER_LABELS.get(trigger, trigger)} · {'자동 실행' if mode == 'AUTO' else '알림만'})",
        f"상태: {STATUS_LABELS.get(status, status)}",
    ]
    actionable = [i for i in items if i.get("action") in ("BUY", "SELL")]
    if not actionable:
        header.append("목표 비중과 오차 임계치 이내라 조정할 종목이 없습니다.")
        return "\n".join(header)

    item_lines = []
    for item in actionable:
        action_label = "매수" if item["action"] == "BUY" else "매도"
        qty = item.get("estimatedQuantity")
        if qty is None:
            qty_label = ""
        elif item.get("currency") == "USD":
            qty_label = f"{qty:,.4f}".rstrip("0").rstrip(".") + "주 · "
        else:
            qty_label = f"{int(qty):,}주 · "
        line = (
            f"- {item.get('name') or item['symbol']}({item['symbol']}): "
            f"{item['currentWeightPct']:.1f}% → 목표 {item['targetWeightPct']:.1f}% "
            f"({action_label} {qty_label}{item['tradeValueKrw']:,.0f}원)"
        )
        if item.get("error"):
            line += f" ⚠️ 실패: {item['error']}"
        if item.get("note"):
            line += f" ({item['note']})"
        item_lines.append(line)

    # 종목 사이에 빈 줄을 넣어서 슬랙에서 뭉쳐 보이지 않게 함
    return "\n".join(header) + "\n\n" + "\n\n".join(item_lines)


async def _post_to_webhook(webhook_url: str, text: str, context: str) -> None:
    """슬랙 인커밍 웹훅으로 메시지를 보낸다. 실패해도 호출한 흐름 자체는 막지 않고 로그만 남긴다.

    슬랙 웹훅은 성공 시 JSON이 아니라 평문 "ok"를 반환하므로, JSON 파싱을 전제로 하는
    공용 http_utils.send_request 대신 httpx를 직접 사용한다.
    """
    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(webhook_url, json={"text": text}, timeout=5.0)
            response.raise_for_status()
    except httpx.HTTPError as e:
        logger.warning(f"[Slack] {context} 알림 전송 실패: {e}")


async def send_rebalance_notification(webhook_url: str, mode: str, trigger: str, status: str, items: List[Dict[str, Any]]) -> None:
    text = _format_message(mode, trigger, status, items)
    await _post_to_webhook(webhook_url, text, "리밸런싱")


AUTOBUY_STATUS_LABELS = {
    "SUCCESS": "매수 완료",
    "PARTIAL_ERROR": "일부 실패",
    "ERROR": "실패",
    "SKIPPED_HOLIDAY": "휴장일 스킵",
    "SKIPPED_OFF_HOURS": "정규장 시간 아님",
    "SKIPPED_INSUFFICIENT_BALANCE": "잔고 부족 스킵",
}


def _format_autobuy_message(symbol: str, name: str, status: str, items: List[Dict[str, Any]]) -> str:
    lines = [
        f"*자동매수 실행* — {name or symbol}({symbol})",
        f"상태: {AUTOBUY_STATUS_LABELS.get(status, status)}",
    ]
    for item in items:
        piece = f"{item['amount']}달러" if "amount" in item else f"{item['quantity']}주"
        line = f"- {piece}"
        if item.get("error"):
            line += f" ⚠️ 실패: {item['error']}"
        lines.append(line)
    return "\n".join(lines)


async def send_autobuy_notification(webhook_url: str, symbol: str, name: str, status: str, items: List[Dict[str, Any]]) -> None:
    text = _format_autobuy_message(symbol, name, status, items)
    await _post_to_webhook(webhook_url, text, "자동매수")


def _format_daily_summary_message(total_krw: float, change_krw: Optional[float], change_pct: Optional[float]) -> str:
    lines = [f"*오늘의 자산 요약*", f"총자산: {total_krw:,.0f}원"]
    if change_krw is not None and change_pct is not None:
        sign = "+" if change_krw >= 0 else ""
        lines.append(f"어제 대비: {sign}{change_krw:,.0f}원 ({sign}{change_pct:.2f}%)")
    else:
        lines.append("어제 대비: 비교할 이전 기록이 없어요.")
    return "\n".join(lines)


async def send_daily_summary_notification(webhook_url: str, total_krw: float, change_krw: Optional[float], change_pct: Optional[float]) -> None:
    text = _format_daily_summary_message(total_krw, change_krw, change_pct)
    await _post_to_webhook(webhook_url, text, "일일 요약")
