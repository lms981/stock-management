# 이번 세션 작업 정리 (2026-07-30)

My Stocks / 리밸런싱 / 대시보드에 추가한 기능과 API 변경사항 정리.

---

## 1. My Stocks — 현금(KRW/USD) 반영

환전 화면(Exchange)에 등록한 KRW/USD 잔액을 My Stocks 자산 목록에 자동으로 합쳐서 보여준다. 전체 비중(%) 계산에도 포함된다.

- **백엔드 변경 없음.** 기존 `GET /api/v1/exchange/balance`, `GET /api/v1/exchange/rate`를 그대로 재사용.
- 현금 자산은 **DB에 저장하지 않고 프론트에서만** 합성한다 (`frontend/src/components/AssetManager.tsx`의 `makeCashAsset()`).
  - 이유: `Dashboard.tsx`가 총자산을 `자산목록 합 + 현금잔액`으로 이미 별도 계산하고 있어서, 자산목록 API에 현금을 넣으면 대시보드 총자산이 이중 계산되는 문제가 있었음.
- 표시: 종목명 "현금 (KRW)" / "현금 (USD)", 출처 뱃지 `CASH`, 평단가·현재가는 `-`, 수동 차감 불가.
- 그룹 배정과 분류 자체는 가능 (아래 6번 참고). 종목 분류(섹터/기초지수/전략태그) 수정은 미지원.

**변경 파일**: `frontend/src/components/AssetManager.tsx`

---

## 2. 리밸런싱 실행 주기 설정 (N개월마다)

기존엔 "예약 시각(HH:MM)만 되면 매일 확인해서 오늘 처음이면 실행" 방식이었음. 이제 "마지막 실행일로부터 N개월이 지나야 실행"하도록 주기를 설정할 수 있다 (매월/2개월/3개월(분기)/6개월(반기)/매년).

### DB 변경
- `users.rebalance_interval_months` (Integer, default 1)

### API 변경
| Method | Path | 변경 내용 |
|---|---|---|
| GET | `/api/v1/rebalance/settings` | 응답에 `intervalMonths: number` 추가 |
| PUT | `/api/v1/rebalance/settings` | 요청 바디에 `intervalMonths?: number` (1~24) 추가 |

### 동작 로직
- `backend/services/scheduler_service.py`의 `_rebalance_loop()`가 매분 깨어나서, `오늘 >= 마지막 실행일 + interval_months` 이고 예약 시각이 지났으면 실행.
- 월 계산은 외부 라이브러리 없이 `calendar` 모듈로 직접 구현 (`_add_months`, 월말 날짜는 자동 클램프. 예: 1/31 + 1개월 → 2/28).

**변경 파일**: `backend/models.py`, `backend/database.py`, `backend/schemas.py`, `backend/routers/rebalance.py`, `backend/services/scheduler_service.py`, `frontend/src/api.ts`, `frontend/src/components/RebalanceManager.tsx`

---

## 3. 슬랙 알림에 매수/매도 수량 추가

리밸런싱 알림 메시지에 "몇 주 사고팔아야 하는지"가 추가됐다.

- 기존: `- 삼성전자(005930): 42.3% → 목표 40.0% (매도 150,000원)`
- 변경: `- 삼성전자(005930): 42.3% → 목표 40.0% (매도 3주 · 150,000원)`
- KRW 종목은 정수주(내림), USD 종목은 소수 4자리까지 표시.
- 새 API 없음 — `compute_plan()`이 내부적으로 `estimatedQuantity`를 계산해 plan에 포함시키고, `slack_service._format_message()`가 이를 메시지 텍스트에 반영.
- 참고: 실시간가 기준 추정치라 실제 체결 수량과 소폭 다를 수 있음(알림 목적의 참고값).

**변경 파일**: `backend/services/rebalance_service.py`, `backend/services/slack_service.py`

---

## 4. Slack 웹훅 연동 위치를 Settings로 이동

