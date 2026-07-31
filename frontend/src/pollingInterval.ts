// 대시보드/My Stocks 자동 새로고침 주기 설정 - 서버에 저장할 필요 없는 화면 표시 설정이라 localStorage에만 저장
const STORAGE_KEY = 'pollingIntervalMs';
const DEFAULT_MS = 60_000;

export const POLLING_OPTIONS: { label: string; value: number }[] = [
  { label: '끄기', value: 0 },
  { label: '10초', value: 10_000 },
  { label: '30초', value: 30_000 },
  { label: '1분', value: 60_000 },
  { label: '3분', value: 180_000 },
  { label: '5분', value: 300_000 },
];

export const getPollingIntervalMs = (): number => {
  const raw = localStorage.getItem(STORAGE_KEY);
  const parsed = raw != null ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : DEFAULT_MS;
};

export const setPollingIntervalMs = (ms: number) => {
  localStorage.setItem(STORAGE_KEY, String(ms));
};
