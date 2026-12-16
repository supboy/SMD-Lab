import {
  X,
  Moon,
  Sun,
  Monitor,
  Lightbulb,
  HardDrive,
  SlidersHorizontal,
  Check,
} from 'lucide-react';
import type { AccentScheme, ThemeMode } from '../hooks/useThemeSettings';
import type { NavTab } from '../types/inventory';

interface SystemSettingsModalProps {
  open: boolean;
  themeMode: ThemeMode;
  accentScheme: AccentScheme;
  resolvedDark: boolean;
  componentsCount: number;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeAccent: (accent: AccentScheme) => void;
  onNavigateTab: (tab: NavTab) => void;
  onClose: () => void;
}

const ACCENT_OPTIONS: {
  id: AccentScheme;
  label: string;
  swatchDark: string;
  swatchLight: string;
}[] = [
  { id: 'teal', label: '精密青', swatchDark: '#14B8A6', swatchLight: '#0F766E' },
  { id: 'blue', label: '工程蓝', swatchDark: '#3B82F6', swatchLight: '#1D4ED8' },
  { id: 'emerald', label: '仪器绿', swatchDark: '#10B981', swatchLight: '#047857' },
  { id: 'amber', label: '琥珀金', swatchDark: '#F59E0B', swatchLight: '#B45309' },
];

export function SystemSettingsModal({
  open,
  themeMode,
  accentScheme,
  resolvedDark,
  componentsCount,
  onChangeThemeMode,
  onChangeAccent,
  onNavigateTab,
  onClose,
}: SystemSettingsModalProps) {
  if (!open) return null;

  const jumpTo = (tab: NavTab) => {
    onNavigateTab(tab);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/60">
      <div className="w-full max-w-lg bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-[#233044]">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              系统设置
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              切换界面明暗外观、主题强调色及常用系统配置
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭系统设置"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* 暗色 / 浅色 / 跟随系统 */}
          <div className="space-y-2.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">
              界面外观模式
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'light', label: '浅色模式', icon: Sun },
                  { id: 'dark', label: '深色模式', icon: Moon },
                  { id: 'system', label: '跟随系统', icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeThemeMode(opt.id)}
                    className={`min-h-[44px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-accent-soft border-accent text-accent'
                        : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2535]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 界面强调色 */}
          <div className="space-y-2.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">
              界面强调色
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {ACCENT_OPTIONS.map((item) => {
                const active = accentScheme === item.id;
                const color = resolvedDark ? item.swatchDark : item.swatchLight;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeAccent(item.id)}
                    className={`min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-accent-soft border-accent text-slate-900 dark:text-slate-50'
                        : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2535]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span>{item.label}</span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 系统配置快捷跳转 */}
          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-[#233044]">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">
              硬件与数据库设置快捷入口
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => jumpTo('esp32')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
              >
                <Lightbulb className="w-3.5 h-3.5 text-accent" />
                <span>ESP32 接口</span>
              </button>
              <button
                type="button"
                onClick={() => jumpTo('nas')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
              >
                <HardDrive className="w-3.5 h-3.5 text-accent" />
                <span>NAS 同步</span>
              </button>
              <button
                type="button"
                onClick={() => jumpTo('dictionaries')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
                <span>类型/封装</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-[#233044]">
            <span>当前引擎：SQLite 本地存储</span>
            <span className="font-mono-tabular">已存 {componentsCount} 项元件</span>
          </div>
        </div>
      </div>
    </div>
  );
}
