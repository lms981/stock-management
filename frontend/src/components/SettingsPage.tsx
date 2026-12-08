import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Bell, BellOff, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import {
  clearMeritzCredentials,
  clearTossCredentials,
  getDailySummarySettings,
  getMe,
  getRebalanceSettings,
  updateDailySummarySettings,
  updateMeritzCredentials,
  updateRebalanceSettings,
  updateTossCredentials,
  type DailySummarySettings,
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

  const [pollingMs, setPollingMs] = useState(getPollingIntervalMs());

  const [dailySummary, setDailySummary] = useState<DailySummarySettings | null>(null);
  const [dailySummaryTime, setDailySummaryTime] = useState('08:00');
  const [dailySummarySaving, setDailySummarySaving] = useState(false);
  const [dailySummaryError, setDailySummaryError] = useState<string | null>(null);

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
  }, []);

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
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">매일 아침 자산 요약</h3>
          {dailySummary && (
            <button
              type="button"
              onClick={handleToggleDailySummary}
              disabled={dailySummarySaving || !dailySummary.hasSlackWebhook}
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
          매일 정해진 시각에 총자산과 어제 대비 증감을 Slack으로 알려드려요. 위 Slack 연동이 먼저 되어 있어야 해요.
        </p>
        {dailySummary && !dailySummary.hasSlackWebhook && (
          <p className="text-xs text-amber-600 dark:text-amber-400 mb-3">Slack 웹훅을 먼저 연동해주세요.</p>
        )}
        <div className="flex items-center gap-2">
          <input
            type="time"
            value={dailySummaryTime}
            onChange={e => setDailySummaryTime(e.target.value)}
            disabled={!dailySummary?.hasSlackWebhook}
            className={`${inputClass} w-auto disabled:opacity-50`}
          />
          <button
            type="button"
            onClick={handleSaveDailySummaryTime}
            disabled={dailySummarySaving || !dailySummary?.hasSlackWebhook}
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
