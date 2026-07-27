from sqlalchemy.orm import Session
import crud, schemas, toss_client

def create_transaction(db: Session, transaction: schemas.TransactionCreate):
    return crud.portfolio.create_transaction(db, transaction)

def create_stock_item(db: Session, stock_item: schemas.StockItemBase):
    return crud.portfolio.create_stock_item(db, stock_item)

def get_portfolio(db: Session):
    return crud.portfolio.get_stock_items(db)

async def get_toss_account_sync():
    return await toss_client.toss_client.get_account_info()
