# backend/routers/dividend.py
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from typing import List
from database import get_db
from services import dividend_service, auth_service
import schemas, models

router = APIRouter(prefix="/api/v1/dividend", tags=["Dividend"])

@router.post("/history", response_model=schemas.DividendHistoryResponse)
def create_dividend_history(payload: schemas.DividendHistoryCreate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return dividend_service.create_dividend_history(db, payload, user_id=current_user.id)

@router.get("/history", response_model=List[schemas.DividendHistoryResponse])
def read_dividend_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return dividend_service.get_dividend_history(db, user_id=current_user.id)

@router.delete("/history/{history_id}", status_code=204)
def delete_dividend_history(history_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    dividend_service.delete_dividend_history(db, user_id=current_user.id, history_id=history_id)
