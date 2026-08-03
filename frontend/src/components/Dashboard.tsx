import React, { useEffect, useMemo, useState } from 'react';
import { Wallet, TrendingUp, TrendingDown, PieChart, Banknote, ArrowLeftRight, Pencil } from 'lucide-react';
import {
  getAssets,
  getExchangeBalance,
  getExchangeHistory,
  getUsdKrwRate,
  setManualExchangeRate,
  clearManualExchangeRate,
  getDailyProfitLoss,
  getPortfolioSnapshots,
  type AssetSummary,
  type UserBalance,
  type ExchangeRateInfo,
  type ExchangeHistoryEntry,
  type DailyProfitLoss,
} from '../api';
import PortfolioChart from './PortfolioChart';
import MiniDonutChart from './MiniDonutChart';
import MarketIndices from './MarketIndices';
import { getPollingIntervalMs } from '../pollingInterval';

const formatKRW = (value: number) => `${value < 0 ? '-' : ''}₩${Math.trunc(Math.abs(value)).toLocaleString()}`;
const formatUSD = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const RateDisplay: React.FC<{
  rate: ExchangeRateInfo;
  onSave: (rate: number) => Promise<void>;
  onClear: () => Promise<void>;
}> = ({ rate, onSave, onClear }) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(rate.rate));
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const num = Number(value);
    if (!num || num <= 0) return;
    setSaving(true);
    try {
      await onSave(num);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="flex items-center gap-1">
        <input
          type="number"
          step="any"
          value={value}
          onChange={e => setValue(e.target.value)}
          className="w-24 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg px-2 py-1 text-xs"
        />
        <button
          onClick={handleSave}
          disabled={saving}
          className="px-2 py-1 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 transition disabled:opacity-50"
        >
          저장
        </button>
        <button
          onClick={() => setEditing(false)}
          className="px-2 py-1 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
        >
          취소
        </button>
      </div>
    );
  }

  return (
    <span className="flex items-center gap-1 sm:gap-1.5 text-xs text-gray-400 dark:text-gray-500 shrink-0 whitespace-nowrap">
      <span className="hidden sm:inline">1 USD = </span>
      ₩{rate.rate.toLocaleString(undefined, { maximumFractionDigits: 2 })}
      <span className="hidden sm:inline"> 기준으로 환산</span>
      {rate.isManualOverride && (
        <span
          className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400"
          title="오늘 하루만 적용돼요. 내일 실시간 환율을 받아오면 자동으로 원래대로 돌아가요."
        >
          <span className="sm:hidden">수동</span>
          <span className="hidden sm:inline">수동 설정</span>
        </span>
      )}
      <button
        onClick={() => {
          setValue(String(rate.rate));
          setEditing(true);
        }}
        className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
        title="환율 수동 설정"
      >
        <Pencil size={11} />
      </button>
      {rate.isManualOverride && (
        <button onClick={() => onClear()} className="text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 transition-colors underline">
          초기화
        </button>
      )}
    </span>
  );
};

const StatTile: React.FC<{
  label: string;
  value: string;
  icon: React.ReactNode;
  tone?: 'default' | 'up' | 'down';
  muted?: boolean;
  badge?: React.ReactNode;
}> = ({ label, value, icon, tone = 'default', muted = false, badge }) => {
  const toneClass =
    tone === 'up' ? 'text-red-500 dark:text-red-400' : tone === 'down' ? 'text-blue-500 dark:text-blue-400' : 'text-gray-900 dark:text-gray-100';

  return (
    <div className={`bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm flex items-start justify-between ${muted ? 'opacity-60' : ''}`}>
      <div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-2">{label}</p>
        <p className={`text-2xl font-semibold tracking-tight ${muted ? 'text-gray-400 dark:text-gray-500' : toneClass}`}>{value}</p>
        {badge && <div className="mt-1">{badge}</div>}
      </div>
      <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
        {icon}
      </div>
    </div>
  );
};

