from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
import os

load_dotenv(dotenv_path="backend/.env")

from database import engine, Base
from routers import portfolio
...
# Create tables
Base.metadata.create_all(bind=engine)
...

app = FastAPI()

# CORS 설정
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"], # React 개발 서버 주소
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(portfolio.router, prefix="/api/v1/portfolio", tags=["portfolio"])
app.include_router(portfolio.router, prefix="/api/v1/toss", tags=["toss"])

@app.get("/")
def read_root():
    return {"message": "Welcome to Stock Portfolio API"}
