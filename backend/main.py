import asyncio
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
import os

# CWD와 무관하게 항상 이 파일 옆의 .env를 로드 (Docker WORKDIR이 달라져도 안전)
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

from fastapi import Depends
from database import engine, Base, run_startup_migrations
from routers import portfolio, toss, meritz, exchange, auth, dividend, rebalance, autobuy, admin, llm, trade
from services.auth_service import get_current_user
from services import scheduler_service, meritz_stock_master
...
# Create tables
Base.metadata.create_all(bind=engine)
# 기존 테이블에 누락된 컬럼 보정 (alembic 없이 최소 마이그레이션)
run_startup_migrations()
...

app = FastAPI()

# CORS 설정 - 콤마로 구분된 CORS_ORIGINS 환경변수로 배포/사내망 도메인 추가 가능
# (예: 로컬 LAN에서 휴대폰 등으로 dev 서버에 접속하려면 .env의 CORS_ORIGINS에 개발 머신 IP를 추가)
default_origins = "http://localhost:5173,http://localhost:10081"
allow_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", default_origins).split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)

# 아래 라우터들은 로그인(JWT)이 필요합니다.
_auth_dep = [Depends(get_current_user)]
app.include_router(portfolio.router, prefix="/api/v1/portfolio", tags=["portfolio"], dependencies=_auth_dep)
app.include_router(toss.router, prefix="/api/v1/toss", tags=["toss"], dependencies=_auth_dep)
app.include_router(meritz.router, prefix="/api/v1/meritz", tags=["meritz"], dependencies=_auth_dep)
app.include_router(exchange.router, dependencies=_auth_dep)
app.include_router(dividend.router, dependencies=_auth_dep)
app.include_router(rebalance.router, dependencies=_auth_dep)
app.include_router(autobuy.router, dependencies=_auth_dep)
app.include_router(llm.router, dependencies=_auth_dep)
app.include_router(trade.router, dependencies=_auth_dep)
app.include_router(admin.router)  # 관리자 권한 체크는 admin.py의 require_admin 의존성에서 개별 처리

# 보유 종목을 1분마다 자동으로 토스와 동기화 (현금 잔액은 건드리지 않음)
@app.on_event("startup")
async def on_startup():
    scheduler_service.start()
    # 메리츠 종목정보(.mst) 로드 - 자연어 주문의 종목명 매칭에 쓰임(services/meritz_stock_master.py 참고).
    # 다운로드가 늦어져도 서버 기동이 막히지 않게 백그라운드로 돌린다.
    asyncio.create_task(meritz_stock_master.refresh())

@app.on_event("shutdown")
async def on_shutdown():
    scheduler_service.stop()

@app.get("/")
def read_root():
    return {"message": "Welcome to Stock Portfolio API"}
