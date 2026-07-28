import React, { useState, useEffect } from 'react';
import axios from 'axios';

const PortfolioDashboard: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAccountData = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await axios.get('http://localhost:8000/api/v1/toss/sync');
      setData(response.data);
    } catch (error) {
      console.error("Failed to sync", error);
      setError("데이터를 불러오는데 실패했습니다. 백엔드가 실행 중인지 확인해주세요.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccountData();
  }, []);

  return (
    <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm min-h-[300px]">
      <div className="flex justify-between items-center mb-6">
        <h3 className="text-lg font-semibold text-gray-900">Account Holdings</h3>
        <button onClick={fetchAccountData} className="px-3 py-1 bg-blue-50 text-blue-600 rounded-lg text-sm hover:bg-blue-100 transition">새로고침</button>
      </div>

      {loading && <div className="p-8 text-gray-700">데이터 로딩 중...</div>}
      
      {error && <div className="p-8 text-red-600">{error}</div>}
      
      {!loading && !error && data && data.status === 'ERROR' && (
          <div className="p-8 text-yellow-700 bg-yellow-50 rounded-xl border border-yellow-200">
              <h4 className="font-bold text-lg mb-2">API 요청 제한</h4>
              <p>토스 API 호출 한도를 초과했습니다. 잠시 후 다시 시도해주세요.</p>
              <p className="text-sm mt-2 opacity-70">상세 오류: {data.message}</p>
          </div>
      )}

      {!loading && !error && (!data || !data.data) && <div className="p-8 text-gray-500">데이터가 없습니다.</div>}

      {!loading && !error && data && data.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="text-xs text-gray-500 uppercase border-b border-gray-100">
              <tr>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Quantity</th>
                <th className="px-4 py-3">Last Price</th>
              </tr>
            </thead>
            <tbody>
              {data.data.map((item: any, idx: number) => {
                // 실제 데이터 구조: item.holdings.result.items
                const stockItems = item.holdings?.result?.items || [];
                
                return stockItems.map((stock: any, sIdx: number) => (
                  <tr key={`${idx}-${sIdx}`} className="border-b border-gray-50">
                    <td className="px-4 py-4 text-gray-900 font-medium">{item.account.accountNo}</td>
                    <td className="px-4 py-4">{stock.name}</td>
                    <td className="px-4 py-4">{stock.quantity}</td>
                    <td className="px-4 py-4">$ {parseFloat(stock.lastPrice).toFixed(2)}</td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default PortfolioDashboard;
