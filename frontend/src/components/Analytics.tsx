import React, { useEffect, useMemo, useState } from 'react';
import { PieChart, Layers, Tags, Coins, TrendingUp } from 'lucide-react';
import {
  getAssets,
  getDividendHistory,
  getUsdKrwRate,
  getPortfolioSnapshots,
  type AssetSummary,
  type DividendHistoryEntry,
  type PortfolioSnapshotEntry,
} from '../api';
import PortfolioChart, { type HoldingWeight } from './PortfolioChart';
import PortfolioHistoryChart from './PortfolioHistoryChart';
import AiPortfolioAnalysis from './AiPortfolioAnalysis';

const HISTORY_RANGE_OPTIONS: { label: string; days: number }[] = [
  { label: '1개월', days: 30 },
  { label: '3개월', days: 90 },
  { label: '6개월', days: 180 },
  { label: '1년', days: 365 },
];

const ASSET_TYPE_LABELS: Record<string, string> = {
  STOCK: '개별주',
  ETF: 'ETF',
  UNKNOWN: '미분류',
};

const groupByAmount = (assets: AssetSummary[], keyFn: (a: AssetSummary) => string): HoldingWeight[] => {
  const map = new Map<string, number>();
  for (const a of assets) {
    if (a.quantity <= 0) continue;
    const key = keyFn(a);
    map.set(key, (map.get(key) ?? 0) + a.evaluationAmountKrw);
  }
  return Array.from(map.entries()).map(([key, amount]) => ({ key, label: key, amount }));
};

// strategyTags는 종목 하나가 여러 태그를 가질 수 있어서, 태그별 합계는 서로 겹칠 수 있음(비중 합이 100%를 넘을 수 있음)
const groupByTags = (assets: AssetSummary[]): HoldingWeight[] => {
  const map = new Map<string, number>();
  for (const a of assets) {
    if (a.quantity <= 0) continue;
    const tags = a.strategyTags.length > 0 ? a.strategyTags : ['태그 없음'];
    for (const tag of tags) {
      map.set(tag, (map.get(tag) ?? 0) + a.evaluationAmountKrw);
    }
  }
  return Array.from(map.entries()).map(([key, amount]) => ({ key, label: key, amount }));
};

// 월별 배당 추이는 금액 순이 아니라 시간 순으로 봐야 의미가 있어서 PortfolioChart(비중순 정렬) 대신 별도 렌더링
const MonthlyBars: React.FC<{ data: { key: string; label: string; amount: number }[] }> = ({ data }) => {
  if (data.length === 0) {
    return <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">배당 기록이 없습니다.</div>;
  }
  const maxAmount = Math.max(...data.map(d => d.amount), 1);
  return (
    <div className="space-y-2">
      {data.map(d => (
        <div key={d.key} className="flex items-center gap-3">
          <div className="w-16 shrink-0 text-xs text-gray-500 dark:text-gray-400">{d.label}</div>
          <div className="flex-1 h-[10px] rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 dark:bg-emerald-400 transition-[width] duration-300"
              style={{ width: `${(d.amount / maxAmount) * 100}%` }}
            />
          </div>
          <div className="w-28 shrink-0 text-right text-xs font-medium text-gray-900 dark:text-gray-100 tabular-nums">
            ₩{Math.trunc(d.amount).toLocaleString()}
          </div>
        </div>
      ))}
    </div>
  );
};

const Section: React.FC<{ icon: React.ReactNode; title: string; caption?: string; children: React.ReactNode }> = ({
  icon,
  title,
  caption,
  children,
}) => (
  <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
    <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
      {icon} {title}
    </h3>
    {caption && <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">{caption}</p>}
    {!caption && <div className="mb-4" />}
    {children}
  </div>
);

const Analytics: React.FC = () => {
  const [assets, setAssets] = useState<AssetSummary[]>([]);
  const [dividends, setDividends] = useState<DividendHistoryEntry[]>([]);
  const [usdKrwRate, setUsdKrwRate] = useState(0);
  const [snapshots, setSnapshots] = useState<PortfolioSnapshotEntry[]>([]);
  const [historyDays, setHistoryDays] = useState(90);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([getAssets(), getDividendHistory(), getUsdKrwRate()])
      .then(([a, d, r]) => {
        setAssets(a);
        setDividends(d);
        setUsdKrwRate(r.rate);
      })
      .catch(() => setError('데이터를 불러오지 못했습니다.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    getPortfolioSnapshots(historyDays)
      .then(setSnapshots)
      .catch(() => setSnapshots([]));
  }, [historyDays]);

  const byAssetType = useMemo(() => groupByAmount(assets, a => ASSET_TYPE_LABELS[a.assetType] ?? a.assetType), [assets]);
  const byCurrency = useMemo(() => groupByAmount(assets, a => a.currency), [assets]);
  const bySector = useMemo(() => groupByAmount(assets, a => a.sector ?? '미분류'), [assets]);
  const byStrategy = useMemo(() => groupByTags(assets), [assets]);

  const byMonth = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dividends) {
      const month = d.paid_at.slice(0, 7);
      const krwAmount = d.currency === 'USD' ? d.amount * usdKrwRate : d.amount;
      map.set(month, (map.get(month) ?? 0) + krwAmount);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, amount]) => ({ key, label: key, amount }));
  }, [dividends, usdKrwRate]);

  return (
    <div className="space-y-6">
      {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}
      {error && (
        <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>
      )}

      {!loading && !error && (
        <>
          <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
            <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">총자산 추이</h3>
              <div className="flex items-center gap-1">
                {HISTORY_RANGE_OPTIONS.map(opt => (
                  <button
                    key={opt.days}
                    type="button"
                    onClick={() => setHistoryDays(opt.days)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                      historyDays === opt.days
                        ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900'
                        : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <PortfolioHistoryChart data={snapshots} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Section icon={<PieChart size={18} className="text-blue-600 dark:text-blue-400" />} title="자산군별 비중">
              <PortfolioChart data={byAssetType} currency="KRW" />
            </Section>
            <Section icon={<Coins size={18} className="text-amber-500" />} title="통화별 비중">
              <PortfolioChart data={byCurrency} currency="KRW" />
            </Section>
          </div>

          <Section icon={<Layers size={18} className="text-indigo-500" />} title="섹터별 비중">
            <PortfolioChart data={bySector} currency="KRW" maxRows={10} />
          </Section>

          <Section
            icon={<Tags size={18} className="text-pink-500" />}
            title="전략 태그별 비중"
            caption="종목 하나가 여러 태그를 가질 수 있어서 비중 합이 100%를 넘을 수 있어요."
          >
            <PortfolioChart data={byStrategy} currency="KRW" maxRows={10} />
          </Section>

          <Section icon={<TrendingUp size={18} className="text-emerald-500" />} title="월별 배당 수령액 (KRW 환산)">
            <MonthlyBars data={byMonth} />
          </Section>

          <AiPortfolioAnalysis />
        </>
      )}
    </div>
  );
};

export default Analytics;
