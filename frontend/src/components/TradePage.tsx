import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, Search, Sparkles, TrendingUp, X } from 'lucide-react';
import {
  getStockLookup,
  getRankings,
  parseNaturalLanguageOrder,
  placeOrder,
  placeMeritzOrder,
  syncTossPortfolio,
  syncCashFromToss,
  syncMeritzPortfolio,
  syncCashFromMeritz,
  type NaturalLanguageOrderDraft,
  type StockLookupEntry,
  type RankingEntry,
  type RankingType,
  type RankingDuration,
} from '../api';
import StockTradePanel from './StockTradePanel';
import MeritzTradePanel, { MERITZ_EXCHANGES } from './MeritzTradePanel';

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

const RANKING_TYPE_LABELS: Record<RankingType, string> = {
  MARKET_TRADING_AMOUNT: '거래대금 상위',
  MARKET_TRADING_VOLUME: '거래량 상위',
  TOP_GAINERS: '급등',
  TOP_LOSERS: '급락',
  TOSS_SECURITIES_TRADING_AMOUNT: '토스 거래대금 상위',
  TOSS_SECURITIES_TRADING_VOLUME: '토스 거래량 상위',
};

const DURATION_LABELS: Record<RankingDuration, string> = {
  realtime: '실시간',
  '1d': '1일',
  '1w': '1주',
  '1mo': '1개월',
  '3mo': '3개월',
  '6mo': '6개월',
  '1y': '1년',
};

