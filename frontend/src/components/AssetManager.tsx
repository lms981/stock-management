import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { ArrowUp, ArrowDown, ArrowUpDown, ChevronDown, ChevronRight, Pencil, X, Check, Trash2 } from 'lucide-react';
import {
  addManualAsset,
  getAssets,
  reduceManualAsset,
  updateManualAsset,
  syncTossPortfolio,
  syncMeritzPortfolio,
  updateClassification,
  getHoldingGroups,
  createHoldingGroup,
  renameHoldingGroup,
  deleteHoldingGroup,
  assignAssetGroup,
  getExchangeBalance,
  getUsdKrwRate,
  getCashGroup,
  updateCashGroup,
  type AssetSummary,
  type HoldingGroup,
  type UserBalance,
  type CashGroupSettings,
} from '../api';
import { getPollingIntervalMs } from '../pollingInterval';
import StockDetailModal from './StockDetailModal';

const ASSET_TYPE_STYLES: Record<string, string> = {
  ETF: 'bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400',
  STOCK: 'bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400',
  UNKNOWN: 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500',
  CASH: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
};

type SortKey = 'name' | 'source' | 'quantity' | 'averagePurchasePrice' | 'lastPrice' | 'dailyChangeRate' | 'totalProfitLoss' | 'profitRate' | 'shareOfTotal';
type SortDirection = 'asc' | 'desc';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: '종목' },
  { key: 'source', label: '출처' },
  { key: 'quantity', label: '수량' },
  { key: 'averagePurchasePrice', label: '평단가' },
  { key: 'lastPrice', label: '현재가' },
  { key: 'dailyChangeRate', label: '등락률' },
  { key: 'totalProfitLoss', label: '평가손익' },
  { key: 'profitRate', label: '수익률' },
  { key: 'shareOfTotal', label: '비중' },
];

const SOURCE_STYLES: Record<string, string> = {
  TOSS: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  MERITZ: 'bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400',
  MANUAL: 'bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400',
  MIXED: 'bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400',
  CASH: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
};

// 환전 화면에 등록된 KRW/USD 잔액을 My Stocks에도 반영하기 위한 가상(로컬 전용) 자산 - 실제 Asset DB row가 아니므로 id는 음수 고정값 사용
const makeCashAsset = (
  currency: 'KRW' | 'USD',
  amount: number,
  evaluationAmountKrw: number,
  groupId: number | null,
  groupName: string | null
): AssetSummary => ({
  id: currency === 'KRW' ? -1 : -2,
  symbol: currency,
  name: '현금',
  quantity: amount,
  manualQuantity: 0,
  averagePurchasePrice: 1,
  lastPrice: 1,
  dailyChangeRate: null,
  totalPurchaseAmount: amount,
  totalEvaluationAmount: amount,
  totalProfitLoss: 0,
  profitRate: 0,
  currency,
  source: 'CASH',
  purchaseAmountKrw: evaluationAmountKrw,
  evaluationAmountKrw,
  profitLossKrw: 0,
  assetType: 'CASH',
  sector: null,
  benchmarkIndex: null,
  logoUrl: null,
  strategyTags: [],
  classificationSource: 'API',
  meritzExchangeCode: null,
  groupId,
  groupName,
});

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

