# services/ai_service.py
import os
from datetime import datetime, timedelta
from typing import Optional
from sqlalchemy.orm import Session
from fastapi import HTTPException
import models, schemas
from http_utils import send_request
from services import db_portfolio_service, exchange_service, dividend_service

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-latest")
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"

REGENERATE_COOLDOWN_SECONDS = 30

SYSTEM_INSTRUCTION = (
    "너는 개인 자산관리 앱에 들어가는 포트폴리오 코멘터리 도우미야. "
    "사용자가 보유한 종목 구성, 비중, 수익률, 배당 내역을 보고 한국어로 "
    "1) 포트폴리오 전반 평가(분산도, 특정 종목/섹터 쏠림, 통화 비중 등) "
    "2) 참고해볼 만한 방향(리밸런싱 아이디어, 분산 투자 관점 등) "
    "을 항목별로 간결하게 정리해줘. "
    "절대 특정 종목의 매수/매도를 단정적으로 지시하지 말고, 어디까지나 참고용 일반적인 코멘트로 서술해. "
    "너는 금융 자문사가 아니며 이건 투자 자문이 아니라는 점을 감안해서, 단정적인 어투 대신 '~한 편이에요', "
    "'~을 고려해볼 수 있어요' 같은 완곡한 어투를 사용해."
)


def _build_portfolio_prompt(
    assets: list,
    balance: models.User,
    dividend_totals: dict,
) -> str:
    lines = ["[보유 종목]"]
    for a in assets:
        if a.quantity <= 0:
            continue
        lines.append(
            f"- {a.name}({a.symbol}, {a.assetType}): 수량 {a.quantity}, "
            f"수익률 {a.profitRate:.1f}%, 평가금액 {a.evaluationAmountKrw:,.0f}원, "
            f"통화 {a.currency}, 섹터 {a.sector or '미상'}, 전략 태그 {', '.join(a.strategyTags) or '없음'}"
        )

    lines.append("\n[현금 잔액]")
    lines.append(f"- KRW {balance.krw_balance:,.0f}원, USD {balance.usd_balance:,.2f}달러")

    lines.append("\n[누적 배당금 수령액]")
    if dividend_totals:
        for currency, total in dividend_totals.items():
            lines.append(f"- {currency}: {total:,.0f}")
    else:
        lines.append("- 기록 없음")

    return "\n".join(lines)


async def get_latest_analysis(db: Session, user_id: int) -> schemas.PortfolioAiAnalysisResponse:
    row = db.query(models.PortfolioAiAnalysis).filter(models.PortfolioAiAnalysis.user_id == user_id).first()
    if not row:
        return schemas.PortfolioAiAnalysisResponse(available=False)
    return schemas.PortfolioAiAnalysisResponse(available=True, content=row.content, generatedAt=row.created_at)


async def generate_analysis(db: Session, user_id: int) -> schemas.PortfolioAiAnalysisResponse:
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=400, detail="GEMINI_API_KEY가 설정되어 있지 않습니다.")

    existing = db.query(models.PortfolioAiAnalysis).filter(models.PortfolioAiAnalysis.user_id == user_id).first()
    if existing and existing.created_at and existing.created_at > datetime.utcnow() - timedelta(seconds=REGENERATE_COOLDOWN_SECONDS):
        raise HTTPException(status_code=429, detail="너무 자주 요청했어요. 잠시 후 다시 시도해주세요.")

    assets = await db_portfolio_service.get_user_assets(db, user_id=user_id)
    balance = exchange_service.get_user_balance(db, user_id=user_id)
    history = dividend_service.get_dividend_history(db, user_id=user_id)

    dividend_totals: dict = {}
    for h in history:
        dividend_totals[h.currency] = dividend_totals.get(h.currency, 0.0) + h.amount

    prompt = _build_portfolio_prompt(assets, balance, dividend_totals)

    result = await send_request(
        method="POST",
        url=f"{GEMINI_BASE_URL}/models/{GEMINI_MODEL}:generateContent",
        params={"key": GEMINI_API_KEY},
        json_body={
            "system_instruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
            "contents": [{"parts": [{"text": prompt}]}],
        },
        timeout=30.0,
    )

    if result.get("status") == "ERROR":
        raise HTTPException(status_code=502, detail="AI 분석 요청에 실패했습니다. 잠시 후 다시 시도해주세요.")

    try:
        content = result["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError):
        raise HTTPException(status_code=502, detail="AI 응답을 해석하지 못했습니다.")

    if existing:
        existing.content = content
        existing.created_at = datetime.utcnow()
    else:
        db.add(models.PortfolioAiAnalysis(user_id=user_id, content=content, created_at=datetime.utcnow()))
    db.commit()

    return schemas.PortfolioAiAnalysisResponse(available=True, content=content, generatedAt=datetime.utcnow())
