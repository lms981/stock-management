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
  getAssets,
  type RebalanceTarget,
  type RebalanceSettings,
  type RebalanceMode,
  type RebalanceScope,
  type RebalanceRunEntry,
  type AssetSummary,
} from '../api';

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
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

type TargetRow = { symbol: string; targetWeightPct: string };

const RebalanceManager: React.FC = () => {
  // 설정
  const [settings, setSettings] = useState<RebalanceSettings | null>(null);
  const [mode, setMode] = useState<RebalanceMode>('OFF');
  const [scope, setScope] = useState<RebalanceScope>('TOSS_ONLY');
  const [driftThresholdPct, setDriftThresholdPct] = useState('3');
  const [tradeCapKrw, setTradeCapKrw] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [slackWebhookInput, setSlackWebhookInput] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);

  // 목표 비중
  const [targets, setTargets] = useState<RebalanceTarget[]>([]);
  const [targetRows, setTargetRows] = useState<TargetRow[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsSaving, setTargetsSaving] = useState(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);

  // 종목코드 자동완성 - 새 API 호출 없이 보유 종목(My Stocks) 목록에서만 후보를 찾는다
  const [heldAssets, setHeldAssets] = useState<AssetSummary[]>([]);
  const [suggestOpenIdx, setSuggestOpenIdx] = useState<number | null>(null);

  // 지금 확인하기
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<RebalanceRunEntry | null>(null);

  // 실행 이력
  const [runs, setRuns] = useState<RebalanceRunEntry[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);

  const fetchSettings = () => {
    getRebalanceSettings().then(res => {
      setSettings(res);
      setMode(res.mode);
      setScope(res.scope);
      setDriftThresholdPct(String(res.driftThresholdPct));
      setTradeCapKrw(res.tradeCapKrw != null ? String(res.tradeCapKrw) : '');
      setScheduleTime(res.scheduleTime ?? '');
    });
  };

  const fetchTargets = () => {
    setTargetsLoading(true);
    setTargetsError(null);
    return getRebalanceTargets()
      .then(res => {
        setTargets(res);
        setTargetRows(res.map(t => ({ symbol: t.symbol, targetWeightPct: String(t.targetWeightPct) })));
      })
      .catch(err => setTargetsError(extractErrorMessage(err, '목표 비중을 불러오지 못했습니다.')))
      .finally(() => setTargetsLoading(false));
  };

  const fetchRuns = () => {
    setRunsLoading(true);
    getRebalanceRuns(20)
      .then(setRuns)
      .catch(() => {})
      .finally(() => setRunsLoading(false));
  };

  useEffect(() => {
    fetchSettings();
    fetchTargets();
    fetchRuns();
    getAssets().then(setHeldAssets).catch(() => {});
  }, []);

  const getSuggestions = (query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return heldAssets
      .filter(a => a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
      .slice(0, 8);
  };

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
        ...(slackWebhookInput.trim() ? { slackWebhookUrl: slackWebhookInput.trim() } : {}),
      });
      setSettings(updated);
      setSlackWebhookInput('');
      setSettingsMessage('저장했습니다.');
    } catch (err) {
      setSettingsError(extractErrorMessage(err, '설정 저장에 실패했습니다.'));
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleDisconnectSlack = async () => {
    setSettingsError(null);
    setSettingsMessage(null);
    try {
      const updated = await updateRebalanceSettings({ slackWebhookUrl: '' });
      setSettings(updated);
      setSettingsMessage('Slack 연동을 해제했습니다.');
    } catch (err) {
      setSettingsError(extractErrorMessage(err, '연동 해제에 실패했습니다.'));
    }
  };

  const handleAddRow = () => setTargetRows(rows => [...rows, { symbol: '', targetWeightPct: '' }]);
  const handleRemoveRow = (idx: number) => setTargetRows(rows => rows.filter((_, i) => i !== idx));
  const handleRowChange = (idx: number, field: keyof TargetRow, value: string) =>
    setTargetRows(rows => rows.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));

  const handleSaveTargets = async () => {
    setTargetsError(null);
    const cleaned = targetRows
      .map(r => ({ symbol: r.symbol.trim().toUpperCase(), targetWeightPct: Number(r.targetWeightPct) }))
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
      setTargetRows(res.map(t => ({ symbol: t.symbol, targetWeightPct: String(t.targetWeightPct) })));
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
                토스 보유분만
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs text-gray-500 dark:text-gray-400">Slack 웹훅 URL</label>
              {settings?.hasSlackWebhook && (
                <span className="text-[11px] text-green-600 dark:text-green-400">연동됨</span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={slackWebhookInput}
                onChange={e => setSlackWebhookInput(e.target.value)}
                type="password"
                placeholder={settings?.hasSlackWebhook ? '변경하려면 새 웹훅 URL 입력' : 'https://hooks.slack.com/services/...'}
                className={inputClass}
              />
              {settings?.hasSlackWebhook && (
                <button
                  type="button"
                  onClick={handleDisconnectSlack}
                  className="px-3 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition whitespace-nowrap"
                >
                  연동 해제
                </button>
              )}
            </div>
          </div>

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
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">종목별 목표 비중</h3>

        {targetsLoading ? (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>
        ) : (
          <div className="space-y-2">
            <div>
              <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
                <thead className="text-xs text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="px-2 py-2">종목코드</th>
                    <th className="px-2 py-2">목표 비중 (%)</th>
                    <th className="px-2 py-2">현재 비중</th>
                    <th className="px-2 py-2">드리프트</th>
                    <th className="px-2 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {targetRows.map((row, idx) => {
                    const known = targets.find(t => t.symbol === row.symbol.trim().toUpperCase());
                    return (
                      <tr key={idx} className="border-b border-gray-50 dark:border-gray-800/60">
                        <td className="px-2 py-2 relative">
                          <input
                            value={row.symbol}
                            onChange={e => {
                              handleRowChange(idx, 'symbol', e.target.value);
                              setSuggestOpenIdx(idx);
                            }}
                            onFocus={() => setSuggestOpenIdx(idx)}
                            onBlur={() => setTimeout(() => setSuggestOpenIdx(null), 150)}
                            placeholder="AAPL"
                            autoComplete="off"
                            className={inputClass}
                          />
                          {suggestOpenIdx === idx && getSuggestions(row.symbol).length > 0 && (
                            <ul className="absolute z-10 mt-1 w-64 max-h-56 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg text-sm">
                              {getSuggestions(row.symbol).map(a => (
                                <li key={a.symbol}>
                                  <button
                                    type="button"
                                    onMouseDown={() => {
                                      handleRowChange(idx, 'symbol', a.symbol);
                                      setSuggestOpenIdx(null);
                                    }}
                                    className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                                  >
                                    <span className="font-medium text-gray-900 dark:text-gray-100">{a.symbol}</span>
                                    <span className="text-gray-400 dark:text-gray-500 ml-2">{a.name}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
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

            <button
              type="button"
              onClick={handleAddRow}
              className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Plus size={14} /> 종목 추가
            </button>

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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600 dark:text-gray-300">
              <thead className="text-[11px] text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-2 py-2"></th>
                  <th className="px-2 py-2">실행 시각</th>
                  <th className="px-2 py-2">트리거</th>
                  <th className="px-2 py-2">모드</th>
                  <th className="px-2 py-2">상태</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => (
                  <React.Fragment key={run.id}>
                    <tr
                      className="border-b border-gray-50 dark:border-gray-800/60 cursor-pointer hover:bg-gray-50/70 dark:hover:bg-gray-800/40"
                      onClick={() => setExpandedRunId(id => (id === run.id ? null : run.id))}
                    >
                      <td className="px-2 py-2">
                        {expandedRunId === run.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">{new Date(run.executedAt).toLocaleString()}</td>
                      <td className="px-2 py-2">{run.trigger === 'SCHEDULED' ? '예약' : '수동'}</td>
                      <td className="px-2 py-2">{MODE_LABELS[run.mode]}</td>
                      <td className="px-2 py-2">
                        <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[run.status] ?? ''}`}>
                          {STATUS_LABELS[run.status] ?? run.status}
                        </span>
                      </td>
                    </tr>
                    {expandedRunId === run.id && (
                      <tr>
                        <td colSpan={5} className="px-2 py-3 bg-gray-50/60 dark:bg-gray-800/30">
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
      </div>
    </div>
  );
};

export default RebalanceManager;
