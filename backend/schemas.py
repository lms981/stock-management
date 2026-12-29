from pydantic import BaseModel, Field, model_validator
from typing import Optional, List
from datetime import datetime, date

class TransactionBase(BaseModel):
    ticker: str
    type: str
    shares: float
    price_usd: float

class TransactionCreate(TransactionBase):
    pass

class Transaction(TransactionBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True

class StockItemBase(BaseModel):
    ticker: str
    shares: float
    avg_price_usd: float

class StockItem(StockItemBase):
    id: int

    class Config:
        from_attributes = True

# 1. 수동 자산 추가 요청 시 받을 데이터 타입
class ManualAssetCreate(BaseModel):
    symbol: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    quantity: float = Field(..., gt=0)
    averagePurchasePrice: float = Field(..., ge=0)
    lastPrice: Optional[float] = 0.0
    currency: Optional[str] = "KRW"

# 순수 수동(MANUAL) 자산의 현재가/평단가를 직접 덮어쓰기 위한 입력 - 토스 연동분이 섞인 MIXED 자산은 대상 아님
class ManualAssetUpdate(BaseModel):
    lastPrice: Optional[float] = Field(None, ge=0)
    averagePurchasePrice: Optional[float] = Field(None, ge=0)

# 통합된 자산 정보 및 수익률 응답 스키마
class AssetSummaryResponse(BaseModel):
    id: int
    symbol: str
    name: str
    quantity: float
    manualQuantity: float        # 수동 등록분 중 남은 수량 (수동 차감 가능한 최대 수량)
    averagePurchasePrice: float  # 가중평균 평단가
    lastPrice: float             # 최신가
    dailyChangeRate: Optional[float] = None  # 오늘 등락률(%). 토스 동기화 종목만 값 존재 (수동 자산은 null)
    totalPurchaseAmount: float   # 총 매수금액 (원본 통화 기준)
    totalEvaluationAmount: float # 총 평가금액 (원본 통화 기준)
    totalProfitLoss: float       # 평가 손익 (원본 통화 기준)
    profitRate: float            # 수익률 (%)
    currency: str                # 종목의 실제 거래 통화 (KRW, USD)
    source: str                  # MANUAL, TOSS, MIXED 등
    purchaseAmountKrw: float     # 원화 환산 총 매수금액
    evaluationAmountKrw: float   # 원화 환산 총 평가금액
    profitLossKrw: float         # 원화 환산 평가 손익
    assetType: str = "UNKNOWN"           # STOCK, ETF, UNKNOWN
    sector: Optional[str] = None
    benchmarkIndex: Optional[str] = None # 예: S&P 500, 나스닥 100
    logoUrl: Optional[str] = None        # 회사 로고 URL (FMP 프로필 캐시, 없으면 null)
    strategyTags: List[str] = []         # 예: ["커버드콜"]
    classificationSource: str = "API"    # API, MANUAL
    groupId: Optional[int] = None        # 사용자 정의 그룹 (없으면 미분류)
    groupName: Optional[str] = None
    meritzExchangeCode: Optional[str] = None  # 메리츠 해외주식 상장거래소 코드 (예: "0537"=나스닥), 보유 중일 때만

    class Config:
        from_attributes = True

# 종목 분류 수동 수정 요청 타입
class ClassificationUpdate(BaseModel):
    assetType: Optional[str] = Field(None, pattern="^(STOCK|ETF|UNKNOWN)$")
    sector: Optional[str] = None
    benchmarkIndex: Optional[str] = None
    strategyTags: Optional[List[str]] = None

# 수동 자산 차감/삭제 응답 스키마
class ManualAssetDeleteResponse(BaseModel):
    status: str
    message: str
    asset: Optional[AssetSummaryResponse] = None

# 보유 자산 커스텀 그룹 (사용자가 이름을 정해 종목끼리 묶어서 볼 수 있음)
class HoldingGroupCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=50)

class HoldingGroupResponse(BaseModel):
    id: int
    name: str

    class Config:
        from_attributes = True

# 종목을 그룹에 배정/해제하는 요청 타입
class AssetGroupAssign(BaseModel):
    groupId: Optional[int] = None

# 환전 실행 요청 타입
class ExchangeRequest(BaseModel):
    from_currency: str = Field(..., pattern="^(KRW|USD)$")
    to_currency: str = Field(..., pattern="^(KRW|USD)$")
    from_amount: float = Field(..., gt=0)
    to_amount: float = Field(..., gt=0)
    exchange_rate: float = Field(..., gt=0)

    @model_validator(mode="after")
    def check_currencies_differ(self):
        if self.from_currency == self.to_currency:
            raise ValueError("from_currency와 to_currency는 서로 달라야 합니다.")
        return self

