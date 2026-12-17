export type SystemLogLevel = 'info' | 'success' | 'warn' | 'error';

export type SystemLogCategory =
  | 'startup'
  | 'nas'
  | 'esp32'
  | 'inventory'
  | 'ocr'
  | 'update'
  | 'system';

export interface SystemLogEntry {
  id: string;
  timestamp: number;
  level: SystemLogLevel;
  category: SystemLogCategory;
  title: string;
  detail?: string;
}

const STORAGE_KEY = 'smd_lab_system_logs_v1';
const MAX_LOGS = 200;

type Listener = (logs: SystemLogEntry[]) => void;
const listeners = new Set<Listener>();

function readLogsFromStorage(): SystemLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_LOGS);
  } catch {
    return [];
  }
}

let cachedLogs: SystemLogEntry[] = readLogsFromStorage();

function persistLogs(next: SystemLogEntry[]): void {
  cachedLogs = next.slice(0, MAX_LOGS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedLogs));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach((fn) => fn(cachedLogs));
}

export function getSystemLogs(): SystemLogEntry[] {
  return cachedLogs;
}

export function addSystemLog(
  level: SystemLogLevel,
  category: SystemLogCategory,
  title: string,
  detail?: string
): SystemLogEntry {
  const entry: SystemLogEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    level,
    category,
    title: title.slice(0, 160),
    detail: detail ? detail.slice(0, 600) : undefined,
  };
  persistLogs([entry, ...cachedLogs]);
  return entry;
}

export function clearSystemLogs(): void {
  persistLogs([]);
}

export function subscribeSystemLogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function exportSystemLogsText(): void {
  const lines = cachedLogs.map((log) => {
    const dt = new Date(log.timestamp).toLocaleString('zh-CN', { hour12: false });
    const base = `[${dt}] [${log.level.toUpperCase()}] [${log.category}] ${log.title}`;
    return log.detail ? `${base} — ${log.detail}` : base;
  });
  const content = lines.join('\n') || '暂无系统日志';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smd-lab-logs-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
