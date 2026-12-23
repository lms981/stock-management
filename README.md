# stock-management

토스증권·메리츠증권 실계좌를 한 화면에서 관리하고, 목표 비중대로 리밸런싱을 자동 실행하는 개인 자산관리 앱.
FastAPI(백엔드)·React(화면)로 구성하며, 홈 서버에서 k3s로 운영합니다. 최근에는 Gemini·Claude·GPT·로컬 Ollama 중 고른 LLM으로 포트폴리오를 분석하고, 자연어 문장으로 주문까지 넣을 수 있게 만들었습니다.

## 기능

| 기능 | 설명 | 문서 |
|---|---|---|
| 포트폴리오 통합 관리 | 토스·메리츠 연동 종목 + 수동 입력 자산을 전략 태그 그룹으로 묶어 관리. 환율 반영 평가손익(KRW/USD), 자산군·섹터·통화별 비중 | |
| 멀티 브로커 실거래 | 토스·메리츠 둘 다 지정가/시장가 매수·매도(토스는 조건주문도), 국내+해외, 캔들차트(일봉/분봉)·호가창 | [증권사 연동](docs/brokers.md) |
| 자동 리밸런싱 | 종목별 목표 비중 대비 드리프트(%p) 감지 → N개월 주기 자동 실행 또는 알림만. 해외주식 수수료 절감용 분할매수 | |
| 멀티 LLM 포트폴리오 분석 | Gemini·Claude·GPT·로컬 Ollama 중 선택, 프로바이더별 개인 키(암호화) 또는 서버 기본 키로 동작 | [LLM·자연어 주문](docs/llm.md) |
| 자연어 주문 | "삼성전자 10주 시장가로 사줘" 같은 문장을 해석 - 수량·가격·매수매도·거래소는 LLM 판단 대신 정규식·로컬 데이터·실시간 조회로 교차검증. 해석과 실행은 분리 | [LLM·자연어 주문](docs/llm.md) |
| 배당·환전·자동매수 | 배당 내역/월별 수령액, 원화-달러 환전 기록 + 메리츠 실시간 환전, 조건부 자동매수 플랜 | |
| 로그인과 권한 | Keycloak(OIDC) 기반 자체 로그인, 로그인 화면 테마 커스터마이징, 관리자 전용 화면 | |
| 알림 | 리밸런싱·자동매수 실행 결과, 매일 아침 자산 요약을 Slack 웹훅으로 전송 | |
| CI/CD와 배포 | push 한 번으로 이미지 빌드→전송→k3s 롤아웃, 헬스체크, 최소권한 배포 계정 | [배포](docs/deploy.md) |

## 구성

```mermaid
flowchart LR
    U[브라우저] -->|HTTPS/Tailscale| F[React :10081]
    F --> B[FastAPI :18080]
    U --> K[Keycloak :8180]
    B -->|OAuth 토큰| T[토스증권 Open API]
    B -->|MAC 고정 인증| M[메리츠증권 Open API]
    B -->|종목 검색| FMP[FMP API]
    B -->|포트폴리오 분석 / 자연어 주문| LLM[Gemini / Claude / GPT / Ollama]
    B -.->|공개 다운로드, 서버 시작 시 1회| MST[메리츠 종목정보 .mst]
    B --> PG[(PostgreSQL)]
    K --> PG
    B -->|알림| SL[Slack]
```

| 위치 | 실행하는 것 |
|---|---|
| k3s (hostPort) | stock-backend(:18080), stock-frontend(:10081), keycloak(:8180) |
| 로컬 개발 (docker-compose) | 위 3개를 Docker Compose로 동일 포트에 기동 |
| 외부 연동 | 토스증권·메리츠증권 Open API(실거래), FMP(시세·종목 검색), Gemini/Anthropic/OpenAI API, 사용자가 등록한 Ollama 서버 |

## 빠른 시작 (로컬 개발)

필요한 것: Python 3.10+, Node 20+, PostgreSQL, Docker(Keycloak용).

```bash
cp .env.example .env            # 값 채운 뒤
docker compose up -d keycloak   # Keycloak + Keycloak용 Postgres

cd backend
cp .env.example .env            # 아래 문서 참고해 값 채움 (DB, Keycloak, 암호화 키 등)
pip install -r requirements.txt
uvicorn main:app --reload --port 18080

cd ../frontend
npm install
npm run dev                     # http://localhost:5173
```

환경변수와 Keycloak/DB 처음 설정은 [설정](docs/setup.md)에 있습니다.

## 문서

| 문서 | 내용 |
|---|---|
| [설정](docs/setup.md) | 환경변수, Keycloak·DB·암호화 키 처음 설정 |
| [증권사 연동](docs/brokers.md) | 토스·메리츠 Open API 연동 방식, 개인 키 등록, 국내/해외 주문 차이 |
| [LLM·자연어 주문](docs/llm.md) | 멀티 LLM 선택 구조, 자연어 주문 파싱과 다단계 검증, 메리츠 종목정보(.mst) 매칭 |
| [배포](docs/deploy.md) | CI/CD, k3s 배포, 헬스체크, 최소권한 배포 계정 |
| [겪은 문제와 해결](docs/lessons.md) | 개발하며 실제로 겪은 문제와 대응 |

### 새 기능을 추가할 때

1. 관련 문서(`docs/<주제>.md`)가 있으면 동작 방식·설정·주의사항을 추가합니다. 새 주제면 파일을 만들고 위 **기능**·**문서** 표에 한 줄씩 추가합니다.
2. 새 환경변수는 `.env.example`과 [설정](docs/setup.md)에 추가합니다.
3. 개발/운영 중 겪은 문제는 [겪은 문제와 해결](docs/lessons.md)에 같은 형식으로 남깁니다.

## 알아둘 제한

- 자동화 테스트 스위트가 없습니다. 지금까지는 실제 배포 후 라이브로 직접 재현·검증하는 방식으로 작업했습니다.
- 자연어 주문의 종목 매칭은 메리츠 종목정보(.mst)와 FMP 검색 범위 안에서만 신뢰도가 높습니다. 둘 다에 없는 아주 생소한 종목은 LLM 추측에 의존합니다.
- 해외종목 거래소 자동감지는 메리츠가 지원하는 나스닥·뉴욕·아멕스 3곳까지만 다룹니다.
- DB 백업 체계는 따로 갖추지 않았습니다.
- 뉴스/공시 요약 기능은 시도했다가 보류했습니다 - 연동해둔 FMP 플랜이 뉴스·SEC filings를 유료 전용으로 막고 있습니다.
