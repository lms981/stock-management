import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, Pencil, Trash2 } from 'lucide-react';
import {
  getAutoBuyPlans,
  createAutoBuyPlan,
  updateAutoBuyPlan,
  deleteAutoBuyPlan,
  runAutoBuyPlanNow,
  getAutoBuyRuns,
  deleteAutoBuyRun,
  getAssets,
  type AutoBuyPlan,
  type AutoBuyMode,
  type AutoBuyFrequency,
  type AutoBuyRunEntry,
  type AssetSummary,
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

const WEEKDAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'];

const frequencyLabel = (plan: AutoBuyPlan) => {
  switch (plan.frequency) {
    case 'DAILY':
      return '매일';
    case 'WEEKLY':
      return `매주 ${WEEKDAY_LABELS[plan.weekday ?? 0]}요일`;
    case 'MONTHLY':
      return `매달 ${plan.dayOfMonth}일`;
    case 'CUSTOM_DAYS':
      return `${plan.intervalDays}일마다`;
  }
};

const STATUS_LABELS: Record<string, string> = {
  SUCCESS: '매수 완료',
  PARTIAL_ERROR: '일부 실패',
  ERROR: '실패',
  SKIPPED_HOLIDAY: '휴장일 스킵',
  SKIPPED_OFF_HOURS: '정규장 아님',
  SKIPPED_INSUFFICIENT_BALANCE: '잔고 부족 스킵',
};

const STATUS_STYLES: Record<string, string> = {
  SUCCESS: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
  PARTIAL_ERROR: 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400',
  ERROR: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400',
  SKIPPED_HOLIDAY: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
  SKIPPED_OFF_HOURS: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
  SKIPPED_INSUFFICIENT_BALANCE: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
};

const emptyForm = {
  symbol: '',
  buyMode: 'AMOUNT' as AutoBuyMode,
  amountUsd: '',
  quantity: '',
  broker: 'TOSS' as RebalanceBroker,
  frequency: 'WEEKLY' as AutoBuyFrequency,
  weekday: 0,
  dayOfMonth: '1',
  intervalDays: '7',
  scheduleTime: '22:30',
  splitFeeFree: false,
};

const AutoBuyManager: React.FC = () => {
  const [plans, setPlans] = useState<AutoBuyPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [heldAssets, setHeldAssets] = useState<AssetSummary[]>([]);

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [runningId, setRunningId] = useState<number | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const [runs, setRuns] = useState<AutoBuyRunEntry[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsPage, setRunsPage] = useState(1);
  const [runsPageSize, setRunsPageSize] = useState(10);

  const fetchPlans = () => {
    setPlansLoading(true);
    return getAutoBuyPlans()
      .then(setPlans)
      .catch(() => {})
      .finally(() => setPlansLoading(false));
  };

  const fetchRuns = () => {
    setRunsLoading(true);
    getAutoBuyRuns(undefined, 100)
      .then(setRuns)
      .catch(() => {})
      .finally(() => setRunsLoading(false));
  };

  const handleDeleteRun = async (id: number) => {
    try {
      await deleteAutoBuyRun(id);
      setRuns(prev => prev.filter(r => r.id !== id));
    } catch {
      // 삭제 실패는 조용히 무시 (목록에 그대로 남으므로 재시도 가능)
    }
  };

  useEffect(() => {
    fetchPlans();
    fetchRuns();
    getAssets().then(setHeldAssets).catch(() => {});
  }, []);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
    setFormError(null);
  };

  const handleEdit = (plan: AutoBuyPlan) => {
    setEditingId(plan.id);
    setForm({
      symbol: plan.symbol,
      buyMode: plan.buyMode,
      amountUsd: plan.amountUsd != null ? String(plan.amountUsd) : '',
      quantity: plan.quantity != null ? String(plan.quantity) : '',
      broker: plan.broker,
      frequency: plan.frequency,
      weekday: plan.weekday ?? 0,
      dayOfMonth: plan.dayOfMonth != null ? String(plan.dayOfMonth) : '1',
      intervalDays: plan.intervalDays != null ? String(plan.intervalDays) : '7',
      scheduleTime: plan.scheduleTime,
      splitFeeFree: plan.splitFeeFree,
    });
    setFormError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.symbol.trim()) {
      setFormError('종목코드를 입력해주세요.');
      return;
    }
    if (form.buyMode === 'AMOUNT' && (!form.amountUsd || Number(form.amountUsd) <= 0)) {
      setFormError('매수 금액을 입력해주세요.');
      return;
    }
    if (form.buyMode === 'QUANTITY' && (!form.quantity || Number(form.quantity) <= 0)) {
      setFormError('매수 수량을 입력해주세요.');
      return;
    }

    const payload = {
      symbol: form.symbol.trim().toUpperCase(),
      buyMode: form.buyMode,
      amountUsd: form.buyMode === 'AMOUNT' ? Number(form.amountUsd) : undefined,
      quantity: form.buyMode === 'QUANTITY' ? Number(form.quantity) : undefined,
      broker: form.broker,
      frequency: form.frequency,
      weekday: form.frequency === 'WEEKLY' ? form.weekday : undefined,
      dayOfMonth: form.frequency === 'MONTHLY' ? Number(form.dayOfMonth) : undefined,
      intervalDays: form.frequency === 'CUSTOM_DAYS' ? Number(form.intervalDays) : undefined,
      scheduleTime: form.scheduleTime,
      splitFeeFree: form.buyMode === 'AMOUNT' ? form.splitFeeFree : false,
      enabled: true,
    };

    setSaving(true);
    try {
      if (editingId) {
        const existing = plans.find(p => p.id === editingId);
        await updateAutoBuyPlan(editingId, { ...payload, enabled: existing?.enabled ?? true });
      } else {
        await createAutoBuyPlan(payload);
      }
      resetForm();
      fetchPlans();
    } catch (err) {
      setFormError(extractErrorMessage(err, '플랜 저장에 실패했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (plan: AutoBuyPlan) => {
    try {
      await updateAutoBuyPlan(plan.id, {
        symbol: plan.symbol,
        buyMode: plan.buyMode,
        amountUsd: plan.amountUsd ?? undefined,
        quantity: plan.quantity ?? undefined,
        broker: plan.broker,
        frequency: plan.frequency,
        weekday: plan.weekday ?? undefined,
        dayOfMonth: plan.dayOfMonth ?? undefined,
        intervalDays: plan.intervalDays ?? undefined,
        scheduleTime: plan.scheduleTime,
        splitFeeFree: plan.splitFeeFree,
        enabled: !plan.enabled,
      });
      fetchPlans();
    } catch {
      // 목록 재조회 실패해도 다음 새로고침에서 반영되므로 별도 처리 없이 무시
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteAutoBuyPlan(id);
      if (editingId === id) resetForm();
      fetchPlans();
    } catch {
      // 삭제 실패는 조용히 무시 (목록에 그대로 남으므로 재시도 가능)
    }
  };

  const handleRunNow = async (id: number) => {
    setRunningId(id);
    setRunError(null);
    try {
      await runAutoBuyPlanNow(id);
      setConfirmingId(null);
      fetchPlans();
      fetchRuns();
    } catch (err) {
      setRunError(extractErrorMessage(err, '실행에 실패했습니다.'));
    } finally {
      setRunningId(null);
    }
  };

  // 실행 이력엔 종목코드가 스냅샷으로 저장되어 플랜이 삭제돼도 표시된다. 마이그레이션 이전 기록만 planId로 대체 표시.
  const symbolForRun = (run: AutoBuyRunEntry) => run.symbol ?? plans.find(p => p.id === run.planId)?.symbol ?? `#${run.planId}`;

  const runsTotalPages = Math.max(1, Math.ceil(runs.length / runsPageSize));
  const runsPageClamped = Math.min(runsPage, runsTotalPages);
  const pagedRuns = runs.slice((runsPageClamped - 1) * runsPageSize, runsPageClamped * runsPageSize);

  return (
    <div className="space-y-6">
      {/* 플랜 추가/수정 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          {editingId ? '자동매수 플랜 수정' : '자동매수 플랜 추가'}
        </h3>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종목코드</label>
              <SymbolAutocompleteInput
                value={form.symbol}
                onChange={v => setForm({ ...form, symbol: v })}
                assets={heldAssets}
                placeholder="AAPL"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">실행 시각 (KST)</label>
              <input
                type="time"
                value={form.scheduleTime}
                onChange={e => setForm({ ...form, scheduleTime: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">구매 방식</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, buyMode: 'AMOUNT' })}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${form.buyMode === 'AMOUNT' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                금액 (소수점)
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, buyMode: 'QUANTITY' })}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${form.buyMode === 'QUANTITY' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                수량 (정수주)
              </button>
            </div>
            {form.buyMode === 'AMOUNT' && (
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
                소수점 매수는 정규장 시간에만 체결됩니다 (서머타임 22:30, 아니면 23:30 KST 시작 — 실행 시각이 정규장 밖이면 자동 스킵).
                단, 장마감 1시간 전(04:00 이후)에는 즉시 체결되지 않고 예약 주문으로만 걸릴 수 있습니다.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">증권사</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, broker: 'TOSS' })}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${form.broker === 'TOSS' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                토스
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, broker: 'MERITZ' })}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${form.broker === 'MERITZ' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                메리츠
              </button>
            </div>
            {form.broker === 'MERITZ' && (
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
                메리츠는 거래소 지정이 필요한 해외주식/금액(소수점) 매수는 지원하지 않습니다. 국내 종목 + 수량 모드만 가능합니다.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {form.buyMode === 'AMOUNT' ? (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">금액 (USD)</label>
                <input value={form.amountUsd} onChange={e => setForm({ ...form, amountUsd: e.target.value })} placeholder="20" className={inputClass} />
              </div>
            ) : (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">수량 (주)</label>
                <input value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })} placeholder="1" className={inputClass} />
              </div>
            )}
            {form.buyMode === 'AMOUNT' && (
              <label className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 mt-5">
                <input
                  type="checkbox"
                  checked={form.splitFeeFree}
                  onChange={e => setForm({ ...form, splitFeeFree: e.target.checked })}
                />
                9.9달러 이하로 분할 매수 (수수료 절감)
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">주기</label>
            <div className="flex items-center gap-2 flex-wrap">
              {([
                ['DAILY', '매일'],
                ['WEEKLY', '매주'],
                ['MONTHLY', '매달'],
                ['CUSTOM_DAYS', 'N일마다'],
              ] as [AutoBuyFrequency, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setForm({ ...form, frequency: value })}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${form.frequency === value ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {form.frequency === 'WEEKLY' && (
              <div className="flex items-center gap-1 mt-2">
                {WEEKDAY_LABELS.map((label, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setForm({ ...form, weekday: idx })}
                    className={`w-9 h-9 rounded-lg text-sm font-medium transition ${form.weekday === idx ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {form.frequency === 'MONTHLY' && (
              <div className="mt-2 w-32">
                <input
                  value={form.dayOfMonth}
                  onChange={e => setForm({ ...form, dayOfMonth: e.target.value })}
                  placeholder="1~31일"
                  className={inputClass}
                />
              </div>
            )}
            {form.frequency === 'CUSTOM_DAYS' && (
              <div className="mt-2 w-32">
                <input
                  value={form.intervalDays}
                  onChange={e => setForm({ ...form, intervalDays: e.target.value })}
                  placeholder="N일"
                  className={inputClass}
                />
              </div>
            )}
          </div>

          {formError && <p className="text-xs text-red-600 dark:text-red-400">{formError}</p>}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
            >
              {saving ? '저장 중...' : editingId ? '수정 저장' : '플랜 추가'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
              >
                취소
              </button>
            )}
          </div>
        </form>
      </div>

      {/* 플랜 목록 */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">자동매수 플랜</h3>

        {plansLoading && <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
        {!plansLoading && plans.length === 0 && (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">등록된 플랜이 없습니다.</div>
        )}

        {!plansLoading &&
          plans.map(plan => (
            <div
              key={plan.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-b border-gray-50 dark:border-gray-800/60 last:border-b-0"
            >
              <div>
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {plan.symbol}
                  <span className="text-[10px] font-medium text-gray-400 dark:text-gray-500 border border-gray-200 dark:border-gray-700 rounded px-1 ml-2 align-middle">
                    {plan.broker === 'MERITZ' ? '메리츠' : '토스'}
                  </span>
                  <span className="text-gray-400 dark:text-gray-500 font-normal ml-2">
                    {plan.buyMode === 'AMOUNT' ? `$${plan.amountUsd}${plan.splitFeeFree ? ' (분할)' : ''}` : `${plan.quantity}주`}
                  </span>
                </p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                  {frequencyLabel(plan)} · {plan.scheduleTime} · 마지막 실행 {plan.lastRunDate ?? '-'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {confirmingId === plan.id ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-amber-600 dark:text-amber-400">실제 매수됩니다</span>
                    <button
                      type="button"
                      onClick={() => handleRunNow(plan.id)}
                      disabled={runningId === plan.id}
                      className="px-2 py-1 bg-blue-600 text-white rounded-md font-medium disabled:opacity-50"
                    >
                      {runningId === plan.id ? '실행 중...' : '실행 확인'}
                    </button>
                    <button type="button" onClick={() => setConfirmingId(null)} className="px-2 py-1 bg-gray-50 dark:bg-gray-800 text-gray-500 rounded-md">
                      취소
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingId(plan.id)}
                    className="px-2 py-1 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-md text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                  >
                    지금 실행
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleToggleEnabled(plan)}
                  className={`px-2 py-1 rounded-md text-xs font-medium transition ${plan.enabled ? 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400' : 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500'}`}
                >
                  {plan.enabled ? '켜짐' : '꺼짐'}
                </button>
                <button type="button" onClick={() => handleEdit(plan)} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition">
                  <Pencil size={14} />
                </button>
                <button type="button" onClick={() => handleDelete(plan.id)} className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        {runError && (
          <div className="flex items-center gap-2 mt-3 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
            <AlertTriangle size={14} className="shrink-0" />
            {runError}
          </div>
        )}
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
                  <th className="px-2 py-2">실행 시각</th>
                  <th className="px-2 py-2">종목</th>
                  <th className="px-2 py-2">주문금액</th>
                  <th className="px-2 py-2">트리거</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {pagedRuns.map(run => (
                  <tr key={run.id} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-2 py-2 whitespace-nowrap">{new Date(`${run.executedAt}Z`).toLocaleString()}</td>
                    <td className="px-2 py-2">{symbolForRun(run)}</td>
                    <td className="px-2 py-2">
                      {run.details.map((d, i) => (
                        <div key={i}>
                          {d.amount != null ? `$${d.amount}` : d.quantity != null ? `${d.quantity}주` : ''}
                          {d.error && <span className="text-red-600 dark:text-red-400"> · {d.error}</span>}
                        </div>
                      ))}
                    </td>
                    <td className="px-2 py-2">{run.trigger === 'SCHEDULED' ? '예약' : '수동'}</td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[run.status] ?? ''}`}>
                        {STATUS_LABELS[run.status] ?? run.status}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteRun(run.id)}
                        className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!runsLoading && runs.length > 0 && (
          <div className="md:hidden space-y-2">
            {pagedRuns.map(run => (
              <div key={run.id} className="rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{symbolForRun(run)}</div>
                    <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                      {new Date(`${run.executedAt}Z`).toLocaleString()} · {run.trigger === 'SCHEDULED' ? '예약' : '수동'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[run.status] ?? ''}`}>
                      {STATUS_LABELS[run.status] ?? run.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteRun(run.id)}
                      className="text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                {run.details.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-gray-50 dark:border-gray-800/60 text-xs text-gray-600 dark:text-gray-300 space-y-0.5">
                    {run.details.map((d, i) => (
                      <div key={i}>
                        {d.amount != null ? `$${d.amount}` : d.quantity != null ? `${d.quantity}주` : ''}
                        {d.error && <span className="text-red-600 dark:text-red-400"> · {d.error}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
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

export default AutoBuyManager;
