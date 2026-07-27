import React, { useState } from 'react';
import axios from 'axios';

const PortfolioDashboard: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const handleSync = async () => {
    setLoading(true);
    try {
      // 백엔드 라우팅 구조에 맞는 정확한 엔드포인트
      const response = await axios.get('http://localhost:8000/api/v1/toss/toss/sync');
      setData(response.data);
    } catch (error) {
      console.error("Failed to sync", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 bg-gray-900 text-white min-h-screen">
      <h1 className="text-3xl font-bold mb-6">Portfolio Dashboard</h1>
      <button
        onClick={handleSync}
        className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded mb-4"
        disabled={loading}
      >
        {loading ? 'Syncing...' : 'Sync Toss Accounts'}
      </button>

      {data && (
        <pre className="bg-gray-800 p-4 rounded text-sm">
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
};

export default PortfolioDashboard;