# 환전 기록 응답 타입
class ExchangeHistoryResponse(BaseModel):
    id: int
    from_currency: str
    to_currency: str
    from_amount: float
    to_amount: float
    exchange_rate: float
    created_at: datetime
    source: str

    class Config:
        from_attributes = True


class ForexImportResponse(BaseModel):
    importedCount: int
    skippedCount: int

# 사용자 잔액 응답 타입
class UserBalanceResponse(BaseModel):
    krw_balance: float
    usd_balance: float
    toss_krw_balance: float
    toss_usd_balance: float
    meritz_krw_balance: float
    meritz_usd_balance: float
    manual_krw_balance: float
    manual_usd_balance: float
    total_krw_deposit: float
    total_krw_withdraw: float

    class Config:
        from_attributes = True

# 메리츠 국내(KRW)·해외(USD)의 "거래는 가능하지만 아직 출금은 안 되는" 금액.
# orderableKrw/orderableUsd는 meritz_krw_balance/meritz_usd_balance(총자산에 이미 반영된 값)와 같고,
# pendingKrw/pendingUsd = orderable - withdrawable (결제가 끝나면 출금 가능 금액이 이만큼 늘어남)
class MeritzSettlementResponse(BaseModel):
    orderableKrw: float
    withdrawableKrw: float
    pendingKrw: float
    orderableUsd: float
    withdrawableUsd: float
    pendingUsd: float

# 환전 실행 응답 타입
class ExchangeExecuteResponse(BaseModel):
    user: UserBalanceResponse
    history: ExchangeHistoryResponse

# 현금 잔액 직접 설정 요청 타입 (실제 보유 현금을 입력할 때 사용)
class CashBalanceUpdate(BaseModel):
    krw_balance: Optional[float] = Field(None, ge=0)
    usd_balance: Optional[float] = Field(None, ge=0)

    @model_validator(mode="after")
    def check_at_least_one(self):
        if self.krw_balance is None and self.usd_balance is None:
            raise ValueError("krw_balance 또는 usd_balance 중 하나는 입력해야 합니다.")
        return self

# 실시간 환율 응답 타입
class ExchangeRateResponse(BaseModel):
    base: str
    quote: str
    rate: float           # 실제 적용되는 환율 (수동 설정이 오늘 유효하면 그 값, 아니면 실시간 API 값)
    fetchedAt: datetime
    isManualOverride: bool = False
    liveRate: Optional[float] = None  # 참고용 실시간 API 값 (수동 설정 중이 아니면 rate와 동일)


class ExchangeRateOverrideUpdate(BaseModel):
    rate: float = Field(..., gt=0)

# 토스 매수/매도 주문 생성 요청 타입
# ⚠️ 실제 자산에 영향을 주는 민감한 API - toss_client.create_order 를 호출합니다.
# quantity(수량 기반) 또는 orderAmount(금액 기반, 미국 시장가 전용) 중 정확히 하나만 지정합니다.
class OrderCreate(BaseModel):
    symbol: str = Field(..., min_length=1)
    side: str = Field(..., pattern="^(BUY|SELL)$")
    orderType: str = Field(..., pattern="^(LIMIT|MARKET)$")
    quantity: Optional[str] = Field(None, pattern=r"^\d+(\.\d+)?$")
    orderAmount: Optional[str] = Field(None, pattern=r"^\d+(\.\d+)?$")
    price: Optional[str] = Field(None, pattern=r"^\d+(\.\d+)?$")
    timeInForce: Optional[str] = Field(None, pattern="^(DAY|CLS)$")
    clientOrderId: Optional[str] = Field(None, max_length=36, pattern="^[a-zA-Z0-9\\-_]+$")
    confirmHighValueOrder: bool = False

    @model_validator(mode="after")
    def check_order_shape(self):
        if bool(self.quantity) == bool(self.orderAmount):
            raise ValueError("quantity 또는 orderAmount 중 정확히 하나를 지정해야 합니다.")
        if self.orderType == "LIMIT" and not self.price:
            raise ValueError("LIMIT 주문은 price가 필수입니다.")
        if self.orderType == "MARKET" and self.price:
            raise ValueError("MARKET 주문에는 price를 지정할 수 없습니다.")
        if self.orderAmount and self.orderType != "MARKET":
            raise ValueError("orderAmount(금액 기반 주문)는 MARKET 주문에서만 사용할 수 있습니다.")
        return self

