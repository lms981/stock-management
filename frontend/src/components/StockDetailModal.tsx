import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { AssetSummary } from '../api';
import StockTradePanel from './StockTradePanel';
import MeritzTradePanel from './MeritzTradePanel';

interface Props {
  asset: AssetSummary;
  onClose: () => void;
}

const StockDetailModal: React.FC<Props> = ({ asset, onClose }) => {
  const [broker, setBroker] = useState<'TOSS' | 'MERITZ'>('TOSS');
  const holding = { quantity: asset.quantity, averagePurchasePrice: asset.averagePurchasePrice };

  return (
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
          <button onClick={onClose} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300">
            <X size={20} />
          </button>
        </div>
        {broker === 'TOSS' ? (
          <StockTradePanel
            key={asset.id}
            symbol={asset.symbol}
            name={asset.name}
            currency={asset.currency}
            lastPrice={asset.lastPrice}
            holding={holding}
          />
        ) : (
          <MeritzTradePanel
            key={asset.id}
            symbol={asset.symbol}
            name={asset.name}
            currency={asset.currency}
            lastPrice={asset.lastPrice}
            holding={holding}
            knownExchangeCode={asset.meritzExchangeCode}
          />
        )}
      </div>
    </div>
  );
};

export default StockDetailModal;
