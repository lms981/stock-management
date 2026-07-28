from typing import Optional
import schemas
from sqlalchemy.orm import Session
from toss_client import get_accounts, get_holdings, TossTokenManager

def create_transaction(db: Session, transaction: schemas.TransactionCreate):
    return crud.portfolio.create_transaction(db, transaction)

def create_stock_item(db: Session, stock_item: schemas.StockItemBase):
    return crud.portfolio.create_stock_item(db, stock_item)

def get_portfolio(db: Session):
    return crud.portfolio.get_stock_items(db)

async def sync_toss_portfolio(manager: Optional[TossTokenManager] = None):
    accounts_data = await get_accounts(manager=manager)
    if "status" in accounts_data and accounts_data["status"] == "ERROR":
        return accounts_data

    # Assuming accounts_data["result"] is a list of accounts
    accounts = accounts_data.get("result", [])

    all_holdings = []
    for account in accounts:
        seq = str(account["accountSeq"])
        # Fetch all holdings by passing symbol=None
        holdings = await get_holdings(seq, None, manager=manager)
        items = (
            holdings.get("result", {}).get("items", [])
        )
        all_holdings.extend(items)

        # all_holdings.append({"account": account, "holdings": holdings})
        # all_holdings.append(items,holdings)
        
    return {"status": "SUCCESS", "data": all_holdings}
