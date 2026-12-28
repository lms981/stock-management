import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { AlertTriangle } from 'lucide-react';
import {
  placeMeritzOrder,
  cancelMeritzOrder,
  getMeritzOrdersHistory,
  getMeritzSellableQuantity,
  getMeritzBuyingPower,
  getMeritzSettlement,
  getMeritzCandles,
  getMeritzOrderbook,
  detectMeritzExchange,
  syncMeritzPortfolio,
  syncCashFromMeritz,
  type Candle,
  type OrderbookEntry,
} from '../api';
import CandleChart from './CandleChart';

interface Props {
  symbol: string;
  name: string;
  currency: string;
  lastPrice?: number;
  holding?: { quantity: number; averagePurchasePrice: number };
  allowSell?: boolean;
  knownExchangeCode?: string | null;
  // 자연어 주문 해석 결과로 미리 채워 넣을 값 (TradePage의 draft 카드에서 전달) - 그래도 주문은
  // 여전히 사용자가 이 화면에서 "주문 검토" → "실행 확인" 두 단계를 직접 눌러야 나간다.
  initialSide?: 'BUY' | 'SELL';
  initialOrderType?: 'LIMIT' | 'MARKET';
  initialQuantity?: number;
  initialPrice?: number;
  initialExchange?: 'NASDAQ' | 'NYSE' | 'AMEX';
}

const exchangeFromCode = (code?: string | null): ExchangeValue | null =>
  EXCHANGES.find(e => e.orderCode === code)?.value ?? null;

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

// backend/meritz_client.py의 코드와 동일하게 맞춰야 함 (orderCode=주문용 숫자코드, quoteCode=시세조회용 코드)
// TradePage의 자연어 주문 빠른 확인 팝업도 이 표를 그대로 써서 거래소 코드가 따로 어긋나지 않게 한다.
export const MERITZ_EXCHANGES = [
  { value: 'NASDAQ', label: '나스닥', orderCode: '0537', quoteCode: 'OQ' },
  { value: 'NYSE', label: '뉴욕', orderCode: '0321', quoteCode: 'NY' },
  { value: 'AMEX', label: '아멕스', orderCode: '0066', quoteCode: 'AX' },
] as const;
const EXCHANGES = MERITZ_EXCHANGES;

type ExchangeValue = (typeof EXCHANGES)[number]['value'];

type MeritzOrderRow = Record<string, unknown>;

const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

// 국내/해외 응답 필드명이 달라서, 화면에 필요한 값만 공통 모양으로 뽑아낸다.
const normalizeOrder = (row: MeritzOrderRow, overseas: boolean) => {
  const num = (v: unknown) => (v == null ? 0 : Number(v));
  if (overseas) {
    return {
      orderNo: String(row.oder_no ?? ''),
      side: row.seln_byov_clcd === '1' ? 'SELL' : 'BUY',
      quantity: num(row.oder_dqty),
      filled: num(row.cntg_dqty),
      remaining: num(row.ncnt_odqt),
      price: num(row.ovrs_stck_oder_prc),
      filledPrice: num(row.cntg_crnc_prc), // 실제 체결단가 - 시장가 주문은 주문가(price)가 0이라 이걸 따로 봐야 함
      orderDate: String(row.oder_date ?? todayYmd()),
      orderTypeCode: String(row.aspr_type_code ?? ''), // "1"=시장가 "2"=지정가 (해외 전용 코드, 국내와 다름)
      raw: row,
    };
  }
  return {
    orderNo: String(row.oder_no ?? ''),
    side: row.deal_cls_code === '1' ? 'SELL' : 'BUY',
    quantity: num(row.odqt),
    filled: num(row.total_cntg_qty),
    remaining: num(row.ncnt_qty ?? row.oder_able_qty),
    price: num(row.oder_unpr),
    filledPrice: num(row.cntg_unpr), // 실제 체결단가 - 시장가 주문은 주문가(price)가 0이라 이걸 따로 봐야 함
    orderDate: String(row._oder_date ?? todayYmd()), // 주문내역(기간) 조회에서 서버가 조회 날짜를 직접 붙여준 값
    orderTypeCode: String(row.oder_cls_code ?? ''), // "01"=지정가 "05"=시장가
    raw: row,
  };
};

