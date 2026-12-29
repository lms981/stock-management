import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  getRebalanceTargets,
  updateRebalanceTargets,
  getRebalanceSettings,
  updateRebalanceSettings,
  runRebalanceNow,
  getRebalanceRuns,
  deleteRebalanceRun,
  getAssets,
  getExchangeBalance,
  type RebalanceTarget,
  type RebalanceSettings,
  type RebalanceMode,
  type RebalanceScope,
  type RebalanceRunEntry,
  type AssetSummary,
  type UserBalance,
  type RebalanceBroker,
} from '../api';
import SymbolAutocompleteInput from './SymbolAutocompleteInput';
import Pagination from './Pagination';

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
};

const formatEstimatedTrade = (t: RebalanceTarget) => {
  if (t.action === 'NONE' || t.tradeValueKrw <= 0) return '-';
  const actionLabel = t.action === 'BUY' ? '매수' : '매도';
  let qtyLabel = '';
  if (t.estimatedQuantity != null) {
    qtyLabel =
      t.currency === 'USD'
        ? `${t.estimatedQuantity.toFixed(4).replace(/\.?0+$/, '')}주 · `
        : `${Math.trunc(t.estimatedQuantity).toLocaleString()}주 · `;
  }
  const usdLabel = t.tradeValueUsd != null ? `$${t.tradeValueUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })} · ` : '';
  return `${actionLabel} ${qtyLabel}${usdLabel}₩${Math.trunc(t.tradeValueKrw).toLocaleString()}`;
};

const formatEstimatedFee = (t: RebalanceTarget) => {
  if (t.estimatedFeeKrw == null) return '-';
  return t.estimatedFeeKrw <= 0 ? '무료' : `약 ₩${Math.trunc(t.estimatedFeeKrw).toLocaleString()}`;
};

const MODE_LABELS: Record<RebalanceMode, string> = { OFF: '끄기', NOTIFY_ONLY: '알림만', AUTO: '자동실행' };
const STATUS_LABELS: Record<string, string> = {
  NO_ACTION: '변경 없음',
  NOTIFIED: '알림 발송',
  EXECUTED: '실행 완료',
  PARTIAL_ERROR: '일부 실패',
  ERROR: '실패',
};
const STATUS_STYLES: Record<string, string> = {
  NO_ACTION: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
  NOTIFIED: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  EXECUTED: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
  PARTIAL_ERROR: 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400',
  ERROR: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400',
};

type TargetRow = { symbol: string; targetWeightPct: string; broker: RebalanceBroker };

