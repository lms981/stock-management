from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, ForeignKey
from sqlalchemy.sql import func
from database import Base
import datetime


class StockItem(Base):
    __tablename__ = "stock_items"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String, index=True, nullable=False)
    shares = Column(Float, nullable=False)
    avg_price_usd = Column(Float, nullable=False)

class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String, index=True, nullable=False)
    type = Column(String, nullable=False)  # 'BUY' or 'SELL'
    shares = Column(Float, nullable=False)
    price_usd = Column(Float, nullable=False)
    created_at = Column(DateTime, default=func.now())

class Asset(Base):
    __tablename__ = "assets"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer)
    symbol = Column(String)
    name = Column(String)
    quantity = Column(Float, default=0.0)             # 총 수량 (manual + toss + meritz)
    average_purchase_price = Column(Float, default=0.0) # 총 가중평균 평단가

    # 🌟 수동 입력분만 따로 기록해두는 컬럼 추가!
    manual_quantity = Column(Float, default=0.0)
    manual_purchase_price = Column(Float, default=0.0)

    # 브로커별 보유분 - quantity = manual_quantity + toss_quantity + meritz_quantity 가 항상 성립
    toss_quantity = Column(Float, default=0.0)
    toss_purchase_price = Column(Float, default=0.0)
    meritz_quantity = Column(Float, default=0.0)
    meritz_purchase_price = Column(Float, default=0.0)
    # 메리츠 해외주식의 상장 거래소 코드(ovrs_exch_vndr_idno, 예: "0537"=나스닥) - 보유종목 동기화 때
    # 메리츠가 내려주는 값을 그대로 저장해서, Trade/My Stocks에서 매도/재매수 시 거래소를 자동으로 맞춘다.
    meritz_exchange_code = Column(String, nullable=True)

    last_price = Column(Float, default=0.0)
    daily_change_rate = Column(Float, nullable=True)  # 오늘 등락률(%). 토스/메리츠 동기화 종목만 값이 있음 (수동 자산은 null)
    source = Column(String, default="MANUAL")         # MANUAL, TOSS, MERITZ, MIXED(2개 이상 소스가 섞임)
    currency = Column(String, default="KRW")

    group_id = Column(Integer, ForeignKey("holding_groups.id"), nullable=True)  # 사용자 정의 그룹 (없으면 미분류)


