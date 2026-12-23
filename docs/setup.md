# 설정

## 환경변수

### `backend/.env`

| 변수 | 필수 | 설명 |
|---|---|---|
| `DATABASE_URL` | Y | `postgresql+psycopg2://user:password@host/stock_db` |
| `ENCRYPTION_KEY` | Y | 사용자별 토스/메리츠/LLM API 키를 암호화해 저장하는 Fernet 대칭키. `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`로 생성. **분실하면 이미 저장된 키를 전부 복호화할 수 없으니 안전하게 백업** |
| `KEYCLOAK_URL` | Y | Keycloak 주소(콤마로 여러 개 가능 - 집 LAN IP + Tailscale 주소처럼 접속 경로가 여러 개일 때). JWKS 조회는 첫 번째 주소로 고정 |
| `KEYCLOAK_REALM` | N | 기본값 `portfolio-engine` |
| `KEYCLOAK_CLIENT_ID` | N | 기본값 `portfolio-engine-frontend` |
| `CORS_ORIGINS` | N | 콤마로 구분된 허용 origin. 기본값 `http://localhost:5173,http://localhost:10081` |
| `FMP_API_KEY` | N | [financialmodelingprep.com](https://site.financialmodelingprep.com) 무료 키(이메일 가입, 카드 불필요). 종목 분류(ETF/섹터/전략 태그)와 자연어 주문의 종목 검색 폴백에 쓰임. 없으면 분류는 `UNKNOWN`으로 표시, 수동 태그는 계속 가능 |
| `TOSS_CLIENT_ID` / `TOSS_API_KEY` | N | 서버 기본 토스 Open API 키. 사용자가 Settings에서 개인 키를 등록하면 그걸 우선 쓰고, 등록 안 하면 이 값으로 동작 |
| `MERITZ_CLIENT_ID` / `MERITZ_API_KEY` | N | 서버 기본 메리츠 Open API 키 (위와 동일한 폴백 구조) |
| `MERITZ_MAC_ADDRESS` | 메리츠 쓰면 Y | 메리츠 Open API는 거의 모든 호출에 발신 단말 MAC 주소(구분자 없이 12자리, 대문자)가 필요. 사용자별 값이 아니라 **이 백엔드 서버**의 물리 네트워크 인터페이스 MAC이라 서버마다 한 번만 설정 |
| `MERITZ_BASE_URL` | N | 기본값 `https://openapi.imeritz.com:9443` |
| `GEMINI_MODEL` | N | 서버 기본 Gemini 모델. 기본값 `gemini-flash-latest` (사용자가 Settings에서 직접 모델을 고르면 그 값이 우선) |
| `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | N | 서버 기본 LLM 키. 사용자가 Settings에서 프로바이더별 개인 키를 등록하면 그게 우선, 없으면 이 값으로 동작 |

### 프론트엔드 빌드 변수 (`VITE_*`)

| 변수 | 설명 |
|---|---|
| `VITE_API_BASE_URL` | 브라우저가 호출할 백엔드 주소. **빌드 시점에 고정**되므로 배포 때마다 맞는 값으로 다시 빌드해야 함 |
| `VITE_KEYCLOAK_URL` | 필수 - 없으면 명시적으로 에러를 던짐 |
| `VITE_KEYCLOAK_REALM` | 기본값 `portfolio-engine` |
| `VITE_KEYCLOAK_CLIENT_ID` | 기본값 `portfolio-engine-frontend` |

> Docker 기반으로 띄울 때는 저장소 루트의 `.env`(`docker-compose.yml`이 읽음, Keycloak 부트스트랩 관리자 계정·Keycloak용 DB 접속 정보)와 `backend/.env`(백엔드 런타임 설정)가 **서로 다른 파일**입니다. 각각 `.env.example`을 복사해서 채웁니다.

## Keycloak

1. 관리자 콘솔에서 realm `portfolio-engine` 생성 (이름을 바꾸면 `KEYCLOAK_REALM`/`VITE_KEYCLOAK_REALM`도 맞춰야 함)
2. public client `portfolio-engine-frontend` 생성, Standard Flow 활성화, Valid Redirect URI에 프론트 주소 등록
3. 로그인 화면 테마는 `keycloak/themes/portfolio-engine`에 있고, `docker-compose.yml`/`k8s/stock.yaml`이 이 디렉터리를 Keycloak 컨테이너에 마운트함
4. 최초 로그인한 사용자는 `keycloak_sub`(토큰의 `sub`)로 자동 가입(JIT 프로비저닝) - 별도 회원가입 승인 절차 없음
5. `admin` 역할이 있는 realm role을 가진 사용자만 Admin 화면에 접근 가능

운영 환경에서 집 LAN과 Tailscale처럼 **접속 경로가 둘 이상**이면, `KEYCLOAK_URL`에 둘 다 콤마로 넣고 Keycloak은 `KC_HOSTNAME_STRICT=false`로 띄워야 함 (`k8s/stock.yaml` 참고) - 그래야 어느 주소로 로그인했든 발급자(issuer)가 다르다고 거부되지 않음.

## 데이터베이스

- 앱 테이블은 `Base.metadata.create_all` + 기동 시 컬럼 보정(`database.py`의 `run_startup_migrations`)으로 관리 - Alembic 등 별도 마이그레이션 도구는 쓰지 않음
- Keycloak은 별도 DB(`KC_DB_URL_DATABASE`, 보통 `keycloak`)를 씀 - 앱 DB와 같은 Postgres 인스턴스를 공유해도 되지만 DB 자체는 분리 권장

## 로컬 개발

```bash
docker compose up -d keycloak   # Keycloak + 의존 Postgres만 띄움
cd backend && uvicorn main:app --reload --port 18080
cd frontend && npm run dev      # http://localhost:5173
```

프론트 dev 서버는 `VITE_API_BASE_URL`이 없으면 `http://<접속한 호스트>:8000/api/v1`로 자동 추정합니다 (휴대폰 등 LAN의 다른 기기로 접속해도 "localhost"가 그 기기 자신을 가리키는 문제를 피하기 위함) - 로컬 개발 중엔 접속 호스트와 백엔드 포트(18080)가 다르면 `.env.local`에 `VITE_API_BASE_URL`을 직접 지정하세요.
