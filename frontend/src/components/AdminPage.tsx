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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase border-b border-gray-100 dark:border-gray-800">
                <tr>
                  <th className="px-4 py-3">아이디</th>
                  <th className="px-4 py-3">이메일</th>
                  <th className="px-4 py-3">가입일</th>
                  <th className="px-4 py-3">토스 연동</th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => (
                  <tr key={u.id} className="border-b border-gray-50 dark:border-gray-800/60">
                    <td className="px-4 py-4 text-gray-900 dark:text-gray-100 font-medium">{u.username}</td>
                    <td className="px-4 py-4">{u.email}</td>
                    <td className="px-4 py-4">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('ko-KR') : '-'}</td>
                    <td className="px-4 py-4">{u.hasTossCredentials ? '연동됨' : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminPage;
