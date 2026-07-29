import React, { useState } from 'react';

export interface DonutSlice {
  key: string;
  label: string;
  amount: number;
}

interface Props {
  data: DonutSlice[];
  currency?: string;
  maxSlices?: number;
}

// dataviz 팔레트: 인접한 조각끼리만 구분되면 되는 도넛/파이 차트는 8개 슬롯까지 안전
// (전체 8색 순서가 인접쌍 기준으로 검증된 팔레트) - 상위 N개 + "기타" 1개로 이 안에서 사용
const SLOT_CLASSES = [
  'stroke-[#2a78d6] dark:stroke-[#3987e5]',
  'stroke-[#eb6834] dark:stroke-[#d95926]',
  'stroke-[#1baf7a] dark:stroke-[#199e70]',
  'stroke-[#eda100] dark:stroke-[#c98500]',
  'stroke-[#e87ba4] dark:stroke-[#d55181]',
  'stroke-[#4a3aa7] dark:stroke-[#9085e9]',
];
const OTHER_CLASS = 'stroke-[#c3c2b7] dark:stroke-[#52514e]';
const SWATCH_STYLE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#4a3aa7'];

const formatAmount = (value: number, currency: string) =>
  currency === 'USD'
    ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : `₩${Math.trunc(value).toLocaleString()}`;

// R + 호버 시 획 두께(9)가 뷰박스 반지름(60)을 넘지 않도록 여유를 둬서 도넛이 잘리지 않게 함
const R = 46;
const CIRCUMFERENCE = 2 * Math.PI * R;
const GAP = 2.5;

const MiniDonutChart: React.FC<Props> = ({ data, currency = 'KRW', maxSlices = 6 }) => {
  const [hovered, setHovered] = useState<string | null>(null);

  const sorted = [...data].filter(d => d.amount > 0).sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((sum, d) => sum + d.amount, 0);

  if (total <= 0 || sorted.length === 0) {
    return <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">표시할 보유 자산이 없습니다.</div>;
  }

  const visible = sorted.slice(0, maxSlices);
  const rest = sorted.slice(maxSlices);
  const restAmount = rest.reduce((sum, d) => sum + d.amount, 0);

  const slices: DonutSlice[] = restAmount > 0
    ? [...visible, { key: '__others__', label: `기타 ${rest.length}종목`, amount: restAmount }]
    : visible;

  let cumulative = 0;
  const arcs = slices.map((slice, idx) => {
    const fraction = slice.amount / total;
    const length = fraction * CIRCUMFERENCE;
    const dash = Math.max(length - GAP, 0);
    const arc = {
      ...slice,
      fraction,
      dashArray: `${dash} ${CIRCUMFERENCE - dash}`,
      dashOffset: -cumulative,
      colorClass: slice.key === '__others__' ? OTHER_CLASS : SLOT_CLASSES[idx % SLOT_CLASSES.length],
      swatch: slice.key === '__others__' ? '#c3c2b7' : SWATCH_STYLE[idx % SWATCH_STYLE.length],
    };
    cumulative += length;
    return arc;
  });

  const top = arcs[0];
  const centerLabel = hovered ? arcs.find(a => a.key === hovered) : top;

  return (
    <div className="flex items-center gap-6">
      <div className="relative shrink-0 w-[120px] h-[120px]">
        <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
          {arcs.map(arc => (
            <circle
              key={arc.key}
              cx={60}
              cy={60}
              r={R}
              fill="none"
              strokeWidth={hovered === arc.key ? 18 : 16}
              strokeDasharray={arc.dashArray}
              strokeDashoffset={arc.dashOffset}
              className={`${arc.colorClass} transition-[stroke-width] duration-150 cursor-pointer`}
              onMouseEnter={() => setHovered(arc.key)}
              onMouseLeave={() => setHovered(null)}
            />
          ))}
        </svg>
        {centerLabel && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate max-w-[80px]">
              {centerLabel.key === '__others__' ? '기타' : centerLabel.label.split(' (')[0]}
            </span>
            <span className="text-xs text-gray-400 dark:text-gray-500">{(centerLabel.fraction * 100).toFixed(1)}%</span>
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0 space-y-1.5">
        {arcs.map(arc => (
          <div
            key={arc.key}
            className="flex items-center gap-2 text-sm cursor-pointer"
            onMouseEnter={() => setHovered(arc.key)}
            onMouseLeave={() => setHovered(null)}
          >
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: arc.swatch }} />
            <span className="flex-1 min-w-0 truncate text-gray-700 dark:text-gray-300" title={arc.label}>
              {arc.label}
            </span>
            <span className="shrink-0 font-medium text-gray-900 dark:text-gray-100 tabular-nums">
              {(arc.fraction * 100).toFixed(1)}%
            </span>
          </div>
        ))}
        {/* 항상 같은 자리를 차지하도록 두고 보이기만 토글 - 안 그러면 호버할 때마다
            레이아웃 높이가 바뀌면서 도넛 위에서 마우스 움직일 때 들썩거려 보임 */}
        <p className={`pt-1 text-xs text-gray-400 dark:text-gray-500 ${hovered ? 'opacity-100' : 'opacity-0'}`}>
          {hovered ? formatAmount(arcs.find(a => a.key === hovered)!.amount, currency) : ' '}
        </p>
      </div>
    </div>
  );
};

export default MiniDonutChart;