const Dashboard: React.FC = () => {
  const [assets, setAssets] = useState<AssetSummary[]>([]);
  const [balance, setBalance] = useState<UserBalance | null>(null);
  const [rate, setRate] = useState<ExchangeRateInfo | null>(null);
  const [history, setHistory] = useState<ExchangeHistoryEntry[]>([]);
  const [dailyProfitLoss, setDailyProfitLoss] = useState<DailyProfitLoss | null>(null);
  const [monthAgoValueKrw, setMonthAgoValueKrw] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = (silent = false) => {
    if (!silent) setLoading(true);
    if (!silent) setError(null);
    Promise.all([getAssets(), getExchangeBalance(), getUsdKrwRate(), getExchangeHistory()])
      .then(([a, b, r, h]) => {
        setAssets(a);
        setBalance(b);
        setRate(r);
        setHistory(h);
      })
      .catch(() => {
        if (!silent) setError('자산 데이터를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });

    // 토스 계좌가 연동되어 있지 않으면 실패할 수 있으므로 별도로 조용히 처리 (대시보드 전체를 막지 않음)
    getDailyProfitLoss()
      .then(setDailyProfitLoss)
      .catch(() => setDailyProfitLoss(null));
  };

  useEffect(() => {
    fetchAll();
    // Settings에서 설정한 주기로 조용히 새로고침 (0이면 자동 새로고침 끄기)
    const ms = getPollingIntervalMs();
    if (ms <= 0) return;
    const interval = setInterval(() => fetchAll(true), ms);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    // 스냅샷은 하루 1회만 쌓여서, 31일치를 요청하면 [0]번째가 대략 한 달 전 값
    getPortfolioSnapshots(31)
      .then(rows => setMonthAgoValueKrw(rows.length > 0 ? rows[0].totalValueKrw : null))
      .catch(() => setMonthAgoValueKrw(null));
  }, []);

  const handleSaveRate = async (value: number) => {
    const updated = await setManualExchangeRate(value);
    setRate(updated);
  };

  const handleClearRate = async () => {
    const updated = await clearManualExchangeRate();
    setRate(updated);
  };

  const summary = useMemo(() => {
    const stocksEvaluation = assets.reduce((sum, a) => sum + a.evaluationAmountKrw, 0);
    const usdKrwRate = rate?.rate ?? 0;
    const cashKrw = balance ? balance.krw_balance + balance.usd_balance * usdKrwRate : 0;
    const totalAssets = stocksEvaluation + cashKrw;

    // "환전한 만큼만 투자로 본다": 원화→달러 환전 시점의 평균 환율을 매입원가로 삼아
    // 종목 손익(달러)과 환차익(원화)을 분리 계산한다. 반대방향(달러→원화) 환전은 원금에서 차감.
    let krwToUsdSpent = 0;
    let usdAcquired = 0;
    let usdSpentBack = 0;
    let krwReceivedBack = 0;
    for (const h of history) {
      if (h.from_currency === 'KRW' && h.to_currency === 'USD') {
        krwToUsdSpent += h.from_amount;
        usdAcquired += h.to_amount;
      } else if (h.from_currency === 'USD' && h.to_currency === 'KRW') {
        usdSpentBack += h.from_amount;
        krwReceivedBack += h.to_amount;
      }
    }
    const netUsdPrincipal = usdAcquired - usdSpentBack;
    const netKrwPrincipal = krwToUsdSpent - krwReceivedBack;
    const avgAcquisitionRate = netUsdPrincipal > 0 ? netKrwPrincipal / netUsdPrincipal : 0;
    const hasExchangeBasis = netUsdPrincipal > 0 && netKrwPrincipal > 0;

    const usdEvaluation = assets.filter(a => a.currency === 'USD').reduce((sum, a) => sum + a.totalEvaluationAmount, 0);
    const currentUsdTotal = usdEvaluation + (balance?.usd_balance ?? 0);

    const stockProfitUsd = hasExchangeBasis ? currentUsdTotal - netUsdPrincipal : 0;
    const profitRateUsd = hasExchangeBasis ? (stockProfitUsd / netUsdPrincipal) * 100 : 0;

    const fxGainKrw = hasExchangeBasis ? netUsdPrincipal * (usdKrwRate - avgAcquisitionRate) : 0;
    const stockGainKrw = hasExchangeBasis ? stockProfitUsd * usdKrwRate : 0;
    const totalProfitKrw = fxGainKrw + stockGainKrw;
    const totalProfitRateKrw = hasExchangeBasis ? (totalProfitKrw / netKrwPrincipal) * 100 : 0;

    return {
      cashKrw,
      totalAssets,
      hasExchangeBasis,
      avgAcquisitionRate,
      stockProfitUsd,
      profitRateUsd,
      fxGainKrw,
      totalProfitKrw,
      totalProfitRateKrw,
    };
  }, [assets, balance, rate, history]);

  // 오늘 하루 주식 평가손익(환율 변동 제외, 순수 주가 등락분) - 현재 환율로 원화 환산
  const dailyStockProfitKrw = dailyProfitLoss
    ? dailyProfitLoss.amountKrw + dailyProfitLoss.amountUsd * (rate?.rate ?? 0)
    : null;

  // 약 1개월 전 스냅샷 대비 총자산 변화 (스냅샷이 하루 1건씩만 쌓이므로 아직 데이터가 없으면 배지를 안 보여줌)
  const monthChangeKrw = monthAgoValueKrw != null ? summary.totalAssets - monthAgoValueKrw : null;
  const monthChangeRate =
    monthChangeKrw != null && monthAgoValueKrw ? (monthChangeKrw / monthAgoValueKrw) * 100 : null;

  const chartData = useMemo(
    () =>
      assets.map(a => ({
        key: `${a.id}`,
        label: `${a.name} (${a.symbol})`,
        amount: a.evaluationAmountKrw,
      })),
    [assets]
  );

  // My Stocks에서 지정한 그룹 기준으로 비중을 합산 (미분류는 하나로 묶음)
  const groupChartData = useMemo(() => {
    const byGroup = new Map<string, { label: string; amount: number }>();
    for (const a of assets) {
      const key = a.groupId != null ? `group-${a.groupId}` : 'ungrouped';
      const label = a.groupName ?? '미분류';
      const entry = byGroup.get(key) ?? { label, amount: 0 };
      entry.amount += a.evaluationAmountKrw;
      byGroup.set(key, entry);
    }
    return Array.from(byGroup.entries()).map(([key, v]) => ({ key, label: v.label, amount: v.amount }));
  }, [assets]);

  return (
    <div className="space-y-6">
      {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}
      {error && <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>}

      {!loading && !error && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <StatTile
              label="총 자산 (주식 + 현금)"
              value={formatKRW(summary.totalAssets)}
              icon={<Wallet size={18} />}
              badge={
                monthChangeKrw != null && monthChangeRate != null ? (
                  <span className={`text-xs font-medium ${monthChangeKrw >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                    {monthChangeKrw >= 0 ? '+' : ''}
                    {formatKRW(monthChangeKrw)} ({monthChangeRate >= 0 ? '+' : ''}
                    {monthChangeRate.toFixed(1)}%) · 1개월 전 대비
                  </span>
                ) : undefined
              }
            />
            <StatTile label="보유 현금 (KRW)" value={formatKRW(balance?.krw_balance ?? 0)} icon={<Banknote size={18} />} />
            <StatTile label="보유 현금 (USD)" value={formatUSD(balance?.usd_balance ?? 0)} icon={<Banknote size={18} />} />
          </div>

          <div>
            <div className="flex items-baseline gap-2 mb-3">
              <h3 className="text-sm font-semibold text-gray-500 dark:text-gray-400">투자 성과</h3>
              <span className="text-xs text-gray-400 dark:text-gray-500">
                {summary.hasExchangeBasis
                  ? `환전 평균환율 ₩${summary.avgAcquisitionRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} 기준`
                  : '원화→달러 환전 기록이 없습니다 (Exchange 탭에서 기록해주세요)'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-4">
              <StatTile
                label="평가손익 (KRW)"
                value={formatKRW(summary.totalProfitKrw)}
                icon={summary.totalProfitKrw >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                tone={summary.totalProfitKrw >= 0 ? 'up' : 'down'}
                muted={!summary.hasExchangeBasis}
              />
              <StatTile
                label="수익률 (KRW)"
                value={`${summary.totalProfitRateKrw >= 0 ? '+' : ''}${summary.totalProfitRateKrw.toFixed(2)}%`}
                icon={summary.totalProfitRateKrw >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                tone={summary.totalProfitRateKrw >= 0 ? 'up' : 'down'}
                muted={!summary.hasExchangeBasis}
              />
              <StatTile
                label="평가손익 (USD)"
                value={formatUSD(summary.stockProfitUsd)}
                icon={summary.stockProfitUsd >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                tone={summary.stockProfitUsd >= 0 ? 'up' : 'down'}
                muted={!summary.hasExchangeBasis}
              />
              <StatTile
                label="수익률 (USD)"
                value={`${summary.profitRateUsd >= 0 ? '+' : ''}${summary.profitRateUsd.toFixed(2)}%`}
                icon={summary.profitRateUsd >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                tone={summary.profitRateUsd >= 0 ? 'up' : 'down'}
                muted={!summary.hasExchangeBasis}
              />
              <StatTile
                label="환차익"
                value={formatKRW(summary.fxGainKrw)}
                icon={<ArrowLeftRight size={18} />}
                tone={summary.fxGainKrw >= 0 ? 'up' : 'down'}
                muted={!summary.hasExchangeBasis}
              />
              <StatTile
                label={`오늘 수익 (주식만${dailyProfitLoss ? `, ${dailyProfitLoss.rate >= 0 ? '+' : ''}${(dailyProfitLoss.rate * 100).toFixed(2)}%` : ''})`}
                value={dailyStockProfitKrw != null ? formatKRW(dailyStockProfitKrw) : '-'}
                icon={(dailyStockProfitKrw ?? 0) >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                tone={(dailyStockProfitKrw ?? 0) >= 0 ? 'up' : 'down'}
                muted={dailyStockProfitKrw == null}
              />
            </div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-6">
              <div className="flex items-center gap-2 min-w-0">
                <PieChart size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 truncate">포트폴리오 구성</h3>
              </div>
              {rate && <RateDisplay rate={rate} onSave={handleSaveRate} onClear={handleClearRate} />}
            </div>
            <PortfolioChart data={chartData} currency="KRW" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-6">상위 비중</h3>
              <MiniDonutChart data={chartData} currency="KRW" maxSlices={5} />
            </div>

            <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-6">그룹별 비중</h3>
              <MiniDonutChart data={groupChartData} currency="KRW" />
            </div>
          </div>

          <MarketIndices />
        </>
      )}
    </div>
  );
};

export default Dashboard;
