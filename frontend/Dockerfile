# --- Build stage ---
FROM node:20-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# 빌드 시점에 백엔드/Keycloak 주소를 주입 (런타임에 바꾸려면 이미지를 다시 빌드해야 함)
ARG VITE_API_BASE_URL=http://localhost:18080/api/v1
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ARG VITE_KEYCLOAK_URL=http://localhost:8180
ENV VITE_KEYCLOAK_URL=$VITE_KEYCLOAK_URL

RUN npm run build

# --- Serve stage ---
FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 10081

CMD ["nginx", "-g", "daemon off;"]
