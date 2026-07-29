import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { TrendingUp, Calendar } from 'lucide-react';
import { getDividends, getEarnings, type DividendsResponse, type EarningsResponse } from '../api';

interface Props {
  symbol: string;
  currency: string;
}

const formatMoney = (v: number | null, currency: string) =>
  v == null
    ? '-'
    : currency === 'USD'
      ? `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
      : `₩${Math.trunc(v).toLocaleString()}`;

const StockFundamentals: React.FC<Props> = ({ symbol, currency }) => {
  const [dividends, setDividends] = useState<DividendsResponse | null>(null);
  const [earnings, setEarnings] = useState<EarningsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    Promise.all([getDividends(symbol, controller.signal), getEarnings(symbol, controller.signal)])
      .then(([d, e]) => {
        setDividends(d);
        setEarnings(e);
      })
      .catch(err => {
        if (axios.isCancel(err)) return;
        setDividends({ available: false, dividends: [] });
        setEarnings({ available: false, next: null, history: [] });
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [symbol]);

  if (loading) {
    return <div className="p-3 text-center text-gray-400 dark:text-gray-500 text-xs">펀더멘털 정보 불러오는 중...</div>;
  }

  const hasDividends = !!dividends?.available && dividends.dividends.length > 0;
  const hasEarnings = !!earnings?.available && (!!earnings.next || earnings.history.length > 0);

  if (!hasDividends && !hasEarnings) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-2">
      {hasEarnings && (
        <div>
          <h6 className="flex items-center gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
            <Calendar size={12} /> 실적 발표
          </h6>
          {earnings!.next && (
            <div className="text-xs text-gray-600 dark:text-gray-300 mb-2 p-2 bg-blue-50 dark:bg-blue-950/40 rounded-lg">
              다음 발표일 <span className="font-medium text-gray-900 dark:text-gray-100">{earnings!.next.date}</span>
              {earnings!.next.epsEstimated != null && (
                <span className="text-gray-400 dark:text-gray-500"> · 예상 EPS {earnings!.next.epsEstimated}</span>
              )}
            </div>
          )}
          <ul className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
            {earnings!.history.slice(0, 4).map(e => (
              <li key={e.date} className="flex justify-between gap-2">
                <span>{e.date}</span>
                <span className="text-right">
                  EPS {e.epsActual ?? '-'}
                  {e.epsEstimated != null && <span className="text-gray-300 dark:text-gray-600"> (예상 {e.epsEstimated})</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {hasDividends && (
        <div>
          <h6 className="flex items-center gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
            <TrendingUp size={12} /> 배당 내역
          </h6>
          <ul className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
            {dividends!.dividends.slice(0, 4).map(d => (
              <li key={d.date} className="flex justify-between gap-2">
                <span>{d.paymentDate} 지급</span>
                <span className="text-gray-900 dark:text-gray-100 font-medium">{formatMoney(d.dividend, currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default StockFundamentals;
