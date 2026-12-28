import React, { useEffect, useRef, useState } from 'react';
import type { PortfolioSnapshotEntry } from '../api';

interface Props {
  data: PortfolioSnapshotEntry[];
}

const DEFAULT_WIDTH = 600; // ResizeObserver가 측정하기 전까지만 쓰는 초기값
const HEIGHT = 220;
const PADDING_Y = 16;
const AREA_GRADIENT_ID = 'portfolio-history-area';

// 상승=빨강, 하락=파랑 (CandleChart와 동일한 국내 관행 색상 통일)
const LINE_CLASS = 'stroke-[#2a78d6] dark:stroke-[#3987e5]';
const DOT_CLASS = 'fill-[#2a78d6] dark:fill-[#3987e5]';

const formatKrw = (v: number) => `${v < 0 ? '-' : ''}₩${Math.trunc(Math.abs(v)).toLocaleString()}`;
const formatDate = (d: string) => {
  const parts = d.split('-');
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : d;
};

const PortfolioHistoryChart: React.FC<Props> = ({ data }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);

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
    return <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">아직 쌓인 기록이 없습니다. 하루 지나면 표시돼요.</div>;
  }

  const values = data.map(d => d.totalValueKrw);
  const yMax = Math.max(...values);
  const yMin = Math.min(...values);
  const yRange = yMax - yMin || 1;
  const xStep = data.length > 1 ? width / (data.length - 1) : 0;

  const xToPixel = (idx: number) => (data.length > 1 ? idx * xStep : width / 2);
  const yToPixel = (value: number) => HEIGHT - PADDING_Y - ((value - yMin) / yRange) * (HEIGHT - PADDING_Y * 2);

  const linePoints = data.map((d, i) => `${xToPixel(i)},${yToPixel(d.totalValueKrw)}`).join(' ');
  const areaPoints = `${xToPixel(0)},${HEIGHT} ${linePoints} ${xToPixel(data.length - 1)},${HEIGHT}`;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || data.length < 2) return;
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const idx = Math.min(data.length - 1, Math.max(0, Math.round(relX / xStep)));
    setHoverIdx(idx);
  };

  const activeIdx = hoverIdx ?? data.length - 1;
  const active = data[activeIdx];
  const first = data[0];
  const changeFromFirst = active.totalValueKrw - first.totalValueKrw;
  const changeRateFromFirst = first.totalValueKrw !== 0 ? (changeFromFirst / first.totalValueKrw) * 100 : 0;

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 h-7">
        <span className="text-xl font-semibold text-gray-900 dark:text-gray-100">{formatKrw(active.totalValueKrw)}</span>
        <span className="text-xs text-gray-400 dark:text-gray-500">{active.date}</span>
        {data.length > 1 && (
          <span className={`text-xs font-medium ${changeFromFirst >= 0 ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400'}`}>
            {changeFromFirst >= 0 ? '+' : ''}
            {formatKrw(changeFromFirst)} ({changeRateFromFirst >= 0 ? '+' : ''}
            {changeRateFromFirst.toFixed(2)}%)
          </span>
        )}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        className="w-full h-[220px]"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={AREA_GRADIENT_ID} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2a78d6" stopOpacity={0.18} />
            <stop offset="100%" stopColor="#2a78d6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <polygon points={areaPoints} fill={`url(#${AREA_GRADIENT_ID})`} />
        <polyline points={linePoints} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={LINE_CLASS} />
        {hoverIdx !== null && (
          <>
            <line
              x1={xToPixel(hoverIdx)}
              x2={xToPixel(hoverIdx)}
              y1={0}
              y2={HEIGHT}
              strokeWidth={1}
              strokeDasharray="2 2"
              className="stroke-gray-300 dark:stroke-gray-700"
            />
            <circle
              cx={xToPixel(hoverIdx)}
              cy={yToPixel(data[hoverIdx].totalValueKrw)}
              r={4}
              strokeWidth={2}
              className={`${DOT_CLASS} stroke-white dark:stroke-gray-900`}
            />
          </>
        )}
      </svg>
      <div className="flex justify-between text-xs text-gray-400 dark:text-gray-500 mt-1">
        <span>{formatDate(data[0].date)}</span>
        <span>{formatDate(data[data.length - 1].date)}</span>
      </div>
    </div>
  );
};

export default PortfolioHistoryChart;
