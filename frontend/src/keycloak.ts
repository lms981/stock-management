import Keycloak from 'keycloak-js';

// crypto.randomUUID()는 secure context(HTTPS 또는 localhost)에서만 동작하는데,
// keycloak-js가 로그인 URL의 state/nonce를 만들 때 이걸 무조건 호출한다.
// 이 앱은 LAN에서 HTTP로 서비스되므로, crypto.getRandomValues()(secure context 여부와 무관하게 항상 동작)로
// 직접 UUID v4를 만들어 폴리필한다.
if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as ReturnType<Crypto['randomUUID']>;
  };
}

// 로그인/토큰 발급/새로고침은 전부 Keycloak(keycloak-js)이 전담한다.
// 별도 라우팅 라이브러리 없이도 동작한다 - keycloak-js가 리다이렉트로 돌아온 현재 페이지 URL의
// code/state 쿼리스트링을 파싱해서 토큰을 교환하고, history.replaceState로 URL을 정리해준다.
// VITE_KEYCLOAK_URL은 환경(로컬/사내망/배포)마다 다르므로 기본값을 두지 않는다 - frontend/.env.local(로컬)
// 또는 배포 환경변수로 반드시 설정해야 한다. 안 하면 여기서 바로 에러를 던져 원인을 명확히 알 수 있게 한다.
if (!import.meta.env.VITE_KEYCLOAK_URL) {
  throw new Error('VITE_KEYCLOAK_URL이 설정되지 않았습니다. frontend/.env.local(로컬) 또는 배포 환경변수를 확인하세요.');
}

const keycloak = new Keycloak({
  url: import.meta.env.VITE_KEYCLOAK_URL,
  realm: import.meta.env.VITE_KEYCLOAK_REALM || 'portfolio-engine',
  clientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID || 'portfolio-engine-frontend',
});

export default keycloak;

export const getAccessToken = (): string | null => keycloak.token ?? null;

export const logout = () => keycloak.logout({ redirectUri: window.location.origin });

// 비밀번호 변경은 Keycloak의 UPDATE_PASSWORD required action으로 리다이렉트해서 처리한다.
// (우리 테마가 적용된 화면이라 계속 앱 안에 있는 것처럼 보이고, 끝나면 바로 앱으로 돌아온다.)
export const changePassword = () => keycloak.login({ action: 'UPDATE_PASSWORD' });
