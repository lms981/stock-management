import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Coins, RefreshCw, Trash2, X, Check } from 'lucide-react';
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
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">연동된 메리츠·토스 API에서 실제 받은 배당금만 따로 불러와요. 기존 수동 입력 기록과 비교/중복 제거하지 않고 그대로 함께 쌓입니다.</p>

        {importResult && (
          <div className="mb-4 p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            {importResult}
          </div>
        )}

        {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}

        {!loading && history.length === 0 && (
          <div className="p-8 text-gray-400 dark:text-gray-500 text-sm text-center">배당금 기록이 없습니다.</div>
        )}

        {!loading && history.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-4 py-3">지급일</th>
                  <th className="px-4 py-3">종목</th>
                  <th className="px-4 py-3">금액</th>
                  <th className="px-4 py-3">메모</th>
                  <th className="px-4 py-3">출처</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {history.map(h => (
                  <tr key={h.id} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-4 py-4 text-gray-500 dark:text-gray-400">{new Date(h.paid_at).toLocaleDateString()}</td>
                    <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">
                      {h.name ? `${h.name} (${h.symbol})` : h.symbol}
                    </td>
                    <td className="px-4 py-4">{formatByCurrency(h.amount, h.currency)}</td>
                    <td className="px-4 py-4 text-gray-400 dark:text-gray-500">{h.memo || '-'}</td>
                    <td className="px-4 py-4">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${sourceBadge(h.source).className}`}>
                        {sourceBadge(h.source).label}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-right">
                      {confirmingDeleteId === h.id ? (
                        <div className="flex items-center justify-end gap-1">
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
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default DividendManager;
