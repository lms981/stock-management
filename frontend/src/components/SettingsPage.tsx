import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Bell, BellOff, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import {
  clearLlmKey,
  clearMeritzCredentials,
  clearOllamaBaseUrl,
  clearTossCredentials,
  getDailySummarySettings,
  getLlmModels,
  getLlmSettings,
  getMe,
  getRebalanceSettings,
  updateDailySummarySettings,
  updateLlmKey,
  updateLlmSettings,
  updateMeritzCredentials,
  updateOllamaBaseUrl,
  updateRebalanceSettings,
  updateTossCredentials,
  type DailySummarySettings,
  type LlmModelEntry,
  type LlmProvider,
  type LlmSettings,
  type RebalanceSettings,
  type UserProfile,
} from '../api';
import { getPollingIntervalMs, setPollingIntervalMs, POLLING_OPTIONS } from '../pollingInterval';
import { changePassword } from '../keycloak';

const inputClass =
  'w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg p-2 text-sm';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
};

const LLM_PROVIDER_LABELS: Record<LlmProvider, string> = {
  GEMINI: '제미나이',
  ANTHROPIC: '클로드',
  OPENAI: 'GPT',
  OLLAMA: 'Ollama (로컬/사내망)',
};

// 토스/메리츠 키 입력란과 같은 모양(등록 여부 뱃지 + 입력 + 저장/해제)을 LLM 키 4개에서 재사용
const LlmKeyField: React.FC<{
  label: string;
  hasValue: boolean;
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onClear: () => void;
  saving: boolean;
  clearing: boolean;
  type?: 'password' | 'text';
  placeholder?: string;
}> = ({ label, hasValue, value, onChange, onSave, onClear, saving, clearing, type = 'password', placeholder }) => (
  <div className="flex items-end gap-2 flex-wrap">
    <div className="flex-1 min-w-[180px]">
      <label className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 mb-1">
        {label}
        {hasValue ? (
          <span className="flex items-center gap-1 text-[11px] text-green-600 dark:text-green-400">
            <ShieldCheck size={11} /> 등록됨
          </span>
        ) : (
          <span className="flex items-center gap-1 text-[11px] text-gray-400 dark:text-gray-500">
            <ShieldOff size={11} /> 미등록
          </span>
        )}
      </label>
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        type={type}
        placeholder={placeholder ?? (hasValue ? '변경하려면 새로 입력' : '입력')}
        className={inputClass}
      />
    </div>
    <button
      type="button"
      onClick={onSave}
      disabled={saving || !value.trim()}
      className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
    >
      {saving ? '저장 중...' : '저장'}
    </button>
    {hasValue && (
      <button
        type="button"
        onClick={onClear}
        disabled={clearing}
        className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
      >
        {clearing ? '해제 중...' : '해제'}
      </button>
    )}
  </div>
);

