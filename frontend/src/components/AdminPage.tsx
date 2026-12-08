import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { getAdminUsers, type AdminUser } from '../api';

const extractErrorMessage = (err: unknown, fallback: string) => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  return fallback;
};

const REBALANCE_MODE_LABELS: Record<AdminUser['rebalanceMode'], string> = {
  OFF: '끄기',
  NOTIFY_ONLY: '알림만',
  AUTO: '자동실행',
};

const REBALANCE_MODE_STYLES: Record<AdminUser['rebalanceMode'], string> = {
  OFF: 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
  NOTIFY_ONLY: 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400',
  AUTO: 'bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400',
};

const formatSyncTime = (v: string | null) => (v ? new Date(`${v}Z`).toLocaleString() : '-');

const AdminPage: React.FC = () => {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    getAdminUsers()
      .then(setUsers)
      .catch(err => setError(extractErrorMessage(err, '사용자 목록을 불러오지 못했습니다.')))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 p-6 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">가입한 사용자</h3>
        <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">Keycloak으로 한 번이라도 로그인한 사용자 목록입니다.</p>

        {loading && <div className="p-8 text-gray-500 dark:text-gray-400 text-sm">불러오는 중...</div>}
        {error && <p className="text-xs text-red-600 dark:text-red-400 mb-3">{error}</p>}

        {!loading && !error && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-4 py-3">아이디</th>
                  <th className="px-4 py-3">이메일</th>
                  <th className="px-4 py-3">가입일</th>
                  <th className="px-4 py-3">토스 연동</th>
                  <th className="px-4 py-3">메리츠 연동</th>
                  <th className="px-4 py-3">마지막 동기화</th>
                  <th className="px-4 py-3">리밸런싱</th>
                  <th className="px-4 py-3">자동매수</th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => (
                  <tr key={u.id} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">{u.username}</td>
                    <td className="px-4 py-4">{u.email}</td>
                    <td className="px-4 py-4">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('ko-KR') : '-'}</td>
                    <td className="px-4 py-4">{u.hasTossCredentials ? '연동됨' : '-'}</td>
                    <td className="px-4 py-4">{u.hasMeritzCredentials ? '연동됨' : '-'}</td>
                    <td className="px-4 py-4 text-gray-500 dark:text-gray-400">{formatSyncTime(u.lastTossSyncAt)}</td>
                    <td className="px-4 py-4">
                      <span className={`px-2 py-0.5 rounded-md text-xs font-medium ${REBALANCE_MODE_STYLES[u.rebalanceMode]}`}>
                        {REBALANCE_MODE_LABELS[u.rebalanceMode]}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      {u.autoBuyTotalCount > 0 ? `${u.autoBuyEnabledCount}/${u.autoBuyTotalCount} 켜짐` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !error && (
          <div className="md:hidden space-y-3">
            {users.map(u => (
              <div key={u.id} className="rounded-xl border border-gray-100 dark:border-gray-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900 dark:text-gray-100 truncate">{u.username}</div>
                    <div className="text-xs text-gray-400 dark:text-gray-500 truncate">{u.email}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-md text-xs font-medium shrink-0 ${REBALANCE_MODE_STYLES[u.rebalanceMode]}`}>
                    {REBALANCE_MODE_LABELS[u.rebalanceMode]}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 mt-3 text-xs">
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">가입일</div>
                    <div className="text-gray-700 dark:text-gray-300">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('ko-KR') : '-'}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">토스 연동</div>
                    <div className="text-gray-700 dark:text-gray-300">{u.hasTossCredentials ? '연동됨' : '-'}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">메리츠 연동</div>
                    <div className="text-gray-700 dark:text-gray-300">{u.hasMeritzCredentials ? '연동됨' : '-'}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">마지막 동기화</div>
                    <div className="text-gray-700 dark:text-gray-300">{formatSyncTime(u.lastTossSyncAt)}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 dark:text-gray-500">자동매수</div>
                    <div className="text-gray-700 dark:text-gray-300">
                      {u.autoBuyTotalCount > 0 ? `${u.autoBuyEnabledCount}/${u.autoBuyTotalCount} 켜짐` : '-'}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminPage;
