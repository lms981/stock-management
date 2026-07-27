import { useState, useEffect } from 'react';
import axios from 'axios';

interface StockItem {
  id: number;
  ticker: string;
  shares: number;
  avg_price_usd: number;
}

function PortfolioManager() {
  const [items, setItems] = useState<StockItem[]>([]);
  const [ticker, setTicker] = useState('');
  const [shares, setShares] = useState(0);
  const [avgPrice, setAvgPrice] = useState(0);

  useEffect(() => {
    fetchItems();
  }, []);

  const fetchItems = () => {
    axios.get('http://localhost:8000/api/v1/portfolio/items')
      .then(res => setItems(res.data));
  };

  const addItem = () => {
    axios.post('http://localhost:8000/api/v1/portfolio/items', {
      ticker, shares, avg_price_usd: avgPrice
    }).then(() => {
      fetchItems();
      setTicker('');
      setShares(0);
      setAvgPrice(0);
    });
  };

  return (
    <div className="p-4 border rounded shadow-md mt-4">
      <h2 className="text-xl font-bold mb-2">수동 포트폴리오 추가</h2>
      <div className="flex gap-2 mb-4">
        <input placeholder="티커" value={ticker} onChange={e => setTicker(e.target.value)} className="border p-2" />
        <input type="number" placeholder="수량" value={shares} onChange={e => setShares(Number(e.target.value))} className="border p-2" />
        <input type="number" placeholder="평단가" value={avgPrice} onChange={e => setAvgPrice(Number(e.target.value))} className="border p-2" />
        <button onClick={addItem} className="bg-blue-500 text-white p-2 rounded">추가</button>
      </div>
      <ul>
        {items.map(item => (
          <li key={item.id}>{item.ticker}: {item.shares}주 (평단: ${item.avg_price_usd})</li>
        ))}
      </ul>
    </div>
  );
}

export default PortfolioManager;
