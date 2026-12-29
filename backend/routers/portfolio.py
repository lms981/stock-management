from fastapi import APIRouter, Depends, HTTPException, Path, Query
from sqlalchemy.orm import Session
from typing import List
from database import get_db
import schemas, services, models

from services import db_portfolio_service, classification_service, market_data_service, auth_service, ai_service, holding_group_service, snapshot_service

router = APIRouter()

@router.post("/transaction", response_model=schemas.Transaction)
def create_transaction(transaction: schemas.TransactionCreate, db: Session = Depends(get_db)):
    return services.portfolio_service.create_transaction(db, transaction)

@router.post("/items", response_model=schemas.StockItem)
def create_stock_item(stock_item: schemas.StockItemBase, db: Session = Depends(get_db)):
    return services.portfolio_service.create_stock_item(db, stock_item)

@router.get("/items", response_model=List[schemas.StockItem])
def get_portfolio(db: Session = Depends(get_db)):
    return services.portfolio_service.get_portfolio(db)

# 🌟 POST 또는 GET 중 요청하시는 방식에 맞춰 연결
@router.get("/sync")  # 또는 @router.post("/sync")
async def sync_toss_data(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    # ⚠️ 여기서 다른 조회 함수가 아니라 'db_sync_toss_portfolio'를 확실하게 호출해야 합니다!
    manager = auth_service.get_user_toss_manager(current_user)
    result = await db_portfolio_service.db_sync_toss_portfolio(db=db, user_id=current_user.id, manager=manager)
    return result

@router.get("/db_sync_toss_portfolio")
async def ad_toss_portfolio(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_toss_manager(current_user)
    return await db_portfolio_service.db_sync_toss_portfolio(db, user_id=current_user.id, manager=manager)

@router.get("/sync-meritz")
async def sync_meritz_data(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    manager = auth_service.get_user_meritz_manager(current_user)
    return await db_portfolio_service.db_sync_meritz_portfolio(db=db, user_id=current_user.id, manager=manager)

# 수동 자산 등록
@router.post("/manual", response_model=schemas.AssetSummaryResponse)
async def add_manual_asset(asset_data: schemas.ManualAssetCreate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await db_portfolio_service.create_manual_asset(db, asset_data, user_id=current_user.id)

# 자산 목록 조회
@router.get("/assets", response_model=List[schemas.AssetSummaryResponse])
async def read_assets(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await db_portfolio_service.get_user_assets(db, user_id=current_user.id)

# 순수 수동 자산의 현재가/평단가 직접 수정 (토스에서 가격이 안 들어오는 자산이라 사용자가 직접 최신화)
@router.put("/manual/{symbol}", response_model=schemas.AssetSummaryResponse)
async def edit_manual_asset(symbol: str, payload: schemas.ManualAssetUpdate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await db_portfolio_service.update_manual_asset(db, user_id=current_user.id, symbol=symbol, payload=payload)

@router.delete("/manual/{symbol}", response_model=schemas.ManualAssetDeleteResponse)
async def remove_manual_asset(symbol: str, quantity: float = Query(..., gt=0), db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    """
    수동 등록했던 자산 수량을 차감하거나 삭제합니다.
    """
    return await db_portfolio_service.reduce_manual_asset(
        db=db,
        user_id=current_user.id,
        symbol=symbol,
        reduce_qty=quantity
    )

@router.get("/test")
def test(db:Session = Depends(get_db)):
    return db_portfolio_service.test(db)

# 종목 분류 수동 수정 (ETF 여부 / 섹터 / 기초지수 / 전략 태그를 직접 지정)
@router.put("/classification/{symbol}")
def update_classification(symbol: str, payload: schemas.ClassificationUpdate, db: Session = Depends(get_db)):
    result = classification_service.set_manual_classification(
        db=db,
        symbol=symbol,
        asset_type=payload.assetType,
        sector=payload.sector,
        benchmark_index=payload.benchmarkIndex,
        strategy_tags=payload.strategyTags,
    )
    return {
        "symbol": result.symbol,
        "assetType": result.asset_type,
        "sector": result.sector,
        "benchmarkIndex": result.benchmark_index,
        "strategyTags": classification_service._str_to_tags(result.strategy_tags),
        "source": result.source,
    }

# 배당(분배금) 내역 - ETF는 FMP 무료 플랜에서 제공하지 않아 available=false로 응답
@router.get("/dividends/{symbol}")
async def read_dividends(symbol: str, db: Session = Depends(get_db)):
    return await market_data_service.get_dividends(db, symbol)

# 실적 발표 이력 + 다가오는 실적 발표일
@router.get("/earnings/{symbol}")
async def read_earnings(symbol: str, db: Session = Depends(get_db)):
    return await market_data_service.get_earnings(db, symbol)

# 대시보드 "시장 지수" 위젯에서 나스닥/S&P500 대용으로 쓸 ETF 심볼 - 실제 지수/선물이 아니라
# 사용자가 보유한 해당 종목의 등락률(dailyChangeRate)을 그대로 보여주기 위한 설정값
@router.get("/market-proxy", response_model=schemas.MarketProxyResponse)
def read_market_proxy(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return schemas.MarketProxyResponse(
        nasdaqSymbol=current_user.nasdaq_proxy_symbol or "QQQM",
        sp500Symbol=current_user.sp500_proxy_symbol or "SPYM",
    )

@router.put("/market-proxy", response_model=schemas.MarketProxyResponse)
def update_market_proxy(
    payload: schemas.MarketProxyUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    if payload.nasdaqSymbol is not None:
        current_user.nasdaq_proxy_symbol = payload.nasdaqSymbol.strip().upper()
    if payload.sp500Symbol is not None:
        current_user.sp500_proxy_symbol = payload.sp500Symbol.strip().upper()
    db.commit()
    db.refresh(current_user)
    return schemas.MarketProxyResponse(
        nasdaqSymbol=current_user.nasdaq_proxy_symbol or "QQQM",
        sp500Symbol=current_user.sp500_proxy_symbol or "SPYM",
    )

# AI(Gemini) 포트폴리오 분석 - 참고용 코멘터리이며 투자 자문이 아님. 사용자가 버튼을 눌렀을 때만 새로 생성됨
@router.get("/ai-analysis", response_model=schemas.PortfolioAiAnalysisResponse)
async def read_ai_analysis(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await ai_service.get_latest_analysis(db, user_id=current_user.id)

@router.post("/ai-analysis", response_model=schemas.PortfolioAiAnalysisResponse)
async def create_ai_analysis(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await ai_service.generate_analysis(db, user_id=current_user.id)

# 보유 자산 커스텀 그룹 - 종목끼리 묶어서 이름 붙이고 그룹별 수익률을 볼 수 있게 함
@router.post("/groups", response_model=schemas.HoldingGroupResponse)
def create_group(payload: schemas.HoldingGroupCreate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return holding_group_service.create_group(db, payload.name, user_id=current_user.id)

@router.get("/groups", response_model=List[schemas.HoldingGroupResponse])
def read_groups(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return holding_group_service.get_groups(db, user_id=current_user.id)

@router.put("/groups/{group_id}", response_model=schemas.HoldingGroupResponse)
def rename_group(group_id: int, payload: schemas.HoldingGroupCreate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return holding_group_service.update_group(db, group_id, payload.name, user_id=current_user.id)

@router.delete("/groups/{group_id}", status_code=204)
def delete_group(group_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    holding_group_service.delete_group(db, group_id, user_id=current_user.id)

# 종목을 그룹에 배정(groupId 지정)하거나 미분류로 되돌림(groupId=null)
@router.put("/assets/{asset_id}/group", response_model=schemas.AssetSummaryResponse)
async def assign_asset_group(asset_id: int, payload: schemas.AssetGroupAssign, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return await db_portfolio_service.assign_asset_group(db, user_id=current_user.id, asset_id=asset_id, group_id=payload.groupId)

# My Stocks의 현금(KRW/USD)은 실제 Asset row가 아니라 User 테이블에 그룹 배정을 별도 저장
@router.get("/cash-group", response_model=schemas.CashGroupResponse)
def read_cash_group(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return schemas.CashGroupResponse(krwGroupId=current_user.cash_krw_group_id, usdGroupId=current_user.cash_usd_group_id)

@router.put("/cash-group/{currency}", response_model=schemas.CashGroupResponse)
def update_cash_group(
    payload: schemas.AssetGroupAssign,
    currency: str = Path(..., pattern="^(KRW|USD)$"),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    if payload.groupId is not None:
        group = db.query(models.HoldingGroup).filter(
            models.HoldingGroup.id == payload.groupId, models.HoldingGroup.user_id == current_user.id
        ).first()
        if not group:
            raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")

    if currency == "KRW":
        current_user.cash_krw_group_id = payload.groupId
    else:
        current_user.cash_usd_group_id = payload.groupId
    db.commit()
    db.refresh(current_user)
    return schemas.CashGroupResponse(krwGroupId=current_user.cash_krw_group_id, usdGroupId=current_user.cash_usd_group_id)

# 대시보드 "총자산 추이" 차트용 - 하루 1회 스케줄러가 저장해둔 스냅샷을 날짜 오름차순으로 반환
@router.get("/snapshots", response_model=List[schemas.PortfolioSnapshotEntry])
def read_snapshots(
    days: int = Query(90, ge=1, le=365),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    return snapshot_service.get_history(db, user_id=current_user.id, days=days)

# 매일 아침 자산 요약 Slack 알림 설정
@router.get("/daily-summary-settings", response_model=schemas.DailySummarySettingsResponse)
def read_daily_summary_settings(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return schemas.DailySummarySettingsResponse(
        enabled=current_user.daily_summary_enabled or False,
        time=current_user.daily_summary_time,
        hasSlackWebhook=bool(current_user.slack_webhook_url_encrypted),
        hasDiscordWebhook=bool(current_user.discord_webhook_url_encrypted),
    )

@router.put("/daily-summary-settings", response_model=schemas.DailySummarySettingsResponse)
def update_daily_summary_settings(
    payload: schemas.DailySummarySettingsUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    if payload.enabled is not None:
        current_user.daily_summary_enabled = payload.enabled
    if payload.time is not None:
        current_user.daily_summary_time = payload.time
    db.commit()
    db.refresh(current_user)
    return schemas.DailySummarySettingsResponse(
        enabled=current_user.daily_summary_enabled or False,
        time=current_user.daily_summary_time,
        hasSlackWebhook=bool(current_user.slack_webhook_url_encrypted),
        hasDiscordWebhook=bool(current_user.discord_webhook_url_encrypted),
    )


