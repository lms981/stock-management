import os
from pathlib import Path
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from dotenv import load_dotenv

# 현재 database.py 파일이 위치한 폴더 기준 절대경로 계산
BASE_DIR = Path(__file__).resolve().parent

# database.py와 같은 폴더에 있는 .env 파일 로드
load_dotenv(dotenv_path=BASE_DIR / ".env")

DATABASE_URL = os.getenv("DATABASE_URL")

# DATABASE_URL이 없을 경우 바로 명확한 에러를 던지도록 설정
if not DATABASE_URL:
    raise ValueError(f".env 파일을 찾을 수 없거나 DATABASE_URL이 설정되지 않았습니다. (찾은 경로: {BASE_DIR / '.env'})")

engine = create_engine(DATABASE_URL)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()