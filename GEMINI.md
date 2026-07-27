# [GEMINI.md](http://GEMINI.md) - Stock Portfolio Management Spec (Toss API Integrated)

## 1. System Overview &amp; Architecture

본 프로젝트는 **React Frontend**와 **FastAPI Backend**로 구성되며, **토스 Open API**를 연동한 **개인 맞춤형 주식 포트폴리오 관리 및 데이터 분석 플랫폼**입니다.

- **System Flow:** `[React UI Dashboard]` ➔ (REST API / WebSocket) ➔ `[FastAPI Engine]` ➔ (Toss Open API / yfinance / Redis) │ (Portfolio DB / Cache) │ (RAG &amp; Technical Indicator Engine)

## 2. Tech Stack &amp; System Responsibilities

### 🔵 1. React (Frontend Dashboard)

- **Environment:** React, Vite, TailwindCSS, Recharts / Chart.js, Lucide-react
- **Responsibilities:**
  - **Portfolio Overview:** 포트폴리오 자산 비중(Pie Chart), 보유 종목 수량/평단가/수익률(PnL), 평가 금액 시각화
  - **Toss Integration UI:** 토스 연동 계좌 자산 및 실시간 체결/매매 내역 동기화 화면
  - **Technical Indicator Chart:** 종목별 주가 추이, 이동평균선(SMA/EMA), RSI, MACD 등 기술적 지표 차트 시각화
  - **Currency &amp; Yield Scalping Calculator:** 환율 변동에 따른 환테크 수익 계산 및 배당율/월 배당금 추정 계산기 제공
  - **AI Portfolio Analysis Modal:** 포트폴리오 리스크 평가 및 AI 기반 리밸런싱 가이드 시각화

### 🟡 2. FastAPI (Backend &amp; Analytics Engine)

- **Environment:** Python 3.10+, FastAPI, Pandas, NumPy, SQLAlchemy / AsyncPG, Redis
- **External APIs:** Toss Open API (주식 시세/주문/계좌 연동), yfinance/Finnhub
- **Responsibilities:**
  - **Toss API Client Integration:** OAuth2 기반 토스 API 인증, 계좌 잔고 조회, 주식 실시간 시세 및 체결 이벤트 수신
  - **Financial Data Aggregation:** 실시간/지연 주가 데이터, 원/달러(KRW/USD) 환율 데이터 수집 및 Caching (Redis)
  - **Portfolio Management API:** 사용자 포트폴리오 매수/매도 내역 CRUD, 평단가 및 누적 수익률 계산
  - **Technical Analysis Engine:** Pandas 기반 RSI, Moving Average, Bollinger Bands 계산 알고리즘 제공
  - **AI Analysis &amp; Backtesting Engine:** LLM 연동 포트폴리오 리스크 평가 및 지수(QQQ, S&amp;P 500) 대비 벤치마킹 분석 API 제공

## 3. API Contract Specifications (FastAPI)

### A. Toss API Sync &amp; Auth Contract

- `POST /api/v1/toss/auth/token` ➔ 토스 API Access Token 발급 및 갱신
- `POST /api/v1/toss/sync/account` ➔ 토스 연동 계좌의 실시간 보유 종목 및 예수금 동기화
- `GET /api/v1/toss/orders` ➔ 토스 체결/미체결 주문 내역 조회

### B. Portfolio Management Contract

- `GET /api/v1/portfolio` ➔ 보유 종목 리스트, 평단가, 현재가, 총 평가금액, 평가손익 반환
- `POST /api/v1/portfolio/transaction` ➔ 종목 수동 매수/매도 내역 추가 (Ticker, Shares, Price, Date)
- `DELETE /api/v1/portfolio/transaction/{id}` ➔ 매매 기록 삭제

### C. Market &amp; Analytics Contract

- `GET /api/v1/market/quote/{ticker}` ➔ 특정 종목 실시간 시세 및 기술적 지표(RSI, MA20/50/200) 반환
- `GET /api/v1/market/fx/krw-usd` ➔ 원/달러 환율 추이 및 환테크 예상 수익률 데이터 반환
- `POST /api/v1/ai/analyze-portfolio` ➔ 현재 포트폴리오 비중 분석 및 리밸런싱/배당 분석 리포트 반환

## 4. Key Data Structure (Data Schemas)

### A. Portfolio Summary Response (`GET /api/v1/portfolio`)

JSON

```
{
  "totalAssetKrw": 45000000,
  "totalAssetUsd": 33000,
  "totalReturnRate": 12.45,
  "exchangeRate": 1363.5,
  "tossSynced": true,
  "holdings": [
    {
      "ticker": "QQQM",
      "shares": 50,
      "avgPriceUsd": 180.20,
      "currentPriceUsd": 205.50,
      "returnRate": 14.04,
      "weightPercent": 31.13
    },
    {
      "ticker": "JEPQ",
      "shares": 100,
      "avgPriceUsd": 52.10,
      "currentPriceUsd": 54.80,
      "returnRate": 5.18,
      "dividendYield": 9.20,
      "weightPercent": 16.60
    }
  ]
}

```

### B. Toss Account Sync Response (`POST /api/v1/toss/sync/account`)

JSON

```
{
  "status": "SUCCESS",
  "syncedAt": "2026-07-28T04:45:00Z",
  "accountNumber": "123-***-5678",
  "cashBalanceKrw": 5000000,
  "cashBalanceUsd": 1200.50,
  "itemCount": 5
}

```

## 5. Code Generation Principles for LLM CLI

- **Toss API Security:** 토스 API Secret Key 및 OAuth Token은 DB에 저장 시 AES-256 암호화를 적용하고, 절대 클라이언트에 노출시키지 말 것.
- **Asynchronous &amp; Rate Limiting:** 토스 API 및 외부 금융 API 호출 시 `httpx` 비동기 클라이언트를 사용하고, API Limit 초과를 방지하기 위해 Redis 기반 캐싱 전략을 필수 적용할 것.
- **Precision in Financial Calculations:** 환율 및 평가 손익 계산 시 Floating Point 오차 방지를 위해 `Decimal` 사용 또는 정수 단위 올림/반올림 처리를 명확히 할 것.