const SettingsPage: React.FC = () => {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [clientId, setClientId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [meritzClientId, setMeritzClientId] = useState('');
  const [meritzApiKey, setMeritzApiKey] = useState('');
  const [meritzSaving, setMeritzSaving] = useState(false);
  const [meritzClearing, setMeritzClearing] = useState(false);
  const [meritzError, setMeritzError] = useState<string | null>(null);
  const [meritzMessage, setMeritzMessage] = useState<string | null>(null);

  const [rebalanceSettings, setRebalanceSettings] = useState<RebalanceSettings | null>(null);
  const [slackWebhookInput, setSlackWebhookInput] = useState('');
  const [slackSaving, setSlackSaving] = useState(false);
  const [slackError, setSlackError] = useState<string | null>(null);
  const [slackMessage, setSlackMessage] = useState<string | null>(null);

  const [discordWebhookInput, setDiscordWebhookInput] = useState('');
  const [discordSaving, setDiscordSaving] = useState(false);
  const [discordError, setDiscordError] = useState<string | null>(null);
  const [discordMessage, setDiscordMessage] = useState<string | null>(null);

  const [pollingMs, setPollingMs] = useState(getPollingIntervalMs());

  const [dailySummary, setDailySummary] = useState<DailySummarySettings | null>(null);
  const [dailySummaryTime, setDailySummaryTime] = useState('08:00');
  const [dailySummarySaving, setDailySummarySaving] = useState(false);
  const [dailySummaryError, setDailySummaryError] = useState<string | null>(null);

  // AI 분석에 쓸 LLM 프로바이더/모델 - 사용자별로 서버에 저장되어 기억됨
  const [llmSettings, setLlmSettings] = useState<LlmSettings | null>(null);
  const [llmProviderSaving, setLlmProviderSaving] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmMessage, setLlmMessage] = useState<string | null>(null);

  const [anthropicKeyInput, setAnthropicKeyInput] = useState('');
  const [openaiKeyInput, setOpenaiKeyInput] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [ollamaBaseUrlInput, setOllamaBaseUrlInput] = useState('');
  const [keySaving, setKeySaving] = useState<LlmProvider | null>(null);
  const [keyClearing, setKeyClearing] = useState<LlmProvider | null>(null);

  const [modelInput, setModelInput] = useState('');
  const [modelOptions, setModelOptions] = useState<LlmModelEntry[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelSaving, setModelSaving] = useState(false);

  const fetchProfile = () => {
    getMe()
      .then(setProfile)
      .catch(() => setError('프로필 정보를 불러오지 못했습니다.'));
  };

  useEffect(() => {
    fetchProfile();
    getRebalanceSettings().then(setRebalanceSettings).catch(() => {});
    getDailySummarySettings()
      .then(s => {
        setDailySummary(s);
        if (s.time) setDailySummaryTime(s.time);
      })
      .catch(() => {});
    getLlmSettings()
      .then(s => {
        setLlmSettings(s);
        setModelInput(s.model || '');
        setOllamaBaseUrlInput(s.ollamaBaseUrl || '');
      })
      .catch(() => {});
  }, []);

  const handleSelectLlmProvider = async (provider: LlmProvider) => {
    if (!llmSettings || llmSettings.provider === provider) return;
    setLlmError(null);
    setLlmMessage(null);
    setLlmProviderSaving(true);
    try {
      const updated = await updateLlmSettings({ provider });
      setLlmSettings(updated);
      setModelInput(updated.model || '');
      setModelOptions([]);
      setModelsError(null);
    } catch (err) {
      setLlmError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setLlmProviderSaving(false);
    }
  };

  const handleSaveLlmKey = async (provider: 'anthropic' | 'openai' | 'gemini', value: string, onSaved: () => void) => {
    if (!value.trim()) return;
    setLlmError(null);
    setLlmMessage(null);
    setKeySaving(provider.toUpperCase() as LlmProvider);
    try {
      const updated = await updateLlmKey(provider, value.trim());
      setLlmSettings(updated);
      onSaved();
      setLlmMessage('저장했습니다.');
    } catch (err) {
      setLlmError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setKeySaving(null);
    }
  };

  const handleClearLlmKey = async (provider: 'anthropic' | 'openai' | 'gemini') => {
    setLlmError(null);
    setLlmMessage(null);
    setKeyClearing(provider.toUpperCase() as LlmProvider);
    try {
      const updated = await clearLlmKey(provider);
      setLlmSettings(updated);
      setLlmMessage('연동을 해제했습니다.');
    } catch (err) {
      setLlmError(extractErrorMessage(err, '해제에 실패했습니다.'));
    } finally {
      setKeyClearing(null);
    }
  };

  const handleSaveOllamaBaseUrl = async () => {
    if (!ollamaBaseUrlInput.trim()) return;
    setLlmError(null);
    setLlmMessage(null);
    setKeySaving('OLLAMA');
    try {
      const updated = await updateOllamaBaseUrl(ollamaBaseUrlInput.trim());
      setLlmSettings(updated);
      setLlmMessage('저장했습니다. "모델 불러오기"로 연결을 확인해보세요.');
    } catch (err) {
      setLlmError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setKeySaving(null);
    }
  };

  const handleClearOllamaBaseUrl = async () => {
    setLlmError(null);
    setLlmMessage(null);
    setKeyClearing('OLLAMA');
    try {
      const updated = await clearOllamaBaseUrl();
      setLlmSettings(updated);
      setOllamaBaseUrlInput('');
      setLlmMessage('연동을 해제했습니다.');
    } catch (err) {
      setLlmError(extractErrorMessage(err, '해제에 실패했습니다.'));
    } finally {
      setKeyClearing(null);
    }
  };

  const handleLoadLlmModels = async () => {
    if (!llmSettings) return;
    setModelsError(null);
    setModelsLoading(true);
    try {
      const models = await getLlmModels(llmSettings.provider);
      setModelOptions(models);
      if (models.length === 0) setModelsError('사용 가능한 모델이 없습니다.');
    } catch (err) {
      setModelsError(extractErrorMessage(err, '모델 목록을 가져오지 못했습니다.'));
    } finally {
      setModelsLoading(false);
    }
  };

  const handleSaveLlmModel = async () => {
    if (!modelInput.trim()) return;
    setLlmError(null);
    setLlmMessage(null);
    setModelSaving(true);
    try {
      const updated = await updateLlmSettings({ model: modelInput.trim() });
      setLlmSettings(updated);
      setLlmMessage('모델을 저장했습니다.');
    } catch (err) {
      setLlmError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setModelSaving(false);
    }
  };

  const handleToggleDailySummary = async () => {
    if (!dailySummary) return;
    setDailySummaryError(null);
    setDailySummarySaving(true);
    try {
      const updated = await updateDailySummarySettings({
        enabled: !dailySummary.enabled,
        time: dailySummaryTime,
      });
      setDailySummary(updated);
    } catch (err) {
      setDailySummaryError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setDailySummarySaving(false);
    }
  };

  const handleSaveDailySummaryTime = async () => {
    setDailySummaryError(null);
    setDailySummarySaving(true);
    try {
      const updated = await updateDailySummarySettings({ time: dailySummaryTime });
      setDailySummary(updated);
    } catch (err) {
      setDailySummaryError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setDailySummarySaving(false);
    }
  };

  const handleSaveSlack = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlackError(null);
    setSlackMessage(null);
    if (!slackWebhookInput.trim()) {
      setSlackError('Slack 웹훅 URL을 입력해주세요.');
      return;
    }
    setSlackSaving(true);
    try {
      const updated = await updateRebalanceSettings({ slackWebhookUrl: slackWebhookInput.trim() });
      setRebalanceSettings(updated);
      setSlackWebhookInput('');
      setSlackMessage('저장했습니다.');
    } catch (err) {
      setSlackError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setSlackSaving(false);
    }
  };

  const handleDisconnectSlack = async () => {
    setSlackError(null);
    setSlackMessage(null);
    setSlackSaving(true);
    try {
      const updated = await updateRebalanceSettings({ slackWebhookUrl: '' });
      setRebalanceSettings(updated);
      setSlackMessage('Slack 연동을 해제했습니다.');
    } catch (err) {
      setSlackError(extractErrorMessage(err, '연동 해제에 실패했습니다.'));
    } finally {
      setSlackSaving(false);
    }
  };

  const handleSaveDiscord = async (e: React.FormEvent) => {
    e.preventDefault();
    setDiscordError(null);
    setDiscordMessage(null);
    if (!discordWebhookInput.trim()) {
      setDiscordError('Discord 웹훅 URL을 입력해주세요.');
      return;
    }
    setDiscordSaving(true);
    try {
      const updated = await updateRebalanceSettings({ discordWebhookUrl: discordWebhookInput.trim() });
      setRebalanceSettings(updated);
      setDiscordWebhookInput('');
      setDiscordMessage('저장했습니다.');
    } catch (err) {
      setDiscordError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setDiscordSaving(false);
    }
  };

  const handleDisconnectDiscord = async () => {
    setDiscordError(null);
    setDiscordMessage(null);
    setDiscordSaving(true);
    try {
      const updated = await updateRebalanceSettings({ discordWebhookUrl: '' });
      setRebalanceSettings(updated);
      setDiscordMessage('Discord 연동을 해제했습니다.');
    } catch (err) {
      setDiscordError(extractErrorMessage(err, '연동 해제에 실패했습니다.'));
    } finally {
      setDiscordSaving(false);
    }
  };

  const handlePollingChange = (ms: number) => {
    setPollingMs(ms);
    setPollingIntervalMs(ms);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!clientId.trim() || !apiKey.trim()) {
      setError('클라이언트 ID와 API 키를 모두 입력해주세요.');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateTossCredentials({ toss_client_id: clientId.trim(), toss_api_key: apiKey.trim() });
      setProfile(updated);
      setClientId('');
      setApiKey('');
      setMessage('저장했습니다. 암호화되어 저장되며, 앞으로 이 계정의 토스 API 호출에 사용됩니다.');
    } catch (err) {
      setError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setError(null);
    setMessage(null);
    setClearing(true);
    try {
      const updated = await clearTossCredentials();
      setProfile(updated);
      setMessage('개인 토스 API 키 연동을 해제했습니다. 이제 서버 기본 키를 사용합니다.');
    } catch (err) {
      setError(extractErrorMessage(err, '연동 해제에 실패했습니다.'));
    } finally {
      setClearing(false);
    }
  };

  const handleSaveMeritz = async (e: React.FormEvent) => {
    e.preventDefault();
    setMeritzError(null);
    setMeritzMessage(null);
    if (!meritzClientId.trim() || !meritzApiKey.trim()) {
      setMeritzError('클라이언트 ID와 API 키를 모두 입력해주세요.');
      return;
    }
    setMeritzSaving(true);
    try {
      const updated = await updateMeritzCredentials({
        meritz_client_id: meritzClientId.trim(),
        meritz_api_key: meritzApiKey.trim(),
      });
      setProfile(updated);
      setMeritzClientId('');
      setMeritzApiKey('');
      setMeritzMessage('저장했습니다. 암호화되어 저장되며, 앞으로 이 계정의 메리츠 API 호출에 사용됩니다.');
    } catch (err) {
      setMeritzError(extractErrorMessage(err, '저장에 실패했습니다.'));
    } finally {
      setMeritzSaving(false);
    }
  };

  const handleClearMeritz = async () => {
    setMeritzError(null);
    setMeritzMessage(null);
    setMeritzClearing(true);
    try {
      const updated = await clearMeritzCredentials();
      setProfile(updated);
      setMeritzMessage('개인 메리츠 API 키 연동을 해제했습니다.');
    } catch (err) {
      setMeritzError(extractErrorMessage(err, '연동 해제에 실패했습니다.'));
    } finally {
      setMeritzClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">계정</h3>
        {profile && (
          <div className="text-sm text-gray-600 dark:text-gray-300 space-y-1 mb-4">
            <p>아이디 <span className="text-gray-900 dark:text-gray-100 font-medium">{profile.username}</span></p>
            <p>이메일 <span className="text-gray-900 dark:text-gray-100 font-medium">{profile.email}</span></p>
          </div>
        )}
        <button
          type="button"
          onClick={() => changePassword()}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition"
        >
          비밀번호 변경
        </button>
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">토스 API 연동</h3>
          {profile && (
            profile.hasTossCredentials ? (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400">
                <ShieldCheck size={12} /> 개인 키 연동됨
              </span>
            ) : (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                <ShieldOff size={12} /> 서버 기본 키 사용 중
              </span>
            )
          )}
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          내 토스증권 Open API 키를 등록하면 암호화되어 저장되고, 이후 토스 연동은 이 키로 동작합니다. 등록하지 않으면 서버 기본 키를 사용합니다.
        </p>
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">클라이언트 ID</label>
            <input value={clientId} onChange={e => setClientId(e.target.value)} placeholder="tsck_live_..." className={inputClass} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">API 키</label>
            <input value={apiKey} onChange={e => setApiKey(e.target.value)} type="password" placeholder="tssk_live_..." className={inputClass} />
          </div>
          <div className="sm:col-span-2 flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
            >
              {saving ? '저장 중...' : '저장'}
            </button>
            {profile?.hasTossCredentials && (
              <button
                type="button"
                onClick={handleClear}
                disabled={clearing}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50"
              >
                {clearing ? '해제 중...' : '연동 해제'}
              </button>
            )}
          </div>
        </form>
        {error && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{error}</p>}
        {message && <p className="mt-3 text-xs text-green-600 dark:text-green-400">{message}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">메리츠 API 연동</h3>
          {profile && (
            profile.hasMeritzCredentials ? (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400">
                <ShieldCheck size={12} /> 연동됨
              </span>
            ) : (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                <ShieldOff size={12} /> 연동 안 됨
              </span>
            )
          )}
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          내 메리츠증권 Open API 키를 등록하면 암호화되어 저장되고, 토스와 별도로 메리츠 계좌의 보유종목/시세/주문에 사용됩니다.
        </p>
        <form onSubmit={handleSaveMeritz} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">클라이언트 ID</label>
            <input value={meritzClientId} onChange={e => setMeritzClientId(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">API 키</label>
            <input value={meritzApiKey} onChange={e => setMeritzApiKey(e.target.value)} type="password" className={inputClass} />
          </div>
          <div className="sm:col-span-2 flex gap-2">
            <button
              type="submit"
              disabled={meritzSaving}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50"
            >
              {meritzSaving ? '저장 중...' : '저장'}
            </button>
            {profile?.hasMeritzCredentials && (
              <button
                type="button"
                onClick={handleClearMeritz}
                disabled={meritzClearing}
                className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50"
              >
                {meritzClearing ? '해제 중...' : '연동 해제'}
              </button>
            )}
          </div>
        </form>
        {meritzError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{meritzError}</p>}
        {meritzMessage && <p className="mt-3 text-xs text-green-600 dark:text-green-400">{meritzMessage}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">AI 분석 LLM 설정</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          포트폴리오 AI 분석에 어떤 LLM을 쓸지 고릅니다. 프로바이더마다 API 키를 등록해야 쓸 수 있고, Ollama는 키 대신 접속 가능한 서버 주소만 등록하면 됩니다.
        </p>

        <div className="flex items-center gap-2 mb-4 flex-wrap">
          {(Object.keys(LLM_PROVIDER_LABELS) as LlmProvider[]).map(p => (
            <button
              key={p}
              type="button"
              onClick={() => handleSelectLlmProvider(p)}
              disabled={llmProviderSaving}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition disabled:opacity-50 ${
                llmSettings?.provider === p
                  ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900'
                  : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
              }`}
            >
              {LLM_PROVIDER_LABELS[p]}
            </button>
          ))}
        </div>

        {llmSettings?.provider === 'GEMINI' && (
          <LlmKeyField
            label="Gemini API 키"
            hasValue={llmSettings.hasGeminiKey}
            value={geminiKeyInput}
            onChange={setGeminiKeyInput}
            onSave={() => handleSaveLlmKey('gemini', geminiKeyInput, () => setGeminiKeyInput(''))}
            onClear={() => handleClearLlmKey('gemini')}
            saving={keySaving === 'GEMINI'}
            clearing={keyClearing === 'GEMINI'}
            placeholder={llmSettings.hasGeminiKey ? '변경하려면 새 키 입력 (등록하지 않으면 서버 기본 키 사용)' : 'API 키 입력 (등록하지 않으면 서버 기본 키 사용)'}
          />
        )}
        {llmSettings?.provider === 'ANTHROPIC' && (
          <LlmKeyField
            label="Anthropic(Claude) API 키"
            hasValue={llmSettings.hasAnthropicKey}
            value={anthropicKeyInput}
            onChange={setAnthropicKeyInput}
            onSave={() => handleSaveLlmKey('anthropic', anthropicKeyInput, () => setAnthropicKeyInput(''))}
            onClear={() => handleClearLlmKey('anthropic')}
            saving={keySaving === 'ANTHROPIC'}
            clearing={keyClearing === 'ANTHROPIC'}
          />
        )}
        {llmSettings?.provider === 'OPENAI' && (
          <LlmKeyField
            label="OpenAI(GPT) API 키"
            hasValue={llmSettings.hasOpenaiKey}
            value={openaiKeyInput}
            onChange={setOpenaiKeyInput}
            onSave={() => handleSaveLlmKey('openai', openaiKeyInput, () => setOpenaiKeyInput(''))}
            onClear={() => handleClearLlmKey('openai')}
            saving={keySaving === 'OPENAI'}
            clearing={keyClearing === 'OPENAI'}
          />
        )}
        {llmSettings?.provider === 'OLLAMA' && (
          <LlmKeyField
            label="Ollama 서버 주소"
            type="text"
            hasValue={!!llmSettings.ollamaBaseUrl}
            value={ollamaBaseUrlInput}
            onChange={setOllamaBaseUrlInput}
            onSave={handleSaveOllamaBaseUrl}
            onClear={handleClearOllamaBaseUrl}
            saving={keySaving === 'OLLAMA'}
            clearing={keyClearing === 'OLLAMA'}
            placeholder="예: http://<tailscale 호스트 또는 IP>:11434"
          />
        )}

        <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
          <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">사용할 모델</label>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              list="llm-model-options"
              value={modelInput}
              onChange={e => setModelInput(e.target.value)}
              placeholder="모델 ID (불러오기로 목록에서 고르거나 직접 입력)"
              className={`${inputClass} flex-1 min-w-[200px]`}
            />
            <datalist id="llm-model-options">
              {modelOptions.map(m => (
                <option key={m.id} value={m.id}>{m.label || m.id}</option>
              ))}
            </datalist>
            <button
              type="button"
              onClick={handleLoadLlmModels}
              disabled={modelsLoading}
              className="flex items-center gap-1 px-3 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw size={12} className={modelsLoading ? 'animate-spin' : ''} />
              {modelsLoading ? '불러오는 중...' : '모델 불러오기'}
            </button>
            <button
              type="button"
              onClick={handleSaveLlmModel}
              disabled={modelSaving || !modelInput.trim()}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
            >
              {modelSaving ? '저장 중...' : '저장'}
            </button>
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1.5">
            모델 목록은 하드코딩하지 않고 그때그때 프로바이더에서 직접 받아와요.
            {llmSettings?.provider === 'OLLAMA' && ' Ollama는 이 버튼이 서버 연결 확인도 됩니다 (주소가 틀렸거나 Tailscale 연결이 안 되어 있으면 여기서 바로 에러로 보여요).'}
          </p>
          {modelsError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{modelsError}</p>}
          {llmSettings?.model && (
            <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
              현재 저장된 모델: <span className="text-gray-700 dark:text-gray-300 font-medium">{llmSettings.model}</span>
            </p>
          )}
        </div>

        {llmError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{llmError}</p>}
        {llmMessage && <p className="mt-3 text-xs text-green-600 dark:text-green-400">{llmMessage}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Slack 알림 연동</h3>
          {rebalanceSettings && (
            rebalanceSettings.hasSlackWebhook ? (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400">
                <Bell size={12} /> 연동됨
              </span>
            ) : (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                <BellOff size={12} /> 연동 안 됨
              </span>
            )
          )}
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          리밸런싱과 자동매수 실행 결과를 Slack으로 받아보세요. 연동해두지 않으면 두 기능의 알림이 제한됩니다.
        </p>
        <form onSubmit={handleSaveSlack} className="flex gap-2">
          <input
            value={slackWebhookInput}
            onChange={e => setSlackWebhookInput(e.target.value)}
            type="password"
            placeholder={rebalanceSettings?.hasSlackWebhook ? '변경하려면 새 웹훅 URL 입력' : 'https://hooks.slack.com/services/...'}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={slackSaving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {slackSaving ? '저장 중...' : '저장'}
          </button>
          {rebalanceSettings?.hasSlackWebhook && (
            <button
              type="button"
              onClick={handleDisconnectSlack}
              disabled={slackSaving}
              className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
            >
              연동 해제
            </button>
          )}
        </form>
        {slackError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{slackError}</p>}
        {slackMessage && <p className="mt-3 text-xs text-green-600 dark:text-green-400">{slackMessage}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Discord 알림 연동</h3>
          {rebalanceSettings && (
            rebalanceSettings.hasDiscordWebhook ? (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400">
                <Bell size={12} /> 연동됨
              </span>
            ) : (
              <span className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400">
                <BellOff size={12} /> 연동 안 됨
              </span>
            )
          )}
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          리밸런싱과 자동매수 실행 결과를 Discord로도 받아보세요. Slack과 독립적으로 둘 다 연동해두면 둘 다로 보내드려요.
        </p>
        <form onSubmit={handleSaveDiscord} className="flex gap-2">
          <input
            value={discordWebhookInput}
            onChange={e => setDiscordWebhookInput(e.target.value)}
            type="password"
            placeholder={rebalanceSettings?.hasDiscordWebhook ? '변경하려면 새 웹훅 URL 입력' : 'https://discord.com/api/webhooks/...'}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={discordSaving}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            {discordSaving ? '저장 중...' : '저장'}
          </button>
          {rebalanceSettings?.hasDiscordWebhook && (
            <button
              type="button"
              onClick={handleDisconnectDiscord}
              disabled={discordSaving}
              className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
            >
              연동 해제
            </button>
          )}
        </form>
        {discordError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{discordError}</p>}
        {discordMessage && <p className="mt-3 text-xs text-green-600 dark:text-green-400">{discordMessage}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">매일 아침 자산 요약</h3>
          {dailySummary && (
            <button
              type="button"
              onClick={handleToggleDailySummary}
              disabled={dailySummarySaving || !(dailySummary.hasSlackWebhook || dailySummary.hasDiscordWebhook)}
              className={`px-2 py-1 rounded-md text-xs font-medium transition disabled:opacity-50 ${
                dailySummary.enabled
                  ? 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400'
                  : 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
              }`}
            >
              {dailySummary.enabled ? '켜짐' : '꺼짐'}
            </button>
          )}
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          매일 정해진 시각에 총자산과 어제 대비 증감을 Slack/Discord로 알려드려요. 위 Slack 또는 Discord 연동이 먼저 되어 있어야 해요.
        </p>
        {dailySummary && !dailySummary.hasSlackWebhook && !dailySummary.hasDiscordWebhook && (
          <p className="text-xs text-amber-600 dark:text-amber-400 mb-3">Slack 또는 Discord 웹훅을 먼저 연동해주세요.</p>
        )}
        <div className="flex items-center gap-2">
          <input
            type="time"
            value={dailySummaryTime}
            onChange={e => setDailySummaryTime(e.target.value)}
            disabled={!(dailySummary?.hasSlackWebhook || dailySummary?.hasDiscordWebhook)}
            className={`${inputClass} w-auto disabled:opacity-50`}
          />
          <button
            type="button"
            onClick={handleSaveDailySummaryTime}
            disabled={dailySummarySaving || !(dailySummary?.hasSlackWebhook || dailySummary?.hasDiscordWebhook)}
            className="px-4 py-2 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition disabled:opacity-50 whitespace-nowrap"
          >
            시각 저장
          </button>
        </div>
        {dailySummaryError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{dailySummaryError}</p>}
      </div>

      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1 flex items-center gap-2">
          <RefreshCw size={16} className="text-blue-600 dark:text-blue-400" /> 자동 새로고침 주기
        </h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
          Dashboard와 My Stocks 화면이 이 주기로 자동 새로고침됩니다. 이 기기의 브라우저에만 저장되는 설정입니다.
        </p>
        <div className="flex items-center gap-2">
          {POLLING_OPTIONS.map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => handlePollingChange(opt.value)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${pollingMs === opt.value ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;
