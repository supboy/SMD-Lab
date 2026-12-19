import { useMemo, useState } from 'react';
import {
  Search,
  Lightbulb,
  PowerOff,
  ArrowRightLeft,
  Image as ImageIcon,
  Download,
  Upload,
  Plus,
  Sparkles,
  AlertTriangle,
  Camera,
  Waves,
  Square,
} from 'lucide-react';
import type { ComponentItem, StockAction } from '../types/inventory';
import {
  detectValueDomain,
  getSearchInterpretations,
  matchComponentWithConversion,
} from '../utils/componentValue';

interface InventoryViewProps {
  items: ComponentItem[];
  loading: boolean;
  allTypes: string[];
  allPackages: string[];
  dispatchingId: string | null;
  activeLitBin: string | null;
  chaseTesting?: boolean;
  onLocateOn: (item: ComponentItem) => Promise<void>;
  onLocateOff: (item: ComponentItem) => Promise<void>;
  onTestRgbChase?: () => Promise<void>;
  onOpenDetail: (item: ComponentItem) => void;
  onOpenStock: (item: ComponentItem, action: StockAction) => void;
  onOpenCreate: () => void;
  onOpenOcrScan: () => void;
  onOpenImportCsv: () => void;
  onExportCsv: (filtered: ComponentItem[]) => void;
  onSeedSamples: () => Promise<void>;
}

