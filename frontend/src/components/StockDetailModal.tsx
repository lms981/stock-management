import React from 'react';
import { X } from 'lucide-react';
import type { AssetSummary } from '../api';
import StockTradePanel from './StockTradePanel';

interface Props {
  asset: AssetSummary;
  onClose: () => void;
}

const StockDetailModal: React.FC<Props> = ({ asset, onClose }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-lg p-6">
        <div className="flex justify-end mb-2">
          <button onClick={onClose} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300">
            <X size={20} />
          </button>
        </div>
        <StockTradePanel
          key={asset.id}
          symbol={asset.symbol}
          name={asset.name}
          currency={asset.currency}
          lastPrice={asset.lastPrice}
          holding={{ quantity: asset.quantity, averagePurchasePrice: asset.averagePurchasePrice }}
        />
      </div>
    </div>
  );
};

export default StockDetailModal;
