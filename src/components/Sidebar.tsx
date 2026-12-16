import {
  Boxes,
  FileCode2,
  History,
  Database,
  Settings,
} from 'lucide-react';
import type { NavTab } from '../types/inventory';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  lowStockCount: number;
  lastNasSyncStatus: 'idle' | 'success' | 'error';
  hasAppUpdate?: boolean;
  onOpenSettings: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Boxes }[] = [
  { id: 'inventory', label: '元件库存清单', icon: Boxes },
  { id: 'bom', label: 'iBOM 匹配亮灯', icon: FileCode2 },
  { id: 'transactions', label: '出入库流水', icon: History },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  lowStockCount,
  lastNasSyncStatus,
  hasAppUpdate = false,
  onOpenSettings,
}: SidebarProps) {
  return (
    <aside className="hidden lg:flex flex-col bg-white dark:bg-[#101722] border-r border-slate-200 dark:border-[#233044] w-60 shrink-0">
      <div className="h-16 px-5 flex items-center border-b border-slate-200 dark:border-[#233044]">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0">
          SMD Lab
        </span>
      </div>

      <nav className="flex-1 p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-accent-soft text-accent border border-accent'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#172130] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.id === 'inventory' && lowStockCount > 0 && (
                <span className="font-mono-tabular text-xs text-amber-600 dark:text-amber-400">
                  低库存 {lowStockCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-[#233044] space-y-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#161F2C] border border-slate-200 dark:border-[#233044] hover:bg-slate-100 dark:hover:bg-[#1D293A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-accent shrink-0" />
            <span>系统设置</span>
          </span>
          {hasAppUpdate ? (
            <span className="text-[11px] font-semibold text-accent">
              有新版本
            </span>
          ) : lastNasSyncStatus === 'success' ? (
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
              NAS 已同步
            </span>
          ) : null}
        </button>

        <div className="px-1 space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Database className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>SQLite 本地存储引擎</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            字典、灯光与 NAS 等配置已统一收纳至系统设置。
          </p>
        </div>
      </div>
    </aside>
  );
}
