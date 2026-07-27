from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey
from sqlalchemy.sql import func
from database import Base

class StockItem(Base):
    __tablename__ = "stock_items"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String, index=True, nullable=False)
    shares = Column(Float, nullable=False)
    avg_price_usd = Column(Float, nullable=False)

class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String, index=True, nullable=False)
    type = Column(String, nullable=False)  # 'BUY' or 'SELL'
    shares = Column(Float, nullable=False)
    price_usd = Column(Float, nullable=False)
    created_at = Column(DateTime, default=func.now())
