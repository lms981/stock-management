import axios from 'axios';
import { getAccessToken } from './keycloak';

// 배포 환경에서는 빌드 시점에 VITE_API_BASE_URL로 백엔드 주소를 주입 (docker-compose.yml 참고)
// dev 환경에서는 접속한 호스트(localhost 또는 휴대폰이 접속한 LAN IP)를 그대로 백엔드 주소에 사용해서
// 휴대폰으로 접속했을 때도 "localhost"가 폰 자신을 가리키는 문제 없이 개발 머신의 백엔드를 찾아가게 한다.
const API_BASE = import.meta.env.VITE_API_BASE_URL || `http://${window.location.hostname}:8000/api/v1`;

// 모든 요청에 Keycloak 액세스 토큰을 자동으로 붙이고, 401이면 App.tsx가 재로그인을 유도하도록 이벤트를 발행한다
axios.interceptors.request.use(config => {
  const token = getAccessToken();
  if (token) {
    config.headers = config.headers ?? {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

axios.interceptors.response.use(
  res => res,
  err => {
    if (axios.isAxiosError(err) && err.response?.status === 401) {
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
    return Promise.reject(err);
  }
);

export interface UserProfile {
  id: number;
  username: string;
  email: string;
  hasTossCredentials: boolean;
  hasMeritzCredentials: boolean;
  isAdmin: boolean;
}

export interface TossCredentialsInput {
  toss_client_id: string;
  toss_api_key: string;
}

export interface MeritzCredentialsInput {
  meritz_client_id: string;
  meritz_api_key: string;
}

export const getMe = () => axios.get<UserProfile>(`${API_BASE}/auth/me`).then(res => res.data);

// 관리자 페이지 - 가입한 사용자 목록 (관리자만 조회 가능)
export interface AdminUser {
  id: number;
  username: string;
  email: string;
  createdAt: string | null;
  hasTossCredentials: boolean;
  hasMeritzCredentials: boolean;
  lastTossSyncAt: string | null;
  rebalanceMode: 'OFF' | 'NOTIFY_ONLY' | 'AUTO';
  autoBuyEnabledCount: number;
  autoBuyTotalCount: number;
}

export const getAdminUsers = () => axios.get<AdminUser[]>(`${API_BASE}/admin/users`).then(res => res.data);

export const updateTossCredentials = (payload: TossCredentialsInput) =>
  axios.put<UserProfile>(`${API_BASE}/auth/toss-credentials`, payload).then(res => res.data);

export const clearTossCredentials = () =>
  axios.delete<UserProfile>(`${API_BASE}/auth/toss-credentials`).then(res => res.data);

export const updateMeritzCredentials = (payload: MeritzCredentialsInput) =>
  axios.put<UserProfile>(`${API_BASE}/auth/meritz-credentials`, payload).then(res => res.data);

export const clearMeritzCredentials = () =>
  axios.delete<UserProfile>(`${API_BASE}/auth/meritz-credentials`).then(res => res.data);

// AI 분석에 쓸 LLM 프로바이더/모델 선택 + 개인 키(토스/메리츠와 동일하게 서버에 암호화 저장)/Ollama 연동
export type LlmProvider = 'GEMINI' | 'ANTHROPIC' | 'OPENAI' | 'OLLAMA';

export interface LlmSettings {
  provider: LlmProvider;
  model: string | null;
  hasAnthropicKey: boolean;
  hasOpenaiKey: boolean;
  hasGeminiKey: boolean;
  ollamaBaseUrl: string | null;
}

export interface LlmModelEntry {
  id: string;
  label?: string | null;
}

export const getLlmSettings = () => axios.get<LlmSettings>(`${API_BASE}/llm/settings`).then(res => res.data);

export const updateLlmSettings = (payload: { provider?: LlmProvider; model?: string }) =>
  axios.put<LlmSettings>(`${API_BASE}/llm/settings`, payload).then(res => res.data);

export const updateLlmKey = (provider: 'anthropic' | 'openai' | 'gemini', apiKey: string) =>
  axios.put<LlmSettings>(`${API_BASE}/llm/keys/${provider}`, { api_key: apiKey }).then(res => res.data);

export const clearLlmKey = (provider: 'anthropic' | 'openai' | 'gemini') =>
  axios.delete<LlmSettings>(`${API_BASE}/llm/keys/${provider}`).then(res => res.data);

export const updateOllamaBaseUrl = (baseUrl: string) =>
  axios.put<LlmSettings>(`${API_BASE}/llm/ollama`, { base_url: baseUrl }).then(res => res.data);

export const clearOllamaBaseUrl = () => axios.delete<LlmSettings>(`${API_BASE}/llm/ollama`).then(res => res.data);

// 모델 목록은 하드코딩하지 않고 그때그때 프로바이더 API에서 받아온다 (Ollama는 이 호출 자체가 연결 테스트도 됨)
export const getLlmModels = (provider: LlmProvider) =>
  axios.get<{ models: LlmModelEntry[] }>(`${API_BASE}/llm/models`, { params: { provider } }).then(res => res.data.models);

// 자연어 주문 "해석"만 하는 API - 이 호출 자체는 어떤 주문도 넣지 않는다. 결과를 사람이 확인하고
// 기존 매수/매도 화면(수량·가격 재검토 + 실행확인)으로 직접 넘어가야 실제 주문이 나간다.
export interface NaturalLanguageOrderDraft {
  symbol: string;
  name: string | null;
  currency: string | null;
  lastPrice: number | null;
  symbolVerified: boolean;
  market: 'KR' | 'US';
  broker: 'TOSS' | 'MERITZ';
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  quantity: number | null;
  price: number | null;
  exchange: 'NASDAQ' | 'NYSE' | 'AMEX' | null;
  ambiguous: boolean;
  notes: string | null;
}

export const parseNaturalLanguageOrder = (text: string) =>
  axios.post<NaturalLanguageOrderDraft>(`${API_BASE}/trade/parse-order`, { text }).then(res => res.data);

export interface AssetSummary {
  id: number;
  symbol: string;
  name: string;
  quantity: number;
  manualQuantity: number;
  averagePurchasePrice: number;
  lastPrice: number;
  dailyChangeRate: number | null;
  totalPurchaseAmount: number;
  totalEvaluationAmount: number;
  totalProfitLoss: number;
  profitRate: number;
  currency: string;
  source: 'MANUAL' | 'TOSS' | 'MERITZ' | 'MIXED' | 'CASH';
  purchaseAmountKrw: number;
  evaluationAmountKrw: number;
  profitLossKrw: number;
  assetType: 'STOCK' | 'ETF' | 'UNKNOWN' | 'CASH';
  sector: string | null;
  benchmarkIndex: string | null;
  logoUrl: string | null;
  strategyTags: string[];
  classificationSource: 'API' | 'MANUAL';
  groupId: number | null;
  groupName: string | null;
  meritzExchangeCode: string | null;
}

export interface ClassificationUpdateInput {
  assetType?: 'STOCK' | 'ETF' | 'UNKNOWN';
  sector?: string | null;
  benchmarkIndex?: string | null;
  strategyTags?: string[];
}

export interface ClassificationResult {
  symbol: string;
  assetType: string;
  sector: string | null;
  benchmarkIndex: string | null;
  strategyTags: string[];
  source: string;
}

export interface ManualAssetInput {
  symbol: string;
  name: string;
  quantity: number;
  averagePurchasePrice: number;
  lastPrice?: number;
  currency?: string;
}

export interface ManualAssetDeleteResult {
  status: string;
  message: string;
  asset: AssetSummary | null;
}

export const getAssets = () =>
  axios.get<AssetSummary[]>(`${API_BASE}/portfolio/assets`).then(res => res.data);

export const addManualAsset = (payload: ManualAssetInput) =>
  axios.post<AssetSummary>(`${API_BASE}/portfolio/manual`, payload).then(res => res.data);

// 순수 수동(MANUAL) 자산의 현재가/평단가 직접 수정 - 토스 연동분이 섞인 자산은 대상 아님
export interface ManualAssetUpdateInput {
  lastPrice?: number;
  averagePurchasePrice?: number;
}

export const updateManualAsset = (symbol: string, payload: ManualAssetUpdateInput) =>
  axios.put<AssetSummary>(`${API_BASE}/portfolio/manual/${encodeURIComponent(symbol)}`, payload).then(res => res.data);

export const reduceManualAsset = (symbol: string, quantity: number) =>
  axios
    .delete<ManualAssetDeleteResult>(`${API_BASE}/portfolio/manual/${encodeURIComponent(symbol)}`, {
      params: { quantity },
    })
    .then(res => res.data);

export const syncTossPortfolio = () =>
  axios.get(`${API_BASE}/portfolio/sync`).then(res => res.data);

export const syncMeritzPortfolio = () =>
  axios.get(`${API_BASE}/portfolio/sync-meritz`).then(res => res.data);

export const updateClassification = (symbol: string, payload: ClassificationUpdateInput) =>
  axios
    .put<ClassificationResult>(`${API_BASE}/portfolio/classification/${encodeURIComponent(symbol)}`, payload)
    .then(res => res.data);

// 보유 자산 커스텀 그룹 - 종목끼리 묶어서 이름 붙이고 그룹별 수익률을 볼 수 있음
export interface HoldingGroup {
  id: number;
  name: string;
}

export const getHoldingGroups = () =>
  axios.get<HoldingGroup[]>(`${API_BASE}/portfolio/groups`).then(res => res.data);

export const createHoldingGroup = (name: string) =>
  axios.post<HoldingGroup>(`${API_BASE}/portfolio/groups`, { name }).then(res => res.data);

export const renameHoldingGroup = (id: number, name: string) =>
  axios.put<HoldingGroup>(`${API_BASE}/portfolio/groups/${id}`, { name }).then(res => res.data);

export const deleteHoldingGroup = (id: number) =>
  axios.delete(`${API_BASE}/portfolio/groups/${id}`);

export const assignAssetGroup = (assetId: number, groupId: number | null) =>
  axios.put<AssetSummary>(`${API_BASE}/portfolio/assets/${assetId}/group`, { groupId }).then(res => res.data);

export type Currency = 'KRW' | 'USD';

export interface ExchangeRequestInput {
  from_currency: Currency;
  to_currency: Currency;
  from_amount: number;
  to_amount: number;
  exchange_rate: number;
}

export type HistorySource = 'MANUAL' | 'MERITZ_API' | 'TOSS_API';

export interface ExchangeHistoryEntry {
  id: number;
  from_currency: Currency;
  to_currency: Currency;
  from_amount: number;
  to_amount: number;
  exchange_rate: number;
  created_at: string;
  source: HistorySource;
}

export interface UserBalance {
  krw_balance: number;
  usd_balance: number;
  toss_krw_balance: number;
  toss_usd_balance: number;
  meritz_krw_balance: number;
  meritz_usd_balance: number;
  manual_krw_balance: number;
  manual_usd_balance: number;
  total_krw_deposit: number;
  total_krw_withdraw: number;
}

export interface ExchangeExecuteResult {
  user: UserBalance;
  history: ExchangeHistoryEntry;
}

export interface CashBalanceUpdateInput {
  krw_balance?: number;
  usd_balance?: number;
}

export interface ExchangeRateInfo {
  base: Currency;
  quote: Currency;
  rate: number;
  fetchedAt: string;
  isManualOverride: boolean;
  liveRate: number | null;
}

export const getExchangeBalance = () =>
  axios.get<UserBalance>(`${API_BASE}/exchange/balance`).then(res => res.data);

export const updateCashBalance = (payload: CashBalanceUpdateInput) =>
  axios.put<UserBalance>(`${API_BASE}/exchange/balance`, payload).then(res => res.data);

export const syncCashFromToss = () =>
  axios.post<UserBalance>(`${API_BASE}/exchange/sync-cash`).then(res => res.data);

export const syncCashFromMeritz = () =>
  axios.post<UserBalance>(`${API_BASE}/exchange/sync-cash-meritz`).then(res => res.data);

// 메리츠 "거래는 가능하지만 아직 출금은 안 되는" 금액 - 읽기 전용.
// orderableKrw/orderableUsd는 UserBalance의 meritz_krw_balance/meritz_usd_balance와 같은 값(이미 총자산에 반영됨).
// pendingKrw/pendingUsd만큼은 결제가 끝나야 출금 가능 금액(withdrawable)으로 넘어감.
export interface MeritzSettlement {
  orderableKrw: number;
  withdrawableKrw: number;
  pendingKrw: number;
  orderableUsd: number;
  withdrawableUsd: number;
  pendingUsd: number;
}

export const getMeritzSettlement = () =>
  axios.get<MeritzSettlement>(`${API_BASE}/exchange/meritz-settlement`).then(res => res.data);

export const getExchangeHistory = () =>
  axios.get<ExchangeHistoryEntry[]>(`${API_BASE}/exchange/history`).then(res => res.data);

export interface ForexImportResult {
  importedCount: number;
  skippedCount: number;
}

export const importMeritzForexHistory = () =>
  axios.post<ForexImportResult>(`${API_BASE}/exchange/import-meritz-history`).then(res => res.data);

export const importTossForexHistory = () =>
  axios.post<ForexImportResult>(`${API_BASE}/exchange/import-toss-history`).then(res => res.data);

export const deleteExchangeHistory = (id: number) =>
  axios.delete(`${API_BASE}/exchange/history/${id}`);

export const executeExchange = (payload: ExchangeRequestInput) =>
  axios.post<ExchangeExecuteResult>(`${API_BASE}/exchange/execute`, payload).then(res => res.data);

export const getUsdKrwRate = () =>
  axios.get<ExchangeRateInfo>(`${API_BASE}/exchange/rate`).then(res => res.data);

export const setManualExchangeRate = (rate: number) =>
  axios.put<ExchangeRateInfo>(`${API_BASE}/exchange/rate/override`, { rate }).then(res => res.data);

export const clearManualExchangeRate = () =>
  axios.delete<ExchangeRateInfo>(`${API_BASE}/exchange/rate/override`).then(res => res.data);

export interface Candle {
  timestamp: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  closePrice: string;
  volume: string;
  currency: string;
}

export interface CandleResponse {
  candles: Candle[];
  nextBefore: string | null;
}

export const getCandles = (symbol: string, interval: '1m' | '1d' = '1d', count = 60, signal?: AbortSignal) =>
  axios
    .get<CandleResponse>(`${API_BASE}/toss/candles/${encodeURIComponent(symbol)}`, {
      params: { interval, count },
      signal,
    })
    .then(res => res.data);

// 정확한 심볼로 종목 조회 (토스 API는 종목명 자유 검색을 지원하지 않음 - 심볼 조회 + 랭킹만 가능)
export interface StockLookupEntry {
  symbol: string;
  name: string;
  englishName: string;
  market: string;
  securityType: string;
  status: string;
  currency: string;
  lastPrice: string | null;
}

export const getStockLookup = (symbols: string) =>
  axios.get<StockLookupEntry[]>(`${API_BASE}/toss/stocks`, { params: { symbols } }).then(res => res.data);

export type RankingType =
  | 'MARKET_TRADING_AMOUNT'
  | 'MARKET_TRADING_VOLUME'
  | 'TOP_GAINERS'
  | 'TOP_LOSERS'
  | 'TOSS_SECURITIES_TRADING_AMOUNT'
  | 'TOSS_SECURITIES_TRADING_VOLUME';

export type RankingDuration = 'realtime' | '1d' | '1w' | '1mo' | '3mo' | '6mo' | '1y';

export interface RankingEntry {
  rank: number;
  symbol: string;
  name: string;
  currency: string;
  price: { lastPrice: string; basePrice: string; changeRate: string };
  tradingVolume: string;
  tradingAmount: string;
}

export const getRankings = (params: { type: RankingType; marketCountry: 'KR' | 'US'; duration?: RankingDuration; count?: number }) =>
  axios.get<RankingEntry[]>(`${API_BASE}/toss/rankings`, { params }).then(res => res.data);

// 대시보드 "시장 지수" 위젯에서 나스닥/S&P500 대용으로 쓸 ETF 심볼 - 보유 종목의 등락률을 그대로 보여줌
export interface MarketProxySettings {
  nasdaqSymbol: string;
  sp500Symbol: string;
}

export interface MarketProxySettingsInput {
  nasdaqSymbol?: string;
  sp500Symbol?: string;
}

export const getMarketProxySettings = () =>
  axios.get<MarketProxySettings>(`${API_BASE}/portfolio/market-proxy`).then(res => res.data);

export const updateMarketProxySettings = (payload: MarketProxySettingsInput) =>
  axios.put<MarketProxySettings>(`${API_BASE}/portfolio/market-proxy`, payload).then(res => res.data);

// 임의 심볼(보유 여부 무관)의 실시간가 + 등락률 조회 - 전일 종가 대비 직접 계산되므로 휴장일 등은 다소 오차 가능
export interface QuoteResponse {
  symbol: string;
  currency: string;
  lastPrice: number;
  changeRatePct: number | null;
}

export const getQuote = (symbol: string) =>
  axios.get<QuoteResponse>(`${API_BASE}/toss/quote/${encodeURIComponent(symbol)}`).then(res => res.data);

// 메리츠 시세 조회 - overseas=true면 해외주식(mrkt_cls_code로 거래소 지정, 기본 나스닥)
export const getMeritzQuote = (symbol: string, overseas = false, mrktClsCode = 'OQ') =>
  axios
    .get<QuoteResponse>(`${API_BASE}/meritz/quote/${encodeURIComponent(symbol)}`, {
      params: { overseas, mrkt_cls_code: mrktClsCode },
    })
    .then(res => res.data);

export const getMeritzCandles = (symbol: string, overseas = false, mrktClsCode = 'OQ', interval: '1d' | '1m' = '1d', signal?: AbortSignal) =>
  axios
    .get<Record<string, unknown>[]>(`${API_BASE}/meritz/candles/${encodeURIComponent(symbol)}`, {
      params: { overseas, mrkt_cls_code: mrktClsCode, interval },
      signal,
    })
    .then(res => res.data);

export const getMeritzOrderbook = (symbol: string, overseas = false, mrktClsCode = 'OQ', signal?: AbortSignal) =>
  axios
    .get<Record<string, unknown>>(`${API_BASE}/meritz/orderbook/${encodeURIComponent(symbol)}`, {
      params: { overseas, mrkt_cls_code: mrktClsCode },
      signal,
    })
    .then(res => res.data);

export const getMeritzSellableQuantity = (symbol: string, signal?: AbortSignal) =>
  axios
    .get<{ symbol: string; sellableQuantity: number }>(`${API_BASE}/meritz/sellable-quantity/${encodeURIComponent(symbol)}`, { signal })
    .then(res => res.data);

// 국내 현금 매수 가능 수량 - 메리츠가 가격·수수료까지 반영해 직접 계산해주는 값 (정수)
export const getMeritzBuyingPower = (symbol: string, price: string, orderType: 'LIMIT' | 'MARKET', signal?: AbortSignal) =>
  axios
    .get<{ symbol: string; buyableQuantity: number }>(`${API_BASE}/meritz/buying-power/${encodeURIComponent(symbol)}`, {
      params: { price, orderType },
      signal,
    })
    .then(res => res.data);

// ⚠️ 실제 메리츠 계좌에 매수/매도가 나가는 민감한 API. payload는 메리츠 API 필드명을 그대로 받음
// (국내: iscd/oder_unpr/odqt/oder_cls_code/oder_cond_cls_code/orgl_oder_no/whol_rctf_cncl_yn/exch_kind_code,
//  해외: ovrs_stck_symb_iscd/ovrs_exch_vndr_idno/oder_cls_code/oder_cond_cls_code/odqt/ovrs_stck_oder_prc).
export const placeMeritzOrder = (side: 'BUY' | 'SELL', overseas: boolean, payload: Record<string, unknown>) =>
  axios
    .post<Record<string, unknown>>(`${API_BASE}/meritz/orders`, payload, { params: { side, overseas } })
    .then(res => res.data);

export const cancelMeritzOrder = (overseas: boolean, payload: Record<string, unknown>) =>
  axios
    .post<Record<string, unknown>>(`${API_BASE}/meritz/orders/cancel`, payload, { params: { overseas } })
    .then(res => res.data);

export const getMeritzOrders = (oderDate?: string, symbol?: string, signal?: AbortSignal) =>
  axios
    .get<Record<string, unknown>[]>(`${API_BASE}/meritz/orders`, { params: { oder_date: oderDate, symbol }, signal })
    .then(res => res.data);

export const getMeritzOverseasOrdersToday = (signal?: AbortSignal) =>
  axios.get<Record<string, unknown>[]>(`${API_BASE}/meritz/orders/overseas-today`, { signal }).then(res => res.data);

// 종목별 주문내역(최근) - "오늘"에 한정하지 않고 최근 주문을 보여준다 (국내는 최근 14일, 해외는 최근 90일 집계)
export const getMeritzOrdersHistory = (symbol: string, overseas: boolean, signal?: AbortSignal) =>
  axios
    .get<Record<string, unknown>[]>(`${API_BASE}/meritz/orders/history`, { params: { symbol, overseas }, signal })
    .then(res => res.data);

// 신규(미보유) 해외종목의 상장 거래소 추정 - 전용 검색 API가 없어 나스닥/뉴욕/아멕스를 동시에 조회해 알아냄
export const detectMeritzExchange = (symbol: string, signal?: AbortSignal) =>
  axios
    .get<{ matches: string[] }>(`${API_BASE}/meritz/detect-exchange/${encodeURIComponent(symbol)}`, { signal })
    .then(res => res.data);

// 메리츠 실시간 환전 - 적용환율 조회 후 그 값을 그대로 신청에 넘겨야 함
export const getMeritzForexAppliedRate = (crcd: string, mnecClcd: '1' | '2') =>
  axios
    .get<Record<string, unknown>>(`${API_BASE}/meritz/forex/applied-rate`, { params: { crcd, mnec_clcd: mnecClcd } })
    .then(res => res.data);

// ⚠️ 실제 자산에 영향을 주는 민감한 API입니다.
export const applyMeritzForexExchange = (payload: Record<string, unknown>) =>
  axios.post<Record<string, unknown>>(`${API_BASE}/meritz/forex/exchanges`, payload).then(res => res.data);

export const getMeritzForexHistory = (startDate: string, endDate: string) =>
  axios
    .get<Record<string, unknown>[]>(`${API_BASE}/meritz/forex/history`, { params: { iqry_sta_date: startDate, iqry_fin_date: endDate } })
    .then(res => res.data);

// My Stocks 현금(KRW/USD)의 보유 자산 그룹 배정 - 현금은 실제 Asset row가 아니라 통화별로 그룹을 저장/조회
export interface CashGroupSettings {
  krwGroupId: number | null;
  usdGroupId: number | null;
}

export const getCashGroup = () =>
  axios.get<CashGroupSettings>(`${API_BASE}/portfolio/cash-group`).then(res => res.data);

export const updateCashGroup = (currency: 'KRW' | 'USD', groupId: number | null) =>
  axios.put<CashGroupSettings>(`${API_BASE}/portfolio/cash-group/${currency}`, { groupId }).then(res => res.data);

// AI(Gemini) 포트폴리오 분석 - 참고용 코멘터리이며 투자 자문이 아님
export interface PortfolioAiAnalysis {
  available: boolean;
  content?: string;
  generatedAt?: string;
}

export const getAiAnalysis = () =>
  axios.get<PortfolioAiAnalysis>(`${API_BASE}/portfolio/ai-analysis`).then(res => res.data);

export const generateAiAnalysis = () =>
  axios.post<PortfolioAiAnalysis>(`${API_BASE}/portfolio/ai-analysis`).then(res => res.data);

// ⚠️ 실제 매수/매도를 실행하는 민감한 API입니다. 호출 전 반드시 값을 다시 확인하세요.
export interface OrderCreateInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  quantity?: string;
  orderAmount?: string;
  price?: string;
  timeInForce?: 'DAY' | 'CLS';
  clientOrderId?: string;
  confirmHighValueOrder?: boolean;
}

export interface OrderResult {
  orderId: string;
  clientOrderId: string | null;
}

export const placeOrder = (payload: OrderCreateInput) =>
  axios.post<OrderResult>(`${API_BASE}/toss/orders`, payload).then(res => res.data);

export type OrderStatus =
  | 'PENDING'
  | 'PENDING_CANCEL'
  | 'PENDING_REPLACE'
  | 'PARTIAL_FILLED'
  | 'FILLED'
  | 'CANCELED'
  | 'REJECTED'
  | 'CANCEL_REJECTED'
  | 'REPLACE_REJECTED'
  | 'REPLACED';

export interface OrderExecution {
  filledQuantity: string;
  averageFilledPrice: string | null;
  filledAmount: string | null;
  commission: string | null;
  tax: string | null;
  filledAt: string | null;
  settlementDate: string | null;
}

export interface OrderHistoryEntry {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  timeInForce: 'DAY' | 'CLS' | 'OPG';
  status: OrderStatus;
  price: string | null;
  quantity: string;
  orderAmount: string | null;
  currency: string;
  orderedAt: string;
  canceledAt: string | null;
  execution: OrderExecution;
}

export interface OrderHistoryResponse {
  orders: OrderHistoryEntry[];
  nextCursor: string | null;
  hasNext: boolean;
}

export const getOrders = (symbol?: string, limit = 20, signal?: AbortSignal) =>
  axios
    .get<OrderHistoryResponse>(`${API_BASE}/toss/orders`, { params: { symbol, limit }, signal })
    .then(res => res.data);

// ⚠️ 실제 토스 계좌의 대기 중인 주문을 취소하는 민감한 API입니다.
export const cancelOrder = (orderId: string) =>
  axios.post(`${API_BASE}/toss/orders/${encodeURIComponent(orderId)}/cancel`).then(res => res.data);

export interface SellableQuantity {
  sellableQuantity: string;
}

export const getSellableQuantity = (symbol: string, signal?: AbortSignal) =>
  axios
    .get<SellableQuantity>(`${API_BASE}/toss/sellable-quantity/${encodeURIComponent(symbol)}`, { signal })
    .then(res => res.data);

export const getTossBuyingPower = (currency: 'KRW' | 'USD', signal?: AbortSignal) =>
  axios
    .get<{ cashBuyingPower: string }>(`${API_BASE}/toss/buying-power`, { params: { currency }, signal })
    .then(res => res.data);

// 오늘 하루 주식 평가손익(환율 변동 제외, 순수 주가 등락분) - 토스가 계좌 단위로 집계해서 내려줌
export interface DailyProfitLoss {
  amountKrw: number;
  amountUsd: number;
  rate: number;
}

export const getDailyProfitLoss = () =>
  axios.get<DailyProfitLoss>(`${API_BASE}/toss/daily-profit-loss`).then(res => res.data);

// 매수/매도 호가 및 잔량 조회 (주문 넣기 전 스프레드 확인용)
export interface OrderbookEntry {
  price: string;
  volume: string;
}

export interface OrderbookResponse {
  timestamp: string | null;
  currency: string;
  asks: OrderbookEntry[];
  bids: OrderbookEntry[];
}

export const getOrderbook = (symbol: string, signal?: AbortSignal) =>
  axios.get<OrderbookResponse>(`${API_BASE}/toss/orderbook/${encodeURIComponent(symbol)}`, { signal }).then(res => res.data);

// ⚠️ 조건주문(SINGLE) - "이 가격 되면 자동 매수/매도" 예약 주문. 실제 토스 계좌에 영향을 주는 민감한 API입니다.
export interface ConditionalOrderCreateInput {
  symbol: string;
  orderSide: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  quantity: string;
  triggerPrice: string;
  orderPrice?: string;
  expireDate: string; // YYYY-MM-DD
  clientOrderId?: string;
  confirmHighValueOrder?: boolean;
}

export interface ConditionalOrderCreateResult {
  conditionalOrderId: string;
  clientOrderId: string | null;
}

export const createConditionalOrder = (payload: ConditionalOrderCreateInput) =>
  axios.post<ConditionalOrderCreateResult>(`${API_BASE}/toss/conditional-orders`, payload).then(res => res.data);

export type ConditionalOrderStatus = 'WATCHING' | 'PAUSED' | 'ORDERING' | 'ORDERED' | 'COMPLETED' | 'EXPIRED';

export interface ConditionalOrderCondition {
  type: 'STOP' | 'PROFIT_RATE';
  status: string;
  triggerPrice: string | null;
  targetProfitRate: string | null;
  orderPrice: string | null;
  triggeredOrderId: string | null;
}

export interface ConditionalOrderEntry {
  conditionalOrderId: string;
  type: 'SINGLE' | 'OCO' | 'OTO';
  status: ConditionalOrderStatus;
  symbol: string;
  market: 'KR' | 'US';
  quantity: string;
  orderType: 'LIMIT' | 'MARKET';
  expireDate: string;
  first: ConditionalOrderCondition;
  second: ConditionalOrderCondition | null;
  createdAt: string;
}

export interface ConditionalOrderListResponse {
  conditionalOrders: ConditionalOrderEntry[];
  nextCursor: string | null;
  hasNext: boolean;
}

export const getConditionalOrders = (params: { symbol?: string; status: 'OPEN' | 'CLOSED'; limit?: number }, signal?: AbortSignal) =>
  axios
    .get<ConditionalOrderListResponse>(`${API_BASE}/toss/conditional-orders`, { params, signal })
    .then(res => res.data);

export const cancelConditionalOrder = (conditionalOrderId: string) =>
  axios.delete(`${API_BASE}/toss/conditional-orders/${encodeURIComponent(conditionalOrderId)}`).then(res => res.data);

export interface DividendEntry {
  symbol: string;
  date: string;
  recordDate: string;
  paymentDate: string;
  declarationDate: string;
  adjDividend: number;
  dividend: number;
  yield: number;
  frequency: string;
}

export interface DividendsResponse {
  available: boolean;
  reason?: 'NO_API_KEY' | 'PREMIUM_REQUIRED' | 'UNAVAILABLE';
  dividends: DividendEntry[];
}

export const getDividends = (symbol: string, signal?: AbortSignal) =>
  axios.get<DividendsResponse>(`${API_BASE}/portfolio/dividends/${encodeURIComponent(symbol)}`, { signal }).then(res => res.data);

export interface EarningsEntry {
  symbol: string;
  date: string;
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
  lastUpdated: string;
}

export interface EarningsResponse {
  available: boolean;
  reason?: 'NO_API_KEY' | 'PREMIUM_REQUIRED' | 'UNAVAILABLE';
  next: EarningsEntry | null;
  history: EarningsEntry[];
}

export const getEarnings = (symbol: string, signal?: AbortSignal) =>
  axios.get<EarningsResponse>(`${API_BASE}/portfolio/earnings/${encodeURIComponent(symbol)}`, { signal }).then(res => res.data);

// 실제로 받은 배당금 기록
export interface DividendHistoryEntry {
  id: number;
  symbol: string;
  name: string | null;
  amount: number;
  currency: Currency;
  shares: number | null;
  paid_at: string;
  memo: string | null;
  created_at: string;
  source: HistorySource;
}

export interface DividendHistoryInput {
  symbol: string;
  name?: string;
  amount: number;
  currency: Currency;
  shares?: number;
  paid_at: string;
  memo?: string;
}

export const getDividendHistory = () =>
  axios.get<DividendHistoryEntry[]>(`${API_BASE}/dividend/history`).then(res => res.data);

export const addDividendHistory = (payload: DividendHistoryInput) =>
  axios.post<DividendHistoryEntry>(`${API_BASE}/dividend/history`, payload).then(res => res.data);

export const deleteDividendHistory = (id: number) =>
  axios.delete(`${API_BASE}/dividend/history/${id}`);

export interface DividendImportResult {
  importedCount: number;
  skippedCount: number;
}

export const importDividendHistory = () =>
  axios.post<DividendImportResult>(`${API_BASE}/dividend/import-history`).then(res => res.data);

// 자동 리밸런싱 - 종목별 목표 비중을 설정하고, 오차가 임계치를 넘으면 알림(또는 자동 매수/매도)한다
export type RebalanceBroker = 'TOSS' | 'MERITZ';

export interface RebalanceTarget {
  symbol: string;
  name: string | null;
  currency: string | null;
  broker: RebalanceBroker;
  currentWeightPct: number;
  targetWeightPct: number;
  driftPct: number;
  action: 'NONE' | 'BUY' | 'SELL';
  tradeValueKrw: number;
  tradeValueUsd: number | null;
  estimatedQuantity: number | null;
  estimatedFeeKrw: number | null;
  note: string | null;
}

export interface RebalanceTargetInput {
  symbol: string;
  targetWeightPct: number;
  broker: RebalanceBroker;
}

export const getRebalanceTargets = () =>
  axios.get<RebalanceTarget[]>(`${API_BASE}/rebalance/targets`).then(res => res.data);

export const updateRebalanceTargets = (targets: RebalanceTargetInput[]) =>
  axios.put<RebalanceTarget[]>(`${API_BASE}/rebalance/targets`, { targets }).then(res => res.data);

export type RebalanceMode = 'OFF' | 'NOTIFY_ONLY' | 'AUTO';
export type RebalanceScope = 'TOSS_ONLY' | 'ALL_ASSETS';

export interface RebalanceSettings {
  mode: RebalanceMode;
  scope: RebalanceScope;
  driftThresholdPct: number;
  tradeCapKrw: number | null;
  scheduleTime: string | null; // "HH:MM"
  intervalMonths: number; // N개월마다 실행 (1=매월, 3=분기 등)
  splitFeeFree: boolean; // 해외주식 매수/매도를 9.9달러 이하로 분할해서 수수료 절감
  hasSlackWebhook: boolean;
  hasDiscordWebhook: boolean;
}

export interface RebalanceSettingsInput {
  mode?: RebalanceMode;
  scope?: RebalanceScope;
  driftThresholdPct?: number;
  tradeCapKrw?: number;
  scheduleTime?: string;
  intervalMonths?: number;
  splitFeeFree?: boolean;
  slackWebhookUrl?: string; // 빈 문자열이면 연동 해제
  discordWebhookUrl?: string; // 빈 문자열이면 연동 해제
}

export const getRebalanceSettings = () =>
  axios.get<RebalanceSettings>(`${API_BASE}/rebalance/settings`).then(res => res.data);

export const updateRebalanceSettings = (payload: RebalanceSettingsInput) =>
  axios.put<RebalanceSettings>(`${API_BASE}/rebalance/settings`, payload).then(res => res.data);

// ⚠️ mode가 AUTO면 실제 토스 계좌에 매수/매도 주문이 나가는 민감한 API입니다.
export interface RebalanceRunEntry {
  id: number;
  executedAt: string;
  mode: RebalanceMode;
  trigger: 'SCHEDULED' | 'MANUAL';
  status: 'NO_ACTION' | 'NOTIFIED' | 'EXECUTED' | 'PARTIAL_ERROR' | 'ERROR';
  details: (RebalanceTarget & { orderId?: string; error?: string; result?: string })[];
}

export const runRebalanceNow = () =>
  axios.post<RebalanceRunEntry>(`${API_BASE}/rebalance/run`).then(res => res.data);

export const getRebalanceRuns = (limit = 20) =>
  axios.get<RebalanceRunEntry[]>(`${API_BASE}/rebalance/runs`, { params: { limit } }).then(res => res.data);

export const deleteRebalanceRun = (id: number) =>
  axios.delete(`${API_BASE}/rebalance/runs/${id}`);

// 자동매수(DCA) - 종목별로 정해진 주기/시각에 자동으로 매수
export type AutoBuyMode = 'AMOUNT' | 'QUANTITY';
export type AutoBuyFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM_DAYS';

export interface AutoBuyPlan {
  id: number;
  symbol: string;
  name: string | null;
  buyMode: AutoBuyMode;
  amountUsd: number | null;
  quantity: number | null;
  broker: RebalanceBroker;
  frequency: AutoBuyFrequency;
  weekday: number | null; // 0=월 ... 6=일
  dayOfMonth: number | null;
  intervalDays: number | null;
  scheduleTime: string; // "HH:MM"
  splitFeeFree: boolean;
  enabled: boolean;
  lastRunDate: string | null;
  createdAt: string;
}

export interface AutoBuyPlanInput {
  symbol: string;
  name?: string;
  buyMode: AutoBuyMode;
  amountUsd?: number;
  quantity?: number;
  broker: RebalanceBroker;
  frequency: AutoBuyFrequency;
  weekday?: number;
  dayOfMonth?: number;
  intervalDays?: number;
  scheduleTime: string;
  splitFeeFree?: boolean;
  enabled?: boolean;
}

export const getAutoBuyPlans = () =>
  axios.get<AutoBuyPlan[]>(`${API_BASE}/autobuy/plans`).then(res => res.data);

export const createAutoBuyPlan = (payload: AutoBuyPlanInput) =>
  axios.post<AutoBuyPlan>(`${API_BASE}/autobuy/plans`, payload).then(res => res.data);

export const updateAutoBuyPlan = (id: number, payload: AutoBuyPlanInput) =>
  axios.put<AutoBuyPlan>(`${API_BASE}/autobuy/plans/${id}`, payload).then(res => res.data);

export const deleteAutoBuyPlan = (id: number) =>
  axios.delete(`${API_BASE}/autobuy/plans/${id}`);

// ⚠️ 실제 토스 계좌에 매수 주문이 나가는 민감한 API입니다.
export interface AutoBuyRunEntry {
  id: number;
  planId: number;
  symbol: string | null; // 실행 당시 종목코드 스냅샷 (플랜 삭제 이전 기록은 null일 수 있음)
  executedAt: string;
  trigger: 'SCHEDULED' | 'MANUAL';
  status: 'SUCCESS' | 'PARTIAL_ERROR' | 'ERROR' | 'SKIPPED_HOLIDAY' | 'SKIPPED_OFF_HOURS' | 'SKIPPED_INSUFFICIENT_BALANCE';
  details: { amount?: number; quantity?: number; orderId?: string; error?: string }[];
}

export const runAutoBuyPlanNow = (id: number) =>
  axios.post<AutoBuyRunEntry>(`${API_BASE}/autobuy/plans/${id}/run`).then(res => res.data);

export const getAutoBuyRuns = (planId?: number, limit = 20) =>
  axios.get<AutoBuyRunEntry[]>(`${API_BASE}/autobuy/runs`, { params: { plan_id: planId, limit } }).then(res => res.data);

// 대시보드 "총자산 추이" 차트 - 스케줄러가 하루 1회 저장해둔 스냅샷 (날짜 오름차순)
export interface PortfolioSnapshotEntry {
  date: string; // "YYYY-MM-DD" (KST)
  totalValueKrw: number;
  assetsValueKrw: number;
  cashValueKrw: number;
}

export const getPortfolioSnapshots = (days = 90) =>
  axios.get<PortfolioSnapshotEntry[]>(`${API_BASE}/portfolio/snapshots`, { params: { days } }).then(res => res.data);

// 매일 아침 자산 요약 Slack 알림 설정
export interface DailySummarySettings {
  enabled: boolean;
  time: string | null; // "HH:MM" (KST)
  hasSlackWebhook: boolean;
  hasDiscordWebhook: boolean;
}

export interface DailySummarySettingsInput {
  enabled?: boolean;
  time?: string;
}

export const getDailySummarySettings = () =>
  axios.get<DailySummarySettings>(`${API_BASE}/portfolio/daily-summary-settings`).then(res => res.data);

export const updateDailySummarySettings = (payload: DailySummarySettingsInput) =>
  axios.put<DailySummarySettings>(`${API_BASE}/portfolio/daily-summary-settings`, payload).then(res => res.data);

export const deleteAutoBuyRun = (id: number) =>
  axios.delete(`${API_BASE}/autobuy/runs/${id}`);
