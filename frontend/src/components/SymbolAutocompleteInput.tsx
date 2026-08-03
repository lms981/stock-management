import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AssetSummary } from '../api';

interface Props {
  value: string;
  onChange: (value: string) => void;
  assets: AssetSummary[];
  placeholder?: string;
  className: string;
}

// 새 API 호출 없이 보유 종목(My Stocks) 목록에서만 후보를 찾는 자동완성 입력창
// 드롭다운은 document.body에 포탈로 렌더링한다 - overflow-x-auto로 감싼 테이블 안에서 쓰이면
// overflow-y도 같이 잘려버리는 CSS 특성 때문에 부모 안에 그리면 드롭다운이 잘려 보이는 문제가 있었음.
const SymbolAutocompleteInput: React.FC<Props> = ({ value, onChange, assets, placeholder, className }) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0 });

  const query = value.trim().toLowerCase();
  const suggestions = query
    ? assets.filter(a => a.symbol.toLowerCase().includes(query) || a.name.toLowerCase().includes(query)).slice(0, 8)
    : [];

  useEffect(() => {
    if (!open) return;
    const updateCoords = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (rect) setCoords({ top: rect.bottom + window.scrollY + 4, left: rect.left + window.scrollX });
    };
    updateCoords();
    window.addEventListener('scroll', updateCoords, true);
    window.addEventListener('resize', updateCoords);
    return () => {
      window.removeEventListener('scroll', updateCoords, true);
      window.removeEventListener('resize', updateCoords);
    };
  }, [open]);

  return (
    <div className="relative" ref={wrapperRef}>
      <input
        value={value}
        onChange={e => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        autoComplete="off"
        className={className}
      />
      {open &&
        suggestions.length > 0 &&
        createPortal(
          <ul
            style={{ position: 'absolute', top: coords.top, left: coords.left, width: 256 }}
            className="z-50 max-h-56 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg text-sm"
          >
            {suggestions.map(a => (
              <li key={a.symbol}>
                <button
                  type="button"
                  onMouseDown={() => {
                    onChange(a.symbol);
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                >
                  <span className="font-medium text-gray-900 dark:text-gray-100">{a.symbol}</span>
                  <span className="text-gray-400 dark:text-gray-500 ml-2">{a.name}</span>
                </button>
              </li>
            ))}
          </ul>,
          document.body
        )}
    </div>
  );
};

export default SymbolAutocompleteInput;
