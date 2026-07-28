import React from 'react';
import { LayoutDashboard, Briefcase, BarChart3, Settings, ChevronRight, User } from 'lucide-react';

interface SidebarProps {
  activeView: string;
  setActiveView: (view: string) => void;
}

const Sidebar: React.FC<SidebarProps> = ({ activeView, setActiveView }) => {
  const menuItems = [
    { icon: <LayoutDashboard size={20} />, label: 'Dashboard' },
    { icon: <Briefcase size={20} />, label: 'My Stocks' },
    { icon: <BarChart3 size={20} />, label: 'Analytics' },
    { icon: <Settings size={20} />, label: 'Settings' },
  ];

  return (
    <div className="w-64 bg-white text-gray-700 min-h-screen flex flex-col border-r border-gray-200 shadow-sm">
      {/* Brand / Logo */}
      <div className="flex items-center gap-3 p-6 mb-2">
        <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/20">
          <span className="text-white font-bold text-xl">P</span>
        </div>
        <h2 className="text-lg font-semibold text-gray-900 tracking-tight">Portfolio Engine</h2>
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

      {/* User Profile Footer */}
      <div className="p-4 border-t border-gray-100">
        <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50">
          <div className="w-8 h-8 rounded-full bg-gray-200 flex items-center justify-center">
            <User size={16} />
          </div>
          <div className="flex-1">
            <p className="text-xs text-gray-400">User</p>
            <p className="text-sm font-medium text-gray-900">Minseong</p>
          </div>
        </div>
      </div>
    </div>
  );
};

const NavItem: React.FC<{ icon: React.ReactNode, label: string, active?: boolean, onClick: () => void }> = ({ icon, label, active, onClick }) => (
  <button onClick={onClick} className={`w-full group flex items-center justify-between p-3 rounded-lg transition-all duration-200 ${active ? 'bg-blue-50 text-blue-600' : 'hover:bg-gray-100 text-gray-600 hover:text-gray-900'}`}>
    <div className="flex items-center gap-3">
      <div className={`transition-colors ${active ? 'text-blue-600' : 'text-gray-400 group-hover:text-gray-600'}`}>
        {icon}
      </div>
      <span className="font-medium text-sm">{label}</span>
    </div>
    {active && <ChevronRight size={16} className="text-blue-600" />}
  </button>
);

export default Sidebar;
