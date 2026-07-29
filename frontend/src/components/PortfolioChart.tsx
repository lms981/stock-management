import React from 'react';

export interface HoldingWeight {
  key: string;
  label: string;
  amount: number;
}

interface Props {
  data: HoldingWeight[];
  currency?: string;
  maxRows?: number;
}

const formatAmount = (value: number, currency: string) =>
  currency === 'USD'
    ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : `₩${Math.trunc(value).toLocaleString()}`;

// 보유 종목이 많을 때 파이 차트는 8조각을 넘으면 식별이 어려워지므로,
// 비중 상위 종목은 개별 막대로, 나머지는 "기타"로 묶어 보여준다 (dataviz: 순차 색상 1개 톤).
const PortfolioChart: React.FC<Props> = ({ data, currency = 'KRW', maxRows = 8 }) => {
  const sorted = [...data].filter(d => d.amount > 0).sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((sum, d) => sum + d.amount, 0);

  if (total <= 0 || sorted.length === 0) {
    return <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">표시할 보유 자산이 없습니다.</div>;
  }

  const visible = sorted.slice(0, maxRows);
  const rest = sorted.slice(maxRows);
  const restAmount = rest.reduce((sum, d) => sum + d.amount, 0);

  const rows: HoldingWeight[] = restAmount > 0
    ? [...visible, { key: '__others__', label: `기타 ${rest.length}종목`, amount: restAmount }]
    : visible;

  const maxAmount = Math.max(...rows.map(r => r.amount));

  return (
    <div className="space-y-3">
      {rows.map(row => {
        const sharePercent = (row.amount / total) * 100;
        const barWidthPercent = (row.amount / maxAmount) * 100;
        return (
          <div key={row.key} className="group relative flex items-center gap-3">
            <div className="w-28 shrink-0 text-sm text-gray-700 dark:text-gray-300 truncate" title={row.label}>
              {row.label}
            </div>
            <div className="flex-1 h-[10px] rounded-full bg-gray-100 dark:bg-gray-800 relative overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-500 transition-[width] duration-300 group-hover:bg-blue-500 dark:group-hover:bg-blue-400"
                style={{
                  width: `${barWidthPercent}%`,
                  borderTopRightRadius: 4,
                  borderBottomRightRadius: 4,
                }}
              />
            </div>
            <div className="w-16 shrink-0 text-right text-sm font-medium text-gray-900 dark:text-gray-100 tabular-nums">
              {sharePercent.toFixed(1)}%
            </div>

            {/* 호버 툴팁: 정확한 평가금액 */}
            <div className="pointer-events-none absolute -top-8 left-28 opacity-0 group-hover:opacity-100 transition-opacity bg-gray-900 dark:bg-gray-700 text-white text-xs rounded-md px-2 py-1 shadow-lg z-10 whitespace-nowrap">
              {formatAmount(row.amount, currency)}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default PortfolioChart;
