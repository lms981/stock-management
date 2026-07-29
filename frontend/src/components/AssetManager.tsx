import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ArrowUp, ArrowDown, ArrowUpDown, Pencil, X } from 'lucide-react';
import {
  addManualAsset,
  getAssets,
  reduceManualAsset,
  syncTossPortfolio,
  updateClassification,
  type AssetSummary,
} from '../api';
import StockDetailModal from './StockDetailModal';

const ASSET_TYPE_STYLES: Record<string, string> = {
  ETF: 'bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400',
  STOCK: 'bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400',
  UNKNOWN: 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500',
};

type SortKey = 'name' | 'source' | 'quantity' | 'averagePurchasePrice' | 'lastPrice' | 'totalProfitLoss' | 'profitRate';
type SortDirection = 'asc' | 'desc';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: '종목' },
  { key: 'source', label: '출처' },
  { key: 'quantity', label: '수량' },
  { key: 'averagePurchasePrice', label: '평단가' },
  { key: 'lastPrice', label: '현재가' },
  { key: 'totalProfitLoss', label: '평가손익' },
  { key: 'profitRate', label: '수익률' },
];

const SOURCE_STYLES: Record<string, string> = {
  TOSS: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  MANUAL: 'bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400',
  MIXED: 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400',
};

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

const emptyForm = {
  symbol: '',
  name: '',
  quantity: '',
  averagePurchasePrice: '',
  lastPrice: '',
  currency: 'KRW',
};