# 토스 조건주문(SINGLE) 생성 요청 타입
# ⚠️ 실제 자산에 영향을 주는 민감한 API - toss_client.create_conditional_order 를 호출합니다.
# "이 가격(triggerPrice)에 닿으면 매수/매도(orderSide)" 만 입력하면 되도록 단순화한 형태이며,
# 라우터에서 토스 API의 중첩 스펙({type: "SINGLE", first: {...}})으로 변환해서 전송합니다.
class ConditionalOrderCreate(BaseModel):
    symbol: str = Field(..., min_length=1)
    orderSide: str = Field(..., pattern="^(BUY|SELL)$")
    orderType: str = Field(..., pattern="^(LIMIT|MARKET)$")
    quantity: str = Field(..., pattern=r"^\d+(\.\d+)?$")
    triggerPrice: str = Field(..., pattern=r"^\d+(\.\d+)?$")
    orderPrice: Optional[str] = Field(None, pattern=r"^\d+(\.\d+)?$")
    expireDate: date
    clientOrderId: Optional[str] = Field(None, max_length=36, pattern="^[a-zA-Z0-9\\-_]+$")
    confirmHighValueOrder: bool = False

    @model_validator(mode="after")
    def check_order_shape(self):
        if self.orderType == "LIMIT" and not self.orderPrice:
            raise ValueError("LIMIT 주문은 orderPrice가 필수입니다.")
        if self.orderType == "MARKET" and self.orderPrice:
            raise ValueError("MARKET 주문에는 orderPrice를 지정할 수 없습니다.")
        return self

class UserProfileResponse(BaseModel):
    id: int
    username: str
    email: str
    hasTossCredentials: bool
    hasMeritzCredentials: bool = False
    isAdmin: bool = False

# 관리자 페이지 - 가입한 사용자 목록 (조회 전용)
class AdminUserResponse(BaseModel):
    id: int
    username: str
    email: str
    createdAt: Optional[datetime] = None
    hasTossCredentials: bool
    hasMeritzCredentials: bool = False
    lastTossSyncAt: Optional[datetime] = None
    rebalanceMode: str  # OFF, NOTIFY_ONLY, AUTO
    autoBuyEnabledCount: int
    autoBuyTotalCount: int

# 사용자별 토스 API 키 등록 요청 타입 (서버에 암호화되어 저장됨)
class TossCredentialsUpdate(BaseModel):
    toss_client_id: str = Field(..., min_length=1)
    toss_api_key: str = Field(..., min_length=1)

# 사용자별 메리츠 API 키 등록 요청 타입 (서버에 암호화되어 저장됨)
class MeritzCredentialsUpdate(BaseModel):
    meritz_client_id: str = Field(..., min_length=1)
    meritz_api_key: str = Field(..., min_length=1)

# AI 포트폴리오 분석 응답 타입 - 참고용 코멘터리이며 투자 자문이 아님
class PortfolioAiAnalysisResponse(BaseModel):
    available: bool
    content: Optional[str] = None
    generatedAt: Optional[datetime] = None

# AI 분석에 쓸 LLM 프로바이더/모델 선택 + 개인 키/Ollama 연동 여부
class LlmSettingsResponse(BaseModel):
    provider: str
    model: Optional[str] = None
    hasAnthropicKey: bool = False
    hasOpenaiKey: bool = False
    hasGeminiKey: bool = False
    ollamaBaseUrl: Optional[str] = None

class LlmSettingsUpdate(BaseModel):
    provider: Optional[str] = Field(None, pattern="^(GEMINI|ANTHROPIC|OPENAI|OLLAMA)$")
    model: Optional[str] = None

class LlmKeyUpdate(BaseModel):
    api_key: str = Field(..., min_length=1)

class OllamaBaseUrlUpdate(BaseModel):
    base_url: str = Field(..., min_length=1)

class LlmModelEntry(BaseModel):
    id: str
    label: Optional[str] = None

class LlmModelsResponse(BaseModel):
    models: List[LlmModelEntry]

# 자연어 주문 - LLM이 문장을 파싱한 "안(draft)"일 뿐, 이 자체로는 어떤 주문도 넣지 않는다.
# 사용자가 이 결과를 눈으로 확인하고 기존 토스/메리츠 주문 화면(수량/가격 재검토 + 실행확인 2단계)으로
# 넘어가야만 실제 주문이 나간다.
class NaturalLanguageOrderRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)

