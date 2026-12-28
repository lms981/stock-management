import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { AlertTriangle } from 'lucide-react';
import {
  getCandles,
  getOrders,
  placeOrder,
  cancelOrder,
  getSellableQuantity,
  getTossBuyingPower,
  getOrderbook,
  createConditionalOrder,
  getConditionalOrders,
  cancelConditionalOrder,
  syncTossPortfolio,
  syncCashFromToss,
  type Candle,
  type OrderHistoryEntry,
  type OrderStatus,
  type OrderbookResponse,
  type ConditionalOrderEntry,
} from '../api';
import CandleChart from './CandleChart';
import StockFundamentals from './StockFundamentals';

interface Props {
  symbol: string;
  name: string;
  currency: string;
  lastPrice?: number;
  holding?: { quantity: number; averagePurchasePrice: number };
  allowSell?: boolean;
  // 자연어 주문 해석 결과로 미리 채워 넣을 값 (TradePage의 draft 카드에서 전달) - 그래도 주문은
  // 여전히 사용자가 이 화면에서 "주문 검토" → "실행 확인" 두 단계를 직접 눌러야 나간다.
  initialSide?: 'BUY' | 'SELL';
  initialOrderType?: 'LIMIT' | 'MARKET';
  initialQuantity?: number;
  initialPrice?: number;
}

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

type OrderMode = 'quantity' | 'amount';

const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: '체결 대기',
  PENDING_CANCEL: '취소 대기',
  PENDING_REPLACE: '정정 대기',
  PARTIAL_FILLED: '부분 체결',
  FILLED: '체결 완료',
  CANCELED: '취소됨',
  REJECTED: '거부됨',
  CANCEL_REJECTED: '취소 거부',
  REPLACE_REJECTED: '정정 거부',
  REPLACED: '정정됨',
};

const COND_STATUS_LABELS: Record<string, string> = {
  WATCHING: '감시 중',
  PAUSED: '일시중지',
  ORDERING: '주문 생성 중',
  ORDERED: '주문 생성됨',
  COMPLETED: '완료',
  EXPIRED: '만료',
};

const STATUS_STYLES: Record<string, string> = {
  FILLED: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
  PARTIAL_FILLED: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
  PENDING: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  PENDING_CANCEL: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  PENDING_REPLACE: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  CANCELED: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
  REJECTED: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400',
  CANCEL_REJECTED: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400',
  REPLACE_REJECTED: 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400',
  REPLACED: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
};

