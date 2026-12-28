# backend/routers/dividend.py
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List
from database import get_db
from services import dividend_service, auth_service
import schemas, models

router = APIRouter(prefix="/api/v1/dividend", tags=["Dividend"])

# 메리츠·토스 API로 배당금 내역을 가져옴. 연동 안 된 증권사는 조용히 건너뛰고, 둘 다 연동 안 돼있으면 에러.
@router.post("/import-history", response_model=schemas.DividendImportResponse)
async def import_dividend_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    meritz_manager = None
    try:
        meritz_manager = auth_service.get_user_meritz_manager(current_user)
    except HTTPException:
        pass

    toss_manager = None
    try:
        toss_manager = auth_service.get_user_toss_manager(current_user)
    except HTTPException:
        pass

    if meritz_manager is None and toss_manager is None:
        raise HTTPException(status_code=400, detail="메리츠 또는 토스 API가 연동되어 있어야 배당금 내역을 가져올 수 있습니다.")

    return await dividend_service.import_dividend_history(db, user_id=current_user.id, meritz_manager=meritz_manager, toss_manager=toss_manager)

@router.post("/history", response_model=schemas.DividendHistoryResponse)
def create_dividend_history(payload: schemas.DividendHistoryCreate, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return dividend_service.create_dividend_history(db, payload, user_id=current_user.id)

@router.get("/history", response_model=List[schemas.DividendHistoryResponse])
def read_dividend_history(db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    return dividend_service.get_dividend_history(db, user_id=current_user.id)

@router.delete("/history/{history_id}", status_code=204)
def delete_dividend_history(history_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(auth_service.get_current_user)):
    dividend_service.delete_dividend_history(db, user_id=current_user.id, history_id=history_id)
