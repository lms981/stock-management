from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey
from sqlalchemy.sql import func
from database import Base
import datetime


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

class Asset(Base):
    __tablename__ = "assets"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer)
    symbol = Column(String)
    name = Column(String)
    quantity = Column(Float, default=0.0)             # 총 수량 (토스 + 수동)
    average_purchase_price = Column(Float, default=0.0) # 총 가중평균 평단가
    
    # 🌟 수동 입력분만 따로 기록해두는 컬럼 추가!
    manual_quantity = Column(Float, default=0.0)
    manual_purchase_price = Column(Float, default=0.0)
    
    last_price = Column(Float, default=0.0)
    source = Column(String, default="MANUAL")         # MANUAL, TOSS, MIXED
    currency = Column(String, default="KRW")

    
class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, nullable=False)
    username = Column(String(100), nullable=False)
    
    # 잔액
    krw_balance = Column(Float, default=0.0)
    usd_balance = Column(Float, default=0.0)
    
    # 원화 전용 입출금 누적액
    total_krw_deposit = Column(Float, default=0.0)   # 원화 총 입금액
    total_krw_withdraw = Column(Float, default=0.0)  # 원화 총 출금액
    
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

class ExchangeHistory(Base):
    __tablename__ = "exchange_histories"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False, default=1)
    from_currency = Column(String(10), nullable=False) # KRW
    to_currency = Column(String(10), nullable=False)   # USD
    from_amount = Column(Float, nullable=False)        # 사용 금액
    to_amount = Column(Float, nullable=False)          # 받은 금액
    exchange_rate = Column(Float, nullable=False)      # 적용 환율
    created_at = Column(DateTime, default=datetime.datetime.utcnow)