Slack 웹훅은 리밸런싱뿐 아니라 자동매수(Auto Buy) 알림에도 같이 쓰이는 계정 단위 설정이라, Rebalance 화면이 아니라 Settings 화면으로 옮겼다.

- **백엔드 변경 없음.** 기존 `PUT /api/v1/rebalance/settings`의 `slackWebhookUrl` 필드, `GET`의 `hasSlackWebhook` 필드를 그대로 재사용 (Settings 화면에서 호출).
- Rebalance 설정 화면: 웹훅 입력 UI 제거, 대신 `hasSlackWebhook`이 `false`일 때만 "Slack이 연동되어 있지 않으면 알림이 제한될 수 있어요" 경고 문구 표시.
- Settings 화면: "Slack 알림 연동" 카드 신설 (연동/해제 가능, 연동 상태 뱃지 표시).

**변경 파일**: `frontend/src/components/RebalanceManager.tsx`, `frontend/src/components/SettingsPage.tsx`

---

## 5. 대시보드 "시장 지수" 위젯 개편

기존엔 FMP API로 S&P500(^GSPC)/나스닥종합(^IXIC) 지수의 일봉 캔들 차트를 보여줬는데, 원래 목표였던 선물(ES=F, NQ=F) 데이터는 FMP 플랜에서 제공되지 않아 "대신 보여드려요" 안내 문구가 붙어있던 임시 기능이었음. 이를 걷어내고, **보유 여부와 무관하게 아무 ETF 심볼이나 지정해서 실시간 등락률**을 보여주는 위젯으로 교체했다 (기본값 나스닥=QQQM, S&P500=SPYM).

### DB 변경
- `users.nasdaq_proxy_symbol` (String, default `QQQM`)
- `users.sp500_proxy_symbol` (String, default `SPYM`)

### API 변경
| Method | Path | 설명 |
|---|---|---|
| GET | `/api/v1/portfolio/market-proxy` | 현재 대용 심볼 조회 → `{ nasdaqSymbol, sp500Symbol }` |
| PUT | `/api/v1/portfolio/market-proxy` | 대용 심볼 변경 → 요청 `{ nasdaqSymbol?, sp500Symbol? }` |
| GET | `/api/v1/toss/quote/{symbol}` | **보유 여부 무관**, 임의 심볼의 실시간가+등락률 조회 → `{ symbol, currency, lastPrice, changeRatePct }` |

**제거된 API**: `GET /api/v1/portfolio/index-history/{index}` (더 이상 사용하지 않음, `IndexHistoryCache` DB 모델도 함께 제거)

### `changeRatePct` 계산 방식
토스 Open API의 `/api/v1/prices`(실시간가)엔 등락률 필드가 없다 (직접 확인함). 등락률은 오직 "보유 종목" API(`/api/v1/holdings`)에만 있어서 매도하면 값 자체가 사라지는 구조였음. 그래서 실시간가와 전일 종가(1일봉 캔들의 어제 종가)로 직접 계산하도록 만들었다:

```
changeRatePct = (실시간가 - 전일종가) / 전일종가 * 100
```

- 장점: 보유하지 않은 종목(QQQ, SPY 등)도 조회 가능.
- 한계: 휴장일 등 캔들 경계가 애매한 시점엔 토스 공식 등락률과 소폭 오차 가능 (개인 대시보드 용도로는 문제없는 수준).

### UI
대시보드 위젯에서 연필 아이콘 클릭 → 종목 자동완성 입력(보유 종목 우선 추천) → 저장. 보유하지 않은 종목으로 바꿔도 계속 등락률이 표시됨.

**변경 파일**: `backend/models.py`, `backend/database.py`, `backend/schemas.py`, `backend/routers/portfolio.py`, `backend/routers/toss.py`, `backend/services/market_data_service.py`, `frontend/src/api.ts`, `frontend/src/components/MarketIndices.tsx`

---

## 6. My Stocks 현금의 보유 자산 그룹 배정

현금(KRW/USD)도 다른 종목처럼 사용자 정의 그룹(예: "채권", "커버드콜")에 배정할 수 있다.

