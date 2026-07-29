import React, { useState } from 'react';
import type { AssetSummary } from '../api';

interface Props {
  value: string;
  onChange: (value: string) => void;
  assets: AssetSummary[];
  placeholder?: string;
  className: string;
}

// 새 API 호출 없이 보유 종목(My Stocks) 목록에서만 후보를 찾는 자동완성 입력창
const SymbolAutocompleteInput: React.FC<Props> = ({ value, onChange, assets, placeholder, className }) => {
  const [open, setOpen] = useState(false);

  const query = value.trim().toLowerCase();
  const suggestions = query
    ? assets.filter(a => a.symbol.toLowerCase().includes(query) || a.name.toLowerCase().includes(query)).slice(0, 8)
    : [];

  return (
    <div className="relative">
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
      {open && suggestions.length > 0 && (
        <ul className="absolute z-10 mt-1 w-64 max-h-56 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg text-sm">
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
        </ul>
      )}
    </div>
  );
};

export default SymbolAutocompleteInput;
