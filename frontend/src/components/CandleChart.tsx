import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Candle } from '../api';

interface Props {
  candles: Candle[];
  currency?: string;
}

const DEFAULT_WIDTH = 600; // ResizeObserver가 측정하기 전까지만 쓰는 초기값
const HEIGHT = 220;
const PADDING_Y = 16;

// 상승=빨강, 하락=파랑 (국내 주식 관행, 앱 전체 손익 표기와 동일하게 통일)
const UP_CLASS = 'stroke-[#e34948] fill-[#e34948] dark:stroke-[#e66767] dark:fill-[#e66767]';
const DOWN_CLASS = 'stroke-[#2a78d6] fill-[#2a78d6] dark:stroke-[#3987e5] dark:fill-[#3987e5]';

const CandleChart: React.FC<Props> = ({ candles, currency = 'USD' }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);

  const data = useMemo(
    () =>
      [...candles].reverse().map(c => ({
        timestamp: c.timestamp,
        open: parseFloat(c.openPrice),
        high: parseFloat(c.highPrice),
        low: parseFloat(c.lowPrice),
        close: parseFloat(c.closePrice),
      })),
    [candles]
  );

  // viewBox를 실제 렌더링 폭에 맞춰야 preserveAspectRatio 기본값(letterbox)으로 인한 여백이나
  // "none"으로 인한 비율 왜곡 없이, 마우스 좌표 계산도 그래프와 정확히 들어맞는다.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || DEFAULT_WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [data.length]);

  if (data.length === 0) {
    return <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">차트 데이터가 없습니다.</div>;
  }

  const yMax = Math.max(...data.map(d => d.high));
  const yMin = Math.min(...data.map(d => d.low));
  const yRange = yMax - yMin || 1;
  const xStep = width / data.length;
  const candleWidth = Math.max(xStep * 0.6, 1);

  const yToPixel = (value: number) =>
    HEIGHT - PADDING_Y - ((value - yMin) / yRange) * (HEIGHT - PADDING_Y * 2);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const idx = Math.min(data.length - 1, Math.max(0, Math.floor(relX / xStep)));
    setHoverIdx(idx);
  };

  const hovered = hoverIdx !== null ? data[hoverIdx] : null;
  const formatPrice = (v: number) => {
    if (currency === 'USD') return `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    if (currency === 'INDEX') return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return `₩${Math.trunc(v).toLocaleString()}`;
  };
  const formatDate = (ts: string) => new Date(ts).toLocaleDateString();

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400 h-4">
        {hovered && (
          <>
            <span>{formatDate(hovered.timestamp)}</span>
            <span>시가 <b className="text-gray-900 dark:text-gray-100">{formatPrice(hovered.open)}</b></span>
            <span>고가 <b className="text-gray-900 dark:text-gray-100">{formatPrice(hovered.high)}</b></span>
            <span>저가 <b className="text-gray-900 dark:text-gray-100">{formatPrice(hovered.low)}</b></span>
            <span>종가 <b className="text-gray-900 dark:text-gray-100">{formatPrice(hovered.close)}</b></span>
          </>
        )}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        className="w-full h-[220px]"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {data.map((d, i) => {
          const up = d.close >= d.open;
          const x = i * xStep + xStep / 2;
          const colorClass = up ? UP_CLASS : DOWN_CLASS;
          const bodyTop = yToPixel(Math.max(d.open, d.close));
          const bodyBottom = yToPixel(Math.min(d.open, d.close));
          const bodyHeight = Math.max(bodyBottom - bodyTop, 1);
          return (
            <g key={d.timestamp} opacity={hoverIdx === null || hoverIdx === i ? 1 : 0.35}>
              <line x1={x} x2={x} y1={yToPixel(d.high)} y2={yToPixel(d.low)} strokeWidth={1} className={colorClass} />
              <rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} className={colorClass} />
            </g>
          );
        })}
        {hoverIdx !== null && (
          <line
            x1={hoverIdx * xStep + xStep / 2}
            x2={hoverIdx * xStep + xStep / 2}
            y1={0}
            y2={HEIGHT}
            strokeWidth={1}
            strokeDasharray="2 2"
            className="stroke-gray-300 dark:stroke-gray-700"
          />
        )}
      </svg>
      <div className="flex justify-between text-xs text-gray-400 dark:text-gray-500 mt-1">
        <span>{formatDate(data[0].timestamp)}</span>
        <span>{formatDate(data[data.length - 1].timestamp)}</span>
      </div>
    </div>
  );
};

export default CandleChart;