const formatPrice = (v: string | number | null | undefined, currency: string) => {
  if (v == null) return '-';
  const n = Number(v);
  return currency === 'USD' ? `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `₩${Math.trunc(n).toLocaleString()}`;
};

type SelectedStock = { symbol: string; name: string; currency: string; lastPrice: string | null };

type OrderPrefill = {
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  quantity?: number;
  price?: number;
  exchange?: 'NASDAQ' | 'NYSE' | 'AMEX';
};

// 수량(+지정가면 가격, 메리츠 해외종목이면 거래소)까지 다 있어야 빠른 확인 팝업으로 바로 주문할 수
// 있다. 하나라도 비어 있으면 차트/호가가 있는 기존 주문 화면으로 보내서 직접 채우게 한다 - 특히
// 거래소는 틀리면 다른 종목으로 체결될 수 있어서 자동으로 확인 안 됐으면 절대 그냥 진행하면 안 된다.
const isNlDraftComplete = (draft: NaturalLanguageOrderDraft) =>
  draft.symbolVerified &&
  draft.quantity != null &&
  draft.quantity > 0 &&
  (draft.orderType === 'MARKET' || (draft.price != null && draft.price > 0)) &&
  (draft.broker !== 'MERITZ' || draft.market !== 'US' || draft.exchange != null);

const TradePage: React.FC = () => {
  // 심볼 조회
  const [symbolInput, setSymbolInput] = useState('');
  const [lookupResults, setLookupResults] = useState<StockLookupEntry[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // 자연어 주문 - "해석"만 하는 단계. 실제 주문은 사람이 직접 확인해야 나간다.
  const [nlText, setNlText] = useState('');
  const [nlDraft, setNlDraft] = useState<NaturalLanguageOrderDraft | null>(null);
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);

  // 차트/호가 없이 요약만 보여주는 빠른 확인 팝업 (수량/가격까지 다 채워진 draft만 여기로 옴)
  const [nlConfirmDraft, setNlConfirmDraft] = useState<NaturalLanguageOrderDraft | null>(null);
  const [nlSubmitting, setNlSubmitting] = useState(false);
  const [nlSubmitError, setNlSubmitError] = useState<string | null>(null);
  const [nlSubmitResult, setNlSubmitResult] = useState<{ orderId: string } | null>(null);

  // 랭킹
  const [marketCountry, setMarketCountry] = useState<'KR' | 'US'>('KR');
  const [rankingType, setRankingType] = useState<RankingType>('MARKET_TRADING_AMOUNT');
  const [duration, setDuration] = useState<RankingDuration>('realtime');
  const [rankings, setRankings] = useState<RankingEntry[]>([]);
  const [rankingsLoading, setRankingsLoading] = useState(false);
  const [rankingsError, setRankingsError] = useState<string | null>(null);

  const [selected, setSelected] = useState<SelectedStock | null>(null);
  const [broker, setBroker] = useState<'TOSS' | 'MERITZ'>('TOSS');
  // 랭킹/심볼조회로 연 모달은 매수 전용(기존 동작 유지), 자연어 주문으로 연 모달만 매도도 허용한다.
  const [modalAllowSell, setModalAllowSell] = useState(false);
  const [orderPrefill, setOrderPrefill] = useState<OrderPrefill | null>(null);

  const noRealtimeDuration = rankingType === 'TOP_GAINERS' || rankingType === 'TOP_LOSERS';
  useEffect(() => {
    if (noRealtimeDuration && duration === 'realtime') setDuration('1d');
  }, [noRealtimeDuration, duration]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const symbols = symbolInput.trim().toUpperCase();
    if (!symbols) return;
    setLookupLoading(true);
    setLookupError(null);
    try {
      setLookupResults(await getStockLookup(symbols));
    } catch (err) {
      setLookupError(extractErrorMessage(err, '종목 조회에 실패했습니다.'));
      setLookupResults([]);
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setRankingsLoading(true);
    setRankingsError(null);
    getRankings({ type: rankingType, marketCountry, duration, count: 50 })
      .then(setRankings)
      .catch(err => {
        if (axios.isCancel(err)) return;
        setRankingsError(extractErrorMessage(err, '랭킹을 불러오지 못했습니다.'));
        setRankings([]);
      })
      .finally(() => setRankingsLoading(false));
    return () => controller.abort();
  }, [marketCountry, rankingType, duration]);

  const selectStock = (stock: SelectedStock) => {
    setModalAllowSell(false);
    setOrderPrefill(null);
    setSelected(stock);
  };

  const handleParseNl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlText.trim()) return;
    setNlError(null);
    setNlDraft(null);
    setNlLoading(true);
    try {
      setNlDraft(await parseNaturalLanguageOrder(nlText.trim()));
    } catch (err) {
      setNlError(extractErrorMessage(err, '해석에 실패했습니다.'));
    } finally {
      setNlLoading(false);
    }
  };

  // 차트/호가가 있는 기존 주문 화면을 그 값으로 미리 채워서 열기 (수량/가격을 직접 고치고 싶을 때의 경로)
  const handleOpenNlDraftFull = () => {
    if (!nlDraft) return;
    setBroker(nlDraft.broker);
    setModalAllowSell(true);
    setOrderPrefill({
      side: nlDraft.side,
      orderType: nlDraft.orderType,
      quantity: nlDraft.quantity ?? undefined,
      price: nlDraft.price ?? undefined,
      exchange: nlDraft.exchange ?? undefined,
    });
    setSelected({
      symbol: nlDraft.symbol,
      name: nlDraft.name || nlDraft.symbol,
      currency: nlDraft.currency || (nlDraft.market === 'US' ? 'USD' : 'KRW'),
      lastPrice: nlDraft.lastPrice != null ? String(nlDraft.lastPrice) : null,
    });
  };

  const handleOpenNlQuickConfirm = () => {
    if (!nlDraft) return;
    setNlSubmitError(null);
    setNlSubmitResult(null);
    setNlConfirmDraft(nlDraft);
  };

  const handleSubmitNlOrder = async () => {
    if (!nlConfirmDraft || nlConfirmDraft.quantity == null) return;
    const draft = nlConfirmDraft;
    setNlSubmitting(true);
    setNlSubmitError(null);
    try {
      let orderId: string;
      if (draft.broker === 'TOSS') {
        const result = await placeOrder({
          symbol: draft.symbol,
          side: draft.side,
          orderType: draft.orderType,
          quantity: String(draft.quantity),
          price: draft.orderType === 'LIMIT' && draft.price != null ? String(draft.price) : undefined,
        });
        orderId = result.orderId;
      } else {
        const overseas = draft.market === 'US';
        const oderClsCode = draft.orderType === 'MARKET' ? '05' : '01';
        let result: Record<string, unknown>;
        if (overseas) {
          const exch = MERITZ_EXCHANGES.find(e => e.value === draft.exchange) ?? MERITZ_EXCHANGES[0];
          result = await placeMeritzOrder(draft.side, true, {
            ovrs_stck_symb_iscd: draft.symbol,
            ovrs_exch_vndr_idno: exch.orderCode,
            oder_cls_code: oderClsCode,
            oder_cond_cls_code: '0',
            odqt: String(draft.quantity),
            ovrs_stck_oder_prc: draft.orderType === 'MARKET' ? '0' : String(draft.price),
          });
        } else {
          result = await placeMeritzOrder(draft.side, false, {
            iscd: `A${draft.symbol}`,
            oder_unpr: draft.orderType === 'MARKET' ? '0' : String(draft.price),
            odqt: String(draft.quantity),
            oder_cls_code: oderClsCode,
            oder_cond_cls_code: '0',
            orgl_oder_no: 0,
            whol_rctf_cncl_yn: 'N',
            exch_kind_code: '01',
          });
        }
        orderId = String(result.oder_no ?? '');
      }
      setNlSubmitResult({ orderId });
      setNlDraft(null);
      setNlText('');
      // 체결 후 보유종목/잔액을 자동으로 동기화해서, 매번 수동으로 동기화 버튼을 누를 필요 없게 한다.
      if (draft.broker === 'TOSS') {
        syncTossPortfolio().catch(() => {});
        syncCashFromToss().catch(() => {});
      } else {
        syncMeritzPortfolio().catch(() => {});
        syncCashFromMeritz().catch(() => {});
      }
    } catch (err) {
      setNlSubmitError(extractErrorMessage(err, '주문 생성에 실패했습니다.'));
    } finally {
      setNlSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
          <Sparkles size={18} className="text-purple-500" /> 자연어로 주문하기
        </h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          문장을 해석만 해요(Settings에서 고른 LLM 사용). 실제 주문은 아래에서 내용을 확인하고 기존 주문 화면에서 직접 검토·실행해야 나갑니다.
        </p>
        <form onSubmit={handleParseNl} className="flex gap-2 mb-3">
          <input
            value={nlText}
            onChange={e => setNlText(e.target.value)}
            placeholder="예: 삼성전자 10주 시장가로 사줘"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={nlLoading}
            className="px-4 py-2 bg-purple-600 text-white rounded-lg text-sm font-medium hover:bg-purple-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {nlLoading ? '해석 중...' : '해석하기'}
          </button>
        </form>

        {nlError && (
          <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{nlError}</div>
        )}

        {nlDraft && (
          <div className="p-4 bg-gray-50 dark:bg-gray-800 rounded-xl text-sm space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="font-medium text-gray-900 dark:text-gray-100">
                {nlDraft.broker === 'TOSS' ? '토스' : '메리츠'} · {nlDraft.side === 'BUY' ? '매수' : '매도'} ·{' '}
                {nlDraft.name || nlDraft.symbol} <span className="text-gray-400 dark:text-gray-500">({nlDraft.symbol})</span>
              </p>
              {nlDraft.symbolVerified ? (
                <span className="text-xs text-green-600 dark:text-green-400 whitespace-nowrap">종목 확인됨</span>
              ) : (
                <span className="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap">종목 확인 안 됨</span>
              )}
            </div>
            <p className="text-gray-500 dark:text-gray-400 text-xs">
              {nlDraft.orderType === 'MARKET' ? '시장가' : `지정가 @ ${nlDraft.price ?? '?'}`}
              {' · '}수량 {nlDraft.quantity != null ? `${nlDraft.quantity}주` : '미정 (직접 입력 필요)'}
              {nlDraft.exchange && ` · ${nlDraft.exchange}`}
              {nlDraft.lastPrice != null && ` · 현재가 ${nlDraft.lastPrice.toLocaleString()} ${nlDraft.currency}`}
              {nlDraft.orderType === 'MARKET' && nlDraft.lastPrice != null && nlDraft.quantity != null &&
                ` · 추정 금액 ${formatPrice(nlDraft.lastPrice * nlDraft.quantity, nlDraft.currency || (nlDraft.market === 'US' ? 'USD' : 'KRW'))}`}
            </p>
            {nlDraft.ambiguous && nlDraft.notes && (
              <p className="text-amber-600 dark:text-amber-400 text-xs">⚠ {nlDraft.notes}</p>
            )}
            {!nlDraft.symbolVerified && (
              <p className="text-amber-600 dark:text-amber-400 text-xs">
                종목을 확인하지 못했습니다. 토스 연동 상태를 확인하거나, 아래 "심볼로 종목 조회"에서 직접 찾아 열어주세요.
              </p>
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleOpenNlQuickConfirm}
                disabled={!isNlDraftComplete(nlDraft)}
                className="px-4 py-2 bg-purple-600 text-white rounded-lg text-sm font-medium hover:bg-purple-700 transition disabled:opacity-50"
              >
                빠른 확인으로 주문하기
              </button>
              <button
                type="button"
                onClick={handleOpenNlDraftFull}
                disabled={!nlDraft.symbolVerified}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50"
              >
                직접 수정해서 열기
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
          <Search size={18} className="text-blue-600 dark:text-blue-400" /> 심볼로 종목 조회
        </h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          토스 API는 종목명 자유 검색을 지원하지 않아, 정확한 심볼(예: AAPL, 005930)로만 조회할 수 있어요. 모르면 아래 랭킹에서 찾아보세요.
        </p>
        <form onSubmit={handleLookup} className="flex gap-2 mb-4">
          <input
            value={symbolInput}
            onChange={e => setSymbolInput(e.target.value)}
            placeholder="AAPL, 005930"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={lookupLoading}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {lookupLoading ? '조회 중...' : '조회'}
          </button>
        </form>

        {lookupError && (
          <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{lookupError}</div>
        )}

        {lookupResults.length > 0 && (
          <div className="space-y-2">
            {lookupResults.map(stock => (
              <div
                key={stock.symbol}
                className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-xl"
              >
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {stock.name} <span className="text-gray-400 dark:text-gray-500">({stock.symbol})</span>
                  </p>
                  <p className="text-xs text-gray-400 dark:text-gray-500">
                    {stock.market} · {stock.status} · {formatPrice(stock.lastPrice, stock.currency)}
                  </p>
                </div>
                <button
                  onClick={() => selectStock({ symbol: stock.symbol, name: stock.name, currency: stock.currency, lastPrice: stock.lastPrice })}
                  className="px-3 py-1.5 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-sm font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                >
                  매수하기
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
          <TrendingUp size={18} className="text-emerald-500" /> 종목 랭킹
        </h3>
        <div className="flex flex-wrap gap-2 mb-4">
          <select value={marketCountry} onChange={e => setMarketCountry(e.target.value as 'KR' | 'US')} className={`${inputClass} w-auto`}>
            <option value="KR">국내</option>
            <option value="US">미국</option>
          </select>
          <select value={rankingType} onChange={e => setRankingType(e.target.value as RankingType)} className={`${inputClass} w-auto`}>
            {Object.entries(RANKING_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <select value={duration} onChange={e => setDuration(e.target.value as RankingDuration)} className={`${inputClass} w-auto`}>
            {Object.entries(DURATION_LABELS)
              .filter(([value]) => !noRealtimeDuration || value !== 'realtime')
              .map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
          </select>
        </div>

        {rankingsError && (
          <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{rankingsError}</div>
        )}

        {rankingsLoading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}

        {!rankingsLoading && rankings.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">종목</th>
                  <th className="px-3 py-2">현재가</th>
                  <th className="px-3 py-2">등락률</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {rankings.map(r => (
                  <tr key={r.symbol} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-3 py-3 text-gray-400 dark:text-gray-500">{r.rank}</td>
                    <td className="px-3 py-3 text-gray-900 dark:text-gray-100 font-medium">
                      {r.name} <span className="text-gray-400 dark:text-gray-500">({r.symbol})</span>
                    </td>
                    <td className="px-3 py-3">{formatPrice(r.price.lastPrice, r.currency)}</td>
                    <td className={`px-3 py-3 font-medium ${Number(r.price.changeRate) >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {(Number(r.price.changeRate) * 100).toFixed(2)}%
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button
                        onClick={() => selectStock({ symbol: r.symbol, name: r.name, currency: r.currency, lastPrice: r.price.lastPrice })}
                        className="px-3 py-1 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                      >
                        매수하기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!rankingsLoading && rankings.length > 0 && (
          <div className="md:hidden space-y-2">
            {rankings.map(r => (
              <div key={r.symbol} className="flex items-center justify-between gap-2 rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0 w-4">{r.rank}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {r.name} <span className="text-gray-400 dark:text-gray-500">({r.symbol})</span>
                    </div>
                    <div className="text-xs mt-0.5">
                      <span className="text-gray-500 dark:text-gray-400">{formatPrice(r.price.lastPrice, r.currency)}</span>
                      <span className={`ml-1.5 font-medium ${Number(r.price.changeRate) >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                        {(Number(r.price.changeRate) * 100).toFixed(2)}%
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => selectStock({ symbol: r.symbol, name: r.name, currency: r.currency, lastPrice: r.price.lastPrice })}
                  className="shrink-0 px-3 py-1.5 bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 rounded-lg text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900 transition"
                >
                  매수하기
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBroker('TOSS')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${broker === 'TOSS' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  토스
                </button>
                <button
                  type="button"
                  onClick={() => setBroker('MERITZ')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition ${broker === 'MERITZ' ? 'bg-rose-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  메리츠
                </button>
              </div>
              <button onClick={() => setSelected(null)} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300">
                <X size={20} />
              </button>
            </div>
            {broker === 'TOSS' ? (
              <StockTradePanel
                key={selected.symbol}
                symbol={selected.symbol}
                name={selected.name}
                currency={selected.currency}
                lastPrice={selected.lastPrice != null ? Number(selected.lastPrice) : undefined}
                allowSell={modalAllowSell}
                initialSide={orderPrefill?.side}
                initialOrderType={orderPrefill?.orderType}
                initialQuantity={orderPrefill?.quantity}
                initialPrice={orderPrefill?.price}
              />
            ) : (
              <MeritzTradePanel
                key={selected.symbol}
                symbol={selected.symbol}
                name={selected.name}
                currency={selected.currency}
                lastPrice={selected.lastPrice != null ? Number(selected.lastPrice) : undefined}
                allowSell={modalAllowSell}
                initialSide={orderPrefill?.side}
                initialOrderType={orderPrefill?.orderType}
                initialQuantity={orderPrefill?.quantity}
                initialPrice={orderPrefill?.price}
                initialExchange={orderPrefill?.exchange}
              />
            )}
          </div>
        </div>
      )}

      {nlConfirmDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-lg p-6">
            {nlSubmitResult ? (
              <div className="space-y-4">
                <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
                  주문이 접수되었습니다. (주문번호: {nlSubmitResult.orderId})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNlConfirmDraft(null);
                    setNlSubmitResult(null);
                  }}
                  className="w-full px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                >
                  닫기
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <h4 className="text-base font-semibold text-gray-900 dark:text-gray-100">주문을 확인해주세요</h4>
                <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-xl text-sm space-y-1">
                  <p className="font-medium text-gray-900 dark:text-gray-100">
                    {nlConfirmDraft.broker === 'TOSS' ? '토스' : '메리츠'} ·{' '}
                    <span className={nlConfirmDraft.side === 'BUY' ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}>
                      {nlConfirmDraft.side === 'BUY' ? '매수' : '매도'}
                    </span>
                  </p>
                  <p className="text-gray-700 dark:text-gray-300">
                    {nlConfirmDraft.name || nlConfirmDraft.symbol} <span className="text-gray-400 dark:text-gray-500">({nlConfirmDraft.symbol})</span>
                  </p>
                  <p className="text-gray-500 dark:text-gray-400 text-xs">
                    {nlConfirmDraft.quantity}주 ·{' '}
                    {nlConfirmDraft.orderType === 'MARKET' ? '시장가' : `지정가 @ ${nlConfirmDraft.price}`}
                    {nlConfirmDraft.exchange && ` · ${nlConfirmDraft.exchange}`}
                  </p>
                  {nlConfirmDraft.orderType === 'MARKET' && nlConfirmDraft.lastPrice != null && nlConfirmDraft.quantity != null && (
                    <p className="text-gray-400 dark:text-gray-500 text-xs">
                      현재가 기준 추정 금액: {formatPrice(nlConfirmDraft.lastPrice * nlConfirmDraft.quantity, nlConfirmDraft.currency || (nlConfirmDraft.market === 'US' ? 'USD' : 'KRW'))}
                      {' '}(실제 체결가는 달라질 수 있어요)
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>실제 {nlConfirmDraft.broker === 'TOSS' ? '토스' : '메리츠'} 계좌에 체결됩니다. 값을 다시 한번 확인하세요.</span>
                </div>
                {nlSubmitError && <p className="text-xs text-red-600 dark:text-red-400">{nlSubmitError}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSubmitNlOrder}
                    disabled={nlSubmitting}
                    className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium text-white transition disabled:opacity-50 ${
                      nlConfirmDraft.side === 'BUY' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {nlSubmitting ? '실행 중...' : '실행 확인'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNlConfirmDraft(null)}
                    disabled={nlSubmitting}
                    className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50"
                  >
                    취소
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TradePage;
