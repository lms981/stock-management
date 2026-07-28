import { useState } from 'react';
import Sidebar from './components/Sidebar';
import PortfolioDashboard from './PortfolioDashboard';

const App = () => {
  const [activeView, setActiveView] = useState('Dashboard');

  return (
    <div className="flex bg-gray-50 text-gray-900 min-h-screen">
      <Sidebar activeView={activeView} setActiveView={setActiveView} />

      {/* Main Content */}
      <main className="flex-1 p-8 overflow-y-auto">
        {activeView === 'Dashboard' && (
          <>
            <header className="mb-8">
              <h2 className="text-4xl font-extrabold tracking-tight text-gray-900">Dashboard</h2>
              <p className="text-gray-600 mt-2">Welcome to your overview.</p>
            </header>
            <div className="text-gray-600">Dashboard content (To be implemented)</div>
          </>
        )}

        {activeView === 'My Stocks' && (
            <div className="p-8">
                <h2 className="text-3xl font-bold mb-6 text-gray-900">My Stocks</h2>
                <PortfolioDashboard />
            </div>
        )}

        {activeView === 'Analytics' && (
            <div className="p-8 text-gray-600">Analytics View (To be implemented)</div>
        )}
        {activeView === 'Settings' && (
            <div className="p-8 text-gray-600">Settings View (To be implemented)</div>
        )}
      </main>
    </div>
  );

};

export default App;
