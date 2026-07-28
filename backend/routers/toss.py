from fastapi import APIRouter
import services

router = APIRouter()

@router.get("/sync")
async def sync_toss_portfolio():
    return await services.portfolio_service.sync_toss_portfolio()

@router.post("/auth/token")
async def get_toss_access_token():
    return await services.portfolio_service.get_toss_access_token()
