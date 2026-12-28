import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ChevronLeft, ChevronRight, Coins, RefreshCw, Trash2, X, Check } from 'lucide-react';
import {
  addDividendHistory,
  deleteDividendHistory,
  getDividendHistory,
  importDividendHistory,
  type Currency,
  type DividendHistoryEntry,
  type HistorySource,
} from '../api';

const sourceBadge = (source: HistorySource) => {
  if (source === 'MERITZ_API') return { label: '메리츠 API', className: 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400' };
  if (source === 'TOSS_API') return { label: '토스 API', className: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400' };
  return { label: '수동입력', className: 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400' };
};

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg;
  }
  return fallback;
};

const formatByCurrency = (value: number, currency: string) =>
  currency === 'USD'
    ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : `₩${Math.trunc(value).toLocaleString()}`;

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const todayStr = () => new Date().toISOString().slice(0, 10);

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

type CalendarCell = { date: string | null; day: number | null };

const buildCalendarCells = (year: number, month: number): CalendarCell[] => {
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < firstWeekday; i++) cells.push({ date: null, day: null });
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, day: d });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, day: null });
  return cells;
};

const emptyForm = {
  symbol: '',
  name: '',
  amount: '',
  currency: 'KRW' as Currency,
  shares: '',
  paid_at: todayStr(),
  memo: '',
};

