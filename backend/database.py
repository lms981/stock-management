import os
from pathlib import Path
from sqlalchemy import create_engine, inspect, text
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


# models.py의 컬럼이 추가됐지만 기존 테이블에는 아직 반영되지 않은 경우를 위한
# 최소한의 마이그레이션 (alembic 없이 컬럼 누락만 보정, 컬럼 삭제/변경은 하지 않음)
def run_startup_migrations():
    insp = inspect(engine)
    table_names = insp.get_table_names()

    tables_missing_columns = {
        "users": {
            "krw_balance": "FLOAT DEFAULT 0.0",
            "usd_balance": "FLOAT DEFAULT 0.0",
            "toss_krw_balance": "FLOAT DEFAULT 0.0",
            "toss_usd_balance": "FLOAT DEFAULT 0.0",
            "manual_krw_balance": "FLOAT DEFAULT 0.0",
            "manual_usd_balance": "FLOAT DEFAULT 0.0",
            "total_krw_deposit": "FLOAT DEFAULT 0.0",
            "total_krw_withdraw": "FLOAT DEFAULT 0.0",
            "password_hash": "VARCHAR",
            "toss_client_id_encrypted": "VARCHAR",
            "toss_api_key_encrypted": "VARCHAR",
            "meritz_client_id_encrypted": "VARCHAR",
            "meritz_api_key_encrypted": "VARCHAR",
            "meritz_krw_balance": "FLOAT DEFAULT 0.0",
            "meritz_usd_balance": "FLOAT DEFAULT 0.0",
            "last_meritz_sync_at": "TIMESTAMP",
            "rebalance_mode": "VARCHAR DEFAULT 'OFF'",
            "rebalance_scope": "VARCHAR DEFAULT 'TOSS_ONLY'",
            "rebalance_drift_threshold_pct": "FLOAT DEFAULT 3.0",
            "rebalance_trade_cap_krw": "FLOAT",
            "rebalance_schedule_time": "VARCHAR",
            "rebalance_interval_months": "INTEGER DEFAULT 1",
            "rebalance_split_fee_free": "BOOLEAN DEFAULT FALSE",
            "rebalance_last_run_date": "VARCHAR",
            "slack_webhook_url_encrypted": "VARCHAR",
            "discord_webhook_url_encrypted": "VARCHAR",
            "nasdaq_proxy_symbol": "VARCHAR DEFAULT 'QQQM'",
            "sp500_proxy_symbol": "VARCHAR DEFAULT 'SPYM'",
            "cash_krw_group_id": "INTEGER",
            "cash_usd_group_id": "INTEGER",
            "keycloak_sub": "VARCHAR",
            "created_at": "TIMESTAMP",
            "last_toss_sync_at": "TIMESTAMP",
            "daily_summary_enabled": "BOOLEAN DEFAULT FALSE",
            "daily_summary_time": "VARCHAR",
            "daily_summary_last_sent_date": "VARCHAR",
            "manual_usd_krw_rate": "FLOAT",
            "manual_usd_krw_rate_date": "VARCHAR",
            "llm_provider": "VARCHAR DEFAULT 'GEMINI'",
            "llm_model": "VARCHAR",
            "anthropic_api_key_encrypted": "VARCHAR",
            "openai_api_key_encrypted": "VARCHAR",
            "gemini_api_key_encrypted": "VARCHAR",
            "ollama_base_url": "VARCHAR",
        },
        "assets": {
            "group_id": "INTEGER",
            "daily_change_rate": "FLOAT",
            "toss_quantity": "FLOAT DEFAULT 0.0",
            "toss_purchase_price": "FLOAT DEFAULT 0.0",
            "meritz_quantity": "FLOAT DEFAULT 0.0",
            "meritz_purchase_price": "FLOAT DEFAULT 0.0",
            "meritz_exchange_code": "VARCHAR",
        },
        "symbol_classifications": {
            "logo_url": "VARCHAR",
        },
        "auto_buy_runs": {
            "symbol": "VARCHAR",
        },
        "rebalance_targets": {
            "broker": "VARCHAR DEFAULT 'TOSS'",
        },
        "auto_buy_plans": {
            "broker": "VARCHAR DEFAULT 'TOSS'",
        },
    }

    with engine.begin() as conn:
        for table, missing_columns in tables_missing_columns.items():
            if table not in table_names:
                continue
            existing_columns = {col["name"] for col in insp.get_columns(table)}
            for column, ddl_type in missing_columns.items():
                if column not in existing_columns:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_type}"))
                    # manual_krw_balance/usd_balance를 처음 추가하는 시점엔, 기존에 쌓여있던
                    # krw_balance/usd_balance(토스 동기화/직접입력이 뒤섞인 값)를 그대로
                    # "수동자산"으로 이어받는다 - 안 그러면 분리 직후 총 현금이 0으로 보인다.
                    if table == "users" and column == "manual_krw_balance":
                        conn.execute(text("UPDATE users SET manual_krw_balance = krw_balance"))
                    if table == "users" and column == "manual_usd_balance":
                        conn.execute(text("UPDATE users SET manual_usd_balance = usd_balance"))
                    # toss_quantity/toss_purchase_price를 처음 추가하는 시점엔, 기존에 암묵적으로
                    # "quantity - manual_quantity"로 계산되던 토스분을 명시 컬럼으로 그대로 이어받는다
                    # (다음 토스 동기화 때 다시 정확히 재계산됨). 두 컬럼이 아직 함께 존재하지 않을 수 있어
                    # 각 컬럼이 추가되는 시점에 그 컬럼만 채우는 별개의 UPDATE로 나눈다.
                    if table == "assets" and column == "toss_quantity":
                        conn.execute(text(
                            "UPDATE assets SET toss_quantity = GREATEST(quantity - COALESCE(manual_quantity, 0), 0) "
                            "WHERE source IN ('TOSS', 'MIXED')"
                        ))
                    if table == "assets" and column == "toss_purchase_price":
                        conn.execute(text(
                            "UPDATE assets SET toss_purchase_price = average_purchase_price WHERE source IN ('TOSS', 'MIXED')"
                        ))