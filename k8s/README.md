# k3s 배포 (서버 172.30.1.30)

| 서비스 | 포트 | 이미지 |
|---|---|---|
| stock-backend | 18080 | `stock-backend-image:latest` (GitHub Actions가 빌드) |
| stock-frontend | 10081 | `stock-frontend-image:latest` (GitHub Actions가 빌드) |
| keycloak | 8180 | `quay.io/keycloak/keycloak:26.0` |

## Secret (처음 한 번, 서버에서)

비밀 값은 저장소에 없고, 서버의 `.env`로 Secret을 만든다.

```bash
cd ~/stock-management
kubectl create secret generic stock-backend-env --from-env-file=backend/.env
kubectl create secret generic keycloak-env --from-env-file=<(grep -E '^(KEYCLOAK_ADMIN|KC_)' .env)
```

값을 바꾼 뒤에는 Secret을 지우고 다시 만들고 `kubectl rollout restart deployment/<이름>`.

## 배포

`main`에 push하면 `.github/workflows/deploy.yml`이 이미지를 빌드해 서버로 보내고,
k3s에 가져온 뒤(`ctr images import`) `kubectl rollout restart`로 반영한다.
설정(`stock.yaml`)을 바꿨다면 서버에서 `kubectl apply -f k8s/stock.yaml`.

## 되돌리기

도커 컨테이너(`stock-backend`, `stock-frontend`, `stock-management-keycloak-1`)는 지우지 않고
멈춰 두었다. `kubectl delete -f k8s/stock.yaml` 후 `docker start <이름>`.