// 메리츠 캔들 응답(date는 "YYYYMMDD")을 CandleChart가 기대하는 공통 Candle 모양으로 변환
const toDashedDate = (ymd: string) => (ymd.length === 8 ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : ymd);

const toDashedTime = (hhmmss: string) => (hhmmss.length === 6 ? `${hhmmss.slice(0, 2)}:${hhmmss.slice(2, 4)}:${hhmmss.slice(4, 6)}` : hhmmss);

const todayDashed = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// 분봉 응답은 일봉과 필드명이 다르다 (종가는 stck_prpr/prpr, 날짜는 해외만 korea_date로 내려오고 국내는 없어 오늘 날짜로 채운다)
const normalizeCandles = (rows: Record<string, unknown>[], overseas: boolean, currency: string, interval: '1d' | '1m'): Candle[] =>
  rows.map(r => {
    if (interval === '1m') {
      const time = toDashedTime(String(r.cntg_hour ?? r.korea_hour ?? ''));
      const date = overseas ? toDashedDate(String(r.korea_date ?? '')) : todayDashed();
      return {
        timestamp: `${date}T${time}`,
        openPrice: String(r.oprc ?? '0'),
        highPrice: String(r.hprc ?? '0'),
        lowPrice: String(r.lprc ?? '0'),
        closePrice: String(overseas ? r.prpr ?? '0' : r.stck_prpr ?? '0'),
        volume: String(r.cntg_vol ?? r.acml_vol ?? '0'),
        currency,
      };
    }
    return {
      timestamp: toDashedDate(String(r.date ?? '')),
      openPrice: String(r.oprc ?? '0'),
      highPrice: String(r.hprc ?? '0'),
      lowPrice: String(r.lprc ?? '0'),
      closePrice: String(overseas ? r.prpr ?? '0' : r.stck_clpr ?? '0'),
      volume: String(r.acml_vol ?? '0'),
      currency,
    };
  });

// 호가 응답 필드명이 거래소별로 조금 다르다 (국내는 1호가만 "askp"/"bidp"로 번호가 없고, 해외는 1~10 전부 번호가 붙는다)
const normalizeOrderbook = (data: Record<string, unknown>, overseas: boolean): { asks: OrderbookEntry[]; bids: OrderbookEntry[] } => {
  const str = (v: unknown) => (v == null ? '0' : String(v));
  const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const priceKey = (side: 'ask' | 'bid', n: number) => (!overseas && n === 1 ? `${side}p` : `${side}p${n}`);
  const build = (side: 'ask' | 'bid') =>
    levels
      .map(n => ({ price: str(data[priceKey(side, n)]), volume: str(data[`${side}p_rsqn${n}`]) }))
      .filter(e => Number(e.price) > 0);
  return { asks: build('ask'), bids: build('bid') };
};

// 국내(oder_cls_code)와 해외(aspr_type_code)가 서로 다른 코드 체계를 쓴다.
const _DOMESTIC_ORDER_TYPE_LABELS: Record<string, string> = {
  '01': '지정가', '05': '시장가', '06': '조건부지정가', '12': '최유리지정가', '13': '최우선지정가',
  '61': '장전시간외', '71': '장후시간외', '81': '시간외단일가',
};
const _OVERSEAS_ORDER_TYPE_LABELS: Record<string, string> = {
  '1': '시장가', '2': '지정가', '4': 'LOO', '5': 'LOC', '6': 'MOO', '7': 'MOC', '8': 'Limit VWAP', '9': 'Limit TW',
};
const orderTypeLabel = (code: string, overseas: boolean) =>
  (overseas ? _OVERSEAS_ORDER_TYPE_LABELS[code] : _DOMESTIC_ORDER_TYPE_LABELS[code]) ?? '-';

