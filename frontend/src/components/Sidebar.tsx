import React from 'react';
import { LayoutDashboard, Briefcase, ArrowLeftRight, BarChart3, Settings, ChevronRight, User, Sun, Moon, LogOut } from 'lucide-react';
import type { Theme } from '../theme';

interface SidebarProps {
  activeView: string;
  setActiveView: (view: string) => void;
  theme: Theme;
  toggleTheme: () => void;
  onLogout: () => void;
}

const menuItems = [
  { icon: <LayoutDashboard size={20} />, label: 'Dashboard' },
  { icon: <Briefcase size={20} />, label: 'My Stocks' },
  { icon: <ArrowLeftRight size={20} />, label: 'Exchange' },
  { icon: <BarChart3 size={20} />, label: 'Analytics' },
  { icon: <Settings size={20} />, label: 'Settings' },
];

const Sidebar: React.FC<SidebarProps> = ({ activeView, setActiveView, theme, toggleTheme, onLogout }) => {
  return (
    <div className="w-64 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 min-h-screen flex flex-col border-r border-gray-100 dark:border-gray-800 shadow-sm shrink-0">
      {/* Brand / Logo */}
      <div className="flex items-center justify-between px-6 py-7">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/25">
            <span className="text-white font-bold text-xl">P</span>
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100 tracking-tight leading-tight">Portfolio Engine</h2>
            <p className="text-xs text-gray-400 dark:text-gray-500">Asset Tracker</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-4 space-y-1">
        {menuItems.map((item) => (
          <NavItem
            key={item.label}
            icon={item.icon}
            label={item.label}
            active={activeView === item.label}
            onClick={() => setActiveView(item.label)}
          />
        ))}
      </nav>

      <div className="px-4 pb-2">
        <button
          onClick={toggleTheme}
          className="w-full flex items-center gap-3 p-3 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
        >
          {theme === 'dark' ? <Sun size={18} className="text-gray-400" /> : <Moon size={18} className="text-gray-400" />}
          <span className="font-medium text-sm">{theme === 'dark' ? '라이트 모드' : '다크 모드'}</span>
        </button>
      </div>

      {/* User Profile Footer */}
      <div className="p-4 border-t border-gray-100 dark:border-gray-800">
        <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white">
            <User size={16} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-gray-400 dark:text-gray-500">User</p>
            <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">Minseong</p>
          </div>
          <button
            onClick={onLogout}
            title="로그아웃"
            className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};

const NavItem: React.FC<{ icon: React.ReactNode, label: string, active?: boolean, onClick: () => void }> = ({ icon, label, active, onClick }) => (
  <button
    onClick={onClick}
    className={`w-full group flex items-center justify-between p-3 rounded-lg transition-all duration-150 ${
      active
        ? 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
        : 'hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100'
    }`}
  >
    <div className="flex items-center gap-3">
      <div className={`transition-colors ${active ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500 group-hover:text-gray-600 dark:group-hover:text-gray-300'}`}>
        {icon}
      </div>
      <span className="font-medium text-sm">{label}</span>
    </div>
    {active && <ChevronRight size={16} className="text-blue-600 dark:text-blue-400" />}
  </button>
);

export default Sidebar;