class HoldingGroup(Base):
    __tablename__ = "holding_groups"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    name = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, nullable=False)
    username = Column(String(100), nullable=False)
    
    # 잔액 - 토스 동기화분(toss_*)과 직접입력분(manual_*)의 합으로 자동 계산되어 유지됨 (exchange_service 참고).
    # 대시보드/리밸런싱/스냅샷 등 "총 현금"이 필요한 곳은 그대로 이 필드를 쓰면 됨.
    krw_balance = Column(Float, default=0.0)
    usd_balance = Column(Float, default=0.0)
    toss_krw_balance = Column(Float, default=0.0)
    toss_usd_balance = Column(Float, default=0.0)
    meritz_krw_balance = Column(Float, default=0.0)
    meritz_usd_balance = Column(Float, default=0.0)
    manual_krw_balance = Column(Float, default=0.0)
    manual_usd_balance = Column(Float, default=0.0)

    # 원화 전용 입출금 누적액
    total_krw_deposit = Column(Float, default=0.0)   # 원화 총 입금액
    total_krw_withdraw = Column(Float, default=0.0)  # 원화 총 출금액

    # 인증 - Keycloak(OIDC) 연동. password_hash는 mock 로그인 시절의 잔재로 더 이상 사용하지 않음.
    password_hash = Column(String, nullable=True)
    keycloak_sub = Column(String, unique=True, index=True, nullable=True)  # Keycloak 토큰의 sub(UUID) 클레임
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    # 사용자별 토스 API 키 (Fernet으로 암호화되어 저장됨, security.py의 encrypt_value/decrypt_value 사용)
    toss_client_id_encrypted = Column(String, nullable=True)
    toss_api_key_encrypted = Column(String, nullable=True)

    # 사용자별 메리츠 API 키 (토스와 동일하게 Fernet 암호화 저장)
    meritz_client_id_encrypted = Column(String, nullable=True)
    meritz_api_key_encrypted = Column(String, nullable=True)

    # AI 분석에 쓸 LLM 프로바이더/모델 선택 (사용자별로 기억됨) + 개인 API 키 (Fernet 암호화).
    # 키를 등록하지 않으면 서버 기본 env 키로 폴백한다 (services/llm_service.py 참고).
    # OLLAMA는 로컬/사내망에 떠 있는 자기 서버를 가리키는 base_url만 필요 (키 없음, 암호화 불필요).
    llm_provider = Column(String, default="GEMINI")       # GEMINI, ANTHROPIC, OPENAI, OLLAMA
    llm_model = Column(String, nullable=True)
    anthropic_api_key_encrypted = Column(String, nullable=True)
    openai_api_key_encrypted = Column(String, nullable=True)
    gemini_api_key_encrypted = Column(String, nullable=True)
    ollama_base_url = Column(String, nullable=True)

    # 자동 리밸런싱 설정
    rebalance_mode = Column(String, default="OFF")              # OFF, NOTIFY_ONLY, AUTO
    rebalance_scope = Column(String, default="TOSS_ONLY")        # TOSS_ONLY(=증권사 연동 자산 전체, 토스+메리츠), ALL_ASSETS
    rebalance_drift_threshold_pct = Column(Float, default=3.0)   # 목표 대비 이 %p 이상 벗어난 종목만 대상
    rebalance_trade_cap_krw = Column(Float, nullable=True)       # AUTO 모드 1회 총 거래금액 상한 (원화 환산)
    rebalance_schedule_time = Column(String, nullable=True)      # "HH:MM" (KST). null이면 자동 스케줄 비활성
    rebalance_interval_months = Column(Integer, default=1)       # N개월마다 실행 (1=매월, 3=분기 등)
    rebalance_split_fee_free = Column(Boolean, default=False)    # 해외주식 매수/매도를 9.9달러 이하로 분할해서 수수료 절감
    rebalance_last_run_date = Column(String, nullable=True)      # "YYYY-MM-DD" 마지막 실행일 (주기 계산 기준 + 중복 실행 방지)
    slack_webhook_url_encrypted = Column(String, nullable=True)  # security.encrypt_value 로 암호화
    discord_webhook_url_encrypted = Column(String, nullable=True)  # security.encrypt_value 로 암호화

    # 대시보드 "시장 지수" 위젯에서 나스닥/S&P500 흐름을 가늠하는 대용 ETF (보유 종목의 등락률을 그대로 사용)
    nasdaq_proxy_symbol = Column(String, default="QQQM")
    sp500_proxy_symbol = Column(String, default="SPYM")

    # My Stocks의 현금(KRW/USD) 가상 자산이 속한 보유 자산 그룹 - 현금은 실제 Asset row가 아니라 group_id를 여기 별도 저장
    cash_krw_group_id = Column(Integer, ForeignKey("holding_groups.id"), nullable=True)
    cash_usd_group_id = Column(Integer, ForeignKey("holding_groups.id"), nullable=True)

    # 마지막으로 토스/메리츠 동기화(자동/수동 공통)가 성공한 시각 - Admin 페이지에서 유저별 상태 확인용
    last_toss_sync_at = Column(DateTime, nullable=True)
    last_meritz_sync_at = Column(DateTime, nullable=True)

    # 매일 아침 자산 요약 Slack 알림
    daily_summary_enabled = Column(Boolean, default=False)
    daily_summary_time = Column(String, nullable=True)          # "HH:MM" (KST)
    daily_summary_last_sent_date = Column(String, nullable=True)  # "YYYY-MM-DD" 중복 발송 방지용

    # 대시보드에 표시되는 USD/KRW 환율을 오늘 하루만 수동으로 덮어쓰기 (다음날 API 값을 받으면 자동으로 원복됨)
    manual_usd_krw_rate = Column(Float, nullable=True)
    manual_usd_krw_rate_date = Column(String, nullable=True)    # "YYYY-MM-DD" - 오늘 날짜일 때만 유효

    created_at = Column(DateTime, default=datetime.datetime.utcnow)

class SymbolClassification(Base):
    __tablename__ = "symbol_classifications"

    symbol = Column(String, primary_key=True, index=True)
    asset_type = Column(String, default="UNKNOWN")       # STOCK, ETF, UNKNOWN
    sector = Column(String, nullable=True)
    benchmark_index = Column(String, nullable=True)      # 예: S&P 500, 나스닥 100
    strategy_tags = Column(String, nullable=True)        # 콤마로 구분된 태그, 예: "커버드콜,배당"
    logo_url = Column(String, nullable=True)              # FMP 프로필의 회사 로고 URL (API 호출 절약을 위해 분류 데이터와 함께 캐싱)
    source = Column(String, default="API")               # API, MANUAL (수동 수정 시 API로 덮어쓰지 않음)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)


class ExchangeHistory(Base):
    __tablename__ = "exchange_histories"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    from_currency = Column(String(10), nullable=False) # KRW
    to_currency = Column(String(10), nullable=False)   # USD
    from_amount = Column(Float, nullable=False)        # 사용 금액
    to_amount = Column(Float, nullable=False)          # 받은 금액
    exchange_rate = Column(Float, nullable=False)      # 적용 환율
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    source = Column(String(20), nullable=False, default="MANUAL")  # MANUAL, MERITZ_API
    external_id = Column(String(64), unique=True, nullable=True)   # 메리츠 API로 가져온 건의 중복 수집 방지 키


