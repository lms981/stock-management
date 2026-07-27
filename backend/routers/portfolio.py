from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from typing import List
from database import get_db
import schemas, services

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

@router.get("/toss/sync/account")
async def sync_toss_account():
    return await services.portfolio_service.get_toss_account_sync()