- 현금은 실제 `Asset` DB row가 아니라서(1번 참고) 기존 `PUT /assets/{asset_id}/group`을 그대로 쓸 수 없음 → User 테이블에 현금 전용 그룹 필드를 추가.

### DB 변경
- `users.cash_krw_group_id` (Integer, FK → `holding_groups.id`, nullable)
- `users.cash_usd_group_id` (Integer, FK → `holding_groups.id`, nullable)

### API 변경
| Method | Path | 설명 |
|---|---|---|
| GET | `/api/v1/portfolio/cash-group` | 현금 그룹 배정 조회 → `{ krwGroupId, usdGroupId }` |
| PUT | `/api/v1/portfolio/cash-group/{currency}` | `currency`는 `KRW`\|`USD`. 요청 `{ groupId: number\|null }` (null이면 미분류로 되돌림) |

**변경 파일**: `backend/models.py`, `backend/database.py`, `backend/schemas.py`, `backend/routers/portfolio.py`, `frontend/src/api.ts`, `frontend/src/components/AssetManager.tsx`

---

## 7. My Stocks 그룹 접기/펼치기

그룹 헤더(예: "채권", "커버드콜")를 클릭하면 그룹에 속한 종목 행들이 접히고, 화살표 아이콘이 ▽ ↔ ▷로 바뀐다. 그룹별로 독립적으로 접고 펼 수 있다.

- 서버에 저장하지 않는 화면 전용 상태라, 새로고침하면 전부 펼쳐진 상태로 초기화됨.

**변경 파일**: `frontend/src/components/AssetManager.tsx`

---

## API 엔드포인트 전체 요약 (이번 세션 변경분만)

모든 엔드포인트는 기존과 동일하게 `Authorization: Bearer <JWT>` 인증 필요.

| Method | Path | 상태 | 설명 |
|---|---|---|---|
| GET | `/api/v1/rebalance/settings` | 변경 | `intervalMonths` 필드 추가 |
| PUT | `/api/v1/rebalance/settings` | 변경 | `intervalMonths` 필드 추가 |
| GET | `/api/v1/portfolio/market-proxy` | 신규 | 시장 지수 대용 심볼 조회 |
| PUT | `/api/v1/portfolio/market-proxy` | 신규 | 시장 지수 대용 심볼 변경 |
| GET | `/api/v1/toss/quote/{symbol}` | 신규 | 임의 심볼 실시간가+등락률 (보유 무관) |
| GET | `/api/v1/portfolio/cash-group` | 신규 | 현금 그룹 배정 조회 |
| PUT | `/api/v1/portfolio/cash-group/{currency}` | 신규 | 현금 그룹 배정/해제 |
| GET | `/api/v1/portfolio/index-history/{index}` | **제거** | FMP 지수 차트 (선물 대체 기능, 5번 참고) |

## DB 스키마 변경 요약

| 테이블 | 컬럼 | 타입 | 설명 |
|---|---|---|---|
| `users` | `rebalance_interval_months` | INTEGER DEFAULT 1 | 리밸런싱 주기(개월) |
| `users` | `nasdaq_proxy_symbol` | VARCHAR DEFAULT 'QQQM' | 나스닥 대용 심볼 |
| `users` | `sp500_proxy_symbol` | VARCHAR DEFAULT 'SPYM' | S&P500 대용 심볼 |
| `users` | `cash_krw_group_id` | INTEGER (FK) | 현금(KRW) 그룹 배정 |
| `users` | `cash_usd_group_id` | INTEGER (FK) | 현금(USD) 그룹 배정 |
| `index_history_cache` | - | - | **삭제됨** (더 이상 사용 안 함) |

마이그레이션은 기존 방식대로 `backend/database.py`의 `run_startup_migrations()`가 서버 시작 시 자동으로 컬럼을 추가한다 (alembic 미사용, 컬럼 삭제는 하지 않음 — `index_history_cache` 테이블은 DB에 남아있지만 코드에서 참조하지 않음).