class NaturalLanguageOrderDraft(BaseModel):
    symbol: str
    name: Optional[str] = None
    currency: Optional[str] = None
    lastPrice: Optional[float] = None
    symbolVerified: bool
    market: str
    broker: str
    side: str
    orderType: str
    quantity: Optional[float] = None
    price: Optional[float] = None
    exchange: Optional[str] = None
    ambiguous: bool
    notes: Optional[str] = None

# 배당금 수령 기록 등록 요청 타입
class DividendHistoryCreate(BaseModel):
    symbol: str = Field(..., min_length=1)
    name: Optional[str] = None
    amount: float = Field(..., gt=0)
    currency: str = Field("KRW", pattern="^(KRW|USD)$")
    shares: Optional[float] = Field(None, gt=0)
    paid_at: datetime
    memo: Optional[str] = None

# 배당금 수령 기록 응답 타입
class DividendHistoryResponse(BaseModel):
    id: int
    symbol: str
    name: Optional[str] = None
    amount: float
    currency: str
    shares: Optional[float] = None
    paid_at: datetime
    memo: Optional[str] = None
    created_at: datetime
    source: str

    class Config:
        from_attributes = True


class DividendImportResponse(BaseModel):
    importedCount: int
    skippedCount: int

# 대시보드 "시장 지수" 위젯에서 나스닥/S&P500 흐름을 가늠하는 대용 ETF 심볼 (보유 종목의 등락률을 그대로 사용)
class MarketProxyResponse(BaseModel):
    nasdaqSymbol: str
    sp500Symbol: str

class MarketProxyUpdate(BaseModel):
    nasdaqSymbol: Optional[str] = Field(None, min_length=1)
    sp500Symbol: Optional[str] = Field(None, min_length=1)

# My Stocks 현금(KRW/USD) 가상 자산의 보유 자산 그룹 배정 조회 응답
class CashGroupResponse(BaseModel):
    krwGroupId: Optional[int] = None
    usdGroupId: Optional[int] = None

# 종목별 리밸런싱 목표 비중 - 개별 종목 단위로 지정 (합이 100일 필요는 없음, 일부 종목만 관리 가능)
class RebalanceTargetInput(BaseModel):
    symbol: str = Field(..., min_length=1)
    targetWeightPct: float = Field(..., ge=0, le=100)
    broker: str = Field("TOSS", pattern="^(TOSS|MERITZ)$")  # 실행 시 이 증권사 계좌로 주문

class RebalanceTargetsUpdate(BaseModel):
    targets: List[RebalanceTargetInput]

# 목표 vs 현재 비중 비교 (설정 화면 미리보기 + 실행 계획에 공용으로 사용)
class RebalanceTargetResponse(BaseModel):
    symbol: str
    name: Optional[str] = None
    currency: Optional[str] = None
    broker: str = "TOSS"
    currentWeightPct: float
    targetWeightPct: float
    driftPct: float
    action: str  # NONE, BUY, SELL
    tradeValueKrw: float
    tradeValueUsd: Optional[float] = None  # 해외주식 매수/매도만 계산됨 (국내주식은 None)
    estimatedQuantity: Optional[float] = None
    estimatedFeeKrw: Optional[float] = None  # 해외주식만 계산됨 (국내주식은 None)
    note: Optional[str] = None

# 리밸런싱 실행/알림 설정
class RebalanceSettingsResponse(BaseModel):
    mode: str                          # OFF, NOTIFY_ONLY, AUTO
    scope: str                         # TOSS_ONLY, ALL_ASSETS
    driftThresholdPct: float
    tradeCapKrw: Optional[float] = None
    scheduleTime: Optional[str] = None  # "HH:MM" (KST)
    intervalMonths: int = 1             # N개월마다 실행 (1=매월, 3=분기 등)
    splitFeeFree: bool = False          # 해외주식 매수/매도를 9.9달러 이하로 분할해서 수수료 절감
    hasSlackWebhook: bool
    hasDiscordWebhook: bool

class RebalanceSettingsUpdate(BaseModel):
    mode: Optional[str] = Field(None, pattern="^(OFF|NOTIFY_ONLY|AUTO)$")
    scope: Optional[str] = Field(None, pattern="^(TOSS_ONLY|ALL_ASSETS)$")
    driftThresholdPct: Optional[float] = Field(None, ge=0, le=100)
    tradeCapKrw: Optional[float] = Field(None, ge=0)
    scheduleTime: Optional[str] = Field(None, pattern="^([01]\\d|2[0-3]):[0-5]\\d$")
    intervalMonths: Optional[int] = Field(None, ge=1, le=24)
    splitFeeFree: Optional[bool] = None
    slackWebhookUrl: Optional[str] = None  # 빈 문자열이면 연동 해제
    discordWebhookUrl: Optional[str] = None  # 빈 문자열이면 연동 해제