export function InventoryView({
  items,
  loading,
  allTypes,
  allPackages,
  dispatchingId,
  activeLitBin,
  chaseTesting = false,
  onLocateOn,
  onLocateOff,
  onTestRgbChase,
  onOpenDetail,
  onOpenStock,
  onOpenCreate,
  onOpenOcrScan,
  onOpenImportCsv,
  onExportCsv,
  onSeedSamples,
}: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [pkgFilter, setPkgFilter] = useState<string>('ALL');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const availableTypes = useMemo(() => {
    const set = new Set<string>(allTypes);
    items.forEach((i) => set.add(i.type));
    return Array.from(set);
  }, [allTypes, items]);

  const availablePackages = useMemo(() => {
    const set = new Set<string>(allPackages);
    items.forEach((i) => set.add(i.package));
    return Array.from(set);
  }, [allPackages, items]);

  const activeInterpretations = useMemo(() => {
    const q = search.trim();
    if (!q) return [];
    const interps = getSearchInterpretations(q);
    if (typeFilter !== 'ALL') {
      const domain = detectValueDomain(typeFilter);
      if (domain !== 'other') {
        const scoped = interps.filter((i) => i.domain === domain);
        if (scoped.length > 0) return scoped;
      }
    }
    return interps;
  }, [search, typeFilter]);

  const matchedRows = useMemo(() => {
    const rows: { item: ComponentItem; convertedMatchLabel: string | null }[] = [];
    for (const item of items) {
      if (typeFilter !== 'ALL' && item.type !== typeFilter) continue;
      if (pkgFilter !== 'ALL' && item.package !== pkgFilter) continue;
      if (lowStockOnly && item.quantity > item.minStock) continue;
      const res = matchComponentWithConversion(item, search);
      if (res.matched) {
        rows.push({ item, convertedMatchLabel: res.convertedMatchLabel });
      }
    }
    return rows;
  }, [items, typeFilter, pkgFilter, lowStockOnly, search]);

  const filtered = useMemo(() => matchedRows.map((r) => r.item), [matchedRows]);

  const stats = useMemo(() => {
    const totalSku = items.length;
    const totalQty = items.reduce((acc, i) => acc + i.quantity, 0);
    const lowStock = items.filter((i) => i.quantity <= i.minStock).length;
    const uniqueBins = new Set(items.map((i) => i.binCode)).size;
    return { totalSku, totalQty, lowStock, uniqueBins };
  }, [items]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onSeedSamples();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 紧凑 KPI 指标行 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">元件种类 (SKU)</div>
          <div className="mt-1 text-xl sm:text-2xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50">
            {stats.totalSku}
          </div>
        </div>
        <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">库存总件数</div>
          <div className="mt-1 text-xl sm:text-2xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50">
            {stats.totalQty.toLocaleString()}
          </div>
        </div>
        <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">已分配货位数</div>
          <div className="mt-1 text-xl sm:text-2xl font-semibold font-mono-tabular text-accent">
            {stats.uniqueBins}
          </div>
        </div>
        <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">低库存预警</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-xl sm:text-2xl font-semibold font-mono-tabular ${
                stats.lowStock > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {stats.lowStock}
            </span>
            <span className="text-xs text-slate-500">
              {stats.lowStock > 0 ? '需补货' : '充足'}
            </span>
          </div>
        </div>
      </div>

      {/* 检索与工具栏 */}
      <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="找料支持自动换算：104 / 0.1uF / 103 / 10k / 1000欧 / 货位号..."
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLowStockOnly((v) => !v)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                lowStockOnly
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#192434]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>仅看低库存</span>
            </button>

            {onTestRgbChase && (
              <button
                type="button"
                onClick={() => void onTestRgbChase()}
                title="调用 ESP32 RGB 接口跑三色流水灯检测灯带是否正常"
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chaseTesting
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300'
                    : 'bg-slate-50 dark:bg-[#0B1117] border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434]'
                }`}
              >
                {chaseTesting ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>停止流水灯</span>
                  </>
                ) : (
                  <>
                    <Waves className="w-3.5 h-3.5 text-accent" />
                    <span>检测 RGB</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenImportCsv}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-accent" />
              <span>导入 CSV</span>
            </button>

            <button
              type="button"
              onClick={() => onExportCsv(filtered)}
              disabled={filtered.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-accent" />
              <span>导出 CSV</span>
            </button>
          </div>
        </div>

        {search.trim() && activeInterpretations.length > 0 && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
            <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>
              自动单位换算检索：
              <span className="text-slate-700 dark:text-slate-200">
                {activeInterpretations.map((i) => i.label).join(' · ')}
              </span>
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-[#233044]">
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">类型</label>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
            >
              <option value="ALL">全部类型</option>
              {availableTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">封装</label>
            <select
              value={pkgFilter}
              onChange={(e) => setPkgFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
            >
              <option value="ALL">全部封装</option>
              {availablePackages.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          {(typeFilter !== 'ALL' || pkgFilter !== 'ALL' || lowStockOnly || search) && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter('ALL');
                setPkgFilter('ALL');
                setLowStockOnly(false);
                setSearch('');
              }}
              className="text-xs text-accent hover:underline cursor-pointer whitespace-nowrap"
            >
              重置筛选
            </button>
          )}

          <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {filtered.length} / {items.length} 项
          </span>
        </div>
      </div>

      {/* 列表主区 */}
      <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 rounded-lg bg-slate-100 dark:bg-[#1A2535] animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                本地 SQLite 元件库房暂无数据
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                立即录入您的第一个贴片电容、电阻或二极管，或者一键导入常用贴片示例体验 ESP32 亮灯找料与个人 NAS 同步。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onOpenOcrScan}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>拍照识别元件入库</span>
              </button>
              <button
                type="button"
                onClick={onOpenCreate}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 text-accent" />
                <span>手动录入元件</span>
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeed}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-accent" />
                <span>{seeding ? '正在生成示例...' : '一键导入常用贴片示例'}</span>
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm text-slate-700 dark:text-slate-300">未找到匹配的电子元件</p>
            <p className="text-xs text-slate-500">请尝试更换搜索关键词或清除类型/封装筛选条件。</p>
          </div>
        ) : (
          <>
            {/* 移动端触控卡片列表 (< md) */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-[#233044]">
              {matchedRows.map(({ item, convertedMatchLabel }) => {
                const isOut = item.quantity === 0;
                const isLow = item.quantity <= item.minStock;
                const hasAnyPhoto = item.hasPhoto || Boolean(item.photoUrl);
                const isLocating = dispatchingId === item.id;
                const isLit = activeLitBin === item.binCode;

                return (
                  <div
                    key={item.id}
                    onClick={() => onOpenDetail(item)}
                    className="p-4 space-y-3 active:bg-slate-100 dark:active:bg-[#192434] transition-colors cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{item.type}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-slate-700 dark:text-slate-300">{item.package}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-slate-700 dark:text-slate-300">{item.tolerance}</span>
                          {hasAnyPhoto && (
                            <>
                              <span aria-hidden="true">·</span>
                              <ImageIcon className="w-3.5 h-3.5 text-accent inline" />
                            </>
                          )}
                        </div>
                        <div className="text-base font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 truncate">
                          {item.value}
                        </div>
                        {convertedMatchLabel && (
                          <div className="text-[11px] font-mono-tabular text-accent">
                            换算匹配 {convertedMatchLabel}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-base font-bold font-mono-tabular ${
                            isOut
                              ? 'text-rose-600 dark:text-rose-400'
                              : isLow
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {item.quantity}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-accent">
                          货位 {item.binCode}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenStock(item, 'OUT')}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434] cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        <span>出入库 / 调整</span>
                      </button>
                      <button
                        type="button"
                        disabled={isLocating}
                        onClick={() => onLocateOn(item)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer transition-colors"
                      >
                        <Lightbulb className="w-4 h-4" />
                        <span>{isLocating ? '发送中' : isLit ? '重新亮灯' : '亮灯定位'}</span>
                      </button>
                      {isLit && (
                        <button
                          type="button"
                          disabled={isLocating}
                          onClick={() => onLocateOff(item)}
                          aria-label="熄灯"
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <PowerOff className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 桌面端高密度工程数据表格 (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100 dark:bg-[#101722] border-b border-slate-200 dark:border-[#233044] text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">元件类型</th>
                    <th className="px-4 py-3 font-medium">封装</th>
                    <th className="px-4 py-3 font-medium">元件值</th>
                    <th className="px-4 py-3 font-medium">精度</th>
                    <th className="px-4 py-3 font-medium">货位号</th>
                    <th className="px-4 py-3 font-medium">实物图</th>
                    <th className="px-4 py-3 font-medium text-right">库存数量</th>
                    <th className="px-4 py-3 font-medium text-right">快捷操作 / 亮灯定位</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#233044]">
                  {matchedRows.map(({ item, convertedMatchLabel }) => {
                    const isOut = item.quantity === 0;
                    const isLow = item.quantity <= item.minStock;
                    const hasAnyPhoto = item.hasPhoto || Boolean(item.photoUrl);
                    const isLocating = dispatchingId === item.id;
                    const isLit = activeLitBin === item.binCode;

                    return (
                      <tr
                        key={item.id}
                        onClick={() => onOpenDetail(item)}
                        className="hover:bg-slate-50 dark:hover:bg-[#192434] transition-colors cursor-pointer"
                      >
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {item.type}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {item.package}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-mono-tabular font-medium text-slate-900 dark:text-slate-50">
                            {item.value}
                          </div>
                          {convertedMatchLabel && (
                            <div className="text-[11px] text-accent font-mono-tabular">
                              换算匹配 {convertedMatchLabel}
                            </div>
                          )}
                          {(item.partNumber || item.brand) && (
                            <div className="text-[11px] text-slate-500 font-mono-tabular truncate max-w-[200px]">
                              {[item.brand, item.partNumber].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {item.tolerance}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">
                          <span className={isLit ? 'text-emerald-600 dark:text-emerald-400' : 'text-accent'}>
                            {item.binCode}
                          </span>
                          {isLit && (
                            <span className="ml-1.5 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                              亮灯中
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {hasAnyPhoto ? (
                            <span className="inline-flex items-center gap-1 text-xs text-accent">
                              <ImageIcon className="w-3.5 h-3.5" />
                              <span>有图</span>
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-600">-</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                          <div className="inline-flex items-center gap-2 justify-end">
                            <span
                              className={`font-semibold ${
                                isOut
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : isLow
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {item.quantity}
                            </span>
                            {isOut ? (
                              <span className="text-[11px] text-rose-600 dark:text-rose-400">缺货</span>
                            ) : isLow ? (
                              <span className="text-[11px] text-amber-600 dark:text-amber-400">低库存</span>
                            ) : null}
                          </div>
                        </td>
                        <td
                          className="px-4 py-2.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => onOpenStock(item, 'OUT')}
                              title="入库 / 出库 / 库存调整"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <ArrowRightLeft className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                              <span>出入库</span>
                            </button>

                            <button
                              type="button"
                              disabled={isLocating}
                              onClick={() => onLocateOn(item)}
                              title="调用 ESP32 RGB 指示灯点亮该货位"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Lightbulb className="w-3.5 h-3.5" />
                              <span>{isLocating ? '发送中' : '亮灯'}</span>
                            </button>

                            {isLit && (
                              <button
                                type="button"
                                disabled={isLocating}
                                onClick={() => onLocateOff(item)}
                                title="熄灭该货位指示灯"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <PowerOff className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
