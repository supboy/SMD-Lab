import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Info,
  Search,
  Trash2,
} from 'lucide-react';
import {
  clearSystemLogs,
  exportSystemLogsText,
  getSystemLogs,
  subscribeSystemLogs,
  type SystemLogCategory,
  type SystemLogEntry,
  type SystemLogLevel,
} from '../utils/systemLogger';

const CATEGORY_TABS: { id: 'all' | SystemLogCategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'startup', label: '启动' },
  { id: 'nas', label: 'NAS 同步' },
  { id: 'esp32', label: 'ESP32' },
  { id: 'inventory', label: '库存' },
  { id: 'ocr', label: 'OCR 识图' },
  { id: 'update', label: '更新' },
];

const CATEGORY_LABELS: Record<SystemLogCategory, string> = {
  startup: '启动',
  nas: 'NAS',
  esp32: 'ESP32',
  inventory: '库存',
  ocr: 'OCR',
  update: '更新',
  system: '系统',
};

const LEVEL_META: Record<
  SystemLogLevel,
  { label: string; colorClass: string; icon: typeof Info }
> = {
  info: {
    label: '信息',
    colorClass: 'text-slate-600 dark:text-slate-300',
    icon: Info,
  },
  success: {
    label: '成功',
    colorClass: 'text-emerald-600 dark:text-emerald-400',
    icon: CheckCircle2,
  },
  warn: {
    label: '警告',
    colorClass: 'text-amber-600 dark:text-amber-400',
    icon: AlertTriangle,
  },
  error: {
    label: '错误',
    colorClass: 'text-rose-600 dark:text-rose-400',
    icon: AlertCircle,
  },
};

export function SystemLogsView() {
  const [logs, setLogs] = useState<SystemLogEntry[]>(() => getSystemLogs());
  const [category, setCategory] = useState<'all' | SystemLogCategory>('all');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    setLogs(getSystemLogs());
    return subscribeSystemLogs((next) => setLogs([...next]));
  }, []);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return logs.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (onlyIssues && entry.level !== 'warn' && entry.level !== 'error') return false;
      if (kw) {
        const hay = `${entry.title} ${entry.detail || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [logs, category, onlyIssues, keyword]);

  return (
    <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            系统运行日志
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            记录启动检测、NAS 实时同步、ESP32 硬件响应与入库操作（保留最近 200 条）
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportSystemLogsText()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-accent" />
            <span>导出日志</span>
          </button>
          <button
            type="button"
            onClick={() => clearSystemLogs()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清空</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                category === tab.id
                  ? 'bg-accent-soft border-accent text-accent'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2535]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative flex-1 sm:w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索日志内容..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[var(--accent-bg)]"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap select-none">
            <input
              type="checkbox"
              checked={onlyIssues}
              onChange={(e) => setOnlyIssues(e.target.checked)}
              className="rounded border-slate-300 dark:border-[#2B3B52] accent-[var(--accent-bg)]"
            />
            <span>仅异常</span>
          </label>
        </div>
      </div>

      {/* Log List */}
      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-[#233044] rounded-lg">
          暂无符合条件的系统日志
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-[#233044] border border-slate-200 dark:border-[#233044] rounded-lg overflow-hidden max-h-[420px] overflow-y-auto bg-slate-50/50 dark:bg-[#0B1117]/60">
          {filtered.map((entry) => {
            const meta = LEVEL_META[entry.level];
            const Icon = meta.icon;
            return (
              <div
                key={entry.id}
                className="px-3.5 py-2.5 flex items-start gap-2.5 text-xs hover:bg-slate-100/60 dark:hover:bg-[#141D29]/80"
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.colorClass}`} />
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`font-medium ${meta.colorClass}`}>
                        {meta.label}
                      </span>
                      <span className="text-slate-400 dark:text-slate-500">/</span>
                      <span className="text-slate-600 dark:text-slate-300 font-medium">
                        {CATEGORY_LABELS[entry.category]}
                      </span>
                      <span className="text-slate-400 dark:text-slate-500">·</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 break-words">
                        {entry.title}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {new Date(entry.timestamp).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false,
                      })}
                    </span>
                  </div>
                  {entry.detail && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular break-all leading-relaxed">
                      {entry.detail}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
