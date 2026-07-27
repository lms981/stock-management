import { useEffect, useState } from 'react';
import axios from 'axios';
import PortfolioManager from './PortfolioManager'; // 추가

interface AccountInfo {
  status: string;
  accountNumber: string;
  cashBalanceKrw: number;
  cashBalanceUsd: number;
}

function App() {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // 백엔드 API 호출 경로 수정
    axios.get('http://localhost:8000/api/v1/toss/toss/sync')
      .then(response => {
        setAccount(response.data);
        setLoading(false);
      })
      .catch(error => {
        console.error("Error fetching account:", error);
        setLoading(false);
      });
  }, []);

  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-4">토스증권 포트폴리오</h1>
      {loading ? (
        <p>로딩 중...</p>
      ) : account ? (
        <pre className="bg-gray-100 p-4 rounded text-sm">
          {JSON.stringify(account, null, 2)}
        </pre>
      ) : (
        <p>데이터를 불러올 수 없습니다.</p>
      )}
      <PortfolioManager />
    </div>
  );
}

export default App;
