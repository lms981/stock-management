import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { clearTossCredentials, getMe, updateTossCredentials, type UserProfile } from '../api';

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

  const fetchProfile = () => {
    getMe()
      .then(setProfile)
      .catch(() => setError('프로필 정보를 불러오지 못했습니다.'));
  };

  useEffect(() => {
    fetchProfile();
  }, []);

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

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">계정</h3>
        {profile && (
          <div className="text-sm text-gray-600 dark:text-gray-300 space-y-1">
            <p>아이디 <span className="text-gray-900 dark:text-gray-100 font-medium">{profile.username}</span></p>
            <p>이메일 <span className="text-gray-900 dark:text-gray-100 font-medium">{profile.email}</span></p>
          </div>
        )}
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
    </div>
  );
};

export default SettingsPage;
