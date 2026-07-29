import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Sparkles, RefreshCw } from 'lucide-react';
import { generateAiAnalysis, getAiAnalysis, type PortfolioAiAnalysis } from '../api';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
};

// **bold**, *italic* 정도만 처리하는 가벼운 마크다운 렌더러 (Gemini 응답이 간단한 마크다운 형식이라 별도 라이브러리 없이 처리)
const renderInline = (text: string) =>
  text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*') && part.endsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });

const AnalysisContent: React.FC<{ content: string }> = ({ content }) => (
  <div className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
    {content.split('\n').map((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed) return null;
      if (trimmed === '---') return <hr key={idx} className="my-3 border-gray-100 dark:border-gray-800" />;
      if (trimmed.startsWith('### ')) {
        return (
          <h5 key={idx} className="text-sm font-semibold text-gray-900 dark:text-gray-100 mt-4 mb-1 first:mt-0">
            {renderInline(trimmed.slice(4))}
          </h5>
        );
      }
      if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) {
        return (
          <li key={idx} className="ml-4 list-disc mb-1">
            {renderInline(trimmed.slice(2))}
          </li>
        );
      }
      return (
        <p key={idx} className="mb-1">
          {renderInline(trimmed)}
        </p>
      );
    })}
  </div>
);

const AiPortfolioAnalysis: React.FC = () => {
  const [analysis, setAnalysis] = useState<PortfolioAiAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    getAiAnalysis()
      .then(setAnalysis)
      .catch(() => setAnalysis({ available: false }))
      .finally(() => setLoading(false));
  }, []);

  const handleGenerate = async () => {
    setError(null);
    setGenerating(true);
    try {
      setAnalysis(await generateAiAnalysis());
    } catch (err) {
      setError(extractErrorMessage(err, 'AI 분석 요청에 실패했습니다.'));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
          <Sparkles size={18} className="text-purple-500" /> AI 포트폴리오 분석
        </h3>
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="flex items-center gap-1 px-3 py-1 bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400 rounded-lg text-xs hover:bg-purple-100 dark:hover:bg-purple-900 transition disabled:opacity-50"
        >
          <RefreshCw size={12} className={generating ? 'animate-spin' : ''} />
          {generating ? '분석 중...' : analysis?.available ? '다시 분석하기' : 'AI 분석 받기'}
        </button>
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
        Gemini가 생성한 참고용 코멘터리이며 투자 자문이 아닙니다. 투자 판단의 책임은 본인에게 있어요.
      </p>

      {error && (
        <div className="p-3 mb-3 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs">{error}</div>
      )}

      {loading && <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">불러오는 중...</div>}

      {!loading && !analysis?.available && (
        <div className="p-8 text-center text-gray-400 dark:text-gray-500 text-sm">
          아직 분석 결과가 없어요. "AI 분석 받기"를 눌러보세요.
        </div>
      )}

      {!loading && analysis?.available && analysis.content && (
        <>
          <AnalysisContent content={analysis.content} />
          {analysis.generatedAt && (
            <p className="text-xs text-gray-300 dark:text-gray-600 mt-4">{new Date(`${analysis.generatedAt}Z`).toLocaleString()} 기준</p>
          )}
        </>
      )}
    </div>
  );
};

export default AiPortfolioAnalysis;
