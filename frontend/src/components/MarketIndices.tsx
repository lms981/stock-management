import React, { useEffect, useState } from 'react';
import { LineChart } from 'lucide-react';
import { getIndexHistory, type Candle, type MarketIndex } from '../api';
import CandleChart from './CandleChart';

const INDEX_LABELS: Record<MarketIndex, string> = {
  SP500: 'S&P 500',
  NASDAQ: '나스닥 종합',
};

const IndexPanel: React.FC<{ index: MarketIndex }> = ({ index }) => {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    setLoading(true);
    getIndexHistory(index)
      .then(res => {
        setUnavailable(!res.available);
        setCandles(res.candles);
      })
      .catch(() => setUnavailable(true))
      .finally(() => setLoading(false));
  }, [index]);

  return (
    <div>
      <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{INDEX_LABELS[index]}</h4>
      {loading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
      {!loading && unavailable && (
        <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">차트 데이터를 가져올 수 없습니다.</div>
      )}
      {!loading && !unavailable && <CandleChart candles={candles} currency="INDEX" />}
    </div>
  );
};

const MarketIndices: React.FC = () => (
  <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
    <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
      <LineChart size={18} className="text-blue-600 dark:text-blue-400" /> 시장 지수
    </h3>
    <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
      선물(ES=F, NQ=F) 데이터는 현재 제공되지 않아, 기초 지수의 일봉으로 대신 보여드려요.
    </p>
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <IndexPanel index="SP500" />
      <IndexPanel index="NASDAQ" />
    </div>
  </div>
);

export default MarketIndices;