# 리밸런싱 실행 이력 - details는 DB에 JSON 문자열로 저장되어 있어 라우터에서 json.loads 후 채워 넣는다
class RebalanceRunEntry(BaseModel):
    id: int
    executedAt: datetime
    mode: str
    trigger: str
    status: str
    details: List[dict]

# 자동매수(DCA) 플랜 생성/수정 요청 타입 - PUT도 동일한 형태로 전체 교체
class AutoBuyPlanCreate(BaseModel):
    symbol: str = Field(..., min_length=1)
    name: Optional[str] = None
    buyMode: str = Field(..., pattern="^(AMOUNT|QUANTITY)$")
    amountUsd: Optional[float] = Field(None, gt=0)   # AMOUNT 모드 (해외주식 소수점은 달러 기준)
    quantity: Optional[float] = Field(None, gt=0)     # QUANTITY 모드
    broker: str = Field("TOSS", pattern="^(TOSS|MERITZ)$")  # 실행 시 이 증권사 계좌로 주문
    frequency: str = Field(..., pattern="^(DAILY|WEEKLY|MONTHLY|CUSTOM_DAYS)$")
    weekday: Optional[int] = Field(None, ge=0, le=6)   # WEEKLY: 0=월 ... 6=일
    dayOfMonth: Optional[int] = Field(None, ge=1, le=31)  # MONTHLY
    intervalDays: Optional[int] = Field(None, ge=1)        # CUSTOM_DAYS
    scheduleTime: str = Field(..., pattern="^([01]\\d|2[0-3]):[0-5]\\d$")  # "HH:MM" (KST)
    splitFeeFree: bool = False  # AMOUNT 모드에서만 의미 있음 (9.9달러 이하로 분할)
    enabled: bool = True

    @model_validator(mode="after")
    def check_shape(self):
        if self.buyMode == "AMOUNT" and not self.amountUsd:
            raise ValueError("AMOUNT 모드는 amountUsd가 필수입니다.")
        if self.buyMode == "QUANTITY" and not self.quantity:
            raise ValueError("QUANTITY 모드는 quantity가 필수입니다.")
        if self.buyMode == "QUANTITY" and self.splitFeeFree:
            raise ValueError("수수료 분할 매수는 금액(AMOUNT) 모드에서만 사용할 수 있습니다.")
        if self.frequency == "WEEKLY" and self.weekday is None:
            raise ValueError("WEEKLY 주기는 weekday가 필수입니다.")
        if self.frequency == "MONTHLY" and self.dayOfMonth is None:
            raise ValueError("MONTHLY 주기는 dayOfMonth가 필수입니다.")
        if self.frequency == "CUSTOM_DAYS" and not self.intervalDays:
            raise ValueError("CUSTOM_DAYS 주기는 intervalDays가 필수입니다.")
        return self

class AutoBuyPlanUpdate(AutoBuyPlanCreate):
    pass

class AutoBuyPlanResponse(BaseModel):
    id: int
    symbol: str
    name: Optional[str] = None
    buyMode: str
    amountUsd: Optional[float] = None
    quantity: Optional[float] = None
    broker: str = "TOSS"
    frequency: str
    weekday: Optional[int] = None
    dayOfMonth: Optional[int] = None
    intervalDays: Optional[int] = None
    scheduleTime: str
    splitFeeFree: bool
    enabled: bool
    lastRunDate: Optional[str] = None
    createdAt: datetime

# 자동매수 실행 이력 - details는 DB에 JSON 문자열로 저장되어 있어 라우터에서 json.loads 후 채워 넣는다
class AutoBuyRunEntry(BaseModel):
    id: int
    planId: int
    symbol: Optional[str] = None  # 실행 당시 종목코드 스냅샷 (플랜이 삭제된 뒤에도 이력에서 종목을 알 수 있도록)
    executedAt: datetime
    trigger: str
    status: str
    details: List[dict]


class PortfolioSnapshotEntry(BaseModel):
    date: str  # "YYYY-MM-DD" (KST)
    totalValueKrw: float
    assetsValueKrw: float
    cashValueKrw: float


class DailySummarySettingsResponse(BaseModel):
    enabled: bool
    time: Optional[str] = None  # "HH:MM" (KST)
    hasSlackWebhook: bool
    hasDiscordWebhook: bool


class DailySummarySettingsUpdate(BaseModel):
    enabled: Optional[bool] = None
    time: Optional[str] = None