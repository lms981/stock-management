# 배포

`main`에 push하면 `.github/workflows/deploy.yml`이 끝까지 처리합니다. 레지스트리(Docker Hub/GHCR)는 쓰지 않습니다 - 이미지를 GitHub Actions 러너에서 빌드해 압축해서 서버로 직접 전송합니다.

```
push main
  → 러너에서 backend/frontend 이미지 빌드
  → gzip 압축해 SCP로 서버에 전송
  → 서버: k3s에 이미지 import (ctr images import, 레지스트리 없이)
  → kubectl rollout restart (stock-backend, stock-frontend)
  → 헬스체크 (백엔드 /docs, 프론트 /) 응답 올 때까지 재시도
  → 실패하면 배포 실패로 끝내고 로그 출력
```

러너에서 이미지를 빌드하는 이유는 집 서버의 CPU/메모리 부담을 배포 때마다 주고 싶지 않아서입니다. 대신 이미지 전송 시간이 들고, 레지스트리 캐시 같은 이점은 없습니다.

## k3s로 운영하는 이유와 제약

- 노드가 한 대라 `hostPort`로 포트를 그대로 엽니다(18080/10081/8180, `k8s/stock.yaml`). 포트를 바꾸려면 프론트 이미지(빌드에 박힌 API 주소)와 CORS/Keycloak 설정을 전부 다시 맞춰야 해서, 되도록 바꾸지 않습니다.
- `hostPort`가 겹치므로 배포 전략은 `Recreate`(기존 Pod을 내린 뒤 새 Pod을 올림) - `RollingUpdate`를 쓰면 신규/기존 Pod이 같은 포트를 동시에 열지 못해 충돌합니다.
- 앱 이미지는 레지스트리 없이 서버에서 직접 가져오므로 `imagePullPolicy: Never`.
- Keycloak은 운영 모드(`start`)로 띄우되, 집 LAN과 Tailscale 양쪽 주소로 접속 가능해야 해서 `KC_HOSTNAME_STRICT=false`로 요청 주소를 그대로 따르게 합니다(앱도 여러 발급자(issuer)를 허용). 앞단에 TLS가 없어 `KC_HTTP_ENABLED=true`도 필요합니다.
- Keycloak 첫 기동에 1~2분 걸려서 `startupProbe`로 넉넉하게(5초 간격 최대 60회) 기다립니다.

## 최소권한 배포 계정

GitHub Actions가 쓰는 kubeconfig는 `stock-deployer`라는 전용 ServiceAccount(`k8s/deployer.yaml`)입니다.

- RBAC으로 **이름이 정확히 일치하는** `stock-backend`/`stock-frontend` Deployment만 `get`/`patch` 가능 (다른 Deployment는 건드릴 수 없음)
- `list`/`watch`는 전체 Deployment에 허용하지만 Secret은 애초에 이 Role에 권한이 없어서 열람 불가
- 이미지 import에 필요한 `k3s ctr images import` sudo 명령도 그 한 줄만 `/etc/sudoers.d/stock-deploy`로 비밀번호 없이 허용 - 그 이상의 sudo 권한은 없음

## Secret

비밀 값(`DATABASE_URL`, API 키, `ENCRYPTION_KEY` 등)은 저장소 어디에도 없습니다. 서버의 `backend/.env`로 k8s Secret을 만듭니다.

```bash
cd ~/stock-management
kubectl create secret generic stock-backend-env --from-env-file=backend/.env
kubectl create secret generic keycloak-env --from-env-file=<(grep -E '^(KEYCLOAK_ADMIN|KC_)' .env)
```

값을 바꾼 뒤에는 Secret을 지우고 다시 만들고 해당 Deployment를 `rollout restart` 합니다. `k8s/stock.yaml` 자체를 바꿨다면 서버에서 `kubectl apply -f k8s/stock.yaml`.

## 네트워크

프론트가 브라우저에서 직접 호출하는 백엔드/Keycloak 주소는 집 LAN IP가 아니라 **Tailscale 주소**로 빌드 시점에 고정합니다. 집 안/밖 어디서든 Tailscale만 켜져 있으면 동일하게 접속되고, LAN IP를 쓰면 외부에서 `ERR_CONNECTION_REFUSED`로 접속 자체가 안 됩니다.

프론트 포트가 10080이 아니라 10081인 이유도 비슷합니다 - 10080은 Chrome/Firefox가 "unsafe port"로 하드코딩 차단해서(`ERR_UNSAFE_PORT`) 브라우저에서 아예 접속이 안 됩니다.

## 되돌리기

도커 컨테이너로 운영하던 시절의 산출물(`stock-backend`, `stock-frontend`, `stock-management-keycloak-1`)은 지우지 않고 멈춰만 뒀습니다. k3s 쪽을 내리고 싶으면 `kubectl delete -f k8s/stock.yaml` 후 `docker start <이름>`으로 이전 방식으로 되돌릴 수 있습니다.