class DividendHistory(Base):
    __tablename__ = "dividend_histories"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    symbol = Column(String, index=True, nullable=False)
    name = Column(String, nullable=True)
    amount = Column(Float, nullable=False)          # 실수령 배당금
    currency = Column(String(10), nullable=False, default="KRW")
    shares = Column(Float, nullable=True)            # 지급 시점 보유 수량 (참고용, 선택 입력)
    paid_at = Column(DateTime, nullable=False)        # 배당 지급일
    memo = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    source = Column(String(20), nullable=False, default="MANUAL")  # MANUAL, MERITZ_API, TOSS_API
    external_id = Column(String(64), unique=True, nullable=True)   # API로 가져온 건의 중복 수집 방지 키


class FmpDataCache(Base):
    __tablename__ = "fmp_data_cache"

    kind = Column(String, primary_key=True)     # dividends, earnings
    symbol = Column(String, primary_key=True)
    data = Column(String, nullable=False)        # JSON으로 직렬화된 FMP 응답 (available 여부 포함)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)


class PortfolioAiAnalysis(Base):
    __tablename__ = "portfolio_ai_analysis"

    user_id = Column(Integer, primary_key=True)
    content = Column(String, nullable=False)     # Gemini가 생성한 분석 텍스트
    created_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)


# 종목별 리밸런싱 목표 비중
class RebalanceTarget(Base):
    __tablename__ = "rebalance_targets"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    symbol = Column(String, nullable=False)
    target_weight_pct = Column(Float, nullable=False)  # 0~100
    broker = Column(String, default="TOSS")            # TOSS, MERITZ - 실행 시 이 증권사 계좌로 주문
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


# 리밸런싱 실행 이력 (계획+실행결과를 JSON으로 기록)
class RebalanceRun(Base):
    __tablename__ = "rebalance_runs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    executed_at = Column(DateTime, default=datetime.datetime.utcnow)
    mode = Column(String, nullable=False)     # NOTIFY_ONLY, AUTO (실행 당시 모드)
    trigger = Column(String, nullable=False)  # SCHEDULED, MANUAL
    status = Column(String, nullable=False)   # NO_ACTION, NOTIFIED, EXECUTED, PARTIAL_ERROR, ERROR
    details = Column(String, nullable=False)  # JSON 직렬화된 종목별 계획/실행결과 리스트


# 종목별 자동매수(DCA) 플랜
class AutoBuyPlan(Base):
    __tablename__ = "auto_buy_plans"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    symbol = Column(String, nullable=False)
    name = Column(String, nullable=True)
    buy_mode = Column(String, nullable=False)          # AMOUNT(금액/소수점), QUANTITY(수량/정수주)
    amount_usd = Column(Float, nullable=True)           # AMOUNT 모드 (해외주식 소수점은 달러 기준)
    quantity = Column(Float, nullable=True)              # QUANTITY 모드
    broker = Column(String, default="TOSS")              # TOSS, MERITZ - 실행 시 이 증권사 계좌로 주문
    frequency = Column(String, nullable=False)           # DAILY, WEEKLY, MONTHLY, CUSTOM_DAYS
    weekday = Column(Integer, nullable=True)              # WEEKLY: 0=월 ... 6=일
    day_of_month = Column(Integer, nullable=True)         # MONTHLY: 1~31 (짧은 달은 말일로 클램프)
    interval_days = Column(Integer, nullable=True)        # CUSTOM_DAYS: N일마다
    schedule_time = Column(String, nullable=False)         # "HH:MM" (KST)
    split_fee_free = Column(Boolean, default=False)        # AMOUNT 모드에서만 의미 있음 (9.9달러 이하로 분할)
    enabled = Column(Boolean, default=True)
    last_run_date = Column(String, nullable=True)           # "YYYY-MM-DD" 내부 중복실행 방지용
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


# 총자산 추이 그래프용 일별 스냅샷 (하루 1회, 스케줄러가 자동으로 기록)
class PortfolioSnapshot(Base):
    __tablename__ = "portfolio_snapshots"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    date = Column(String, index=True, nullable=False)  # "YYYY-MM-DD" (KST), 하루 최대 1건
    total_value_krw = Column(Float, nullable=False)   # 주식 평가금액 + 현금 (원화 환산)
    assets_value_krw = Column(Float, nullable=False)
    cash_value_krw = Column(Float, nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


# 자동매수 실행 이력
class AutoBuyRun(Base):
    __tablename__ = "auto_buy_runs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, index=True, nullable=False)
    plan_id = Column(Integer, index=True, nullable=False)
    symbol = Column(String, nullable=True)       # 실행 당시 종목코드 (플랜이 나중에 삭제돼도 이력에서 종목을 알 수 있도록 스냅샷)
    executed_at = Column(DateTime, default=datetime.datetime.utcnow)
    trigger = Column(String, nullable=False)    # SCHEDULED, MANUAL
    status = Column(String, nullable=False)     # SUCCESS, PARTIAL_ERROR, SKIPPED_OFF_HOURS, SKIPPED_HOLIDAY, SKIPPED_INSUFFICIENT_BALANCE, ERROR
    details = Column(String, nullable=False)    # JSON 직렬화된 개별 주문(분할 포함) 목록