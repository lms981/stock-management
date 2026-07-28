# backend/routers/exchange.py
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from database import get_db
from services import exchange_service
import schemas

router = APIRouter(prefix="/api/v1/exchange", tags=["Exchange"])

@router.post("/execute")
def execute_exchange(exchange_data: schemas.ExchangeRequest, db: Session = Depends(get_db)):
    return exchange_service.process_exchange(db, exchange_data, user_id=1)