const AssetManager: React.FC = () => {
  const [assets, setAssets] = useState<AssetSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [reduceQty, setReduceQty] = useState<Record<string, string>>({});
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: SortDirection } | null>(null);
  const [editingAsset, setEditingAsset] = useState<AssetSummary | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<AssetSummary | null>(null);
  const [classificationForm, setClassificationForm] = useState({ assetType: 'UNKNOWN', sector: '', benchmarkIndex: '', strategyTags: '' });
  const [savingClassification, setSavingClassification] = useState(false);

  const handleSort = (key: SortKey) => {
    setSortConfig(prev => {
      if (prev?.key !== key) return { key, direction: 'asc' };
      if (prev.direction === 'asc') return { key, direction: 'desc' };
      return null;
    });
  };

  const sortedAssets = useMemo(() => {
    if (!sortConfig) return assets;
    const { key, direction } = sortConfig;
    const factor = direction === 'asc' ? 1 : -1;
    return [...assets].sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv) * factor;
      }
      return ((av as number) - (bv as number)) * factor;
    });
  }, [assets, sortConfig]);

  const fetchAssets = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await getAssets();
      setAssets(data);
    } catch (err) {
      setError(extractErrorMessage(err, '자산 목록을 불러오지 못했습니다.'));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssets();
    // 백엔드가 1분마다 토스와 자동 동기화하므로, 화면도 같은 주기로 조용히 새로고침
    const interval = setInterval(() => fetchAssets(true), 60_000);
    return () => clearInterval(interval);
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const result = await syncTossPortfolio();
      if (result?.status === 'ERROR') {
        setError(result.message || '토스 동기화에 실패했습니다.');
      }
      await fetchAssets();
    } catch (err) {
      setError(extractErrorMessage(err, '토스 동기화에 실패했습니다.'));
    } finally {
      setSyncing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const quantity = Number(form.quantity);
    const averagePurchasePrice = Number(form.averagePurchasePrice);
    const lastPrice = form.lastPrice ? Number(form.lastPrice) : undefined;

    if (!form.symbol.trim() || !form.name.trim()) {
      setError('종목 코드와 이름을 입력해주세요.');
      return;
    }
    if (!quantity || quantity <= 0) {
      setError('수량은 0보다 커야 합니다.');
      return;
    }
    if (averagePurchasePrice < 0) {
      setError('평단가는 0 이상이어야 합니다.');
      return;
    }

    setSubmitting(true);
    try {
      await addManualAsset({
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim(),
        quantity,
        averagePurchasePrice,
        lastPrice,
        currency: form.currency,
      });
      setForm(emptyForm);
      await fetchAssets();
    } catch (err) {
      setError(extractErrorMessage(err, '수동 자산 추가에 실패했습니다.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReduce = async (symbol: string) => {
    const qtyStr = reduceQty[symbol];
    const qty = Number(qtyStr);
    if (!qty || qty <= 0) {
      setError('차감할 수량을 올바르게 입력해주세요.');
      return;
    }
    const asset = assets.find(a => a.symbol === symbol);
    if (asset && qty > asset.manualQuantity) {
      setError(`최대 ${asset.manualQuantity.toLocaleString()}주까지만 차감할 수 있습니다.`);
      return;
    }
    setError(null);
    try {
      await reduceManualAsset(symbol, qty);
      setReduceQty(prev => ({ ...prev, [symbol]: '' }));
      await fetchAssets();
    } catch (err) {
      setError(extractErrorMessage(err, '수동 자산 차감에 실패했습니다.'));
    }
  };

  const openClassificationEdit = (asset: AssetSummary) => {
    setEditingAsset(asset);
    setClassificationForm({
      assetType: asset.assetType,
      sector: asset.sector ?? '',
      benchmarkIndex: asset.benchmarkIndex ?? '',
      strategyTags: asset.strategyTags.join(', '),
    });
  };

  const handleSaveClassification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAsset) return;
    setError(null);
    setSavingClassification(true);
    try {
      await updateClassification(editingAsset.symbol, {
        assetType: classificationForm.assetType as 'STOCK' | 'ETF' | 'UNKNOWN',
        sector: classificationForm.sector.trim() || null,
        benchmarkIndex: classificationForm.benchmarkIndex.trim() || null,
        strategyTags: classificationForm.strategyTags
          .split(',')
          .map(t => t.trim())
          .filter(Boolean),
      });
      setEditingAsset(null);
      await fetchAssets();
    } catch (err) {
      setError(extractErrorMessage(err, '종목 분류 저장에 실패했습니다.'));
    } finally {
      setSavingClassification(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">수동 자산 추가</h3>
        <form onSubmit={handleSubmit} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종목 코드</label>
            <input
              value={form.symbol}
              onChange={e => setForm({ ...form, symbol: e.target.value })}
              placeholder="AAPL"
              className={inputClass}
            />
          </div>
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종목명</label>
            <input
              value={form.name}
              onChange={e => setForm({ ...form, name: e.target.value })}
              placeholder="애플"
              className={inputClass}
            />
          </div>
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">수량</label>
            <input
              type="number"
              step="any"
              value={form.quantity}
              onChange={e => setForm({ ...form, quantity: e.target.value })}
              placeholder="10"
              className={inputClass}
            />
          </div>
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">평단가</label>
            <input
              type="number"
              step="any"
              value={form.averagePurchasePrice}
              onChange={e => setForm({ ...form, averagePurchasePrice: e.target.value })}
              placeholder="150.00"
              className={inputClass}
            />
          </div>
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">현재가 (선택)</label>
            <input
              type="number"
              step="any"
              value={form.lastPrice}
              onChange={e => setForm({ ...form, lastPrice: e.target.value })}
              placeholder="180.00"
              className={inputClass}
            />
          </div>
          <div className="col-span-1">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">통화</label>
            <select
              value={form.currency}
              onChange={e => setForm({ ...form, currency: e.target.value })}
              className={inputClass}
            >
              <option value="KRW">KRW</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div className="col-span-2 md:col-span-6">
            <button
              type="submit"
              disabled={submitting}
              className="w-full md:w-auto px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
            >
              {submitting ? '추가 중...' : '자산 추가'}
            </button>
          </div>
        </form>
      </div>

      {error && (
        <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>
      )}

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm min-h-[200px]">
        <div className="flex justify-between items-center mb-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">보유 자산</h3>
          <div className="flex gap-2">
            <button
              onClick={handleSync}
              disabled={syncing}
              className="px-3 py-1 bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded-lg text-sm hover:bg-blue-100 dark:hover:bg-blue-900 transition disabled:opacity-50"
            >
              {syncing ? '동기화 중...' : '토스 동기화'}
            </button>
            <button
              onClick={() => fetchAssets()}
              className="px-3 py-1 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition"
            >
              새로고침
            </button>
          </div>
        </div>

        {loading && <div className="p-8 text-gray-700 dark:text-gray-300">불러오는 중...</div>}

        {!loading && assets.length === 0 && (
          <div className="p-8 text-gray-500 dark:text-gray-400">등록된 자산이 없습니다.</div>
        )}

        {!loading && assets.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  {COLUMNS.map((col, idx) => (
                    <React.Fragment key={col.key}>
                      <th className="px-4 py-3">
                        <button
                          onClick={() => handleSort(col.key)}
                          className="flex items-center gap-1 uppercase hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                        >
                          {col.label}
                          {sortConfig?.key === col.key ? (
                            sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : (
                            <ArrowUpDown size={12} className="text-gray-300 dark:text-gray-600" />
                          )}
                        </button>
                      </th>
                      {idx === 0 && <th className="px-4 py-3">분류</th>}
                    </React.Fragment>
                  ))}
                  <th className="px-4 py-3">수동 차감</th>
                </tr>
              </thead>
              <tbody>
                {sortedAssets.map(asset => (
                  <tr
                    key={asset.id}
                    onClick={() => setSelectedAsset(asset)}
                    className="border-b border-gray-50 dark:border-gray-800/60 cursor-pointer hover:bg-gray-50/70 dark:hover:bg-gray-800/40 transition-colors"
                  >
                    <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">
                      {asset.name}
                      <span className="text-gray-400 dark:text-gray-500 ml-1">({asset.symbol})</span>
                    </td>
                    <td className="px-4 py-4" onClick={e => e.stopPropagation()}>
                      <div className="flex flex-wrap items-center gap-1 max-w-[220px]">
                        <span className={`px-2 py-0.5 rounded-md text-xs font-medium ${ASSET_TYPE_STYLES[asset.assetType] ?? ASSET_TYPE_STYLES.UNKNOWN}`}>
                          {asset.assetType}
                        </span>
                        {asset.benchmarkIndex && (
                          <span className="px-2 py-0.5 rounded-md text-xs bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                            {asset.benchmarkIndex}
                          </span>
                        )}
                        {asset.strategyTags.map(tag => (
                          <span key={tag} className="px-2 py-0.5 rounded-md text-xs bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                            {tag}
                          </span>
                        ))}
                        <button
                          onClick={() => openClassificationEdit(asset)}
                          className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
                          title="분류 수정"
                        >
                          <Pencil size={12} />
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2 py-1 rounded-md text-xs font-medium ${SOURCE_STYLES[asset.source] ?? 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}>
                        {asset.source}
                      </span>
                    </td>
                    <td className="px-4 py-4">{asset.quantity.toLocaleString()}</td>
                    <td className="px-4 py-4">{asset.averagePurchasePrice.toLocaleString()}</td>
                    <td className="px-4 py-4">{asset.lastPrice.toLocaleString()}</td>
                    <td className={`px-4 py-4 font-medium ${asset.totalProfitLoss >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {asset.totalProfitLoss.toLocaleString()}
                    </td>
                    <td className={`px-4 py-4 font-medium ${asset.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {asset.profitRate.toFixed(2)}%
                    </td>
                    <td className="px-4 py-4" onClick={e => e.stopPropagation()}>
                      {asset.source !== 'TOSS' ? (
                        <div>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              step="any"
                              max={asset.manualQuantity}
                              placeholder="수량"
                              value={reduceQty[asset.symbol] ?? ''}
                              onChange={e =>
                                setReduceQty(prev => ({ ...prev, [asset.symbol]: e.target.value }))
                              }
                              className="w-20 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-1 text-xs"
                            />
                            <button
                              onClick={() => handleReduce(asset.symbol)}
                              className="px-2 py-1 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs hover:bg-red-100 dark:hover:bg-red-900 transition"
                            >
                              차감
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => setReduceQty(prev => ({ ...prev, [asset.symbol]: String(asset.manualQuantity) }))}
                            className="mt-1 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                          >
                            최대 {asset.manualQuantity.toLocaleString()}주 차감 가능
                          </button>
                        </div>
                      ) : (
                        <span className="text-gray-300 dark:text-gray-600 text-xs">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editingAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                {editingAsset.name} ({editingAsset.symbol}) 분류 수정
              </h4>
              <button
                onClick={() => setEditingAsset(null)}
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveClassification} className="space-y-3">
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">종류</label>
                <select
                  value={classificationForm.assetType}
                  onChange={e => setClassificationForm({ ...classificationForm, assetType: e.target.value })}
                  className={inputClass}
                >
                  <option value="UNKNOWN">미분류</option>
                  <option value="ETF">ETF</option>
                  <option value="STOCK">개별주</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">섹터</label>
                <input
                  value={classificationForm.sector}
                  onChange={e => setClassificationForm({ ...classificationForm, sector: e.target.value })}
                  placeholder="Technology"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">기초지수</label>
                <input
                  value={classificationForm.benchmarkIndex}
                  onChange={e => setClassificationForm({ ...classificationForm, benchmarkIndex: e.target.value })}
                  placeholder="S&P 500, 나스닥 100 등"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">전략 태그 (쉼표로 구분)</label>
                <input
                  value={classificationForm.strategyTags}
                  onChange={e => setClassificationForm({ ...classificationForm, strategyTags: e.target.value })}
                  placeholder="커버드콜, 배당"
                  className={inputClass}
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={savingClassification}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
                >
                  {savingClassification ? '저장 중...' : '저장'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingAsset(null)}
                  className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                >
                  취소
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedAsset && (
        <StockDetailModal asset={selectedAsset} onClose={() => setSelectedAsset(null)} />
      )}
    </div>
  );
};

export default AssetManager;
