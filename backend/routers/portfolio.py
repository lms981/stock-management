from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from typing import List
from database import get_db
import schemas, services

from services import db_portfolio_service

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
async def sync_toss_data(db: Session = Depends(get_db)):
    # ⚠️ 여기서 다른 조회 함수가 아니라 'db_sync_toss_portfolio'를 확실하게 호출해야 합니다!
    result = await db_portfolio_service.db_sync_toss_portfolio(db=db, user_id=1)
    return result

@router.get("/db_sync_toss_portfolio")
async def ad_toss_portfolio(db: Session = Depends(get_db)):
    return await db_portfolio_service.db_sync_toss_portfolio(db)

# 수동 자산 등록
@router.post("/manual")
def add_manual_asset(asset_data: schemas.ManualAssetCreate, db: Session = Depends(get_db)):
    return db_portfolio_service.create_manual_asset(db, asset_data, user_id=1)

# 자산 목록 조회
@router.get("/assets")
def read_assets(db: Session = Depends(get_db)):
    return db_portfolio_service.get_user_assets(db, user_id=1)

@router.delete("/manual/{symbol}")
def remove_manual_asset(symbol: str, quantity: float, db: Session = Depends(get_db)):
    """
    수동 등록했던 자산 수량을 차감하거나 삭제합니다.
    """
    return db_portfolio_service.reduce_manual_asset(
        db=db, 
        user_id=1, 
        symbol=symbol, 
        reduce_qty=quantity
    )

@router.get("/test")
def test(db:Session = Depends(get_db)):
    return db_portfolio_service.test(db)