// 평가손익은 종목 통화(KRW/USD) 그대로 보여준다 - 통화 표시가 없으면 USD 손익도 원화처럼 보여서 헷갈림
const formatProfitLoss = (value: number, currency: string) => {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return currency === 'USD'
    ? `${sign}$${abs.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : `${sign}₩${Math.trunc(abs).toLocaleString()}`;
};

// FMP 로고 URL이 없거나 깨진 이미지면 종목명 첫 글자 원형 배지로 대체
const StockLogo: React.FC<{ src: string | null; alt: string }> = ({ src, alt }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-gray-100 dark:bg-gray-800 text-[10px] font-semibold text-gray-500 dark:text-gray-400 shrink-0">
        {alt.charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setFailed(true)}
      className="w-6 h-6 rounded-full object-contain bg-white shrink-0"
    />
  );
};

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
  const [cashBalance, setCashBalance] = useState<UserBalance | null>(null);
  const [usdKrwRate, setUsdKrwRate] = useState<number | null>(null);
  const [cashGroup, setCashGroup] = useState<CashGroupSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [meritzSyncing, setMeritzSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [reduceQty, setReduceQty] = useState<Record<string, string>>({});
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: SortDirection } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingAsset, setEditingAsset] = useState<AssetSummary | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<AssetSummary | null>(null);
  const [classificationForm, setClassificationForm] = useState({ assetType: 'UNKNOWN', sector: '', benchmarkIndex: '', strategyTags: '' });
  const [savingClassification, setSavingClassification] = useState(false);
  const [priceForm, setPriceForm] = useState({ lastPrice: '', averagePurchasePrice: '' });
  const [savingPrice, setSavingPrice] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const [groups, setGroups] = useState<HoldingGroup[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [renamingGroupId, setRenamingGroupId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmingDeleteGroupId, setConfirmingDeleteGroupId] = useState<number | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const handleSort = (key: SortKey) => {
    setSortConfig(prev => {
      if (prev?.key !== key) return { key, direction: 'asc' };
      if (prev.direction === 'asc') return { key, direction: 'desc' };
      return null;
    });
  };

  // 환전 화면에 등록된 현금 잔액을 로컬에서만 자산 목록에 합쳐서 비중 계산에 포함 (백엔드에는 저장하지 않음, 그룹 배정만 백엔드에 저장)
  const cashAssets = useMemo<AssetSummary[]>(() => {
    if (!cashBalance) return [];
    const groupName = (groupId: number | null) => (groupId != null ? groups.find(g => g.id === groupId)?.name ?? null : null);
    const list: AssetSummary[] = [];
    if (cashBalance.krw_balance > 0) {
      const groupId = cashGroup?.krwGroupId ?? null;
      list.push(makeCashAsset('KRW', cashBalance.krw_balance, cashBalance.krw_balance, groupId, groupName(groupId)));
    }
    if (cashBalance.usd_balance > 0 && usdKrwRate) {
      const groupId = cashGroup?.usdGroupId ?? null;
      list.push(makeCashAsset('USD', cashBalance.usd_balance, cashBalance.usd_balance * usdKrwRate, groupId, groupName(groupId)));
    }
    return list;
  }, [cashBalance, usdKrwRate, cashGroup, groups]);

  const displayAssets = useMemo(() => [...assets, ...cashAssets], [assets, cashAssets]);

  const totalEvaluationKrw = useMemo(() => displayAssets.reduce((sum, a) => sum + a.evaluationAmountKrw, 0), [displayAssets]);

  // 개별 종목/현금 하나가 전체 자산(현금 포함)에서 차지하는 비중 - shareOfTotal은 실제 필드가 아니라 계산값이라 정렬용으로 따로 뽑아둔다.
  const shareOfTotalOf = (asset: AssetSummary) => (totalEvaluationKrw > 0 ? (asset.evaluationAmountKrw / totalEvaluationKrw) * 100 : 0);

  const sortedAssets = useMemo(() => {
    if (!sortConfig) return displayAssets;
    const { key, direction } = sortConfig;
    const factor = direction === 'asc' ? 1 : -1;
    return [...displayAssets].sort((a, b) => {
      if (key === 'shareOfTotal') {
        return (shareOfTotalOf(a) - shareOfTotalOf(b)) * factor;
      }
      const av = a[key];
      const bv = b[key];
      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv) * factor;
      }
      return (((av as number | null) ?? 0) - ((bv as number | null) ?? 0)) * factor;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayAssets, sortConfig, totalEvaluationKrw]);

  const filteredAssets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return sortedAssets;
    return sortedAssets.filter(a => a.symbol.toLowerCase().includes(query) || a.name.toLowerCase().includes(query));
  }, [sortedAssets, searchQuery]);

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

  const fetchGroups = async () => {
    try {
      setGroups(await getHoldingGroups());
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 목록을 불러오지 못했습니다.'));
    }
  };

  const fetchCashInfo = () => {
    getExchangeBalance().then(setCashBalance).catch(() => {});
    getUsdKrwRate().then(r => setUsdKrwRate(r.rate)).catch(() => {});
    getCashGroup().then(setCashGroup).catch(() => {});
  };

  useEffect(() => {
    fetchAssets();
    fetchGroups();
    fetchCashInfo();
    // Settings에서 설정한 주기로 조용히 새로고침 (0이면 자동 새로고침 끄기)
    const ms = getPollingIntervalMs();
    if (ms <= 0) return;
    const interval = setInterval(() => {
      fetchAssets(true);
      fetchCashInfo();
    }, ms);
    return () => clearInterval(interval);
  }, []);

  // 그룹별로 묶어서 보여주기 (정렬 순서는 유지, 그룹 생성 순 -> 마지막에 미분류)
  const groupedSections = useMemo(() => {
    const byGroup = new Map<number | null, AssetSummary[]>();
    for (const asset of filteredAssets) {
      const key = asset.groupId;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key)!.push(asset);
    }

    const sections: { groupId: number | null; name: string; assets: AssetSummary[] }[] = [];
    for (const g of groups) {
      const members = byGroup.get(g.id);
      if (members && members.length > 0) {
        sections.push({ groupId: g.id, name: g.name, assets: members });
      }
    }
    const ungrouped = byGroup.get(null);
    if (ungrouped && ungrouped.length > 0) {
      sections.push({ groupId: null, name: '미분류', assets: ungrouped });
    }
    return sections;
  }, [filteredAssets, groups]);

  const groupSummary = (groupAssets: AssetSummary[]) => {
    const purchase = groupAssets.reduce((sum, a) => sum + a.purchaseAmountKrw, 0);
    const evaluation = groupAssets.reduce((sum, a) => sum + a.evaluationAmountKrw, 0);
    const profitLoss = evaluation - purchase;
    const profitRate = purchase > 0 ? (profitLoss / purchase) * 100 : 0;
    const shareOfTotal = totalEvaluationKrw > 0 ? (evaluation / totalEvaluationKrw) * 100 : 0;
    // USD 종목은 원화 환산액(profitLoss)에 이미 포함돼있지만, 원화 손익만으론 USD 종목의 실제
    // 손익 규모가 안 보이므로 USD 종목분만 따로(달러 표시 그대로) 합산해서 같이 보여준다.
    const profitLossUsd = groupAssets.filter(a => a.currency === 'USD').reduce((sum, a) => sum + a.totalProfitLoss, 0);
    return { profitLoss, profitRate, shareOfTotal, profitLossUsd };
  };

  const groupKey = (groupId: number | null) => String(groupId ?? 'ungrouped');

  const toggleGroupCollapsed = (groupId: number | null) => {
    const key = groupKey(groupId);
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setError(null);
    setCreatingGroup(true);
    try {
      await createHoldingGroup(newGroupName.trim());
      setNewGroupName('');
      await fetchGroups();
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 추가에 실패했습니다.'));
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleRenameGroup = async (id: number) => {
    if (!renameValue.trim()) return;
    setError(null);
    try {
      await renameHoldingGroup(id, renameValue.trim());
      setRenamingGroupId(null);
      await fetchGroups();
      await fetchAssets(true);
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 이름 변경에 실패했습니다.'));
    }
  };

  const handleDeleteGroup = async (id: number) => {
    setError(null);
    try {
      await deleteHoldingGroup(id);
      setConfirmingDeleteGroupId(null);
      await fetchGroups();
      await fetchAssets(true);
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 삭제에 실패했습니다.'));
    }
  };

  const handleAssignGroup = async (assetId: number, groupId: number | null) => {
    setError(null);
    try {
      const updated = await assignAssetGroup(assetId, groupId);
      setAssets(prev => prev.map(a => (a.id === assetId ? updated : a)));
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 배정에 실패했습니다.'));
    }
  };

  const handleAssignCashGroup = async (currency: 'KRW' | 'USD', groupId: number | null) => {
    setError(null);
    try {
      setCashGroup(await updateCashGroup(currency, groupId));
    } catch (err) {
      setError(extractErrorMessage(err, '그룹 배정에 실패했습니다.'));
    }
  };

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

  const handleMeritzSync = async () => {
    setMeritzSyncing(true);
    setError(null);
    try {
      const result = await syncMeritzPortfolio();
      if (result?.status === 'ERROR') {
        setError(result.message || '메리츠 동기화에 실패했습니다.');
      }
      await fetchAssets();
    } catch (err) {
      setError(extractErrorMessage(err, '메리츠 동기화에 실패했습니다.'));
    } finally {
      setMeritzSyncing(false);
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
    setPriceForm({ lastPrice: String(asset.lastPrice), averagePurchasePrice: String(asset.averagePurchasePrice) });
    setPriceError(null);
  };

  const handleSavePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAsset) return;
    setPriceError(null);
    const lastPrice = Number(priceForm.lastPrice);
    const averagePurchasePrice = Number(priceForm.averagePurchasePrice);
    if (!priceForm.lastPrice || lastPrice < 0) {
      setPriceError('현재가를 입력해주세요.');
      return;
    }
    if (!priceForm.averagePurchasePrice || averagePurchasePrice < 0) {
      setPriceError('평단가를 입력해주세요.');
      return;
    }
    setSavingPrice(true);
    try {
      await updateManualAsset(editingAsset.symbol, { lastPrice, averagePurchasePrice });
      await fetchAssets();
      setEditingAsset(null);
    } catch (err) {
      setPriceError(extractErrorMessage(err, '현재가/평단가 저장에 실패했습니다.'));
    } finally {
      setSavingPrice(false);
    }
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

  const overallSummary = groupSummary(groupedSections.flatMap(section => section.assets));

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-sm">{error}</div>
      )}

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm min-h-[200px]">
        <div className="flex flex-wrap justify-between items-center mb-1 gap-3">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 shrink-0">보유 자산</h3>
          <div className="flex gap-2 items-center flex-wrap">
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="종목명/심볼 검색"
              className="w-full sm:w-56 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg px-3 py-1 text-sm"
            />
            <button
              onClick={handleSync}
              disabled={syncing}
              className="px-3 py-1 bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded-lg text-sm hover:bg-blue-100 dark:hover:bg-blue-900 transition disabled:opacity-50"
            >
              {syncing ? '동기화 중...' : '토스 동기화'}
            </button>
            <button
              onClick={handleMeritzSync}
              disabled={meritzSyncing}
              className="px-3 py-1 bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400 rounded-lg text-sm hover:bg-rose-100 dark:hover:bg-rose-900 transition disabled:opacity-50"
            >
              {meritzSyncing ? '동기화 중...' : '메리츠 동기화'}
            </button>
            <button
              onClick={() => fetchAssets()}
              className="px-3 py-1 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition"
            >
              새로고침
            </button>
          </div>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-3">현금(KRW/USD) 잔액은 환전 탭에서 등록한 값이 자동으로 반영됩니다.</p>

        {!loading && filteredAssets.length > 0 && (
          <div className="flex items-center gap-4 text-sm mb-4 p-3 bg-gray-50 dark:bg-gray-800/60 rounded-xl">
            <span className="text-gray-500 dark:text-gray-400">전체 평가손익</span>
            <span className={`font-semibold ${overallSummary.profitLoss >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
              {formatProfitLoss(overallSummary.profitLoss, 'KRW')}
            </span>
            {overallSummary.profitLossUsd !== 0 && (
              <span className={`font-semibold ${overallSummary.profitLossUsd >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                {formatProfitLoss(overallSummary.profitLossUsd, 'USD')}
              </span>
            )}
            <span className={`font-semibold ${overallSummary.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
              {overallSummary.profitRate >= 0 ? '+' : ''}{overallSummary.profitRate.toFixed(2)}%
            </span>
          </div>
        )}

        {loading && <div className="p-8 text-gray-700 dark:text-gray-300">불러오는 중...</div>}

        {!loading && displayAssets.length === 0 && (
          <div className="p-8 text-gray-500 dark:text-gray-400">등록된 자산이 없습니다.</div>
        )}

        {!loading && displayAssets.length > 0 && filteredAssets.length === 0 && (
          <div className="p-8 text-gray-500 dark:text-gray-400">검색 결과가 없습니다.</div>
        )}

        {!loading && filteredAssets.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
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
                      {idx === 0 && <th className="px-4 py-3">그룹</th>}
                    </React.Fragment>
                  ))}
                  <th className="px-4 py-3">수동 차감</th>
                </tr>
              </thead>
              <tbody>
                {groupedSections.map(section => {
                  const summary = groupSummary(section.assets);
                  const collapsed = collapsedGroups.has(groupKey(section.groupId));
                  return (
                    <React.Fragment key={section.groupId ?? 'ungrouped'}>
                      <tr
                        onClick={() => toggleGroupCollapsed(section.groupId)}
                        className="bg-gray-50 dark:bg-gray-800/60 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                      >
                        <td colSpan={COLUMNS.length + 3} className="px-4 py-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              {collapsed ? (
                                <ChevronRight size={14} className="text-gray-400 dark:text-gray-500" />
                              ) : (
                                <ChevronDown size={14} className="text-gray-400 dark:text-gray-500" />
                              )}
                              <span className="font-semibold text-gray-900 dark:text-gray-100">{section.name}</span>
                              <span className="text-xs text-gray-400 dark:text-gray-500">{section.assets.length}종목</span>
                              <span className="text-xs text-gray-400 dark:text-gray-500">· 전체 비중 {summary.shareOfTotal.toFixed(1)}%</span>
                            </div>
                            <div className="flex items-center gap-4 text-sm">
                              <span className="text-gray-500 dark:text-gray-400">
                                평가손익 {formatProfitLoss(summary.profitLoss, 'KRW')}
                              </span>
                              {summary.profitLossUsd !== 0 && (
                                <span className="text-gray-500 dark:text-gray-400">
                                  {formatProfitLoss(summary.profitLossUsd, 'USD')}
                                </span>
                              )}
                              <span className={`font-semibold ${summary.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                                {summary.profitRate >= 0 ? '+' : ''}{summary.profitRate.toFixed(2)}%
                              </span>
                            </div>
                          </div>
                        </td>
                      </tr>
                      {!collapsed && section.assets.map(asset => (
                <tr
                  key={asset.id}
                  onClick={() => asset.source !== 'CASH' && setSelectedAsset(asset)}
                  className={`border-b border-gray-50 dark:border-gray-800/60 transition-colors ${asset.source === 'CASH' ? '' : 'cursor-pointer hover:bg-gray-50/70 dark:hover:bg-gray-800/40'}`}
                >
                  <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">
                    <div className="flex items-center gap-2">
                      <StockLogo src={asset.logoUrl} alt={asset.name} />
                      <span>
                        {asset.name}
                        <span className="text-gray-400 dark:text-gray-500 ml-1">({asset.symbol})</span>
                      </span>
                    </div>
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
                        {asset.source !== 'CASH' && (
                          <button
                            onClick={() => openClassificationEdit(asset)}
                            className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
                            title="분류 수정"
                          >
                            <Pencil size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-4" onClick={e => e.stopPropagation()}>
                      <select
                        value={asset.groupId ?? ''}
                        onChange={e => {
                          const groupId = e.target.value ? Number(e.target.value) : null;
                          if (asset.source === 'CASH') {
                            handleAssignCashGroup(asset.currency as 'KRW' | 'USD', groupId);
                          } else {
                            handleAssignGroup(asset.id, groupId);
                          }
                        }}
                        className="text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-1 py-0.5 text-gray-500 dark:text-gray-400"
                      >
                        <option value="">미분류</option>
                        {groups.map(g => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2 py-1 rounded-md text-xs font-medium ${SOURCE_STYLES[asset.source] ?? 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}>
                        {asset.source}
                      </span>
                    </td>
                    <td className="px-4 py-4">{asset.quantity.toLocaleString()}</td>
                    <td className="px-4 py-4">{asset.source === 'CASH' ? '-' : asset.averagePurchasePrice.toLocaleString()}</td>
                    <td className="px-4 py-4">{asset.source === 'CASH' ? '-' : asset.lastPrice.toLocaleString()}</td>
                    <td
                      className={`px-4 py-4 font-medium ${
                        asset.dailyChangeRate == null
                          ? 'text-gray-400 dark:text-gray-500'
                          : asset.dailyChangeRate >= 0
                            ? 'text-red-500 dark:text-red-400'
                            : 'text-blue-500 dark:text-blue-400'
                      }`}
                    >
                      {asset.dailyChangeRate == null ? '-' : `${asset.dailyChangeRate >= 0 ? '+' : ''}${asset.dailyChangeRate.toFixed(2)}%`}
                    </td>
                    <td className={`px-4 py-4 font-medium ${asset.totalProfitLoss >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {formatProfitLoss(asset.totalProfitLoss, asset.currency)}
                    </td>
                    <td className={`px-4 py-4 font-medium ${asset.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {asset.profitRate.toFixed(2)}%
                    </td>
                    <td className="px-4 py-4 text-gray-700 dark:text-gray-300">
                      {shareOfTotalOf(asset).toFixed(1)}%
                    </td>
                    <td className="px-4 py-4" onClick={e => e.stopPropagation()}>
                      {asset.source !== 'TOSS' && asset.source !== 'MERITZ' && asset.source !== 'CASH' ? (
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
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && filteredAssets.length > 0 && (
          <div className="md:hidden space-y-3">
            {groupedSections.map(section => {
              const summary = groupSummary(section.assets);
              const collapsed = collapsedGroups.has(groupKey(section.groupId));
              return (
                <div key={section.groupId ?? 'ungrouped'} className="space-y-2">
                  <div
                    onClick={() => toggleGroupCollapsed(section.groupId)}
                    className="flex items-center justify-between gap-2 bg-gray-50 dark:bg-gray-800/60 rounded-lg px-3 py-2 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {collapsed ? (
                        <ChevronRight size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
                      ) : (
                        <ChevronDown size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
                      )}
                      <span className="font-semibold text-gray-900 dark:text-gray-100 truncate">{section.name}</span>
                      <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0">{section.assets.length}종목 · {summary.shareOfTotal.toFixed(1)}%</span>
                    </div>
                    <span className={`text-xs font-semibold shrink-0 ${summary.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {summary.profitRate >= 0 ? '+' : ''}{summary.profitRate.toFixed(2)}%
                    </span>
                  </div>

                  {!collapsed && section.assets.map(asset => (
                    <div
                      key={asset.id}
                      onClick={() => asset.source !== 'CASH' && setSelectedAsset(asset)}
                      className={`rounded-xl border border-gray-100 dark:border-gray-800 p-3 ${asset.source === 'CASH' ? '' : 'active:bg-gray-50 dark:active:bg-gray-800/40'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <StockLogo src={asset.logoUrl} alt={asset.name} />
                          <div className="min-w-0">
                            <div className="font-medium text-gray-900 dark:text-gray-100 truncate">
                              {asset.name}
                              <span className="text-gray-400 dark:text-gray-500 ml-1">({asset.symbol})</span>
                            </div>
                            <div className="flex items-center gap-1 mt-0.5">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${SOURCE_STYLES[asset.source] ?? 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}>
                                {asset.source}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${ASSET_TYPE_STYLES[asset.assetType] ?? ASSET_TYPE_STYLES.UNKNOWN}`}>
                                {asset.assetType}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-medium text-gray-900 dark:text-gray-100">
                            {asset.source === 'CASH' ? '-' : asset.lastPrice.toLocaleString()}
                          </div>
                          <div
                            className={`text-xs font-medium ${
                              asset.dailyChangeRate == null
                                ? 'text-gray-400 dark:text-gray-500'
                                : asset.dailyChangeRate >= 0
                                  ? 'text-red-500 dark:text-red-400'
                                  : 'text-blue-500 dark:text-blue-400'
                            }`}
                          >
                            {asset.dailyChangeRate == null ? '-' : `${asset.dailyChangeRate >= 0 ? '+' : ''}${asset.dailyChangeRate.toFixed(2)}%`}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-x-2 gap-y-1.5 mt-3 text-xs">
                        <div>
                          <div className="text-gray-400 dark:text-gray-500">수량</div>
                          <div className="text-gray-700 dark:text-gray-300">{asset.quantity.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-gray-400 dark:text-gray-500">평가손익</div>
                          <div className={`font-medium ${asset.totalProfitLoss >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                            {formatProfitLoss(asset.totalProfitLoss, asset.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-gray-400 dark:text-gray-500">수익률</div>
                          <div className={`font-medium ${asset.profitRate >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                            {asset.profitRate.toFixed(2)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-gray-400 dark:text-gray-500">비중</div>
                          <div className="text-gray-700 dark:text-gray-300">{shareOfTotalOf(asset).toFixed(1)}%</div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-gray-50 dark:border-gray-800/60" onClick={e => e.stopPropagation()}>
                        <select
                          value={asset.groupId ?? ''}
                          onChange={e => {
                            const groupId = e.target.value ? Number(e.target.value) : null;
                            if (asset.source === 'CASH') {
                              handleAssignCashGroup(asset.currency as 'KRW' | 'USD', groupId);
                            } else {
                              handleAssignGroup(asset.id, groupId);
                            }
                          }}
                          className="text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-1 py-0.5 text-gray-500 dark:text-gray-400"
                        >
                          <option value="">미분류</option>
                          {groups.map(g => (
                            <option key={g.id} value={g.id}>{g.name}</option>
                          ))}
                        </select>
                        {asset.source !== 'CASH' && (
                          <button
                            onClick={() => openClassificationEdit(asset)}
                            className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
                            title="분류 수정"
                          >
                            <Pencil size={14} />
                          </button>
                        )}
                      </div>

                      {asset.source !== 'TOSS' && asset.source !== 'MERITZ' && asset.source !== 'CASH' && (
                        <div className="flex gap-1 mt-2" onClick={e => e.stopPropagation()}>
                          <input
                            type="number"
                            step="any"
                            max={asset.manualQuantity}
                            placeholder={`수량 (최대 ${asset.manualQuantity.toLocaleString()})`}
                            value={reduceQty[asset.symbol] ?? ''}
                            onChange={e => setReduceQty(prev => ({ ...prev, [asset.symbol]: e.target.value }))}
                            className="flex-1 min-w-0 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-1.5 text-xs"
                          />
                          <button
                            onClick={() => handleReduce(asset.symbol)}
                            className="px-2.5 py-1 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs shrink-0 hover:bg-red-100 dark:hover:bg-red-900 transition"
                          >
                            차감
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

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

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">보유 자산 그룹</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">종목끼리 묶어서 이름을 붙이면, 아래 보유 자산 표에서 그룹별로 묶어서 합산 수익률을 볼 수 있어요.</p>
        <form onSubmit={handleCreateGroup} className="flex gap-2 mb-4">
          <input
            value={newGroupName}
            onChange={e => setNewGroupName(e.target.value)}
            placeholder="예: 배당주"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={creatingGroup}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {creatingGroup ? '추가 중...' : '그룹 추가'}
          </button>
        </form>

        {groups.length === 0 ? (
          <p className="text-sm text-gray-400 dark:text-gray-500">아직 만든 그룹이 없어요.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {groups.map(g => (
              <div key={g.id} className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 dark:bg-gray-800 rounded-lg">
                {renamingGroupId === g.id ? (
                  <>
                    <input
                      value={renameValue}
                      onChange={e => setRenameValue(e.target.value)}
                      className="w-24 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded px-1 py-0.5 text-sm text-gray-900 dark:text-gray-100"
                      autoFocus
                    />
                    <button onClick={() => handleRenameGroup(g.id)} title="저장" className="text-green-600 dark:text-green-400 hover:opacity-70">
                      <Check size={14} />
                    </button>
                    <button onClick={() => setRenamingGroupId(null)} title="취소" className="text-gray-400 dark:text-gray-500 hover:opacity-70">
                      <X size={14} />
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-sm text-gray-700 dark:text-gray-300">{g.name}</span>
                    <button
                      onClick={() => {
                        setRenamingGroupId(g.id);
                        setRenameValue(g.name);
                      }}
                      title="이름 변경"
                      className="text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-300 transition-colors"
                    >
                      <Pencil size={12} />
                    </button>
                    {confirmingDeleteGroupId === g.id ? (
                      <button onClick={() => handleDeleteGroup(g.id)} title="삭제 확인" className="text-red-600 dark:text-red-400 hover:opacity-70">
                        <Check size={12} />
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmingDeleteGroupId(g.id)}
                        title="삭제"
                        className="text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </>
                )}
              </div>
            ))}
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

            {editingAsset.source === 'MANUAL' && (
              <form onSubmit={handleSavePrice} className="space-y-3 mt-5 pt-5 border-t border-gray-100 dark:border-gray-800">
                <div>
                  <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">현재가 / 평단가 수정</h5>
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">
                    수동 등록 자산은 토스에서 시세가 안 들어와서 직접 최신화해야 해요.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">현재가</label>
                    <input
                      value={priceForm.lastPrice}
                      onChange={e => setPriceForm({ ...priceForm, lastPrice: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">평단가</label>
                    <input
                      value={priceForm.averagePurchasePrice}
                      onChange={e => setPriceForm({ ...priceForm, averagePurchasePrice: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                </div>
                {priceError && <p className="text-xs text-red-600 dark:text-red-400">{priceError}</p>}
                <button
                  type="submit"
                  disabled={savingPrice}
                  className="w-full px-4 py-2 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:opacity-90 transition disabled:opacity-50"
                >
                  {savingPrice ? '저장 중...' : '현재가/평단가 저장'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {selectedAsset && (
        <StockDetailModal
          asset={selectedAsset}
          onClose={() => {
            setSelectedAsset(null);
            // 모달에서 거래했을 수 있으니(자동 동기화는 걸려있음) 목록도 최신화해서 보여준다.
            fetchAssets(true);
          }}
        />
      )}
    </div>
  );
};

export default AssetManager;