const StockTradePanel: React.FC<Props> = ({
  symbol,
  name,
  currency,
  lastPrice,
  holding,
  allowSell = true,
  initialSide,
  initialOrderType,
  initialQuantity,
  initialPrice,
}) => {
  const [interval, setInterval] = useState<'1d' | '1m'>('1d');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const [side, setSide] = useState<'BUY' | 'SELL'>(initialSide ?? 'BUY');
  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET'>(initialOrderType ?? 'LIMIT');
  const [orderMode, setOrderMode] = useState<OrderMode>('quantity');
  const [quantity, setQuantity] = useState(initialQuantity != null ? String(initialQuantity) : '');
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState(initialPrice != null ? String(initialPrice) : lastPrice != null ? String(lastPrice) : '');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderResult, setOrderResult] = useState<{ orderId: string } | null>(null);

  const [orders, setOrders] = useState<OrderHistoryEntry[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const [sellableQuantity, setSellableQuantity] = useState<number | null>(null);
  const [buyableQuantity, setBuyableQuantity] = useState<number | null>(null);
  const [buyableCash, setBuyableCash] = useState<number | null>(null);

  const [orderbook, setOrderbook] = useState<OrderbookResponse | null>(null);

  const [mode, setMode] = useState<'NORMAL' | 'CONDITIONAL'>('NORMAL');
  const [condQuantity, setCondQuantity] = useState('');
  const [condTriggerPrice, setCondTriggerPrice] = useState('');
  const [condOrderPrice, setCondOrderPrice] = useState('');
  const [condExpireDate, setCondExpireDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [condConfirming, setCondConfirming] = useState(false);
  const [condSubmitting, setCondSubmitting] = useState(false);
  const [condError, setCondError] = useState<string | null>(null);
  const [condResult, setCondResult] = useState<{ conditionalOrderId: string } | null>(null);

  const [condOrders, setCondOrders] = useState<ConditionalOrderEntry[]>([]);
  const [condOrdersLoading, setCondOrdersLoading] = useState(false);
  const [condOrdersError, setCondOrdersError] = useState<string | null>(null);
  const [condCancelingId, setCondCancelingId] = useState<string | null>(null);

  const isUsAmountEligible = currency === 'USD' && orderType === 'MARKET';

  // symbol이 바뀔 때마다 새로 조회. React StrictMode(dev)에서 effect가 두 번 실행되며
  // 토스 API를 중복 호출해 rate limit에 걸리는 걸 막기 위해 AbortController로 이전 요청을 취소한다.
  useEffect(() => {
    const controller = new AbortController();
    setChartLoading(true);
    setChartError(null);
    getCandles(symbol, interval, 60, controller.signal)
      .then(res => setCandles(res.candles))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setChartError('차트 데이터를 불러오지 못했습니다.');
      })
      .finally(() => setChartLoading(false));
    return () => controller.abort();
  }, [symbol, interval]);

  useEffect(() => {
    const controller = new AbortController();
    setOrdersLoading(true);
    setOrdersError(null);
    getOrders(symbol, 20, controller.signal)
      .then(res => setOrders(res.orders))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setOrdersError('주문 내역을 불러오지 못했습니다.');
      })
      .finally(() => setOrdersLoading(false));
    return () => controller.abort();
  }, [symbol]);

  useEffect(() => {
    const controller = new AbortController();
    getOrderbook(symbol, controller.signal)
      .then(res => setOrderbook(res))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setOrderbook(null);
      });
    return () => controller.abort();
  }, [symbol]);

  useEffect(() => {
    const controller = new AbortController();
    setCondOrdersLoading(true);
    setCondOrdersError(null);
    getConditionalOrders({ symbol, status: 'OPEN' }, controller.signal)
      .then(res => setCondOrders(res.conditionalOrders))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setCondOrdersError('예약 주문 내역을 불러오지 못했습니다.');
      })
      .finally(() => setCondOrdersLoading(false));
    return () => controller.abort();
  }, [symbol]);

  useEffect(() => {
    if (!isUsAmountEligible && orderMode === 'amount') setOrderMode('quantity');
    if (orderType === 'MARKET') setPrice('');
  }, [isUsAmountEligible, orderMode, orderType]);

  // 매도를 선택했을 때만 매도 가능 수량을 조회 (매수 전용 화면에서는 계좌 조회 자체가 불필요)
  useEffect(() => {
    if (!allowSell || side !== 'SELL') return;
    const controller = new AbortController();
    getSellableQuantity(symbol, controller.signal)
      .then(res => setSellableQuantity(Number(res.sellableQuantity)))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setSellableQuantity(null);
      });
    return () => controller.abort();
  }, [allowSell, side, symbol]);

  // 매수 가능 수량/금액. 국내(KRW)는 거래소 규정상 항상 정수주, 해외(USD)는 소수점 수량 주문이
  // 가능해 내림 처리하지 않고 소수 넷째자리까지 보여준다. 지정가는 입력한 가격(또는 현재가),
  // 시장가는 현재가 기준 추정치.
  useEffect(() => {
    if (side !== 'BUY') {
      setBuyableQuantity(null);
      setBuyableCash(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      getTossBuyingPower(currency as 'KRW' | 'USD')
        .then(res => {
          if (!active) return;
          const cash = Number(res.cashBuyingPower);
          setBuyableCash(cash);
          const effectivePrice = orderType === 'MARKET' ? lastPrice : Number(price) > 0 ? Number(price) : lastPrice;
          if (!effectivePrice || effectivePrice <= 0) {
            setBuyableQuantity(null);
            return;
          }
          const raw = cash / effectivePrice;
          setBuyableQuantity(currency === 'KRW' ? Math.floor(raw) : Math.floor(raw * 10000) / 10000);
        })
        .catch(() => {
          if (!active) return;
          setBuyableQuantity(null);
          setBuyableCash(null);
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [side, orderType, price, lastPrice, currency]);

  const orderSummary = useMemo(() => {
    const parts: string[] = [symbol, side === 'BUY' ? '매수' : '매도', orderType === 'LIMIT' ? '지정가' : '시장가'];
    if (orderMode === 'amount') parts.push(`${amount || '?'} USD`);
    else parts.push(`${quantity || '?'}주`);
    if (orderType === 'LIMIT') parts.push(`@ ${price || '?'}`);
    return parts.join(' ');
  }, [symbol, side, orderType, orderMode, amount, quantity, price]);

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    if (orderMode === 'quantity' && (!quantity || Number(quantity) <= 0)) {
      setOrderError('수량을 입력해주세요.');
      return;
    }
    if (orderMode === 'amount' && (!amount || Number(amount) <= 0)) {
      setOrderError('금액을 입력해주세요.');
      return;
    }
    if (orderType === 'LIMIT' && (!price || Number(price) <= 0)) {
      setOrderError('지정가 주문은 가격을 입력해주세요.');
      return;
    }
    if (side === 'SELL' && orderMode === 'quantity' && sellableQuantity != null && Number(quantity) > sellableQuantity) {
      setOrderError(`최대 ${sellableQuantity.toLocaleString()}주까지만 매도할 수 있습니다.`);
      return;
    }
    if (side === 'BUY' && orderMode === 'quantity' && buyableQuantity != null && Number(quantity) > buyableQuantity) {
      setOrderError(`최대 ${buyableQuantity.toLocaleString()}주까지만 매수할 수 있습니다.`);
      return;
    }
    if (side === 'BUY' && orderMode === 'amount' && buyableCash != null && Number(amount) > buyableCash) {
      setOrderError(`최대 $${buyableCash.toLocaleString()}까지만 매수할 수 있습니다.`);
      return;
    }
    setConfirming(true);
  };

  const handleCancelOrder = async (orderId: string) => {
    setCancelingId(orderId);
    setOrdersError(null);
    try {
      await cancelOrder(orderId);
      getOrders(symbol, 20).then(res => setOrders(res.orders)).catch(() => {});
    } catch (err) {
      setOrdersError(extractErrorMessage(err, '주문 취소에 실패했습니다.'));
    } finally {
      setCancelingId(null);
    }
  };

  const handleSubmitOrder = async () => {
    setSubmitting(true);
    setOrderError(null);
    try {
      const result = await placeOrder({
        symbol,
        side,
        orderType,
        quantity: orderMode === 'quantity' ? quantity : undefined,
        orderAmount: orderMode === 'amount' ? amount : undefined,
        price: orderType === 'LIMIT' ? price : undefined,
      });
      setOrderResult(result);
      setConfirming(false);
      getOrders(symbol, 20).then(res => setOrders(res.orders)).catch(() => {});
      // 체결 후 보유종목/잔액을 자동으로 동기화해서, 매번 수동으로 "토스 동기화" 누를 필요 없게 한다.
      // 지정가처럼 바로 체결 안 되는 주문은 이 시점엔 아직 반영 안 될 수 있지만, 실패해도 조용히 무시.
      syncTossPortfolio().catch(() => {});
      syncCashFromToss().catch(() => {});
    } catch (err) {
      setOrderError(extractErrorMessage(err, '주문 생성에 실패했습니다.'));
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  const condSummary = useMemo(() => {
    const parts: string[] = [
      symbol,
      side === 'BUY' ? '매수' : '매도',
      orderType === 'LIMIT' ? '지정가' : '시장가',
      `${condQuantity || '?'}주`,
      `감시가 ${condTriggerPrice || '?'}`,
    ];
    if (orderType === 'LIMIT') parts.push(`주문가 ${condOrderPrice || '?'}`);
    parts.push(`만료 ${condExpireDate}`);
    return parts.join(' ');
  }, [symbol, side, orderType, condQuantity, condTriggerPrice, condOrderPrice, condExpireDate]);

  const refetchCondOrders = () => {
    getConditionalOrders({ symbol, status: 'OPEN' })
      .then(res => setCondOrders(res.conditionalOrders))
      .catch(() => {});
  };

  const handleRequestCondConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setCondError(null);
    if (!condQuantity || Number(condQuantity) <= 0) {
      setCondError('수량을 입력해주세요.');
      return;
    }
    if (!condTriggerPrice || Number(condTriggerPrice) <= 0) {
      setCondError('감시가를 입력해주세요.');
      return;
    }
    if (orderType === 'LIMIT' && (!condOrderPrice || Number(condOrderPrice) <= 0)) {
      setCondError('지정가 조건주문은 주문가를 입력해주세요.');
      return;
    }
    if (!condExpireDate) {
      setCondError('만료일을 입력해주세요.');
      return;
    }
    setCondConfirming(true);
  };

  const handleCancelCondOrder = async (conditionalOrderId: string) => {
    setCondCancelingId(conditionalOrderId);
    setCondOrdersError(null);
    try {
      await cancelConditionalOrder(conditionalOrderId);
      refetchCondOrders();
    } catch (err) {
      setCondOrdersError(extractErrorMessage(err, '조건주문 취소에 실패했습니다.'));
    } finally {
      setCondCancelingId(null);
    }
  };

  const handleSubmitCondOrder = async () => {
    setCondSubmitting(true);
    setCondError(null);
    try {
      const result = await createConditionalOrder({
        symbol,
        orderSide: side,
        orderType,
        quantity: condQuantity,
        triggerPrice: condTriggerPrice,
        orderPrice: orderType === 'LIMIT' ? condOrderPrice : undefined,
        expireDate: condExpireDate,
      });
      setCondResult(result);
      setCondConfirming(false);
      refetchCondOrders();
    } catch (err) {
      setCondError(extractErrorMessage(err, '조건주문 생성에 실패했습니다.'));
      setCondConfirming(false);
    } finally {
      setCondSubmitting(false);
    }
  };

  // 매도 화면으로 전환하고, 시장가로 매도 가능 수량 전체를 채워서 "전량 매도" 한 번에 처리
  const handleSellAll = async () => {
    setSide('SELL');
    setOrderType('MARKET');
    setOrderMode('quantity');
    setOrderError(null);
    try {
      const res = await getSellableQuantity(symbol);
      const qty = Number(res.sellableQuantity);
      setSellableQuantity(qty);
      setQuantity(qty > 0 ? String(qty) : '');
    } catch {
      // 실패해도 side=SELL 전환에 따른 기존 useEffect가 다시 조회를 시도함
    }
  };

  const handleOrderbookPriceClick = (priceStr: string) => {
    if (mode === 'NORMAL') {
      if (orderType === 'LIMIT') setPrice(priceStr);
    } else {
      setCondTriggerPrice(priceStr);
    }
  };

  return (
    <div>
      <div className="mb-4">
        <h4 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {name} <span className="text-gray-400 dark:text-gray-500">({symbol})</span>
        </h4>
        <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
          {holding && `보유 ${holding.quantity.toLocaleString()}주 · 평단가 ${holding.averagePurchasePrice.toLocaleString()} · `}
          {lastPrice != null ? `현재가 ${lastPrice.toLocaleString()} ${currency}` : ''}
        </p>
      </div>

      <div className="mb-6">
        <div className="flex items-center gap-2 mb-3">
          <button
            onClick={() => setInterval('1d')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${interval === '1d' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            일봉
          </button>
          <button
            onClick={() => setInterval('1m')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${interval === '1m' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            분봉
          </button>
        </div>
        {chartLoading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">차트 불러오는 중...</div>}
        {chartError && <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-sm">{chartError}</div>}
        {!chartLoading && !chartError && <CandleChart candles={candles} currency={currency} />}
      </div>

      <StockFundamentals symbol={symbol} currency={currency} />

      {orderbook && (orderbook.asks.length > 0 || orderbook.bids.length > 0) && (
        <div className="mb-6">
          <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-2">호가</h5>
          <div className="text-xs">
            {[...orderbook.asks].reverse().slice(-5).map((entry, idx) => (
              <button
                key={`ask-${idx}`}
                type="button"
                onClick={() => handleOrderbookPriceClick(entry.price)}
                className="w-full flex justify-between px-2 py-1 hover:bg-gray-50 dark:hover:bg-gray-800 transition text-blue-500 dark:text-blue-400"
              >
                <span className="font-medium">{Number(entry.price).toLocaleString()}</span>
                <span className="text-gray-400 dark:text-gray-500">{Number(entry.volume).toLocaleString()}</span>
              </button>
            ))}
            {orderbook.bids.slice(0, 5).map((entry, idx) => (
              <button
                key={`bid-${idx}`}
                type="button"
                onClick={() => handleOrderbookPriceClick(entry.price)}
                className="w-full flex justify-between px-2 py-1 hover:bg-gray-50 dark:hover:bg-gray-800 transition text-red-500 dark:text-red-400"
              >
                <span className="font-medium">{Number(entry.price).toLocaleString()}</span>
                <span className="text-gray-400 dark:text-gray-500">{Number(entry.volume).toLocaleString()}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-gray-100 dark:border-gray-800 pt-5">
        <div className="flex items-center gap-2 mb-4 text-amber-600 dark:text-amber-400 text-xs bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>
            {mode === 'NORMAL'
              ? '이 주문은 실제 토스 계좌에 체결됩니다. 값을 다시 한번 확인하세요.'
              : '조건 충족 시 실제 토스 계좌에 자동으로 주문이 체결됩니다. 값을 다시 한번 확인하세요.'}
          </span>
        </div>

        <div className="flex items-center gap-2 mb-3">
          <button
            type="button"
            onClick={() => setMode('NORMAL')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${mode === 'NORMAL' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            일반주문
          </button>
          <button
            type="button"
            onClick={() => setMode('CONDITIONAL')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${mode === 'CONDITIONAL' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            조건주문(예약)
          </button>
        </div>

        {mode === 'NORMAL' && orderResult ? (
          <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            주문이 접수되었습니다. (주문번호: {orderResult.orderId})
          </div>
        ) : mode === 'CONDITIONAL' && condResult ? (
          <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
            조건주문이 등록되었습니다. (조건주문번호: {condResult.conditionalOrderId})
          </div>
        ) : (
          <form onSubmit={mode === 'NORMAL' ? handleRequestConfirm : handleRequestCondConfirm} className="space-y-3">
            <div className="flex items-center gap-2">
              {allowSell && (
                <>
                  <button
                    type="button"
                    onClick={() => setSide('BUY')}
                    className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${side === 'BUY' ? 'bg-red-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                  >
                    매수
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide('SELL')}
                    className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${side === 'SELL' ? 'bg-blue-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                  >
                    매도
                  </button>
                  <button
                    type="button"
                    onClick={handleSellAll}
                    className="px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900 transition"
                    title="시장가로 매도 가능 수량 전체를 채워요"
                  >
                    전량 매도
                  </button>
                  <span className="mx-2 text-gray-200 dark:text-gray-700">|</span>
                </>
              )}
              <button
                type="button"
                onClick={() => setOrderType('LIMIT')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${orderType === 'LIMIT' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                지정가
              </button>
              <button
                type="button"
                onClick={() => setOrderType('MARKET')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${orderType === 'MARKET' ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
              >
                시장가
              </button>
            </div>

            {mode === 'NORMAL' && isUsAmountEligible && (
              <div className="flex items-center gap-2 text-xs">
                <label className="flex items-center gap-1 text-gray-500 dark:text-gray-400">
                  <input type="radio" checked={orderMode === 'quantity'} onChange={() => setOrderMode('quantity')} />
                  수량으로 주문
                </label>
                <label className="flex items-center gap-1 text-gray-500 dark:text-gray-400">
                  <input type="radio" checked={orderMode === 'amount'} onChange={() => setOrderMode('amount')} />
                  금액으로 주문 (USD)
                </label>
              </div>
            )}

            {mode === 'NORMAL' ? (
              <div className="grid grid-cols-2 gap-3">
                {orderMode === 'quantity' ? (
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">수량</label>
                    <input value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="10" className={inputClass} />
                    {side === 'SELL' && sellableQuantity != null && (
                      <button
                        type="button"
                        onClick={() => setQuantity(String(sellableQuantity))}
                        className="mt-1 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                      >
                        최대 {sellableQuantity.toLocaleString()}주 매도 가능
                      </button>
                    )}
                    {side === 'BUY' && buyableQuantity != null && (
                      <button
                        type="button"
                        onClick={() => setQuantity(String(Math.max(buyableQuantity, 0)))}
                        className="mt-1 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                      >
                        최대 {Math.max(buyableQuantity, 0).toLocaleString()}주 매수 가능{orderType === 'MARKET' ? ' (현재가 기준 추정)' : ''}
                      </button>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">금액 (USD)</label>
                    <input value={amount} onChange={e => setAmount(e.target.value)} placeholder="100.5" className={inputClass} />
                    {side === 'BUY' && buyableCash != null && (
                      <button
                        type="button"
                        onClick={() => setAmount(String(buyableCash))}
                        className="mt-1 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                      >
                        최대 ${buyableCash.toLocaleString()} 매수 가능
                      </button>
                    )}
                  </div>
                )}
                {orderType === 'LIMIT' && (
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">가격</label>
                    <input value={price} onChange={e => setPrice(e.target.value)} placeholder={lastPrice != null ? String(lastPrice) : ''} className={inputClass} />
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">수량</label>
                    <input value={condQuantity} onChange={e => setCondQuantity(e.target.value)} placeholder="10" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">감시가 (이 가격에 닿으면 주문)</label>
                    <input value={condTriggerPrice} onChange={e => setCondTriggerPrice(e.target.value)} placeholder={lastPrice != null ? String(lastPrice) : ''} className={inputClass} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {orderType === 'LIMIT' && (
                    <div>
                      <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">주문가</label>
                      <input value={condOrderPrice} onChange={e => setCondOrderPrice(e.target.value)} placeholder={condTriggerPrice} className={inputClass} />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">만료일</label>
                    <input type="date" value={condExpireDate} onChange={e => setCondExpireDate(e.target.value)} className={inputClass} />
                  </div>
                </div>
              </>
            )}

            {mode === 'NORMAL' ? (
              <>
                {orderError && <p className="text-xs text-red-600 dark:text-red-400">{orderError}</p>}

                {!confirming ? (
                  <button
                    type="submit"
                    className={`w-full px-4 py-2 rounded-lg text-sm font-medium text-white transition ${side === 'BUY' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                  >
                    {side === 'BUY' ? '매수' : '매도'} 주문 검토
                  </button>
                ) : (
                  <div className="p-3 border border-gray-200 dark:border-gray-700 rounded-xl space-y-2">
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                      다음 주문을 실행할까요? <span className="font-semibold text-gray-900 dark:text-gray-100">{orderSummary}</span>
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSubmitOrder}
                        disabled={submitting}
                        className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium text-white transition disabled:opacity-50 ${side === 'BUY' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                      >
                        {submitting ? '주문 실행 중...' : '실행 확인'}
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
              </>
            ) : (
              <>
                {condError && <p className="text-xs text-red-600 dark:text-red-400">{condError}</p>}

                {!condConfirming ? (
                  <button
                    type="submit"
                    className={`w-full px-4 py-2 rounded-lg text-sm font-medium text-white transition ${side === 'BUY' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                  >
                    조건주문 등록 검토
                  </button>
                ) : (
                  <div className="p-3 border border-gray-200 dark:border-gray-700 rounded-xl space-y-2">
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                      다음 조건주문을 등록할까요? <span className="font-semibold text-gray-900 dark:text-gray-100">{condSummary}</span>
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSubmitCondOrder}
                        disabled={condSubmitting}
                        className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium text-white transition disabled:opacity-50 ${side === 'BUY' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                      >
                        {condSubmitting ? '등록 중...' : '등록 확인'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCondConfirming(false)}
                        className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                      >
                        취소
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </form>
        )}
      </div>

      <div className="border-t border-gray-100 dark:border-gray-800 pt-5 mt-5">
        <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">주문 내역</h5>

        {ordersLoading && <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
        {ordersError && <div className="p-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-xs">{ordersError}</div>}
        {!ordersLoading && !ordersError && orders.length === 0 && (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">{symbol} 주문 내역이 없습니다.</div>
        )}
        {!ordersLoading && !ordersError && orders.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600 dark:text-gray-300">
              <thead className="text-[11px] text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-2 py-2">일시</th>
                  <th className="px-2 py-2">방향</th>
                  <th className="px-2 py-2">유형</th>
                  <th className="px-2 py-2">수량/금액</th>
                  <th className="px-2 py-2">체결가</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {orders.map(o => (
                  <tr key={o.orderId} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-2 py-2 text-gray-500 dark:text-gray-400 whitespace-nowrap">
                      {new Date(o.orderedAt).toLocaleString()}
                    </td>
                    <td className={`px-2 py-2 font-medium ${o.side === 'BUY' ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                      {o.side === 'BUY' ? '매수' : '매도'}
                    </td>
                    <td className="px-2 py-2">{o.orderType === 'LIMIT' ? '지정가' : '시장가'}</td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {o.orderAmount ? `$${o.orderAmount}` : `${o.quantity}주`}
                      {o.price && <span className="text-gray-400 dark:text-gray-500"> @ {o.price}</span>}
                    </td>
                    <td className="px-2 py-2">{o.execution.averageFilledPrice ?? '-'}</td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_STYLES[o.status] ?? 'bg-gray-50 dark:bg-gray-800 text-gray-500'}`}>
                        {STATUS_LABELS[o.status] ?? o.status}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      {o.status === 'PENDING' && (
                        <button
                          onClick={() => handleCancelOrder(o.orderId)}
                          disabled={cancelingId === o.orderId}
                          className="px-2 py-0.5 bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 rounded text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 dark:hover:text-red-400 transition disabled:opacity-50"
                        >
                          {cancelingId === o.orderId ? '취소 중...' : '주문 취소'}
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

      <div className="border-t border-gray-100 dark:border-gray-800 pt-5 mt-5">
        <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">예약(조건부) 주문 내역</h5>

        {condOrdersLoading && <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
        {condOrdersError && <div className="p-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-xs">{condOrdersError}</div>}
        {!condOrdersLoading && !condOrdersError && condOrders.length === 0 && (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">{symbol} 대기 중인 예약 주문이 없습니다.</div>
        )}
        {!condOrdersLoading && !condOrdersError && condOrders.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600 dark:text-gray-300">
              <thead className="text-[11px] text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-2 py-2">유형</th>
                  <th className="px-2 py-2">수량</th>
                  <th className="px-2 py-2">감시가</th>
                  <th className="px-2 py-2">주문가</th>
                  <th className="px-2 py-2">만료일</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {condOrders.map(o => (
                  <tr key={o.conditionalOrderId} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-2 py-2">{o.orderType === 'LIMIT' ? '지정가' : '시장가'}</td>
                    <td className="px-2 py-2">{o.quantity}주</td>
                    <td className="px-2 py-2">{o.first.triggerPrice ?? '-'}</td>
                    <td className="px-2 py-2">{o.first.orderPrice ?? '시장가'}</td>
                    <td className="px-2 py-2 whitespace-nowrap">{o.expireDate}</td>
                    <td className="px-2 py-2">
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                        {COND_STATUS_LABELS[o.status] ?? o.status}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button
                        onClick={() => handleCancelCondOrder(o.conditionalOrderId)}
                        disabled={condCancelingId === o.conditionalOrderId}
                        className="px-2 py-0.5 bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 rounded text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 dark:hover:text-red-400 transition disabled:opacity-50"
                      >
                        {condCancelingId === o.conditionalOrderId ? '취소 중...' : '예약 취소'}
                      </button>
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

export default StockTradePanel;
