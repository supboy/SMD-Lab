import {
  CheckCircle2,
  Database,
  HardDrive,
  Lightbulb,
  Loader2,
  SkipForward,
  WifiOff,
} from 'lucide-react';

export type BootTaskState =
  | 'pending'
  | 'running'
  | 'done'
  | 'skipped'
  | 'timeout'
  | 'error';

export interface StartupTaskStatus {
  state: BootTaskState;
  detail: string;
}

interface StartupOverlayProps {
  visible: boolean;
  progress: number;
  dbTask: StartupTaskStatus;
  nasTask: StartupTaskStatus;
  esp32Task: StartupTaskStatus;
  onSkipOffline: () => void;
}

function TaskStatusIcon({ state }: { state: BootTaskState }) {
  if (state === 'running') {
    return <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />;
  }
  if (state === 'done') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  if (state === 'timeout' || state === 'error' || state === 'skipped') {
    return <WifiOff className="w-4 h-4 text-amber-500 shrink-0" />;
  }
  return <span className="w-4 h-4 rounded-full border border-slate-300 dark:border-[#2B3B52] shrink-0" />;
}

export function StartupOverlay({
  visible,
  progress,
  dbTask,
  nasTask,
  esp32Task,
  onSkipOffline,
}: StartupOverlayProps) {
  if (!visible) return null;

  const clampedProgress = Math.max(5, Math.min(100, Math.round(progress)));

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] pl-[max(1rem,var(--safe-left))] pr-[max(1rem,var(--safe-right))] bg-slate-50 dark:bg-[#0B1117]">
      <div className="w-full max-w-md bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-2xl p-6 sm:p-7 shadow-xl space-y-6">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              SMD Lab
            </h1>
            <span className="text-xs font-mono-tabular text-accent font-semibold">
              {clampedProgress}%
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            正在初始化本地仓库、NAS 同步与硬件连接
          </p>
        </div>

        {/* 整体进度条 */}
        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] overflow-hidden">
          <div
            className="h-full transition-all duration-300 ease-out"
            style={{
              width: `${clampedProgress}%`,
              backgroundColor: 'var(--accent-bg)',
            }}
          />
        </div>

        {/* 三项并发初始化明细 */}
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
            <div className="flex items-start gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-accent mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  本地 SQLite 存储
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {dbTask.detail}
                </div>
              </div>
            </div>
            <TaskStatusIcon state={dbTask.state} />
          </div>

          <div className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
            <div className="flex items-start gap-2.5 min-w-0">
              <HardDrive className="w-4 h-4 text-accent mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  NAS 实时数据同步
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {nasTask.detail}
                </div>
              </div>
            </div>
            <TaskStatusIcon state={nasTask.state} />
          </div>

          <div className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
            <div className="flex items-start gap-2.5 min-w-0">
              <Lightbulb className="w-4 h-4 text-accent mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  ESP32 灯光控制器
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {esp32Task.detail}
                </div>
              </div>
            </div>
            <TaskStatusIcon state={esp32Task.state} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            超时将自动跳过并离线进入
          </span>
          <button
            type="button"
            onClick={onSkipOffline}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#223044] cursor-pointer whitespace-nowrap shrink-0"
          >
            <SkipForward className="w-3.5 h-3.5 text-accent" />
            <span>立即跳过</span>
          </button>
        </div>
      </div>
    </div>
  );
}