const RebalanceManager: React.FC = () => {
  // 설정
  const [settings, setSettings] = useState<RebalanceSettings | null>(null);
  const [mode, setMode] = useState<RebalanceMode>('OFF');
  const [scope, setScope] = useState<RebalanceScope>('TOSS_ONLY');
  const [driftThresholdPct, setDriftThresholdPct] = useState('3');
  const [tradeCapKrw, setTradeCapKrw] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [intervalMonths, setIntervalMonths] = useState('1');
  const [splitFeeFree, setSplitFeeFree] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);

  // 목표 비중
  const [targets, setTargets] = useState<RebalanceTarget[]>([]);
  const [targetRows, setTargetRows] = useState<TargetRow[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsSaving, setTargetsSaving] = useState(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);

  // 종목코드 자동완성용 - 새 API 호출 없이 보유 종목(My Stocks) 목록만 SymbolAutocompleteInput에 전달
  const [heldAssets, setHeldAssets] = useState<AssetSummary[]>([]);

  // 매수 예상 금액이 실제 매수가능금액을 넘는지 가늠할 수 있게 토스 잔액을 같이 보여준다
  const [balance, setBalance] = useState<UserBalance | null>(null);

  // 지금 확인하기
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<RebalanceRunEntry | null>(null);

  // 실행 이력
  const [runs, setRuns] = useState<RebalanceRunEntry[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [runsPage, setRunsPage] = useState(1);
  const [runsPageSize, setRunsPageSize] = useState(10);

  const fetchSettings = () => {
    getRebalanceSettings().then(res => {
      setSettings(res);
      setMode(res.mode);
      setScope(res.scope);
      setDriftThresholdPct(String(res.driftThresholdPct));
      setTradeCapKrw(res.tradeCapKrw != null ? String(res.tradeCapKrw) : '');
      setScheduleTime(res.scheduleTime ?? '');
      setIntervalMonths(String(res.intervalMonths));
      setSplitFeeFree(res.splitFeeFree);
    });
  };

  const fetchTargets = () => {
    setTargetsLoading(true);
    setTargetsError(null);
    return getRebalanceTargets()
      .then(res => {
        setTargets(res);
        setTargetRows(res.map(t => ({ symbol: t.symbol, targetWeightPct: String(t.targetWeightPct), broker: t.broker })));
      })
      .catch(err => setTargetsError(extractErrorMessage(err, '목표 비중을 불러오지 못했습니다.')))
      .finally(() => setTargetsLoading(false));
  };

  const fetchRuns = () => {
    setRunsLoading(true);
    getRebalanceRuns(100)
      .then(setRuns)
      .catch(() => {})
      .finally(() => setRunsLoading(false));
  };

  const handleDeleteRun = async (id: number) => {
    try {
      await deleteRebalanceRun(id);
      setRuns(prev => prev.filter(r => r.id !== id));
    } catch {
      // 삭제 실패는 조용히 무시 (목록에 그대로 남으므로 재시도 가능)
    }
  };

  useEffect(() => {
    fetchSettings();
    fetchTargets();
    fetchRuns();
    getAssets().then(setHeldAssets).catch(() => {});
    getExchangeBalance().then(setBalance).catch(() => {});
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    setSettingsMessage(null);
    setSettingsSaving(true);
    try {
      const updated = await updateRebalanceSettings({
        mode,
        scope,
        driftThresholdPct: Number(driftThresholdPct),
        tradeCapKrw: tradeCapKrw ? Number(tradeCapKrw) : undefined,
        scheduleTime: scheduleTime || undefined,
        intervalMonths: Number(intervalMonths),
        splitFeeFree,
      });
      setSettings(updated);
      setSettingsMessage('저장했습니다.');
    } catch (err) {
      setSettingsError(extractErrorMessage(err, '설정 저장에 실패했습니다.'));
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleAddRow = () => setTargetRows(rows => [...rows, { symbol: '', targetWeightPct: '', broker: 'TOSS' }]);
  const hasCashRow = targetRows.some(r => r.symbol.trim().toUpperCase() === 'CASH');
  const handleAddCashRow = () =>
    setTargetRows(rows =>
      rows.some(r => r.symbol.trim().toUpperCase() === 'CASH') ? rows : [...rows, { symbol: 'CASH', targetWeightPct: '', broker: 'TOSS' }]
    );
  const handleRemoveRow = (idx: number) => setTargetRows(rows => rows.filter((_, i) => i !== idx));
  const handleRowChange = (idx: number, field: keyof TargetRow, value: string) =>
    setTargetRows(rows => rows.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));

  const handleSaveTargets = async () => {
    setTargetsError(null);
    const cleaned = targetRows
      .map(r => ({ symbol: r.symbol.trim().toUpperCase(), targetWeightPct: Number(r.targetWeightPct), broker: r.broker }))
      .filter(r => r.symbol.length > 0);

    for (const r of cleaned) {
      if (!Number.isFinite(r.targetWeightPct) || r.targetWeightPct < 0 || r.targetWeightPct > 100) {
        setTargetsError(`${r.symbol}의 목표 비중은 0~100 사이 숫자여야 합니다.`);
        return;
      }
    }
    const symbols = cleaned.map(r => r.symbol);
    if (new Set(symbols).size !== symbols.length) {
      setTargetsError('같은 종목을 중복해서 지정할 수 없습니다.');
      return;
    }

    setTargetsSaving(true);
    try {
      const res = await updateRebalanceTargets(cleaned);
      setTargets(res);
      setTargetRows(res.map(t => ({ symbol: t.symbol, targetWeightPct: String(t.targetWeightPct), broker: t.broker })));
    } catch (err) {
      setTargetsError(extractErrorMessage(err, '목표 비중 저장에 실패했습니다.'));
    } finally {
      setTargetsSaving(false);
    }
  };

  const handleRunNow = async () => {
    setRunning(true);
    setRunError(null);
    try {
      const run = await runRebalanceNow();
      setLastRun(run);
      setConfirming(false);
      fetchTargets();
      fetchRuns();
    } catch (err) {
      setRunError(extractErrorMessage(err, '리밸런싱 실행에 실패했습니다.'));
      setConfirming(false);
    } finally {
      setRunning(false);
    }
  };

  const actionableCount = targets.filter(t => t.action !== 'NONE').length;

  const targetWeightSum = targetRows.reduce((sum, row) => sum + (Number(row.targetWeightPct) || 0), 0);
  const currentWeightSum = targetRows.reduce((sum, row) => {
    const known = targets.find(t => t.symbol === row.symbol.trim().toUpperCase());
    return sum + (known ? known.currentWeightPct : 0);
  }, 0);

  const runsTotalPages = Math.max(1, Math.ceil(runs.length / runsPageSize));
  const runsPageClamped = Math.min(runsPage, runsTotalPages);
  const pagedRuns = runs.slice((runsPageClamped - 1) * runsPageSize, runsPageClamped * runsPageSize);

  return (
    <div className="space-y-6">
      {/* 설정 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">리밸런싱 설정</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          목표 비중에서 벗어난 종목을 Slack으로 알리거나(알림만), 실제 토스 계좌에서 자동으로 매수/매도합니다(자동실행).
        </p>
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">실행 모드</label>
            <div className="flex items-center gap-2">
              {(['OFF', 'NOTIFY_ONLY', 'AUTO'] as RebalanceMode[]).map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${mode === m ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  {MODE_LABELS[m]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">계산 범위</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setScope('TOSS_ONLY')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${scope === 'TOSS_ONLY' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                증권사 연동분만(토스+메리츠)
              </button>
              <button
                type="button"
                onClick={() => setScope('ALL_ASSETS')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${scope === 'ALL_ASSETS' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                전체 자산(수동 포함)
              </button>
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
              계산 범위와 무관하게 실제 매수/매도 주문은 항상 토스 보유 종목으로만 나갑니다.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">오차 임계치 (%p)</label>
              <input value={driftThresholdPct} onChange={e => setDriftThresholdPct(e.target.value)} placeholder="3" className={inputClass} />
            </div>
            {mode === 'AUTO' && (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">1회 거래금액 상한 (원)</label>
                <input value={tradeCapKrw} onChange={e => setTradeCapKrw(e.target.value)} placeholder="비워두면 무제한" className={inputClass} />
              </div>
            )}
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">예약 실행 시각 (KST)</label>
              <input type="time" value={scheduleTime} onChange={e => setScheduleTime(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">리밸런싱 주기</label>
              <select value={intervalMonths} onChange={e => setIntervalMonths(e.target.value)} className={inputClass}>
                <option value="1">매월</option>
                <option value="2">2개월마다</option>
                <option value="3">3개월마다(분기)</option>
                <option value="6">6개월마다(반기)</option>
                <option value="12">매년</option>
              </select>
            </div>
          </div>

          {mode === 'AUTO' && (
            <label className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <input type="checkbox" checked={splitFeeFree} onChange={e => setSplitFeeFree(e.target.checked)} />
              해외주식 매수/매도를 9.9달러 이하로 분할 (수수료 절감)
            </label>
          )}

          {settings && !settings.hasSlackWebhook && !settings.hasDiscordWebhook && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-400 text-xs">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>Slack 또는 Discord가 연동되어 있지 않으면 알림이 제한될 수 있어요. Settings 메뉴에서 웹훅을 연동해주세요.</span>
            </div>
          )}

          <button
            type="submit"
            disabled={settingsSaving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
          >
            {settingsSaving ? '저장 중...' : '설정 저장'}
          </button>
          {settingsError && <p className="text-xs text-red-600 dark:text-red-400">{settingsError}</p>}
          {settingsMessage && <p className="text-xs text-green-600 dark:text-green-400">{settingsMessage}</p>}
        </form>
      </div>

      {/* 목표 비중 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">종목별 목표 비중</h3>
          {balance && (
            <span className="text-xs text-gray-400 dark:text-gray-500">
              토스 잔액 · ₩{Math.trunc(balance.toss_krw_balance).toLocaleString()} · ${balance.toss_usd_balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          )}
        </div>

        {targetsLoading ? (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>
        ) : (
          <div className="space-y-2">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm text-gray-600 dark:text-gray-300">
                <thead className="text-xs text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="px-2 py-2 w-28">종목코드</th>
                    <th className="px-2 py-2 w-20">증권사</th>
                    <th className="px-2 py-2 w-20">목표 비중 (%)</th>
                    <th className="px-2 py-2">현재 비중</th>
                    <th className="px-2 py-2">드리프트</th>
                    <th className="px-2 py-2">예상 매매</th>
                    <th className="px-2 py-2">예상 수수료</th>
                    <th className="px-2 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {targetRows.map((row, idx) => {
                    const known = targets.find(t => t.symbol === row.symbol.trim().toUpperCase());
                    const isCash = row.symbol.trim().toUpperCase() === 'CASH';
                    return (
                      <tr key={idx} className="border-b border-gray-50 dark:border-gray-800/60">
                        <td className="px-2 py-2">
                          {isCash ? (
                            <span className="inline-block px-2 py-2 text-gray-700 dark:text-gray-300 font-medium">현금</span>
                          ) : (
                            <SymbolAutocompleteInput
                              value={row.symbol}
                              onChange={v => handleRowChange(idx, 'symbol', v)}
                              assets={heldAssets}
                              placeholder="AAPL"
                              className={inputClass}
                            />
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={row.broker}
                            onChange={e => handleRowChange(idx, 'broker', e.target.value)}
                            className={inputClass}
                          >
                            <option value="TOSS">토스</option>
                            <option value="MERITZ">메리츠</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            value={row.targetWeightPct}
                            onChange={e => handleRowChange(idx, 'targetWeightPct', e.target.value)}
                            placeholder="10"
                            className={inputClass}
                          />
                        </td>
                        <td className="px-2 py-2 text-gray-500 dark:text-gray-400">
                          {known ? `${known.currentWeightPct.toFixed(1)}%` : '-'}
                        </td>
                        <td className="px-2 py-2">
                          {known ? (
                            <div>
                              <span className={Math.abs(known.driftPct) >= 0.01 ? (known.driftPct > 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400') : ''}>
                                {known.driftPct > 0 ? '+' : ''}
                                {known.driftPct.toFixed(1)}%p
                              </span>
                              {known.note && (
                                <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">{known.note}</div>
                              )}
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          {known ? (
                            <span className={known.action === 'BUY' ? 'text-red-500 dark:text-red-400' : known.action === 'SELL' ? 'text-blue-500 dark:text-blue-400' : ''}>
                              {formatEstimatedTrade(known)}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap text-gray-500 dark:text-gray-400">
                          {known ? formatEstimatedFee(known) : '-'}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(idx)}
                            className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden space-y-2">
              {targetRows.map((row, idx) => {
                const known = targets.find(t => t.symbol === row.symbol.trim().toUpperCase());
                const isCash = row.symbol.trim().toUpperCase() === 'CASH';
                return (
                  <div key={idx} className="rounded-xl border border-gray-100 dark:border-gray-800 p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      {isCash ? (
                        <span className="flex-1 px-2 py-2 text-gray-700 dark:text-gray-300 font-medium">현금</span>
                      ) : (
                        <SymbolAutocompleteInput
                          value={row.symbol}
                          onChange={v => handleRowChange(idx, 'symbol', v)}
                          assets={heldAssets}
                          placeholder="AAPL"
                          className={`${inputClass} flex-1`}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(idx)}
                        className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[11px] text-gray-400 dark:text-gray-500 mb-1">증권사</label>
                        <select
                          value={row.broker}
                          onChange={e => handleRowChange(idx, 'broker', e.target.value)}
                          className={inputClass}
                        >
                          <option value="TOSS">토스</option>
                          <option value="MERITZ">메리츠</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-gray-400 dark:text-gray-500 mb-1">목표 비중 (%)</label>
                        <input
                          value={row.targetWeightPct}
                          onChange={e => handleRowChange(idx, 'targetWeightPct', e.target.value)}
                          placeholder="10"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-gray-400 dark:text-gray-500 mb-1">현재 비중</div>
                        <div className="text-sm text-gray-500 dark:text-gray-400 py-2">{known ? `${known.currentWeightPct.toFixed(1)}%` : '-'}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-gray-400 dark:text-gray-500 mb-1">드리프트</div>
                        <div className="text-sm py-2">
                          {known ? (
                            <span className={Math.abs(known.driftPct) >= 0.01 ? (known.driftPct > 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400') : ''}>
                              {known.driftPct > 0 ? '+' : ''}
                              {known.driftPct.toFixed(1)}%p
                            </span>
                          ) : (
                            '-'
                          )}
                        </div>
                      </div>
                    </div>
                    {known && known.action !== 'NONE' && (
                      <div className={`text-xs font-medium ${known.action === 'BUY' ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                        예상 매매: {formatEstimatedTrade(known)}
                      </div>
                    )}
                    {known?.estimatedFeeKrw != null && (
                      <div className="text-xs text-gray-400 dark:text-gray-500">예상 수수료: {formatEstimatedFee(known)}</div>
                    )}
                    {known?.note && <div className="text-[11px] text-amber-600 dark:text-amber-400">{known.note}</div>}
                  </div>
                );
              })}
            </div>

            {targetRows.length > 0 && (
              <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                <span>
                  목표 비중 합계:{' '}
                  <span className={`font-medium ${Math.abs(targetWeightSum - 100) < 0.01 ? 'text-gray-700 dark:text-gray-300' : 'text-amber-600 dark:text-amber-400'}`}>
                    {targetWeightSum.toFixed(1)}%
                  </span>
                </span>
                <span>
                  현재 비중 합계: <span className="font-medium text-gray-700 dark:text-gray-300">{currentWeightSum.toFixed(1)}%</span>
                </span>
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleAddRow}
                className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                <Plus size={14} /> 종목 추가
              </button>
              <button
                type="button"
                onClick={handleAddCashRow}
                disabled={hasCashRow}
                className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 disabled:no-underline"
              >
                <Plus size={14} /> 현금 목표 추가
              </button>
            </div>

            {targetsError && <p className="text-xs text-red-600 dark:text-red-400">{targetsError}</p>}

            <button
              type="button"
              onClick={handleSaveTargets}
              disabled={targetsSaving}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
            >
              {targetsSaving ? '저장 중...' : '목표 비중 저장'}
            </button>
          </div>
        )}
      </div>

      {/* 지금 확인하기 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">지금 확인하기</h3>

        {mode === 'OFF' ? (
          <p className="text-sm text-gray-400 dark:text-gray-500">모드가 꺼져 있습니다. 위에서 알림만 또는 자동실행을 켜주세요.</p>
        ) : lastRun ? (
          <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            실행 완료 (상태: {STATUS_LABELS[lastRun.status] ?? lastRun.status})
          </div>
        ) : !confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="px-4 py-2 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:opacity-90 transition"
          >
            지금 확인하기 ({actionableCount}개 종목 조정 대상)
          </button>
        ) : (
          <div className="p-3 border border-gray-200 dark:border-gray-700 rounded-xl space-y-2">
            {mode === 'AUTO' ? (
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
                <AlertTriangle size={14} className="shrink-0" />
                <span>자동실행 모드입니다. 지금 실행하면 실제 토스 계좌에 매수/매도 주문이 나갑니다.</span>
              </div>
            ) : (
              <p className="text-sm text-gray-700 dark:text-gray-300">계획을 계산하고 Slack으로 알립니다. 실제 주문은 나가지 않습니다.</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRunNow}
                disabled={running}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
              >
                {running ? '실행 중...' : '실행 확인'}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
              >
                취소
              </button>
            </div>
          </div>
        )}
        {runError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{runError}</p>}
      </div>

      {/* 실행 이력 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">실행 이력</h3>

        {runsLoading && <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
        {!runsLoading && runs.length === 0 && (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">실행 이력이 없습니다.</div>
        )}
        {!runsLoading && runs.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600 dark:text-gray-300">
              <thead className="text-[11px] text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-2 py-2"></th>
                  <th className="px-2 py-2">실행 시각</th>
                  <th className="px-2 py-2">트리거</th>
                  <th className="px-2 py-2">모드</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {pagedRuns.map(run => (
                  <React.Fragment key={run.id}>
                    <tr
                      className="border-b border-gray-50 dark:border-gray-800/60 cursor-pointer hover:bg-gray-50/70 dark:hover:bg-gray-800/40"
                      onClick={() => setExpandedRunId(id => (id === run.id ? null : run.id))}
                    >
                      <td className="px-2 py-2">
                        {expandedRunId === run.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">{new Date(`${run.executedAt}Z`).toLocaleString()}</td>
                      <td className="px-2 py-2">{run.trigger === 'SCHEDULED' ? '예약' : '수동'}</td>
                      <td className="px-2 py-2">{MODE_LABELS[run.mode]}</td>
                      <td className="px-2 py-2">
                        <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[run.status] ?? ''}`}>
                          {STATUS_LABELS[run.status] ?? run.status}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleDeleteRun(run.id)}
                          className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                    {expandedRunId === run.id && (
                      <tr>
                        <td colSpan={6} className="px-2 py-3 bg-gray-50/60 dark:bg-gray-800/30">
                          {run.details.filter(d => d.action !== 'NONE' || d.note).length === 0 ? (
                            <p className="text-gray-400 dark:text-gray-500">조정한 종목이 없습니다.</p>
                          ) : (
                            <ul className="space-y-1">
                              {run.details
                                .filter(d => d.action !== 'NONE' || d.note)
                                .map(d => (
                                  <li key={d.symbol}>
                                    {d.name || d.symbol}({d.symbol}): {d.currentWeightPct.toFixed(1)}% → 목표 {d.targetWeightPct.toFixed(1)}%
                                    {d.action !== 'NONE' && (
                                      <>
                                        {' · '}
                                        {d.action === 'BUY' ? '매수' : '매도'} {d.tradeValueKrw.toLocaleString()}원
                                      </>
                                    )}
                                    {d.orderId && <span className="text-green-600 dark:text-green-400"> · 주문 {d.orderId}</span>}
                                    {d.error && <span className="text-red-600 dark:text-red-400"> · 실패: {d.error}</span>}
                                    {d.result && <span className="text-gray-400 dark:text-gray-500"> · {d.result}</span>}
                                    {d.note && <span className="text-amber-600 dark:text-amber-400"> · {d.note}</span>}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!runsLoading && runs.length > 0 && (
          <div className="md:hidden space-y-2">
            {pagedRuns.map(run => {
              const details = run.details.filter(d => d.action !== 'NONE' || d.note);
              const expanded = expandedRunId === run.id;
              return (
                <div key={run.id} className="rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                  <div
                    className="flex items-center justify-between gap-2 cursor-pointer"
                    onClick={() => setExpandedRunId(id => (id === run.id ? null : run.id))}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {expanded ? (
                        <ChevronDown size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
                      ) : (
                        <ChevronRight size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate">{new Date(`${run.executedAt}Z`).toLocaleString()}</div>
                        <div className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                          {run.trigger === 'SCHEDULED' ? '예약' : '수동'} · {MODE_LABELS[run.mode]}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[run.status] ?? ''}`}>
                        {STATUS_LABELS[run.status] ?? run.status}
                      </span>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleDeleteRun(run.id);
                        }}
                        className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="mt-3 pt-3 border-t border-gray-50 dark:border-gray-800/60">
                      {details.length === 0 ? (
                        <p className="text-gray-400 dark:text-gray-500">조정한 종목이 없습니다.</p>
                      ) : (
                        <ul className="space-y-1">
                          {details.map(d => (
                            <li key={d.symbol}>
                              {d.name || d.symbol}({d.symbol}): {d.currentWeightPct.toFixed(1)}% → 목표 {d.targetWeightPct.toFixed(1)}%
                              {d.action !== 'NONE' && (
                                <>
                                  {' · '}
                                  {d.action === 'BUY' ? '매수' : '매도'} {d.tradeValueKrw.toLocaleString()}원
                                </>
                              )}
                              {d.orderId && <span className="text-green-600 dark:text-green-400"> · 주문 {d.orderId}</span>}
                              {d.error && <span className="text-red-600 dark:text-red-400"> · 실패: {d.error}</span>}
                              {d.result && <span className="text-gray-400 dark:text-gray-500"> · {d.result}</span>}
                              {d.note && <span className="text-amber-600 dark:text-amber-400"> · {d.note}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {!runsLoading && runs.length > 0 && (
          <Pagination
            page={runsPageClamped}
            pageSize={runsPageSize}
            totalItems={runs.length}
            onPageChange={setRunsPage}
            onPageSizeChange={size => {
              setRunsPageSize(size);
              setRunsPage(1);
            }}
          />
        )}
      </div>
    </div>
  );
};

export default RebalanceManager;
