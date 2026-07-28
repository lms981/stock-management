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

# 1. 수동 자산 추가 요청 시 받을 데이터 타입
class ManualAssetCreate(BaseModel):
    symbol: str
    name: str
    quantity: float
    averagePurchasePrice: float
    lastPrice: Optional[float] = 0.0
    currency: Optional[str] = "KRW"

# 2. 자산 응답 데이터 타입
class AssetResponse(BaseModel):
    id: int
    user_id: int
    symbol: str
    name: str
    quantity: float
    averagePurchasePrice: float
    lastPrice: float
    source: str
    currency: str
    updated_at: datetime

    class Config:
        from_attributes = True

# 통합된 자산 정보 및 수익률 응답 스키마
class AssetSummaryResponse(BaseModel):
    id: int
    symbol: str
    name: str
    quantity: float
    averagePurchasePrice: float  # 가중평균 평단가
    lastPrice: float             # 최신가
    totalPurchaseAmount: float   # 총 매수금액
    totalEvaluationAmount: float # 총 평가금액
    totalProfitLoss: float       # 평가 손익
    profitRate: float            # 수익률 (%)
    currency: str
    source: str                  # MANUAL, TOSS, MIXED 등

    class Config:
        from_attributes = True