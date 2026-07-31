import Keycloak from 'keycloak-js';

// 로그인/토큰 발급/새로고침은 전부 Keycloak(keycloak-js)이 전담한다.
// 별도 라우팅 라이브러리 없이도 동작한다 - keycloak-js가 리다이렉트로 돌아온 현재 페이지 URL의
// code/state 쿼리스트링을 파싱해서 토큰을 교환하고, history.replaceState로 URL을 정리해준다.
const keycloak = new Keycloak({
  url: import.meta.env.VITE_KEYCLOAK_URL || 'http://172.30.1.30:8180',
  realm: import.meta.env.VITE_KEYCLOAK_REALM || 'portfolio-engine',
  clientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID || 'portfolio-engine-frontend',
});

export default keycloak;

export const getAccessToken = (): string | null => keycloak.token ?? null;

export const logout = () => keycloak.logout({ redirectUri: window.location.origin });

// 비밀번호 변경/프로필 수정은 새로 만들지 않고 Keycloak 자체 계정 콘솔로 연결한다.
export const getAccountUrl = (): string => keycloak.createAccountUrl();
