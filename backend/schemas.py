from pydantic import BaseModel
from typing import Optional
from datetime import datetime

class TransactionBase(BaseModel):
    ticker: str
    type: str
    shares: float
    price_usd: float

class TransactionCreate(TransactionBase):
    pass

class Transaction(TransactionBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True

class StockItemBase(BaseModel):
    ticker: str
    shares: float
    avg_price_usd: float

class StockItem(StockItemBase):
    id: int

    class Config:
        from_attributes = True
