import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Wallet, ArrowLeftRight, RefreshCw, Trash2, X, Check } from 'lucide-react';
import {
  deleteExchangeHistory,
  executeExchange,
  getExchangeBalance,
  getExchangeHistory,
  getMeritzSettlement,
  getUsdKrwRate,
  syncCashFromToss,
  syncCashFromMeritz,
  getMeritzForexAppliedRate,
  applyMeritzForexExchange,
  importMeritzForexHistory,
  importTossForexHistory,
  updateCashBalance,
  type Currency,
  type ExchangeHistoryEntry,
  type ExchangeRateInfo,
  type HistorySource,
  type MeritzSettlement,
  type UserBalance,
} from '../api';
import Pagination from './Pagination';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg;
  }
  return fallback;
};

const formatByCurrency = (value: number, currency: Currency) =>
  currency === 'USD'
    ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : `₩${Math.trunc(value).toLocaleString()}`;

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const sourceBadge = (source: HistorySource) => {
  if (source === 'MERITZ_API') return { label: '메리츠 API', className: 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400' };
  if (source === 'TOSS_API') return { label: '토스 API', className: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400' };
  return { label: '수동입력', className: 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400' };
};

const ExchangeManager: React.FC = () => {
  const [balance, setBalance] = useState<UserBalance | null>(null);
  const [history, setHistory] = useState<ExchangeHistoryEntry[]>([]);
  const [liveRate, setLiveRate] = useState<ExchangeRateInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [direction, setDirection] = useState<'KRW_TO_USD' | 'USD_TO_KRW'>('KRW_TO_USD');
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [rateTouched, setRateTouched] = useState(false);

  const [cashKrwInput, setCashKrwInput] = useState('');
  const [cashUsdInput, setCashUsdInput] = useState('');
  const [savingCash, setSavingCash] = useState(false);
  const [syncingCash, setSyncingCash] = useState(false);
  const [syncingMeritzCash, setSyncingMeritzCash] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [importingMeritzHistory, setImportingMeritzHistory] = useState(false);
  const [meritzImportResult, setMeritzImportResult] = useState<string | null>(null);
  const [importingTossHistory, setImportingTossHistory] = useState(false);
  const [tossImportResult, setTossImportResult] = useState<string | null>(null);

  // 메리츠 국내주식 매도/매수 후 결제(T+2) 대기 중인 금액 - 메리츠 연동 안 되어 있으면 조용히 비워둠
  const [meritzSettlement, setMeritzSettlement] = useState<MeritzSettlement | null>(null);

  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);

  // 메리츠 실시간 환전 (실제 메리츠 계좌에서 체결됨 - 아래 "수동자산"의 기록용 환전과는 별개)
  const [meritzFxDirection, setMeritzFxDirection] = useState<'1' | '2'>('1');
  const [meritzFxAmount, setMeritzFxAmount] = useState('');
  const [meritzFxRate, setMeritzFxRate] = useState<Record<string, unknown> | null>(null);
  const [meritzFxQuoting, setMeritzFxQuoting] = useState(false);
  const [meritzFxSubmitting, setMeritzFxSubmitting] = useState(false);
  const [meritzFxError, setMeritzFxError] = useState<string | null>(null);
  const [meritzFxResult, setMeritzFxResult] = useState<Record<string, unknown> | null>(null);

  // 금액을 안 넣어도 보여줄 "지금 환율" - 위 meritzFxRate는 실제 신청에 쓸 값이라 금액 입력 후
  // "환율 조회"를 눌러야만 채워지는데, 그거랑 별개로 그냥 참고용으로 항상 보여주기 위한 값
  const [meritzLiveRate, setMeritzLiveRate] = useState<Record<string, unknown> | null>(null);

  const fromCurrency: Currency = direction === 'KRW_TO_USD' ? 'KRW' : 'USD';
  const toCurrency: Currency = direction === 'KRW_TO_USD' ? 'USD' : 'KRW';

  const computedToAmount = useMemo(() => {
    const amt = Number(amount);
    const r = Number(rate);
    if (!amt || !r) return 0;
    return direction === 'KRW_TO_USD' ? amt / r : amt * r;
  }, [amount, rate, direction]);

  // 방향별 금액가중평균 환율 = 총 KRW / 총 USD (거래 규모가 큰 환전이 평균에 더 크게 반영됨)
  const exchangeStats = useMemo(() => {
    const krwToUsd = history.filter(h => h.from_currency === 'KRW');
    const usdToKrw = history.filter(h => h.from_currency === 'USD');

    const krwToUsdTotalKrw = krwToUsd.reduce((sum, h) => sum + h.from_amount, 0);
    const krwToUsdTotalUsd = krwToUsd.reduce((sum, h) => sum + h.to_amount, 0);
    const usdToKrwTotalUsd = usdToKrw.reduce((sum, h) => sum + h.from_amount, 0);
    const usdToKrwTotalKrw = usdToKrw.reduce((sum, h) => sum + h.to_amount, 0);

    return {
      avgRateKrwToUsd: krwToUsdTotalUsd > 0 ? krwToUsdTotalKrw / krwToUsdTotalUsd : null,
      avgRateUsdToKrw: usdToKrwTotalUsd > 0 ? usdToKrwTotalKrw / usdToKrwTotalUsd : null,
    };
  }, [history]);

  const historyTotalPages = Math.max(1, Math.ceil(history.length / historyPageSize));
  const historyPageClamped = Math.min(historyPage, historyTotalPages);
  const pagedHistory = history.slice((historyPageClamped - 1) * historyPageSize, historyPageClamped * historyPageSize);

  const fetchAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [b, h, r] = await Promise.all([getExchangeBalance(), getExchangeHistory(), getUsdKrwRate()]);
      setBalance(b);
      setHistory(h);
      setLiveRate(r);
      setCashKrwInput(String(b.manual_krw_balance));
      setCashUsdInput(String(b.manual_usd_balance));
      if (!rateTouched) setRate(r.rate.toFixed(2));
    } catch (err) {
      setError(extractErrorMessage(err, '환전 정보를 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
    getMeritzSettlement()
      .then(setMeritzSettlement)
      .catch(() => setMeritzSettlement(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 금액 입력/조회 버튼과 무관하게, 방향(매수/매도)만 보고 지금 환율을 바로 보여준다
  useEffect(() => {
    getMeritzForexAppliedRate('USD', meritzFxDirection)
      .then(setMeritzLiveRate)
      .catch(() => setMeritzLiveRate(null));
  }, [meritzFxDirection]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const fromAmount = Number(amount);
    const exchangeRate = Number(rate);

    if (!fromAmount || fromAmount <= 0) {
      setError('환전할 금액을 입력해주세요.');
      return;
    }
    if (!exchangeRate || exchangeRate <= 0) {
      setError('환율을 입력해주세요.');
      return;
    }

    setSubmitting(true);
    try {
      await executeExchange({
        from_currency: fromCurrency,
        to_currency: toCurrency,
        from_amount: fromAmount,
        to_amount: computedToAmount,
        exchange_rate: exchangeRate,
      });
      setAmount('');
      setRateTouched(false);
      await fetchAll();
    } catch (err) {
      setError(extractErrorMessage(err, '환전 처리에 실패했습니다.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCash = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const krw = Number(cashKrwInput);
    const usd = Number(cashUsdInput);
    if (cashKrwInput !== '' && krw < 0) {
      setError('KRW 잔액은 0 이상이어야 합니다.');
      return;
    }
    if (cashUsdInput !== '' && usd < 0) {
      setError('USD 잔액은 0 이상이어야 합니다.');
      return;
    }

    setSavingCash(true);
    try {
      await updateCashBalance({
        krw_balance: cashKrwInput === '' ? undefined : krw,
        usd_balance: cashUsdInput === '' ? undefined : usd,
      });
      await fetchAll();
    } catch (err) {
      setError(extractErrorMessage(err, '현금 잔액 저장에 실패했습니다.'));
    } finally {
      setSavingCash(false);
    }
  };

  const handleDeleteHistory = async (id: number) => {
    setError(null);
    setDeletingId(id);
    try {
      await deleteExchangeHistory(id);
      setConfirmingDeleteId(null);
      await fetchAll();
    } catch (err) {
      setError(extractErrorMessage(err, '환전 기록 삭제에 실패했습니다.'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleImportMeritzHistory = async () => {
    setError(null);
    setMeritzImportResult(null);
    setImportingMeritzHistory(true);
    try {
      const result = await importMeritzForexHistory();
      await fetchAll();
      setMeritzImportResult(`${result.importedCount}건 추가됨 (이미 있던 ${result.skippedCount}건은 건너뜀)`);
    } catch (err) {
      setError(extractErrorMessage(err, '메리츠 환전 내역 가져오기에 실패했습니다.'));
    } finally {
      setImportingMeritzHistory(false);
    }
  };

  const handleImportTossHistory = async () => {
    setError(null);
    setTossImportResult(null);
    setImportingTossHistory(true);
    try {
      const result = await importTossForexHistory();
      await fetchAll();
      setTossImportResult(`${result.importedCount}건 추가됨 (이미 있던 ${result.skippedCount}건은 건너뜀)`);
    } catch (err) {
      setError(extractErrorMessage(err, '토스 환전 내역 가져오기에 실패했습니다.'));
    } finally {
      setImportingTossHistory(false);
    }
  };

  const handleSyncCash = async () => {
    setError(null);
    setSyncingCash(true);
    try {
      await syncCashFromToss();
      await fetchAll();
    } catch (err) {
      setError(extractErrorMessage(err, '토스 현금 동기화에 실패했습니다.'));
    } finally {
      setSyncingCash(false);
    }
  };

  const handleSyncMeritzCash = async () => {
    setError(null);
    setSyncingMeritzCash(true);
    try {
      await syncCashFromMeritz();
      await fetchAll();
      getMeritzSettlement()
        .then(setMeritzSettlement)
        .catch(() => setMeritzSettlement(null));
    } catch (err) {
      setError(extractErrorMessage(err, '메리츠 현금 동기화에 실패했습니다.'));
    } finally {
      setSyncingMeritzCash(false);
    }
  };

  const handleQuoteMeritzFx = async () => {
    setMeritzFxError(null);
    setMeritzFxResult(null);
    if (!meritzFxAmount || Number(meritzFxAmount) <= 0) {
      setMeritzFxError('환전할 달러 금액을 입력해주세요.');
      return;
    }
    setMeritzFxQuoting(true);
    try {
      const res = await getMeritzForexAppliedRate('USD', meritzFxDirection);
      setMeritzFxRate(res);
    } catch (err) {
      setMeritzFxError(extractErrorMessage(err, '환율 조회에 실패했습니다.'));
    } finally {
      setMeritzFxQuoting(false);
    }
  };

  const handleSubmitMeritzFx = async () => {
    if (!meritzFxRate) return;
    setMeritzFxSubmitting(true);
    setMeritzFxError(null);
    try {
      const appliedRate = meritzFxDirection === '1' ? meritzFxRate.tltr_aply_byrt : meritzFxRate.tltr_aply_slrt;
      const result = await applyMeritzForexExchange({
        crcd: 'USD',
        mnec_clcd: meritzFxDirection,
        frcr_amt: meritzFxAmount,
        wncr_amt: 0,
        exrt_stnd_time: meritzFxRate.exrt_stnd_time,
        iqry_exrt: appliedRate,
      });
      setMeritzFxResult(result);
      setMeritzFxRate(null);
      setMeritzFxAmount('');
      await fetchAll();
    } catch (err) {
      setMeritzFxError(extractErrorMessage(err, '환전 신청에 실패했습니다.'));
    } finally {
      setMeritzFxSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mb-2">총 KRW 잔액</p>
            <p className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.krw_balance, 'KRW') : '-'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <Wallet size={18} />
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mb-2">총 USD 잔액</p>
            <p className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.usd_balance, 'USD') : '-'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400 flex items-center justify-center">
            <Wallet size={18} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 dark:text-gray-500">토스 잔액</p>
            <button
              type="button"
              onClick={handleSyncCash}
              disabled={syncingCash}
              className="flex items-center gap-1 px-2 py-0.5 bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded-lg text-xs hover:bg-blue-100 dark:hover:bg-blue-900 transition disabled:opacity-50"
            >
              <RefreshCw size={11} className={syncingCash ? 'animate-spin' : ''} />
              {syncingCash ? '가져오는 중...' : '토스에서 가져오기'}
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-500 dark:text-gray-400">KRW</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.toss_krw_balance, 'KRW') : '-'}
            </span>
          </div>
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-sm text-gray-500 dark:text-gray-400">USD</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.toss_usd_balance, 'USD') : '-'}
            </span>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 dark:text-gray-500">메리츠 잔액</p>
            <button
              type="button"
              onClick={handleSyncMeritzCash}
              disabled={syncingMeritzCash}
              className="flex items-center gap-1 px-2 py-0.5 bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400 rounded-lg text-xs hover:bg-rose-100 dark:hover:bg-rose-900 transition disabled:opacity-50"
            >
              <RefreshCw size={11} className={syncingMeritzCash ? 'animate-spin' : ''} />
              {syncingMeritzCash ? '가져오는 중...' : '메리츠에서 가져오기'}
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-500 dark:text-gray-400">KRW</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.meritz_krw_balance, 'KRW') : '-'}
            </span>
          </div>
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-sm text-gray-500 dark:text-gray-400">USD</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.meritz_usd_balance, 'USD') : '-'}
            </span>
          </div>
          {meritzSettlement && (Math.abs(meritzSettlement.pendingKrw) >= 1 || Math.abs(meritzSettlement.pendingUsd) >= 0.01) && (
            <div className="mt-1.5 pt-1.5 border-t border-gray-50 dark:border-gray-800 space-y-1">
              {Math.abs(meritzSettlement.pendingKrw) >= 1 && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-500 dark:text-gray-400" title="위 KRW에 이미 포함된 금액입니다. 매도 대금이 결제(T+2) 전이라 거래엔 바로 쓸 수 있지만 출금은 아직 안 됩니다">
                    ↳ 출금 대기(국내)
                  </span>
                  <span className={`text-sm font-semibold ${meritzSettlement.pendingKrw >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                    {meritzSettlement.pendingKrw >= 0 ? '+' : '-'}
                    {formatByCurrency(Math.abs(meritzSettlement.pendingKrw), 'KRW')}
                  </span>
                </div>
              )}
              {Math.abs(meritzSettlement.pendingUsd) >= 0.01 && (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-500 dark:text-gray-400" title="위 USD에 이미 포함된 금액입니다. 매도 대금이 결제 전이라 거래엔 바로 쓸 수 있지만 출금은 아직 안 됩니다">
                    ↳ 출금 대기(해외)
                  </span>
                  <span className={`text-sm font-semibold ${meritzSettlement.pendingUsd >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                    {meritzSettlement.pendingUsd >= 0 ? '+' : '-'}
                    {formatByCurrency(Math.abs(meritzSettlement.pendingUsd), 'USD')}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
          <p className="text-xs text-gray-400 dark:text-gray-500 mb-3">수동자산</p>
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-500 dark:text-gray-400">KRW</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.manual_krw_balance, 'KRW') : '-'}
            </span>
          </div>
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-sm text-gray-500 dark:text-gray-400">USD</span>
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {balance ? formatByCurrency(balance.manual_usd_balance, 'USD') : '-'}
            </span>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">메리츠 실시간 환전</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          아래 "수동자산 설정"과 달리, 여기는 실제 메리츠 계좌에서 원화/달러를 즉시 환전합니다. 신청 전 환율을 먼저 조회해 확인하세요.
        </p>
        <div className="flex items-center gap-2 mb-3">
          <button
            type="button"
            onClick={() => { setMeritzFxDirection('1'); setMeritzFxRate(null); setMeritzFxResult(null); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${meritzFxDirection === '1' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            원화 → 달러 (매수)
          </button>
          <button
            type="button"
            onClick={() => { setMeritzFxDirection('2'); setMeritzFxRate(null); setMeritzFxResult(null); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${meritzFxDirection === '2' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            달러 → 원화 (매도)
          </button>
        </div>

        {meritzLiveRate && (
          <p className="flex items-center gap-1 text-xs text-gray-400 dark:text-gray-500 mb-4">
            <RefreshCw size={11} />
            지금 환율 1 USD ={' '}
            <span className="font-medium text-gray-700 dark:text-gray-300">
              ₩{Number(meritzFxDirection === '1' ? meritzLiveRate.tltr_aply_byrt : meritzLiveRate.tltr_aply_slrt).toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
            ({meritzFxDirection === '1' ? '매수' : '매도'} 기준, 참고용 - 실제 신청은 아래 "환율 조회"로 다시 확인)
          </p>
        )}

        {meritzFxResult ? (
          <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            환전이 체결되었습니다. (적용환율 {String(meritzFxResult.aply_exrt)}, 원화 거래금액 ₩{Number(meritzFxResult.tr_amt).toLocaleString()})
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2 items-end">
            <div className="flex-1 w-full">
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                {meritzFxDirection === '1' ? '매수할 달러 금액 (USD)' : '매도할 달러 금액 (USD)'}
              </label>
              <input
                value={meritzFxAmount}
                onChange={e => { setMeritzFxAmount(e.target.value); setMeritzFxRate(null); }}
                placeholder="100"
                className={inputClass}
              />
            </div>
            <button
              type="button"
              onClick={handleQuoteMeritzFx}
              disabled={meritzFxQuoting}
              className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
            >
              {meritzFxQuoting ? '조회 중...' : '환율 조회'}
            </button>
          </div>
        )}

        {meritzFxError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{meritzFxError}</p>}

        {meritzFxRate && !meritzFxResult && (
          <div className="mt-3 p-3 border border-gray-200 dark:border-gray-700 rounded-xl space-y-2">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              적용환율{' '}
              <span className="font-semibold text-gray-900 dark:text-gray-100">
                {String(meritzFxDirection === '1' ? meritzFxRate.tltr_aply_byrt : meritzFxRate.tltr_aply_slrt)}
              </span>
              {' '}기준, 약 ₩
              {Math.round(
                Number(meritzFxAmount) * Number(meritzFxDirection === '1' ? meritzFxRate.tltr_aply_byrt : meritzFxRate.tltr_aply_slrt)
              ).toLocaleString()}
              으로 {meritzFxDirection === '1' ? '매수' : '매도'}합니다. 실행할까요?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSubmitMeritzFx}
                disabled={meritzFxSubmitting}
                className="flex-1 px-4 py-2 bg-rose-600 hover:bg-rose-700 rounded-lg text-sm font-medium text-white transition disabled:opacity-50"
              >
                {meritzFxSubmitting ? '실행 중...' : '환전 실행'}
              </button>
              <button
                type="button"
                onClick={() => setMeritzFxRate(null)}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
              >
                취소
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">수동자산 설정</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">토스 계좌 밖에서 직접 보유 중인 현금 잔액을 입력해요. 환전 실행도 이 잔액을 기준으로 반영됩니다.</p>
        <form onSubmit={handleSaveCash} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">KRW 현재 잔액</label>
            <input
              type="number"
              step="any"
              value={cashKrwInput}
              onChange={e => setCashKrwInput(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">USD 현재 잔액</label>
            <input
              type="number"
              step="any"
              value={cashUsdInput}
              onChange={e => setCashUsdInput(e.target.value)}
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            disabled={savingCash}
            className="px-4 py-2 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:bg-gray-800 dark:hover:bg-white transition disabled:opacity-50"
          >
            {savingCash ? '저장 중...' : '현금 잔액 저장'}
          </button>
        </form>
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">환전하기</h3>
          {liveRate && (
            <span className="flex items-center gap-1 text-xs text-gray-400 dark:text-gray-500">
              <RefreshCw size={12} />
              현재 환율 1 USD = ₩{liveRate.rate.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          )}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDirection('KRW_TO_USD')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                direction === 'KRW_TO_USD'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
              }`}
            >
              KRW → USD
            </button>
            <button
              type="button"
              onClick={() => setDirection('USD_TO_KRW')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                direction === 'USD_TO_KRW'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
              }`}
            >
              USD → KRW
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{fromCurrency} 금액</label>
              <input
                type="number"
                step="any"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder={fromCurrency === 'KRW' ? '1000000' : '1000'}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">환율 (1 USD = ? KRW)</label>
              <input
                type="number"
                step="any"
                value={rate}
                onChange={e => {
                  setRate(e.target.value);
                  setRateTouched(true);
                }}
                placeholder="1400"
                className={inputClass}
              />
            </div>
            <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-800 rounded-lg p-2 h-[38px]">
              <ArrowLeftRight size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
              <span className="truncate">
                받는 금액: <span className="font-medium text-gray-900 dark:text-gray-100">{formatByCurrency(computedToAmount, toCurrency)}</span>
              </span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
          >
            {submitting ? '처리 중...' : '환전 실행'}
          </button>
        </form>
      </div>

      {error && (
        <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>
      )}

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm min-h-[200px]">
        <div className="flex items-start justify-between gap-3 mb-1 flex-wrap">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">환전 기록</h3>
          <div className="flex gap-2 shrink-0">
            <button
              onClick={handleImportMeritzHistory}
              disabled={importingMeritzHistory}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition disabled:opacity-50"
            >
              <RefreshCw size={12} className={importingMeritzHistory ? 'animate-spin' : ''} />
              {importingMeritzHistory ? '가져오는 중...' : '메리츠 환전내역 가져오기'}
            </button>
            <button
              onClick={handleImportTossHistory}
              disabled={importingTossHistory}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition disabled:opacity-50"
            >
              <RefreshCw size={12} className={importingTossHistory ? 'animate-spin' : ''} />
              {importingTossHistory ? '가져오는 중...' : '토스 환전내역 가져오기'}
            </button>
          </div>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-2">삭제해도 KRW/USD 잔액은 자동으로 되돌아가지 않습니다. 필요하면 위 "보유 현금 설정"에서 직접 조정해주세요.</p>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-6">"환전내역 가져오기"는 각 증권사 API에서 실제 체결된 환전만 따로 불러와요. 기존 수동 입력 기록과 비교/중복 제거하지 않고 그대로 함께 쌓이니, 토스+메리츠 자금을 섞어서 환전한 적이 있다면 기록이 겹칠 수 있어요.</p>

        {meritzImportResult && (
          <div className="mb-4 p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            메리츠: {meritzImportResult}
          </div>
        )}
        {tossImportResult && (
          <div className="mb-4 p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            토스: {tossImportResult}
          </div>
        )}

        {balance && history.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-xl">
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-1">총 환전액 (원→달러)</p>
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatByCurrency(balance.total_krw_withdraw, 'KRW')}</p>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-xl">
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-1">총 환전액 (달러→원)</p>
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatByCurrency(balance.total_krw_deposit, 'KRW')}</p>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-xl">
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-1">평균환율 (원→달러)</p>
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {exchangeStats.avgRateKrwToUsd != null ? exchangeStats.avgRateKrwToUsd.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '-'}
              </p>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-xl">
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-1">평균환율 (달러→원)</p>
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {exchangeStats.avgRateUsdToKrw != null ? exchangeStats.avgRateUsdToKrw.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '-'}
              </p>
            </div>
          </div>
        )}

        {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}

        {!loading && history.length === 0 && (
          <div className="p-8 text-gray-400 dark:text-gray-500 text-sm text-center">환전 기록이 없습니다.</div>
        )}

        {!loading && history.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-4 py-3">일시</th>
                  <th className="px-4 py-3">방향</th>
                  <th className="px-4 py-3">보낸 금액</th>
                  <th className="px-4 py-3">받은 금액</th>
                  <th className="px-4 py-3">적용 환율</th>
                  <th className="px-4 py-3">출처</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {pagedHistory.map(h => (
                  <tr key={h.id} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-4 py-4 text-gray-500 dark:text-gray-400">{new Date(`${h.created_at}Z`).toLocaleString()}</td>
                    <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">
                      {h.from_currency} → {h.to_currency}
                    </td>
                    <td className="px-4 py-4">{formatByCurrency(h.from_amount, h.from_currency)}</td>
                    <td className="px-4 py-4">{formatByCurrency(h.to_amount, h.to_currency)}</td>
                    <td className="px-4 py-4">{h.exchange_rate.toLocaleString()}</td>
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
                            onClick={() => handleDeleteHistory(h.id)}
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
                          title="환전 기록 삭제"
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

        {!loading && history.length > 0 && (
          <div className="md:hidden space-y-3">
            {pagedHistory.map(h => (
              <div key={h.id} className="rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-gray-900 dark:text-gray-100">
                        {h.from_currency} → {h.to_currency}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${sourceBadge(h.source).className}`}>
                        {sourceBadge(h.source).label}
                      </span>
                    </div>
                    <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{new Date(`${h.created_at}Z`).toLocaleString()}</div>
                  </div>
                  {confirmingDeleteId === h.id ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-xs text-gray-400 dark:text-gray-500 mr-1">삭제할까요?</span>
                      <button
                        onClick={() => handleDeleteHistory(h.id)}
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
                      title="환전 기록 삭제"
                      className="p-1 rounded-md text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition shrink-0"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 mt-3 text-xs">
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">보낸 금액</div>
                    <div className="text-gray-700 dark:text-gray-300">{formatByCurrency(h.from_amount, h.from_currency)}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">받은 금액</div>
                    <div className="text-gray-700 dark:text-gray-300">{formatByCurrency(h.to_amount, h.to_currency)}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">적용 환율</div>
                    <div className="text-gray-700 dark:text-gray-300">{h.exchange_rate.toLocaleString()}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && history.length > 0 && (
          <Pagination
            page={historyPageClamped}
            pageSize={historyPageSize}
            totalItems={history.length}
            onPageChange={setHistoryPage}
            onPageSizeChange={size => {
              setHistoryPageSize(size);
              setHistoryPage(1);
            }}
          />
        )}
      </div>
    </div>
  );
};

export default ExchangeManager;
