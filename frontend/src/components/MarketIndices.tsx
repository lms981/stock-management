import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { LineChart, Pencil } from 'lucide-react';
import {
  getAssets,
  getMarketProxySettings,
  getQuote,
  updateMarketProxySettings,
  type AssetSummary,
  type MarketProxySettings,
  type QuoteResponse,
} from '../api';
import SymbolAutocompleteInput from './SymbolAutocompleteInput';
import { getPollingIntervalMs } from '../pollingInterval';

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
};

type ProxyKey = 'nasdaqSymbol' | 'sp500Symbol';

const PANEL_LABELS: Record<ProxyKey, string> = {
  nasdaqSymbol: '나스닥 100 대용',
  sp500Symbol: 'S&P 500 대용',
};

const IndexPanel: React.FC<{
  panelKey: ProxyKey;
  symbol: string;
  assets: AssetSummary[];
  onSave: (key: ProxyKey, symbol: string) => Promise<void>;
}> = ({ panelKey, symbol, assets, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(symbol);
  const [saving, setSaving] = useState(false);

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchQuote = (silent = false) => {
      if (!silent) setLoading(true);
      if (!silent) setUnavailable(false);
      getQuote(symbol)
        .then(q => {
          if (!cancelled) setQuote(q);
        })
        .catch(() => {
          if (!cancelled && !silent) setUnavailable(true);
        })
        .finally(() => {
          if (!cancelled && !silent) setLoading(false);
        });
    };

    fetchQuote();
    const ms = getPollingIntervalMs();
    const interval = ms > 0 ? setInterval(() => fetchQuote(true), ms) : null;
    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
  }, [symbol]);

  const handleSave = async () => {
    if (!value.trim()) return;
    setSaving(true);
    try {
      await onSave(panelKey, value.trim().toUpperCase());
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">{PANEL_LABELS[panelKey]}</h4>
        {!editing && (
          <button
            onClick={() => {
              setValue(symbol);
              setEditing(true);
            }}
            className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
            title="대용 종목 변경"
          >
            <Pencil size={12} />
          </button>
        )}
      </div>

      {editing ? (
        <div className="flex gap-1">
          <SymbolAutocompleteInput value={value} onChange={setValue} assets={assets} placeholder="예: QQQM" className={inputClass} />
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {saving ? '저장 중...' : '저장'}
          </button>
          <button
            onClick={() => setEditing(false)}
            className="px-3 py-1 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition whitespace-nowrap"
          >
            취소
          </button>
        </div>
      ) : loading ? (
        <p className="text-xs text-gray-400 dark:text-gray-500">불러오는 중...</p>
      ) : unavailable || !quote ? (
        <p className="text-xs text-gray-400 dark:text-gray-500">{symbol}의 시세를 가져올 수 없어요. 연필 아이콘을 눌러 종목을 바꿔주세요.</p>
      ) : (
        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-semibold text-gray-900 dark:text-gray-100">{symbol}</span>
            <span
              className={`text-lg font-semibold ${
                quote.changeRatePct == null
                  ? 'text-gray-400 dark:text-gray-500'
                  : quote.changeRatePct >= 0
                    ? 'text-red-500 dark:text-red-400'
                    : 'text-blue-500 dark:text-blue-400'
              }`}
            >
              {quote.changeRatePct == null ? '-' : `${quote.changeRatePct >= 0 ? '+' : ''}${quote.changeRatePct.toFixed(2)}%`}
            </span>
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {quote.currency} {quote.lastPrice.toLocaleString()} 기준 (전일 종가 대비)
          </p>
        </div>
      )}
    </div>
  );
};

const MarketIndices: React.FC = () => {
  const [assets, setAssets] = useState<AssetSummary[]>([]);
  const [proxy, setProxy] = useState<MarketProxySettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([getAssets(), getMarketProxySettings()])
      .then(([a, p]) => {
        setAssets(a);
        setProxy(p);
      })
      .catch(() => setError('데이터를 불러오지 못했습니다.'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (key: ProxyKey, symbol: string) => {
    setError(null);
    try {
      const updated = await updateMarketProxySettings({ [key]: symbol });
      setProxy(updated);
    } catch (err) {
      setError(extractErrorMessage(err, '저장에 실패했습니다.'));
    }
  };

  return (
    <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
        <LineChart size={18} className="text-blue-600 dark:text-blue-400" /> 시장 지수
      </h3>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        대표 ETF의 실시간 등락률로 나스닥/S&P500 흐름을 가늠해요. 보유 여부와 무관하게 아무 종목이나 지정할 수 있어요.
      </p>
      {loading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-3">{error}</p>}
      {!loading && proxy && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <IndexPanel panelKey="nasdaqSymbol" symbol={proxy.nasdaqSymbol} assets={assets} onSave={handleSave} />
          <IndexPanel panelKey="sp500Symbol" symbol={proxy.sp500Symbol} assets={assets} onSave={handleSave} />
        </div>
      )}
    </div>
  );
};

export default MarketIndices;
