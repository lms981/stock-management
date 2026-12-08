import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Search, TrendingUp, X } from 'lucide-react';
import {
  getStockLookup,
  getRankings,
  type StockLookupEntry,
  type RankingEntry,
  type RankingType,
  type RankingDuration,
} from '../api';
import StockTradePanel from './StockTradePanel';
import MeritzTradePanel from './MeritzTradePanel';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg;
  }
  return fallback;
};

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const RANKING_TYPE_LABELS: Record<RankingType, string> = {
  MARKET_TRADING_AMOUNT: '거래대금 상위',
  MARKET_TRADING_VOLUME: '거래량 상위',
  TOP_GAINERS: '급등',
  TOP_LOSERS: '급락',
  TOSS_SECURITIES_TRADING_AMOUNT: '토스 거래대금 상위',
  TOSS_SECURITIES_TRADING_VOLUME: '토스 거래량 상위',
};

const DURATION_LABELS: Record<RankingDuration, string> = {
  realtime: '실시간',
  '1d': '1일',
  '1w': '1주',
  '1mo': '1개월',
  '3mo': '3개월',
  '6mo': '6개월',
  '1y': '1년',
};

const formatPrice = (v: string | number | null | undefined, currency: string) => {
  if (v == null) return '-';
  const n = Number(v);
  return currency === 'USD' ? `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `₩${Math.trunc(n).toLocaleString()}`;
};

type SelectedStock = { symbol: string; name: string; currency: string; lastPrice: string | null };

const TradePage: React.FC = () => {
  // 심볼 조회
  const [symbolInput, setSymbolInput] = useState('');
  const [lookupResults, setLookupResults] = useState<StockLookupEntry[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // 랭킹
  const [marketCountry, setMarketCountry] = useState<'KR' | 'US'>('KR');
  const [rankingType, setRankingType] = useState<RankingType>('MARKET_TRADING_AMOUNT');
  const [duration, setDuration] = useState<RankingDuration>('realtime');
  const [rankings, setRankings] = useState<RankingEntry[]>([]);
  const [rankingsLoading, setRankingsLoading] = useState(false);
  const [rankingsError, setRankingsError] = useState<string | null>(null);

  const [selected, setSelected] = useState<SelectedStock | null>(null);
  const [broker, setBroker] = useState<'TOSS' | 'MERITZ'>('TOSS');

  const noRealtimeDuration = rankingType === 'TOP_GAINERS' || rankingType === 'TOP_LOSERS';
  useEffect(() => {
    if (noRealtimeDuration && duration === 'realtime') setDuration('1d');
  }, [noRealtimeDuration, duration]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const symbols = symbolInput.trim().toUpperCase();
    if (!symbols) return;
    setLookupLoading(true);
    setLookupError(null);
    try {
      setLookupResults(await getStockLookup(symbols));
    } catch (err) {
      setLookupError(extractErrorMessage(err, '종목 조회에 실패했습니다.'));
      setLookupResults([]);
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setRankingsLoading(true);
    setRankingsError(null);
    getRankings({ type: rankingType, marketCountry, duration, count: 50 })
      .then(setRankings)
      .catch(err => {
        if (axios.isCancel(err)) return;
        setRankingsError(extractErrorMessage(err, '랭킹을 불러오지 못했습니다.'));
        setRankings([]);
      })
      .finally(() => setRankingsLoading(false));
    return () => controller.abort();
  }, [marketCountry, rankingType, duration]);

  const selectStock = (stock: SelectedStock) => setSelected(stock);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
          <Search size={18} className="text-blue-600 dark:text-blue-400" /> 심볼로 종목 조회
        </h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          토스 API는 종목명 자유 검색을 지원하지 않아, 정확한 심볼(예: AAPL, 005930)로만 조회할 수 있어요. 모르면 아래 랭킹에서 찾아보세요.
        </p>
        <form onSubmit={handleLookup} className="flex gap-2 mb-4">
          <input
            value={symbolInput}
            onChange={e => setSymbolInput(e.target.value)}
            placeholder="AAPL, 005930"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={lookupLoading}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {lookupLoading ? '조회 중...' : '조회'}
          </button>
        </form>

        {lookupError && (
          <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{lookupError}</div>
        )}

        {lookupResults.length > 0 && (
          <div className="space-y-2">
            {lookupResults.map(stock => (
              <div
                key={stock.symbol}
                className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-xl"
              >
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {stock.name} <span className="text-gray-400 dark:text-gray-500">({stock.symbol})</span>
                  </p>
                  <p className="text-xs text-gray-400 dark:text-gray-500">
                    {stock.market} · {stock.status} · {formatPrice(stock.lastPrice, stock.currency)}
                  </p>
                </div>
                <button
                  onClick={() => selectStock({ symbol: stock.symbol, name: stock.name, currency: stock.currency, lastPrice: stock.lastPrice })}
                  className="px-3 py-1.5 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-sm font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                >
                  매수하기
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
          <TrendingUp size={18} className="text-emerald-500" /> 종목 랭킹
        </h3>
        <div className="flex flex-wrap gap-2 mb-4">
          <select value={marketCountry} onChange={e => setMarketCountry(e.target.value as 'KR' | 'US')} className={`${inputClass} w-auto`}>
            <option value="KR">국내</option>
            <option value="US">미국</option>
          </select>
          <select value={rankingType} onChange={e => setRankingType(e.target.value as RankingType)} className={`${inputClass} w-auto`}>
            {Object.entries(RANKING_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <select value={duration} onChange={e => setDuration(e.target.value as RankingDuration)} className={`${inputClass} w-auto`}>
            {Object.entries(DURATION_LABELS)
              .filter(([value]) => !noRealtimeDuration || value !== 'realtime')
              .map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
          </select>
        </div>

        {rankingsError && (
          <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{rankingsError}</div>
        )}

        {rankingsLoading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}

        {!rankingsLoading && rankings.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">종목</th>
                  <th className="px-3 py-2">현재가</th>
                  <th className="px-3 py-2">등락률</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {rankings.map(r => (
                  <tr key={r.symbol} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-3 py-3 text-gray-400 dark:text-gray-500">{r.rank}</td>
                    <td className="px-3 py-3 text-gray-900 dark:text-gray-100 font-medium">
                      {r.name} <span className="text-gray-400 dark:text-gray-500">({r.symbol})</span>
                    </td>
                    <td className="px-3 py-3">{formatPrice(r.price.lastPrice, r.currency)}</td>
                    <td className={`px-3 py-3 font-medium ${Number(r.price.changeRate) >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {(Number(r.price.changeRate) * 100).toFixed(2)}%
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button
                        onClick={() => selectStock({ symbol: r.symbol, name: r.name, currency: r.currency, lastPrice: r.price.lastPrice })}
                        className="px-3 py-1 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                      >
                        매수하기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!rankingsLoading && rankings.length > 0 && (
          <div className="md:hidden space-y-2">
            {rankings.map(r => (
              <div key={r.symbol} className="flex items-center justify-between gap-2 rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0 w-4">{r.rank}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {r.name} <span className="text-gray-400 dark:text-gray-500">({r.symbol})</span>
                    </div>
                    <div className="text-xs mt-0.5">
                      <span className="text-gray-500 dark:text-gray-400">{formatPrice(r.price.lastPrice, r.currency)}</span>
                      <span className={`ml-1.5 font-medium ${Number(r.price.changeRate) >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                        {(Number(r.price.changeRate) * 100).toFixed(2)}%
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => selectStock({ symbol: r.symbol, name: r.name, currency: r.currency, lastPrice: r.price.lastPrice })}
                  className="shrink-0 px-3 py-1.5 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                >
                  매수하기
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBroker('TOSS')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${broker === 'TOSS' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  토스
                </button>
                <button
                  type="button"
                  onClick={() => setBroker('MERITZ')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${broker === 'MERITZ' ? 'bg-rose-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  메리츠
                </button>
              </div>
              <button onClick={() => setSelected(null)} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300">
                <X size={20} />
              </button>
            </div>
            {broker === 'TOSS' ? (
              <StockTradePanel
                key={selected.symbol}
                symbol={selected.symbol}
                name={selected.name}
                currency={selected.currency}
                lastPrice={selected.lastPrice != null ? Number(selected.lastPrice) : undefined}
                allowSell={false}
              />
            ) : (
              <MeritzTradePanel
                key={selected.symbol}
                symbol={selected.symbol}
                name={selected.name}
                currency={selected.currency}
                lastPrice={selected.lastPrice != null ? Number(selected.lastPrice) : undefined}
                allowSell={false}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TradePage;