const DividendManager: React.FC = () => {
  const [history, setHistory] = useState<DividendHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number } | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'day' | 'month' | 'year'>('day');

  const fetchHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      setHistory(await getDividendHistory());
    } catch (err) {
      setError(extractErrorMessage(err, '배당금 내역을 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  const historyByDay = useMemo(() => {
    const map = new Map<string, DividendHistoryEntry[]>();
    for (const h of history) {
      const key = h.paid_at.slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(h);
      map.set(key, list);
    }
    return map;
  }, [history]);

  // 처음 로딩되면 가장 최근 배당이 있는 달을 기본으로 보여준다 (안 그러면 데이터가 하나도 없는
  // 이번 달이 기본으로 뜰 수 있음)
  useEffect(() => {
    if (calendarMonth || history.length === 0) return;
    const latest = history.reduce((max, h) => (h.paid_at > max ? h.paid_at : max), history[0].paid_at);
    const d = new Date(latest);
    setCalendarMonth({ year: d.getFullYear(), month: d.getMonth() });
  }, [history, calendarMonth]);

  const calendarCells = useMemo(() => {
    if (!calendarMonth) return [];
    return buildCalendarCells(calendarMonth.year, calendarMonth.month);
  }, [calendarMonth]);

  const allTimeTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const h of history) {
      totals[h.currency] = (totals[h.currency] ?? 0) + h.amount;
    }
    return totals;
  }, [history]);

  const monthTotals = useMemo(() => {
    if (!calendarMonth) return {};
    const prefix = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}`;
    const totals: Record<string, number> = {};
    for (const h of history) {
      if (!h.paid_at.startsWith(prefix)) continue;
      totals[h.currency] = (totals[h.currency] ?? 0) + h.amount;
    }
    return totals;
  }, [history, calendarMonth]);

  const shiftMonth = (delta: number) => {
    setCalendarMonth(m => {
      if (!m) return m;
      const d = new Date(m.year, m.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
    setSelectedDate(null);
  };

  const shiftYear = (delta: number) => {
    setCalendarMonth(m => (m ? { year: m.year + delta, month: m.month } : m));
  };

  // "월" 보기: 선택된 연도의 12개월 합계
  const monthGridTotals = useMemo(() => {
    const totals: Record<number, Record<string, number>> = {};
    if (!calendarMonth) return totals;
    const prefix = String(calendarMonth.year);
    for (const h of history) {
      if (!h.paid_at.startsWith(prefix)) continue;
      const m = Number(h.paid_at.slice(5, 7)) - 1;
      totals[m] = totals[m] ?? {};
      totals[m][h.currency] = (totals[m][h.currency] ?? 0) + h.amount;
    }
    return totals;
  }, [history, calendarMonth]);

  // "년" 보기: 기록이 있는 연도 목록과 연도별 합계
  const yearList = useMemo(() => {
    const years = new Set<number>();
    for (const h of history) years.add(Number(h.paid_at.slice(0, 4)));
    return Array.from(years).sort((a, b) => a - b);
  }, [history]);

  const yearTotals = useMemo(() => {
    const totals: Record<number, Record<string, number>> = {};
    for (const h of history) {
      const y = Number(h.paid_at.slice(0, 4));
      totals[y] = totals[y] ?? {};
      totals[y][h.currency] = (totals[y][h.currency] ?? 0) + h.amount;
    }
    return totals;
  }, [history]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const amount = Number(form.amount);
    if (!form.symbol.trim()) {
      setError('종목 코드를 입력해주세요.');
      return;
    }
    if (!amount || amount <= 0) {
      setError('받은 배당금 금액을 입력해주세요.');
      return;
    }

    setSubmitting(true);
    try {
      await addDividendHistory({
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim() || undefined,
        amount,
        currency: form.currency,
        shares: form.shares ? Number(form.shares) : undefined,
        paid_at: form.paid_at,
        memo: form.memo.trim() || undefined,
      });
      setForm(emptyForm);
      await fetchHistory();
    } catch (err) {
      setError(extractErrorMessage(err, '배당금 기록 추가에 실패했습니다.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleImport = async () => {
    setError(null);
    setImportResult(null);
    setImporting(true);
    try {
      const result = await importDividendHistory();
      await fetchHistory();
      setImportResult(`${result.importedCount}건 추가됨 (이미 있던 ${result.skippedCount}건은 건너뜀)`);
    } catch (err) {
      setError(extractErrorMessage(err, '배당금 내역 가져오기에 실패했습니다.'));
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (id: number) => {
    setError(null);
    setDeletingId(id);
    try {
      await deleteDividendHistory(id);
      setConfirmingDeleteId(null);
      await fetchHistory();
    } catch (err) {
      setError(extractErrorMessage(err, '배당금 기록 삭제에 실패했습니다.'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>
      )}

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm min-h-[200px]">
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">배당금 내역</h3>
          <button
            onClick={handleImport}
            disabled={importing}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition disabled:opacity-50"
          >
            <RefreshCw size={12} className={importing ? 'animate-spin' : ''} />
            {importing ? '가져오는 중...' : '배당금 내역 가져오기'}
          </button>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-1">연동된 메리츠·토스 API에서 실제 받은 배당금만 따로 불러와요. 기존 수동 입력 기록과 비교/중복 제거하지 않고 그대로 함께 쌓입니다.</p>
        {Object.keys(allTimeTotals).length > 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
            지금까지 받은 배당금 총액:{' '}
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {Object.entries(allTimeTotals).map(([cur, amt]) => formatByCurrency(amt, cur)).join(' + ')}
            </span>
          </p>
        )}

        {importResult && (
          <div className="mb-4 p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            {importResult}
          </div>
        )}

        {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}

        {!loading && history.length === 0 && (
          <div className="p-8 text-gray-400 dark:text-gray-500 text-sm text-center">배당금 기록이 없습니다.</div>
        )}

        {!loading && history.length > 0 && calendarMonth && (
          <>
            <div className="flex items-center justify-between mb-3">
              {viewMode !== 'year' ? (
                <button
                  onClick={() => (viewMode === 'day' ? shiftMonth(-1) : shiftYear(-1))}
                  className="p-1.5 rounded-md text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
                >
                  <ChevronLeft size={16} />
                </button>
              ) : (
                <span className="w-7" />
              )}

              <div className="flex items-center gap-2">
                <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  {viewMode === 'day' && (
                    <>
                      {calendarMonth.year}년 {calendarMonth.month + 1}월
                      {Object.keys(monthTotals).length > 0 && (
                        <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                          {Object.entries(monthTotals).map(([cur, amt]) => formatByCurrency(amt, cur)).join(' + ')}
                        </span>
                      )}
                    </>
                  )}
                  {viewMode === 'month' && (
                    <>
                      {calendarMonth.year}년
                      {Object.keys(yearTotals[calendarMonth.year] ?? {}).length > 0 && (
                        <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                          {Object.entries(yearTotals[calendarMonth.year] ?? {}).map(([cur, amt]) => formatByCurrency(amt, cur)).join(' + ')}
                        </span>
                      )}
                    </>
                  )}
                  {viewMode === 'year' && '연도별 배당'}
                </div>
                <div className="flex rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden text-xs">
                  {(['day', 'month', 'year'] as const).map(mode => (
                    <button
                      key={mode}
                      onClick={() => setViewMode(mode)}
                      className={`px-2 py-1 font-medium transition ${
                        viewMode === mode
                          ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900'
                          : 'bg-white dark:bg-gray-900 text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800'
                      }`}
                    >
                      {mode === 'day' ? '일' : mode === 'month' ? '월' : '년'}
                    </button>
                  ))}
                </div>
              </div>

              {viewMode !== 'year' ? (
                <button
                  onClick={() => (viewMode === 'day' ? shiftMonth(1) : shiftYear(1))}
                  className="p-1.5 rounded-md text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
                >
                  <ChevronRight size={16} />
                </button>
              ) : (
                <span className="w-7" />
              )}
            </div>

            {viewMode === 'day' && (
              <>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-gray-400 dark:text-gray-500 mb-1">
                  {WEEKDAYS.map(d => (
                    <div key={d}>{d}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {calendarCells.map((cell, i) => {
                    const entries = cell.date ? historyByDay.get(cell.date) ?? [] : [];
                    const shown = entries.slice(0, 2);
                    const extraCount = entries.length - shown.length;
                    const isSelected = cell.date === selectedDate;
                    return (
                      <button
                        key={i}
                        disabled={!cell.date}
                        onClick={() => cell.date && setSelectedDate(cell.date)}
                        className={`h-20 sm:h-24 p-1.5 rounded-lg border text-left flex flex-col overflow-hidden transition ${
                          !cell.date
                            ? 'border-transparent'
                            : isSelected
                            ? 'border-amber-400 dark:border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                            : 'border-gray-100 dark:border-gray-800 hover:border-amber-200 dark:hover:border-amber-800'
                        }`}
                      >
                        {cell.day && <span className="text-[11px] text-gray-400 dark:text-gray-500">{cell.day}</span>}
                        {shown.map(e => (
                          <span key={e.id} className="text-[9px] leading-tight font-medium text-amber-600 dark:text-amber-400 mt-0.5 truncate block w-full">
                            {e.symbol} {formatByCurrency(e.amount, e.currency)}
                          </span>
                        ))}
                        {extraCount > 0 && (
                          <span className="text-[9px] leading-tight text-gray-400 dark:text-gray-500 mt-0.5">+{extraCount}건 더</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {viewMode === 'month' && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {Array.from({ length: 12 }).map((_, m) => {
                  const totals = monthGridTotals[m] ?? {};
                  const hasData = Object.keys(totals).length > 0;
                  return (
                    <button
                      key={m}
                      onClick={() => {
                        setCalendarMonth({ year: calendarMonth.year, month: m });
                        setSelectedDate(null);
                        setViewMode('day');
                      }}
                      className={`h-20 p-2 rounded-lg border text-left flex flex-col overflow-hidden transition ${
                        hasData
                          ? 'border-gray-100 dark:border-gray-800 hover:border-amber-200 dark:hover:border-amber-800'
                          : 'border-gray-50 dark:border-gray-900 opacity-50'
                      }`}
                    >
                      <span className="text-xs text-gray-400 dark:text-gray-500">{m + 1}월</span>
                      {Object.entries(totals).map(([cur, amt]) => (
                        <span key={cur} className="text-[10px] leading-tight font-medium text-amber-600 dark:text-amber-400 mt-0.5 truncate">
                          {formatByCurrency(amt, cur)}
                        </span>
                      ))}
                    </button>
                  );
                })}
              </div>
            )}

            {viewMode === 'year' && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {yearList.map(y => {
                  const totals = yearTotals[y] ?? {};
                  return (
                    <button
                      key={y}
                      onClick={() => {
                        setCalendarMonth({ year: y, month: 0 });
                        setViewMode('month');
                      }}
                      className="h-20 p-2 rounded-lg border border-gray-100 dark:border-gray-800 hover:border-amber-200 dark:hover:border-amber-800 text-left flex flex-col overflow-hidden transition"
                    >
                      <span className="text-xs text-gray-400 dark:text-gray-500">{y}년</span>
                      {Object.entries(totals).map(([cur, amt]) => (
                        <span key={cur} className="text-[10px] leading-tight font-medium text-amber-600 dark:text-amber-400 mt-0.5 truncate">
                          {formatByCurrency(amt, cur)}
                        </span>
                      ))}
                    </button>
                  );
                })}
              </div>
            )}

            {viewMode === 'day' && selectedDate && (
              <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{selectedDate} 배당 내역</h4>
                {(historyByDay.get(selectedDate) ?? []).length === 0 ? (
                  <p className="text-sm text-gray-400 dark:text-gray-500">이 날짜엔 기록이 없습니다.</p>
                ) : (
                  <div className="space-y-2">
                    {(historyByDay.get(selectedDate) ?? []).map(h => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between gap-2 p-3 rounded-xl border border-gray-100 dark:border-gray-800"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-gray-900 dark:text-gray-100 truncate">
                              {h.name ? `${h.name} (${h.symbol})` : h.symbol}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${sourceBadge(h.source).className}`}>
                              {sourceBadge(h.source).label}
                            </span>
                          </div>
                          {h.memo && <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{h.memo}</div>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-medium text-gray-900 dark:text-gray-100">{formatByCurrency(h.amount, h.currency)}</span>
                          {confirmingDeleteId === h.id ? (
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-gray-400 dark:text-gray-500 mr-1">삭제할까요?</span>
                              <button
                                onClick={() => handleDelete(h.id)}
                                disabled={deletingId === h.id}
                                title="삭제 확인"
                                className="p-1 rounded-md bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900 transition disabled:opacity-50"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                onClick={() => setConfirmingDeleteId(null)}
                                title="취소"
                                className="p-1 rounded-md bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmingDeleteId(h.id)}
                              title="배당금 기록 삭제"
                              className="p-1 rounded-md text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
          <Coins size={18} className="text-amber-500" /> 배당금 기록하기
        </h3>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종목 코드</label>
            <input
              value={form.symbol}
              onChange={e => setForm(f => ({ ...f, symbol: e.target.value }))}
              placeholder="AAPL"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종목명 (선택)</label>
            <input
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="Apple Inc."
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">지급일</label>
            <input
              type="date"
              value={form.paid_at}
              onChange={e => setForm(f => ({ ...f, paid_at: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">받은 금액</label>
            <input
              type="number"
              step="any"
              value={form.amount}
              onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
              placeholder="10000"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">통화</label>
            <select
              value={form.currency}
              onChange={e => setForm(f => ({ ...f, currency: e.target.value as Currency }))}
              className={inputClass}
            >
              <option value="KRW">KRW</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">보유 수량 (선택)</label>
            <input
              type="number"
              step="any"
              value={form.shares}
              onChange={e => setForm(f => ({ ...f, shares: e.target.value }))}
              placeholder="10"
              className={inputClass}
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">메모 (선택)</label>
            <input
              value={form.memo}
              onChange={e => setForm(f => ({ ...f, memo: e.target.value }))}
              placeholder="분기 배당"
              className={inputClass}
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full px-4 py-2 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:bg-gray-800 dark:hover:bg-white transition disabled:opacity-50"
            >
              {submitting ? '추가 중...' : '배당금 추가'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DividendManager;
