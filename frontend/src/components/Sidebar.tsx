import React from 'react';
import {
  LayoutDashboard,
  Briefcase,
  ArrowLeftRight,
  Coins,
  Search,
  BarChart3,
  RefreshCw,
  Repeat,
  Settings,
  ShieldCheck,
  ChevronRight,
  User,
  UserCog,
  Sun,
  Moon,
  LogOut,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { Theme } from '../theme';

interface SidebarProps {
  activeView: string;
  setActiveView: (view: string) => void;
  theme: Theme;
  toggleTheme: () => void;
  onLogout: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isAdmin: boolean;
  username: string;
  onManageAccount: () => void;
}

const BASE_MENU_ITEMS = [
  { icon: <LayoutDashboard size={20} />, label: 'Dashboard' },
  { icon: <Briefcase size={20} />, label: 'My Stocks' },
  { icon: <ArrowLeftRight size={20} />, label: 'Exchange' },
  { icon: <Coins size={20} />, label: 'Dividends' },
  { icon: <Search size={20} />, label: 'Trade' },
  { icon: <BarChart3 size={20} />, label: 'Analytics' },
  { icon: <RefreshCw size={20} />, label: 'Rebalance' },
  { icon: <Repeat size={20} />, label: 'Auto Buy' },
  { icon: <Settings size={20} />, label: 'Settings' },
];

const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  setActiveView,
  theme,
  toggleTheme,
  onLogout,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
  isAdmin,
  username,
  onManageAccount,
}) => {
  const menuItems = isAdmin
    ? [...BASE_MENU_ITEMS, { icon: <ShieldCheck size={20} />, label: 'Admin' }]
    : BASE_MENU_ITEMS;

  const handleSelect = (label: string) => {
    setActiveView(label);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 bg-black/40 z-30 md:hidden" onClick={onCloseMobile} />}

      <div
        className={`fixed inset-y-0 left-0 z-40 md:relative md:z-auto w-64 transform transition-transform duration-200 md:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'md:w-20' : 'md:w-64'} bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 min-h-screen flex flex-col border-r border-gray-100 dark:border-gray-800 shadow-sm shrink-0`}
      >
        {/* Brand / Logo */}
        <div className={`flex items-center px-6 py-7 ${collapsed ? 'md:justify-center md:px-0' : 'justify-between'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/25 shrink-0">
              <span className="text-white font-bold text-xl">P</span>
            </div>
            <div className={`min-w-0 ${collapsed ? 'md:hidden' : ''}`}>
              <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100 tracking-tight leading-tight truncate">Portfolio Engine</h2>
              <p className="text-xs text-gray-400 dark:text-gray-500">Asset Tracker</p>
            </div>
          </div>
          <button
            onClick={onCloseMobile}
            title="메뉴 닫기"
            className="md:hidden p-1 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <X size={20} />
          </button>
        </div>

        {/* 사이드바 접기/펼치기 (데스크탑 전용) */}
        <button
          onClick={onToggleCollapsed}
          title={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
          className={`hidden md:flex items-center gap-2 mx-4 mb-2 px-3 py-2 rounded-lg text-gray-400 dark:text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800 hover:text-gray-600 dark:hover:text-gray-300 transition-colors ${
            collapsed ? 'md:justify-center' : ''
          }`}
        >
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          {!collapsed && <span className="text-xs font-medium">메뉴 접기</span>}
        </button>

        {/* Navigation */}
        <nav className="flex-1 px-4 space-y-1">
          {menuItems.map((item) => (
            <NavItem
              key={item.label}
              icon={item.icon}
              label={item.label}
              active={activeView === item.label}
              collapsed={collapsed}
              onClick={() => handleSelect(item.label)}
            />
          ))}
        </nav>

        <div className="px-4 pb-2">
          <button
            onClick={toggleTheme}
            title={theme === 'dark' ? '라이트 모드' : '다크 모드'}
            className={`w-full flex items-center gap-3 p-3 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${
              collapsed ? 'md:justify-center' : ''
            }`}
          >
            {theme === 'dark' ? <Sun size={18} className="text-gray-400 shrink-0" /> : <Moon size={18} className="text-gray-400 shrink-0" />}
            <span className={`font-medium text-sm ${collapsed ? 'md:hidden' : ''}`}>{theme === 'dark' ? '라이트 모드' : '다크 모드'}</span>
          </button>
        </div>

        {/* User Profile Footer */}
        <div className="p-4 border-t border-gray-100 dark:border-gray-800">
          <div className={`flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800 ${collapsed ? 'md:justify-center' : ''}`}>
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white shrink-0">
              <User size={16} />
            </div>
            <div className={`flex-1 min-w-0 ${collapsed ? 'md:hidden' : ''}`}>
              <p className="text-xs text-gray-400 dark:text-gray-500">User</p>
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{username || 'User'}</p>
            </div>
            {!collapsed && (
              <button
                onClick={onManageAccount}
                title="계정 관리 (비밀번호 변경 등)"
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors shrink-0"
              >
                <UserCog size={16} />
              </button>
            )}
            <button
              onClick={onLogout}
              title="로그아웃"
              className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition-colors shrink-0"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </div>
    </>
  );
};

const NavItem: React.FC<{ icon: React.ReactNode; label: string; active?: boolean; collapsed?: boolean; onClick: () => void }> = ({
  icon,
  label,
  active,
  collapsed,
  onClick,
}) => (
  <button
    onClick={onClick}
    title={label}
    className={`w-full group flex items-center p-3 rounded-lg transition-all duration-150 ${collapsed ? 'md:justify-center' : 'justify-between'} ${
      active
        ? 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
        : 'hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100'
    }`}
  >
    <div className="flex items-center gap-3">
      <div className={`transition-colors ${active ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500 group-hover:text-gray-600 dark:group-hover:text-gray-300'}`}>
        {icon}
      </div>
      <span className={`font-medium text-sm ${collapsed ? 'md:hidden' : ''}`}>{label}</span>
    </div>
    {active && <ChevronRight size={16} className={`text-blue-600 dark:text-blue-400 ${collapsed ? 'md:hidden' : ''}`} />}
  </button>
);

export default Sidebar;