const orderStatusLabel = (filled: number, remaining: number) => {
  if (remaining <= 0 && filled > 0) return { label: '체결완료', style: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400' };
  if (filled > 0 && remaining > 0) return { label: '부분체결', style: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400' };
  if (remaining > 0) return { label: '체결대기', style: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400' };
  return { label: '종료', style: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400' };
};

const MeritzTradePanel: React.FC<Props> = ({
  symbol,
  name,
  currency,
  lastPrice,
  holding,
  allowSell = true,
  knownExchangeCode,
  initialSide,
  initialOrderType,
  initialQuantity,
  initialPrice,
  initialExchange,
}) => {
  const overseas = currency === 'USD';
  const autoExchange = exchangeFromCode(knownExchangeCode);

  const [side, setSide] = useState<'BUY' | 'SELL'>(initialSide ?? 'BUY');
  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET'>(initialOrderType ?? 'LIMIT');
  const [exchange, setExchange] = useState<ExchangeValue>(initialExchange ?? autoExchange ?? 'NASDAQ');
  const [quantity, setQuantity] = useState(initialQuantity != null ? String(Math.trunc(initialQuantity)) : '');
  const [price, setPrice] = useState(
    initialPrice != null ? String(Math.round(initialPrice)) : lastPrice != null ? String(Math.round(lastPrice)) : ''
  );
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderResult, setOrderResult] = useState<{ orderNo: string } | null>(null);

  const [sellableQuantity, setSellableQuantity] = useState<number | null>(null);
  const [buyableQuantity, setBuyableQuantity] = useState<number | null>(null);
  const [orders, setOrders] = useState<MeritzOrderRow[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const [interval, setInterval] = useState<'1d' | '1m'>('1d');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const [orderbook, setOrderbook] = useState<{ asks: OrderbookEntry[]; bids: OrderbookEntry[] } | null>(null);

  // 보유 중이 아니면(knownExchangeCode 없음) 해외종목 거래소를 자동 감지해본다 (신규 매수 전용 보조 기능)
  const [detecting, setDetecting] = useState(false);
  const [detectedExchange, setDetectedExchange] = useState<ExchangeValue | null>(null);
  const [detectAmbiguous, setDetectAmbiguous] = useState(false);

  useEffect(() => {
    if (orderType === 'MARKET') setPrice('');
  }, [orderType]);

  useEffect(() => {
    if (!overseas || autoExchange) return;
    const controller = new AbortController();
    setDetecting(true);
    setDetectAmbiguous(false);
    detectMeritzExchange(symbol, controller.signal)
      .then(res => {
        if (res.matches.length === 1) {
          const ex = res.matches[0] as ExchangeValue;
          setDetectedExchange(ex);
          setExchange(ex);
        } else if (res.matches.length > 1) {
          setDetectAmbiguous(true);
        }
      })
      .catch(err => {
        if (axios.isCancel(err)) return;
      })
      .finally(() => setDetecting(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, overseas, autoExchange]);

  useEffect(() => {
    const controller = new AbortController();
    setChartLoading(true);
    setChartError(null);
    const quoteCode = EXCHANGES.find(e => e.value === exchange)?.quoteCode ?? 'OQ';
    getMeritzCandles(symbol, overseas, quoteCode, interval, controller.signal)
      .then(rows => setCandles(normalizeCandles(rows, overseas, currency, interval)))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setChartError('차트 데이터를 불러오지 못했습니다.');
      })
      .finally(() => setChartLoading(false));
    return () => controller.abort();
  }, [symbol, overseas, exchange, currency, interval]);

  useEffect(() => {
    const controller = new AbortController();
    const quoteCode = EXCHANGES.find(e => e.value === exchange)?.quoteCode ?? 'OQ';
    getMeritzOrderbook(symbol, overseas, quoteCode, controller.signal)
      .then(data => setOrderbook(normalizeOrderbook(data, overseas)))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setOrderbook(null);
      });
    return () => controller.abort();
  }, [symbol, overseas, exchange]);

  const fetchOrders = () => {
    setOrdersLoading(true);
    setOrdersError(null);
    getMeritzOrdersHistory(symbol, overseas)
      .then(rows => setOrders(rows))
      .catch(err => setOrdersError(extractErrorMessage(err, '주문 내역을 불러오지 못했습니다.')))
      .finally(() => setOrdersLoading(false));
  };

  useEffect(() => {
    fetchOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, overseas]);

  useEffect(() => {
    if (!allowSell || side !== 'SELL') return;
    const controller = new AbortController();
    getMeritzSellableQuantity(symbol, controller.signal)
      .then(res => setSellableQuantity(res.sellableQuantity))
      .catch(err => {
        if (axios.isCancel(err)) return;
        setSellableQuantity(null);
      });
    return () => controller.abort();
  }, [allowSell, side, symbol]);

  // 매수 가능 수량 - 메리츠는 정수 주수만 거래 가능하므로 둘 다 내림(Math.floor) 처리된 정수로 보여준다.
  // 지정가는 입력한 가격(또는 현재가), 시장가는 현재가를 기준으로 한 추정치.
  useEffect(() => {
    if (side !== 'BUY') {
      setBuyableQuantity(null);
      return;
    }
    const effectivePrice = orderType === 'MARKET' ? lastPrice : Number(price) > 0 ? Number(price) : lastPrice;
    if (!effectivePrice || effectivePrice <= 0) {
      setBuyableQuantity(null);
      return;
    }

    let active = true;
    const timer = setTimeout(() => {
      if (overseas) {
        getMeritzSettlement()
          .then(s => active && setBuyableQuantity(Math.floor(s.orderableUsd / effectivePrice)))
          .catch(() => active && setBuyableQuantity(null));
      } else {
        getMeritzBuyingPower(symbol, String(Math.round(effectivePrice)), orderType)
          .then(res => active && setBuyableQuantity(res.buyableQuantity))
          .catch(() => active && setBuyableQuantity(null));
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [side, overseas, orderType, price, lastPrice, symbol]);

  const orderSummary = useMemo(() => {
    const parts: string[] = [
      symbol,
      side === 'BUY' ? '매수' : '매도',
      orderType === 'LIMIT' ? '지정가' : '시장가',
      `${quantity || '?'}주`,
    ];
    if (overseas) parts.push(`(${EXCHANGES.find(e => e.value === exchange)?.label})`);
    if (orderType === 'LIMIT') parts.push(`@ ${price || '?'}`);
    return parts.join(' ');
  }, [symbol, side, orderType, quantity, overseas, exchange, price]);

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    if (!quantity || !/^\d+$/.test(quantity) || Number(quantity) <= 0) {
      setOrderError('메리츠는 정수 주수만 주문할 수 있습니다 (소수점 불가).');
      return;
    }
    if (orderType === 'LIMIT' && (!price || Number(price) <= 0)) {
      setOrderError('지정가 주문은 가격을 입력해주세요.');
      return;
    }
    if (side === 'SELL' && sellableQuantity != null && Number(quantity) > sellableQuantity) {
      setOrderError(`최대 ${sellableQuantity.toLocaleString()}주까지만 매도할 수 있습니다.`);
      return;
    }
    if (side === 'BUY' && buyableQuantity != null && Number(quantity) > buyableQuantity) {
      setOrderError(`최대 ${buyableQuantity.toLocaleString()}주까지만 매수할 수 있습니다.`);
      return;
    }
    setConfirming(true);
  };

  const handleSubmitOrder = async () => {
    setSubmitting(true);
    setOrderError(null);
    try {
      const oderClsCode = orderType === 'MARKET' ? '05' : '01';
      let result: Record<string, unknown>;
      if (overseas) {
        const exch = EXCHANGES.find(e => e.value === exchange)!;
        result = await placeMeritzOrder(side, true, {
          ovrs_stck_symb_iscd: symbol,
          ovrs_exch_vndr_idno: exch.orderCode,
          oder_cls_code: oderClsCode,
          oder_cond_cls_code: '0',
          odqt: quantity,
          ovrs_stck_oder_prc: orderType === 'MARKET' ? '0' : price,
        });
      } else {
        result = await placeMeritzOrder(side, false, {
          iscd: `A${symbol}`,
          oder_unpr: orderType === 'MARKET' ? '0' : price,
          odqt: quantity,
          oder_cls_code: oderClsCode,
          oder_cond_cls_code: '0',
          orgl_oder_no: 0,
          whol_rctf_cncl_yn: 'N',
          exch_kind_code: '01',
        });
      }
      setOrderResult({ orderNo: String(result.oder_no ?? '') });
      setConfirming(false);
      fetchOrders();
      // 체결 후 보유종목/잔액을 자동으로 동기화해서, 매번 수동으로 "메리츠 동기화" 누를 필요 없게 한다.
      // 지정가처럼 바로 체결 안 되는 주문은 이 시점엔 아직 반영 안 될 수 있지만, 실패해도 조용히 무시.
      syncMeritzPortfolio().catch(() => {});
      syncCashFromMeritz().catch(() => {});
    } catch (err) {
      setOrderError(extractErrorMessage(err, '주문 생성에 실패했습니다.'));
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrder = async (row: MeritzOrderRow) => {
    const n = normalizeOrder(row, overseas);
    setCancelingId(n.orderNo);
    setOrdersError(null);
    try {
      if (overseas) {
        await cancelMeritzOrder(true, {
          oder_date: n.orderDate,
          orgl_oder_no: Number(n.orderNo),
          oder_cls_code: n.orderTypeCode || '01',
          odqt: String(n.remaining || n.quantity),
        });
      } else {
        await cancelMeritzOrder(false, {
          iscd: `A${symbol}`,
          orgl_oder_no: Number(n.orderNo),
          whol_rctf_cncl_yn: 'Y',
          exch_kind_code: '01',
        });
      }
      fetchOrders();
    } catch (err) {
      setOrdersError(extractErrorMessage(err, '주문 취소에 실패했습니다.'));
    } finally {
      setCancelingId(null);
    }
  };

  const normalizedOrders = orders.map(r => normalizeOrder(r, overseas));

  return (
    <div>
      <div className="mb-4">
        <h4 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {name} <span className="text-gray-400 dark:text-gray-500">({symbol})</span>
          <span className="ml-2 text-xs font-medium px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400 align-middle">
            메리츠
          </span>
        </h4>
        <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
          {holding && `보유 ${holding.quantity.toLocaleString()}주 · 평단가 ${holding.averagePurchasePrice.toLocaleString()} · `}
          {lastPrice != null ? `현재가 ${lastPrice.toLocaleString()} ${currency}` : ''}
        </p>
      </div>

      <div className="mb-6">
        <div className="flex items-center gap-2 mb-3">
          <button
            type="button"
            onClick={() => setInterval('1d')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${interval === '1d' ? 'bg-rose-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            일봉
          </button>
          <button
            type="button"
            onClick={() => setInterval('1m')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${interval === '1m' ? 'bg-rose-600 text-white' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
          >
            분봉
          </button>
        </div>
        {chartLoading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">차트 불러오는 중...</div>}
        {chartError && <div className="p-4 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-sm">{chartError}</div>}
        {!chartLoading && !chartError && <CandleChart candles={candles} currency={currency} />}
      </div>

      {orderbook && (orderbook.asks.length > 0 || orderbook.bids.length > 0) && (
        <div className="mb-6">
          <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-2">호가</h5>
          <div className="text-xs">
            {[...orderbook.asks].reverse().slice(-5).map((entry, idx) => (
              <button
                key={`ask-${idx}`}
                type="button"
                onClick={() => orderType === 'LIMIT' && setPrice(entry.price)}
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
                onClick={() => orderType === 'LIMIT' && setPrice(entry.price)}
                className="w-full flex justify-between px-2 py-1 hover:bg-gray-50 dark:hover:bg-gray-800 transition text-red-500 dark:text-red-400"
              >
                <span className="font-medium">{Number(entry.price).toLocaleString()}</span>
                <span className="text-gray-400 dark:text-gray-500">{Number(entry.volume).toLocaleString()}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 mb-4 text-amber-600 dark:text-amber-400 text-xs bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
        <AlertTriangle size={14} className="shrink-0" />
        <span>이 주문은 실제 메리츠 계좌에 체결됩니다. 메리츠는 정수 주수만 가능하고(소수점 매수 불가), 조건주문(예약)은 지원하지 않습니다.</span>
      </div>

      {overseas && (
        <div className="mb-4 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
          {autoExchange ? (
            '보유 내역 기준으로 거래소를 자동으로 선택했습니다. 다른 거래소에 중복 상장된 종목이면 직접 바꿔주세요.'
          ) : detecting ? (
            '거래소를 조회해보는 중...'
          ) : detectedExchange ? (
            `종목 조회 결과로 거래소를 "${EXCHANGES.find(e => e.value === detectedExchange)?.label}"(으)로 자동 선택했습니다. 틀렸으면 직접 바꿔주세요.`
          ) : detectAmbiguous ? (
            '여러 거래소에 중복 상장된 것으로 보여 자동 선택하지 못했습니다. 직접 선택해주세요.'
          ) : (
            '거래소를 자동으로 알 수 없어 직접 선택해야 합니다. 틀린 거래소를 고르면 주문이 거부되거나 다른 종목으로 체결될 수 있으니 꼭 확인하세요.'
          )}
        </div>
      )}

      {orderResult ? (
        <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-xl text-sm text-green-700 dark:text-green-400">
          주문이 접수되었습니다. (주문번호: {orderResult.orderNo})
        </div>
      ) : (
        <form onSubmit={handleRequestConfirm} className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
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

          {overseas && (
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">거래소</label>
              <select value={exchange} onChange={e => setExchange(e.target.value as ExchangeValue)} className={inputClass}>
                {EXCHANGES.map(e => (
                  <option key={e.value} value={e.value}>{e.label}</option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">수량 (정수주)</label>
              <input
                value={quantity}
                onChange={e => setQuantity(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="10"
                className={inputClass}
              />
              {side === 'SELL' && sellableQuantity != null && (
                <button
                  type="button"
                  onClick={() => setQuantity(String(Math.floor(sellableQuantity)))}
                  className="mt-1 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                >
                  최대 {Math.floor(sellableQuantity).toLocaleString()}주 매도 가능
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
            {orderType === 'LIMIT' && (
              <div>
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">가격</label>
                <input value={price} onChange={e => setPrice(e.target.value)} placeholder={lastPrice != null ? String(lastPrice) : ''} className={inputClass} />
              </div>
            )}
          </div>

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
        </form>
      )}

      <div className="border-t border-gray-100 dark:border-gray-800 pt-5 mt-5">
        <h5 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">주문내역</h5>

        {ordersLoading && <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}
        {ordersError && <div className="p-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl text-xs">{ordersError}</div>}
        {!ordersLoading && !ordersError && normalizedOrders.length === 0 && (
          <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">{symbol} 주문 내역이 없습니다.</div>
        )}
        {!ordersLoading && !ordersError && normalizedOrders.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600 dark:text-gray-300">
              <thead className="text-[11px] text-gray-400 dark:text-gray-500 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-2 py-2">날짜</th>
                  <th className="px-2 py-2">방향</th>
                  <th className="px-2 py-2">유형</th>
                  <th className="px-2 py-2">수량</th>
                  <th className="px-2 py-2">가격</th>
                  <th className="px-2 py-2">체결/미체결</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {normalizedOrders.map(o => {
                  const status = orderStatusLabel(o.filled, o.remaining);
                  return (
                    <tr key={`${o.orderDate}-${o.orderNo}`} className="border-b border-gray-50 dark:border-gray-800/60">
                      <td className="px-2 py-2 text-gray-400 dark:text-gray-500">
                        {o.orderDate.length === 8 ? `${o.orderDate.slice(4, 6)}/${o.orderDate.slice(6, 8)}` : o.orderDate}
                      </td>
                      <td className={`px-2 py-2 font-medium ${o.side === 'BUY' ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
                        {o.side === 'BUY' ? '매수' : '매도'}
                      </td>
                      <td className="px-2 py-2">{orderTypeLabel(o.orderTypeCode, overseas)}</td>
                      <td className="px-2 py-2">{o.quantity}주</td>
                      <td className="px-2 py-2">
                        {o.filledPrice > 0
                          ? o.filledPrice.toLocaleString()
                          : o.price > 0
                          ? o.price.toLocaleString()
                          : '시장가'}
                      </td>
                      <td className="px-2 py-2">{o.filled}/{o.quantity}</td>
                      <td className="px-2 py-2">
                        <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${status.style}`}>{status.label}</span>
                      </td>
                      <td className="px-2 py-2 text-right">
                        {o.remaining > 0 && (
                          <button
                            onClick={() => handleCancelOrder(o.raw)}
                            disabled={cancelingId === o.orderNo}
                            className="px-2 py-0.5 bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 rounded text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 dark:hover:text-red-400 transition disabled:opacity-50"
                          >
                            {cancelingId === o.orderNo ? '취소 중...' : '주문 취소'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default MeritzTradePanel;
