import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Menu } from 'lucide-react';
import Sidebar from './components/Sidebar';
import AssetManager from './components/AssetManager';
import ExchangeManager from './components/ExchangeManager';
import DividendManager from './components/DividendManager';
import TradePage from './components/TradePage';
import Analytics from './components/Analytics';
import Dashboard from './components/Dashboard';
import SettingsPage from './components/SettingsPage';
import RebalanceManager from './components/RebalanceManager';
import AutoBuyManager from './components/AutoBuyManager';
import AdminPage from './components/AdminPage';
import { useTheme } from './theme';
import { getMe, type UserProfile } from './api';
import keycloak, { logout } from './keycloak';

const VIEWS: Record<string, { title: string; subtitle: string }> = {
  Dashboard: { title: 'Dashboard', subtitle: '전체 자산 현황과 포트폴리오 구성을 한눈에 확인하세요.' },
  'My Stocks': { title: 'My Stocks', subtitle: '토스 연동 종목과 수동 등록 자산을 함께 관리하세요.' },
  Exchange: { title: 'Exchange', subtitle: '원화/달러 환전 내역을 기록하고 잔액을 추적하세요.' },
  Dividends: { title: 'Dividends', subtitle: '받은 배당금을 기록하고 예상 배당금을 확인하세요.' },
  Trade: { title: 'Trade', subtitle: '심볼로 종목을 조회하거나 랭킹에서 찾아 매수하세요.' },
  Analytics: { title: 'Analytics', subtitle: '자산군·섹터·전략·통화별 비중과 배당 추이를 확인하세요.' },
  Rebalance: { title: 'Rebalance', subtitle: '종목별 목표 비중을 설정하고 자동 리밸런싱/Slack 알림을 관리하세요.' },
  'Auto Buy': { title: 'Auto Buy', subtitle: '종목별로 정해진 주기에 자동 매수하는 플랜을 관리하세요.' },
  Settings: { title: 'Settings', subtitle: '계정 및 토스 API 연동을 관리하세요.' },
  Admin: { title: 'Admin', subtitle: '가입한 사용자 목록을 확인하세요.' },
};

const PageHeader = ({ title, subtitle }: { title: string; subtitle: string }) => (
  <header className="mb-6 md:mb-8">
    <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">{title}</h2>
    <p className="text-gray-500 dark:text-gray-400 mt-1.5 text-sm">{subtitle}</p>
  </header>
);


const ACTIVE_VIEW_STORAGE_KEY = 'activeView';

const App = () => {
  const [activeView, setActiveViewState] = useState(() => {
    const saved = localStorage.getItem(ACTIVE_VIEW_STORAGE_KEY);
    return saved && VIEWS[saved] ? saved : 'Dashboard';
  });
  const setActiveView = (view: string) => {
    setActiveViewState(view);
    localStorage.setItem(ACTIVE_VIEW_STORAGE_KEY, view);
  };
  const { theme, toggleTheme } = useTheme();
  const [authReady, setAuthReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const keycloakInitStarted = useRef(false);

  useEffect(() => {
    if (keycloakInitStarted.current) return;
    keycloakInitStarted.current = true;

    keycloak
      .init({ onLoad: 'login-required', pkceMethod: false, checkLoginIframe: false })
      .then(auth => {
        setAuthenticated(auth);
        if (!auth) return;
        keycloak.onTokenExpired = () => {
          keycloak.updateToken(30).catch(() => keycloak.login());
        };
        return getMe().then(setProfile);
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setAuthReady(true));
  }, []);

  // 백엔드가 401을 돌려주면(토큰 만료/무효) Keycloak 로그인으로 다시 보낸다
  useEffect(() => {
    const handleUnauthorized = () => keycloak.login();
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, []);

  // localStorage에 저장된 마지막 화면이 Admin인데 이 계정이 관리자가 아니면(권한 회수 등) Dashboard로 되돌림
  useEffect(() => {
    if (profile && !profile.isAdmin && activeView === 'Admin') {
      setActiveView('Dashboard');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const meta = VIEWS[activeView];

  const content: Record<string, ReactNode> = {
    Dashboard: <Dashboard />,
    'My Stocks': (
      <div className="space-y-8">
        <AssetManager />
      </div>
    ),
    Exchange: <ExchangeManager />,
    Dividends: <DividendManager />,
    Trade: <TradePage />,
    Analytics: <Analytics />,
    Rebalance: <RebalanceManager />,
    'Auto Buy': <AutoBuyManager />,
    Settings: <SettingsPage />,
    ...(profile?.isAdmin ? { Admin: <AdminPage /> } : {}),
  };

  if (!authReady || !authenticated) {
    // login-required 모드라 인증 안 됐으면 Keycloak 로그인 페이지로 리다이렉트되는 동안 보여줄 빈 화면
    return <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950" />;
  }

  return (
    <div className="flex bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 min-h-screen overflow-x-hidden">
      <Sidebar
        activeView={activeView}
        setActiveView={setActiveView}
        theme={theme}
        toggleTheme={toggleTheme}
        onLogout={logout}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed(c => !c)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        isAdmin={profile?.isAdmin ?? false}
        username={profile?.username ?? ''}
        onManageAccount={() => {
          setActiveView('Settings');
          setMobileNavOpen(false);
        }}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <div
          className="md:hidden flex items-center gap-3 px-4 pb-3 bg-white dark:bg-gray-900 border-b border-gray-100 dark:border-gray-800 sticky top-0 z-20"
          style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top))' }}
        >
          <button
            onClick={() => setMobileNavOpen(true)}
            title="메뉴 열기"
            className="p-2 -ml-2 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 shrink-0"
          >
            <Menu size={20} />
          </button>
          <span className="font-semibold text-gray-900 dark:text-gray-100 truncate">{meta.title}</span>
        </div>

        <main className="flex-1 min-w-0 p-4 md:p-8 overflow-y-auto overflow-x-hidden">
          <PageHeader title={meta.title} subtitle={meta.subtitle} />
          {content[activeView]}
        </main>
      </div>
    </div>
  );
};

export default App;
