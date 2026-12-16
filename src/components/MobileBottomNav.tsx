import {
  Boxes,
  FileCode2,
  History,
  SlidersHorizontal,
  Lightbulb,
  HardDrive,
} from 'lucide-react';
import type { NavTab } from '../types/inventory';

interface MobileBottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

const MOBILE_TABS: { id: NavTab; label: string; icon: typeof Boxes }[] = [
  { id: 'inventory', label: '库存', icon: Boxes },
  { id: 'bom', label: 'iBOM', icon: FileCode2 },
  { id: 'transactions', label: '流水', icon: History },
  { id: 'dictionaries', label: '字典', icon: SlidersHorizontal },
  { id: 'esp32', label: '灯光', icon: Lightbulb },
  { id: 'nas', label: 'NAS', icon: HardDrive },
];

export function MobileBottomNav({ activeTab, onSelectTab }: MobileBottomNavProps) {
  return (
    <nav
      aria-label="移动端底部导航"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 pb-[var(--safe-bottom)] pl-[var(--safe-left)] pr-[var(--safe-right)] bg-white/95 dark:bg-[#101722]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#233044]"
    >
      <div className="grid grid-cols-6 h-16">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active
                  ? 'text-accent'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium leading-none whitespace-nowrap">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
