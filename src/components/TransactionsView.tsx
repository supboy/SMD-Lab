import { useMemo, useState } from 'react';
import { Search, ArrowDownToLine, ArrowUpFromLine, Sliders } from 'lucide-react';
import type { StockAction, StockTransaction } from '../types/inventory';

interface TransactionsViewProps {
  transactions: StockTransaction[];
  loading: boolean;
}

export function TransactionsView({ transactions, loading }: TransactionsViewProps) {
  const [actionFilter, setActionFilter] = useState<'ALL' | StockAction>('ALL');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (actionFilter !== 'ALL' && tx.action !== actionFilter) return false;
      if (!q) return true;
      return (
        tx.componentSummary.toLowerCase().includes(q) ||
        tx.binCode.toLowerCase().includes(q) ||
        tx.reason.toLowerCase().includes(q)
      );
    });
  }, [transactions, actionFilter, search]);

  const formatTime = (ms: number) => {
    if (!ms) return '刚刚';
    return new Date(ms).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderActionLabel = (action: StockAction) => {
    if (action === 'IN') {
      return (
        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 text-xs font-medium whitespace-nowrap">
          <ArrowDownToLine className="w-3.5 h-3.5" />
          <span>入库</span>
        </span>
      );
    }
    if (action === 'OUT') {
      return (
        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 text-xs font-medium whitespace-nowrap">
          <ArrowUpFromLine className="w-3.5 h-3.5" />
          <span>出库</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-accent text-xs font-medium whitespace-nowrap">
        <Sliders className="w-3.5 h-3.5" />
        <span>库存调整</span>
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] self-start">
          {(['ALL', 'IN', 'OUT', 'ADJUST'] as const).map((tab) => {
            const labels: Record<typeof tab, string> = {
              ALL: '全部流水',
              IN: '入库',
              OUT: '出库',
              ADJUST: '库存调整',
            };
            const active = actionFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActionFilter(tab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-accent-soft text-accent border border-accent'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
                }`}
              >
                {labels[tab]}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索元件、货位号或备注..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#233044] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
          />
        </div>
      </div>

      <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            正在加载出入库流水...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm text-slate-700 dark:text-slate-300">暂无符合条件的库存变动流水</p>
            <p className="text-xs text-slate-500">
              在元件库存清单中执行入库、出库或库存调整后，此处将自动记录操作明细。
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 dark:bg-[#101722] border-b border-slate-200 dark:border-[#233044] text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">时间</th>
                  <th className="px-4 py-3 font-medium">作业类型</th>
                  <th className="px-4 py-3 font-medium">元件规格</th>
                  <th className="px-4 py-3 font-medium">货位号</th>
                  <th className="px-4 py-3 font-medium text-right">变动前</th>
                  <th className="px-4 py-3 font-medium text-right">变动量</th>
                  <th className="px-4 py-3 font-medium text-right">变动后</th>
                  <th className="px-4 py-3 font-medium">备注</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#233044]">
                {filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-[#192434] transition-colors">
                    <td className="px-4 py-3 text-xs font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTime(tx.createdAt)}
                    </td>
                    <td className="px-4 py-3">{renderActionLabel(tx.action)}</td>
                    <td className="px-4 py-3 text-slate-900 dark:text-slate-100 text-xs font-mono-tabular">
                      {tx.componentSummary}
                    </td>
                    <td className="px-4 py-3 text-accent text-xs font-mono-tabular whitespace-nowrap">
                      {tx.binCode}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                      {tx.beforeQty}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono-tabular font-medium ${
                        tx.delta > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : tx.delta < 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tx.delta > 0 ? `+${tx.delta}` : tx.delta}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-900 dark:text-slate-100 font-semibold">
                      {tx.afterQty}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
                      {tx.reason || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
