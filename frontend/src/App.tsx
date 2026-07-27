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
    // 백엔드 API 호출
    axios.get('http://localhost:8000/api/v1/toss/sync/account')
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
        <div className="border p-4 rounded shadow-md mb-8">
          <p>계좌번호: {account.accountNumber}</p>
          <p>원화 잔고: {account.cashBalanceKrw.toLocaleString()} KRW</p>
          <p>달러 잔고: {account.cashBalanceUsd.toLocaleString()} USD</p>
        </div>
      ) : (
        <p>데이터를 불러올 수 없습니다.</p>
      )}
      <PortfolioManager />
    </div>
  );
}

export default App;
