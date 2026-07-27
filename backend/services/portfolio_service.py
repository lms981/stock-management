from sqlalchemy.orm import Session
import crud, schemas, toss_client

def create_transaction(db: Session, transaction: schemas.TransactionCreate):
    return crud.portfolio.create_transaction(db, transaction)

def create_stock_item(db: Session, stock_item: schemas.StockItemBase):
    return crud.portfolio.create_stock_item(db, stock_item)

def get_portfolio(db: Session):
    return crud.portfolio.get_stock_items(db)

async def sync_toss_portfolio():
    accounts_data = await toss_client.toss_client.get_accounts()
    if "status" in accounts_data and accounts_data["status"] == "ERROR":
        return accounts_data
    
    # Assuming accounts_data["result"] is a list of accounts
    accounts = accounts_data.get("result", [])
    
    all_holdings = []
    for account in accounts:
        seq = str(account["accountSeq"])
        # Fetch all holdings by passing symbol=None
        holdings = await toss_client.toss_client.get_holdings(seq, None) 
        all_holdings.append({"account": account, "holdings": holdings})
        
    return {"status": "SUCCESS", "data": all_holdings}
