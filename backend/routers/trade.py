# backend/routers/trade.py
from fastapi import APIRouter, Depends

from services import auth_service, nl_order_service
import schemas, models

router = APIRouter(prefix="/api/v1/trade", tags=["trade"])


# 자연어 주문 "해석"만 하는 엔드포인트 - 이 호출 자체는 어떤 주문도 넣지 않는다 (nl_order_service 참고).
# 결과를 사람이 확인한 뒤 기존 /toss/orders 또는 /meritz/orders 로 직접 넘어가야 실제 주문이 나간다.
@router.post("/parse-order", response_model=schemas.NaturalLanguageOrderDraft)
async def parse_order(
    payload: schemas.NaturalLanguageOrderRequest,
    current_user: models.User = Depends(auth_service.get_current_user),
):
    return await nl_order_service.build_order_draft(current_user, payload.text)
