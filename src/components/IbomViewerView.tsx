import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  Upload,
  FileCode2,
  Lightbulb,
  PowerOff,
  Search,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Plus,
  Trash2,
  PackageMinus,
  Columns2,
  ListChecks,
  Eye,
  Link2,
  X,
} from 'lucide-react';
import type { ComponentItem } from '../types/inventory';
import {
  buildSampleInteractiveHtmlBom,
  injectIbomInteractionBridge,
  matchBomRowToInventory,
  parseInteractiveHtmlBom,
  type BomInventoryMatch,
  type IbomBomRow,
  type ParsedIbomDocument,
} from '../utils/ibomParser';
import {
  clearCachedIbomSession,
  loadCachedIbomSession,
  saveCachedIbomSession,
} from '../utils/ibomStorage';

interface IbomViewerViewProps {
  inventory: ComponentItem[];
  dispatchingId: string | null;
  activeLitBin: string | null;
  onLocateOn: (
    item: ComponentItem,
    colorOverride?: string,
    options?: { keepPreviousLit?: boolean }
  ) => Promise<void>;
  onLocateOff: (item: ComponentItem) => Promise<void>;
  onDeductStock: (
    item: ComponentItem,
    qtyToDeduct: number,
    reason: string
  ) => Promise<void>;
  onCreateComponentFromBom: (prefill: {
    type: string;
    packageName: string;
    value: string;
    partNumber: string;
    notes: string;
  }) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

type DesktopViewMode = 'split' | 'bom' | 'preview';
type MobileViewMode = 'bom' | 'preview';
type BomFilterMode = 'all' | 'matched' | 'missing';

interface ResolvedBomEntry {
  row: IbomBomRow;
  match: BomInventoryMatch;
  selectedItem: ComponentItem | null;
  isManualOverride: boolean;
}

export function IbomViewerView({
  inventory,
  dispatchingId,
  activeLitBin,
  onLocateOn,
  onLocateOff,
  onDeductStock,
  onCreateComponentFromBom,
  onToast,
}: IbomViewerViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const rowDomRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pendingScrollKeyRef = useRef<string | null>(null);

  const [htmlContent, setHtmlContent] = useState<string>('');
  const [parsedDoc, setParsedDoc] = useState<ParsedIbomDocument | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [loadingCache, setLoadingCache] = useState(true);

  const [desktopMode, setDesktopMode] = useState<DesktopViewMode>('split');
  const [mobileMode, setMobileMode] = useState<MobileViewMode>('bom');
  const [filterMode, setFilterMode] = useState<BomFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [boardCount, setBoardCount] = useState(1);

  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [batchLighting, setBatchLighting] = useState(false);
  const batchCancelRef = useRef(false);

  const [bindingRow, setBindingRow] = useState<IbomBomRow | null>(null);
  const [bindingQuery, setBindingQuery] = useState('');
  const [confirmBatchDeduct, setConfirmBatchDeduct] = useState(false);
  const [deductingBatch, setDeductingBatch] = useState(false);

  useEffect(() => {
    let active = true;
    void loadCachedIbomSession()
      .then((cached) => {
        if (!active || !cached) return;
        try {
          const doc = parseInteractiveHtmlBom(cached.htmlContent, cached.fileName);
          setHtmlContent(cached.htmlContent);
          setParsedDoc(doc);
          setOverrides(cached.overrides);
        } catch {
          // Ignore corrupted cache
        }
      })
      .finally(() => {
        if (active) setLoadingCache(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const persistSession = async (
    fileName: string,
    nextHtml: string,
    nextOverrides: Record<string, string>
  ) => {
    await saveCachedIbomSession({
      fileName,
      htmlContent: nextHtml,
      uploadedAt: Date.now(),
      overrides: nextOverrides,
    });
  };

  const handleLoadHtml = async (fileName: string, text: string) => {
    try {
      const doc = parseInteractiveHtmlBom(text, fileName);
      if (doc.rows.length === 0) {
        onToast('error', '该 InteractiveHtmlBom 文件中未检测到 BOM 元件清单');
        return;
      }
      setHtmlContent(text);
      setParsedDoc(doc);
      setOverrides({});
      setSelectedRowKey(null);
      setStepIndex(0);
      setConfirmBatchDeduct(false);
      await persistSession(fileName, text, {});
      onToast(
        'success',
        `已加载「${doc.metadata.title}」(${doc.rows.length} 种元件，共 ${doc.totalPlacements} 颗)`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '解析 InteractiveHtmlBom 失败');
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 40 * 1024 * 1024) {
      onToast('error', 'HTML 文件过大（超过 40 MB），请先精简后导入。');
      return;
    }

    try {
      const text = await file.text();
      await handleLoadHtml(file.name, text);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '读取文件失败');
    }
  };

  const handleLoadSample = async () => {
    const sampleHtml = buildSampleInteractiveHtmlBom();
    await handleLoadHtml('ESP32-SMD-Controller-ibom.html', sampleHtml);
  };

  const handleClearIbom = async () => {
    batchCancelRef.current = true;
    setHtmlContent('');
    setParsedDoc(null);
    setOverrides({});
    setSelectedRowKey(null);
    setConfirmBatchDeduct(false);
    await clearCachedIbomSession();
  };

  const resolvedEntries = useMemo<ResolvedBomEntry[]>(() => {
    if (!parsedDoc) return [];
    return parsedDoc.rows.map((row) => {
      const match = matchBomRowToInventory(row, inventory);
      const overrideId = overrides[row.key];
      const overrideItem = overrideId
        ? inventory.find((c) => c.id === overrideId) || null
        : null;
      return {
        row,
        match,
        selectedItem: overrideItem || match.bestMatch,
        isManualOverride: Boolean(overrideItem),
      };
    });
  }, [parsedDoc, inventory, overrides]);

  const stats = useMemo(() => {
    let matched = 0;
    let enoughStock = 0;
    let shortOrMissing = 0;

    for (const entry of resolvedEntries) {
      const needed = entry.row.quantity * Math.max(1, boardCount);
      if (entry.selectedItem) {
        matched++;
        if (entry.selectedItem.quantity >= needed) {
          enoughStock++;
        } else {
          shortOrMissing++;
        }
      } else {
        shortOrMissing++;
      }
    }
    return {
      totalLines: resolvedEntries.length,
      matched,
      enoughStock,
      shortOrMissing,
    };
  }, [resolvedEntries, boardCount]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resolvedEntries.filter((entry) => {
      const needed = entry.row.quantity * Math.max(1, boardCount);
      if (filterMode === 'matched' && !entry.selectedItem) return false;
      if (
        filterMode === 'missing' &&
        entry.selectedItem &&
        entry.selectedItem.quantity >= needed
      ) {
        return false;
      }
      if (!q) return true;
      const fields = [
        entry.row.refs.join(' '),
        entry.row.value,
        entry.row.extractedPackage,
        entry.row.partNumber,
        entry.selectedItem?.binCode || '',
        entry.selectedItem?.value || '',
        entry.selectedItem?.partNumber || '',
      ];
      return fields.some((f) => f.toLowerCase().includes(q));
    });
  }, [resolvedEntries, filterMode, searchQuery, boardCount]);

  const matchedEntries = useMemo(
    () => resolvedEntries.filter((e) => Boolean(e.selectedItem)),
    [resolvedEntries]
  );

  const bridgedHtml = useMemo(
    () => (htmlContent ? injectIbomInteractionBridge(htmlContent) : ''),
    [htmlContent]
  );

  const highlightRowInIframe = useCallback((row: IbomBomRow) => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    targetWindow.postMessage(
      {
        type: 'smd-ibom-highlight',
        refs: row.refs,
        value: row.value,
        footprint: row.footprint,
      },
      '*'
    );
  }, []);

  const handleSelectLeftRow = useCallback(
    (entry: ResolvedBomEntry) => {
      setSelectedRowKey(entry.row.key);
      const matchedIdx = matchedEntries.findIndex((m) => m.row.key === entry.row.key);
      if (matchedIdx !== -1) {
        setStepIndex(matchedIdx);
      }
      highlightRowInIframe(entry.row);
    },
    [matchedEntries, highlightRowInIframe]
  );

  useEffect(() => {
    const handleIframeMessage = (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as { type?: unknown; refs?: unknown } | null;
      if (!data || typeof data !== 'object' || data.type !== 'smd-ibom-selected') {
        return;
      }
      if (!Array.isArray(data.refs)) return;
      const clickedRefs = data.refs
        .filter((r): r is string => typeof r === 'string')
        .map((r) => r.trim())
        .filter(Boolean);
      if (clickedRefs.length === 0) return;

      const clickedUpper = new Set(clickedRefs.map((r) => r.toUpperCase()));
      const matched = resolvedEntries.find((entry) =>
        entry.row.refs.some((r) => clickedUpper.has(r.trim().toUpperCase()))
      );
      if (!matched) return;

      pendingScrollKeyRef.current = matched.row.key;
      setSelectedRowKey(matched.row.key);

      const matchedIdx = matchedEntries.findIndex((m) => m.row.key === matched.row.key);
      if (matchedIdx !== -1) {
        setStepIndex(matchedIdx);
      }

      const isCurrentlyVisible = filteredEntries.some((f) => f.row.key === matched.row.key);
      if (!isCurrentlyVisible) {
        setFilterMode('all');
        setSearchQuery('');
      }
    };

    window.addEventListener('message', handleIframeMessage);
    return () => window.removeEventListener('message', handleIframeMessage);
  }, [resolvedEntries, matchedEntries, filteredEntries]);

  useEffect(() => {
    if (!selectedRowKey || pendingScrollKeyRef.current !== selectedRowKey) return;
    const el = rowDomRefs.current[selectedRowKey];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      pendingScrollKeyRef.current = null;
    }
  }, [selectedRowKey, filteredEntries]);

  const safeStepIndex =
    matchedEntries.length > 0 ? Math.min(stepIndex, matchedEntries.length - 1) : 0;
  const activeStepEntry = matchedEntries[safeStepIndex] || null;

  const handleStepLocate = async (nextIdx: number) => {
    if (matchedEntries.length === 0) {
      onToast('error', '当前没有匹配到库存的 BOM 元件');
      return;
    }
    const wrapped = (nextIdx + matchedEntries.length) % matchedEntries.length;
    setStepIndex(wrapped);
    const target = matchedEntries[wrapped];
    if (target) {
      pendingScrollKeyRef.current = target.row.key;
      setSelectedRowKey(target.row.key);
      highlightRowInIframe(target.row);
      if (target.selectedItem) {
        await onLocateOn(target.selectedItem);
      }
    }
  };

  const handleLightAllMatched = async () => {
    if (batchLighting) {
      batchCancelRef.current = true;
      setBatchLighting(false);
      return;
    }

    const uniqueItems: ComponentItem[] = [];
    const seenBins = new Set<string>();
    for (const entry of matchedEntries) {
      if (!entry.selectedItem) continue;
      if (seenBins.has(entry.selectedItem.binCode)) continue;
      seenBins.add(entry.selectedItem.binCode);
      uniqueItems.push(entry.selectedItem);
    }

    if (uniqueItems.length === 0) {
      onToast('error', '没有可点亮的匹配货位');
      return;
    }

    batchCancelRef.current = false;
    setBatchLighting(true);
    try {
      for (const item of uniqueItems) {
        if (batchCancelRef.current) break;
        await onLocateOn(item, undefined, { keepPreviousLit: true });
        await new Promise((r) => setTimeout(r, 140));
      }
      if (!batchCancelRef.current) {
        onToast('success', `已完成 ${uniqueItems.length} 个匹配货位的亮灯指令下发`);
      }
    } finally {
      setBatchLighting(false);
    }
  };

  const handleTurnOffActiveBin = async () => {
    if (!activeLitBin) return;
    const item = inventory.find((c) => c.binCode === activeLitBin);
    if (item) {
      await onLocateOff(item);
    }
  };

  const handleSelectOverride = async (rowKey: string, componentId: string | null) => {
    const next = { ...overrides };
    if (componentId) {
      next[rowKey] = componentId;
    } else {
      delete next[rowKey];
    }
    setOverrides(next);
    setBindingRow(null);
    setBindingQuery('');
    if (parsedDoc) {
      await persistSession(parsedDoc.fileName, htmlContent, next);
    }
  };

  const handleBatchDeductConfirm = async () => {
    if (!parsedDoc) return;
    const multiplier = Math.max(1, boardCount);
    const aggregated = new Map<string, { item: ComponentItem; qty: number }>();

    for (const entry of matchedEntries) {
      if (!entry.selectedItem) continue;
      const need = entry.row.quantity * multiplier;
      const prev = aggregated.get(entry.selectedItem.id);
      aggregated.set(entry.selectedItem.id, {
        item: entry.selectedItem,
        qty: (prev?.qty || 0) + need,
      });
    }

    const deductList = Array.from(aggregated.values()).filter(
      (x) => x.item.quantity >= x.qty && x.qty > 0
    );
    if (deductList.length === 0) {
      onToast('error', '没有库存充足的匹配元件可供扣减');
      setConfirmBatchDeduct(false);
      return;
    }

    setDeductingBatch(true);
    try {
      const reason = `iBOM 焊板出库 (${parsedDoc.metadata.title} × ${multiplier}板)`;
      for (const entry of deductList) {
        await onDeductStock(entry.item, entry.qty, reason);
      }
      setConfirmBatchDeduct(false);
      onToast('success', `已完成 ${deductList.length} 种匹配元件的出库扣减`);
    } finally {
      setDeductingBatch(false);
    }
  };

  const bindingRowMatch = useMemo(() => {
    if (!bindingRow) return null;
    return matchBomRowToInventory(bindingRow, inventory);
  }, [bindingRow, inventory]);

  const bindingCandidates = useMemo(() => {
    if (!bindingRow) return [];
    const q = bindingQuery.trim().toLowerCase();
    const candidateIds = new Set(
      (bindingRowMatch?.candidates || []).map((c) => c.item.id)
    );
    const filtered = inventory.filter((item) => {
      if (!q) return true;
      return (
        item.value.toLowerCase().includes(q) ||
        item.package.toLowerCase().includes(q) ||
        item.binCode.toLowerCase().includes(q) ||
        item.partNumber.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q)
      );
    });
    return filtered.sort((a, b) => {
      const aCand = candidateIds.has(a.id) ? 1 : 0;
      const bCand = candidateIds.has(b.id) ? 1 : 0;
      if (aCand !== bCand) return bCand - aCand;
      return b.quantity - a.quantity;
    });
  }, [bindingRow, bindingRowMatch, inventory, bindingQuery]);

  if (loadingCache) {
    return (
      <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
        正在加载本地 iBOM 工作区...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".html,.htm"
        onChange={handleFileChange}
        className="hidden"
      />

      {!parsedDoc ? (
        <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-8 sm:p-12 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-accent-soft text-accent mx-auto flex items-center justify-center">
            <FileCode2 className="w-6 h-6" />
          </div>
          <div className="max-w-lg mx-auto space-y-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              导入 InteractiveHtmlBom (.html) 交互图纸
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              支持直接浏览 KiCad / EasyEDA 导出的 <span className="font-mono-tabular">ibom.html</span> 文件，自动解析位号、元件值与封装（支持 104 / 0.1µF / 100nF、103 / 10kΩ 等单位自动换算），匹配本地 SQLite 库存并联动 ESP32 亮灯找料。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-lg btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>选择 InteractiveHtmlBom 文件 (.html)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLoadSample()}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap"
            >
              <FileCode2 className="w-4 h-4 text-accent" />
              <span>加载示例 iBOM 工程体验</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 顶部工程摘要与焊板控制栏 */}
          <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {parsedDoc.metadata.title}
                  </h2>
                  {parsedDoc.metadata.revision && (
                    <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                      Rev {parsedDoc.metadata.revision}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  <span>{parsedDoc.fileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>BOM {stats.totalLines} 行 / 共 {parsedDoc.totalPlacements} 颗</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-600 dark:text-emerald-400">
                    已匹配 {stats.matched}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      stats.shortOrMissing > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    缺料/未匹配 {stats.shortOrMissing}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-accent" />
                  <span>更换文件</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleLightAllMatched()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>{batchLighting ? '停止依次亮灯' : '依次点亮匹配货位'}</span>
                </button>

                {activeLitBin && (
                  <button
                    type="button"
                    onClick={() => void handleTurnOffActiveBin()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap"
                  >
                    <PowerOff className="w-3.5 h-3.5 text-amber-500" />
                    <span>熄灭 {activeLitBin}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleClearIbom()}
                  title="关闭当前 iBOM"
                  aria-label="关闭当前 iBOM"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 焊板步进找料 & 视图切换工具条 */}
            <div className="pt-3 border-t border-slate-200 dark:border-[#233044] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              {/* 焊板逐个亮灯步进器 */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  焊板步进亮灯：
                </span>
                <button
                  type="button"
                  disabled={matchedEntries.length === 0}
                  onClick={() => void handleStepLocate(safeStepIndex - 1)}
                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>上一个</span>
                </button>
                <button
                  type="button"
                  disabled={matchedEntries.length === 0}
                  onClick={() => void handleStepLocate(safeStepIndex + 1)}
                  className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent-soft border border-accent text-xs font-medium text-accent disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  <span>下一个并亮灯</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {activeStepEntry?.selectedItem && (
                  <span className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                    {safeStepIndex + 1}/{matchedEntries.length} ·{' '}
                    {activeStepEntry.row.refs.slice(0, 3).join(',')}
                    {activeStepEntry.row.refs.length > 3 ? '...' : ''} → 货位{' '}
                    <strong className="text-accent">
                      {activeStepEntry.selectedItem.binCode}
                    </strong>
                  </span>
                )}
              </div>

              {/* 制作套数 / 批量扣减 / 视图切换 */}
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  <span>焊接套数</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={boardCount}
                    onChange={(e) =>
                      setBoardCount(Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1))))
                    }
                    className="w-16 px-2 py-1 rounded-md bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-center text-slate-900 dark:text-slate-100"
                  />
                </label>

                {!confirmBatchDeduct ? (
                  <button
                    type="button"
                    disabled={matchedEntries.length === 0}
                    onClick={() => setConfirmBatchDeduct(true)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192434] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <PackageMinus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>按 BOM 批量扣减库存</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deductingBatch}
                      onClick={() => void handleBatchDeductConfirm()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      {deductingBatch ? '扣减中...' : `确认出库 (${boardCount}板)`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBatchDeduct(false)}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
                    >
                      取消
                    </button>
                  </div>
                )}

                {/* 桌面视图切换 */}
                <div className="hidden lg:flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
                  {(
                    [
                      { id: 'split', label: '分栏对照', icon: Columns2 },
                      { id: 'bom', label: '仅 BOM 匹配', icon: ListChecks },
                      { id: 'preview', label: '仅看 iBOM', icon: Eye },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = desktopMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDesktopMode(opt.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-white dark:bg-[#1A2535] text-accent shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* 移动端标签切换 */}
                <div className="flex lg:hidden items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setMobileMode('bom')}
                    className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                      mobileMode === 'bom'
                        ? 'bg-white dark:bg-[#1A2535] text-accent shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    BOM 匹配亮灯
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileMode('preview')}
                    className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                      mobileMode === 'preview'
                        ? 'bg-white dark:bg-[#1A2535] text-accent shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    iBOM 图纸预览
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 主体对照工作区 */}
          <div
            className={`grid gap-5 items-stretch ${
              desktopMode === 'split' ? 'lg:grid-cols-12' : 'grid-cols-1'
            }`}
          >
            {/* 左侧 / BOM 匹配与 ESP32 亮灯清单 */}
            <div
              className={`${
                desktopMode === 'preview'
                  ? 'hidden'
                  : desktopMode === 'split'
                    ? 'lg:col-span-6'
                    : ''
              } ${mobileMode === 'preview' ? 'hidden lg:block' : 'block'} bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden flex flex-col`}
            >
              <div className="p-4 border-b border-slate-200 dark:border-[#233044] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索位号 (C1)、阻容值 (104 / 10k)、封装或货位..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                </div>
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] shrink-0">
                  {(
                    [
                      { id: 'all', label: `全部 (${stats.totalLines})` },
                      { id: 'matched', label: `已匹配 (${stats.matched})` },
                      { id: 'missing', label: `缺料 (${stats.shortOrMissing})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilterMode(f.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                        filterMode === f.id
                          ? 'bg-white dark:bg-[#1A2535] text-accent'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-y-auto max-h-[68vh] divide-y divide-slate-200 dark:divide-[#233044]">
                {filteredEntries.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    没有符合当前筛选条件的 BOM 元件记录。
                  </div>
                ) : (
                  filteredEntries.map((entry) => {
                    const { row, match, selectedItem, isManualOverride } = entry;
                    const needed = row.quantity * Math.max(1, boardCount);
                    const isShort = Boolean(selectedItem && selectedItem.quantity < needed);
                    const isLit = Boolean(selectedItem && activeLitBin === selectedItem.binCode);
                    const isBusy = Boolean(selectedItem && dispatchingId === selectedItem.id);
                    const isSelected = selectedRowKey === row.key;
                    const isActiveStep = activeStepEntry?.row.key === row.key;

                    return (
                      <div
                        key={row.key}
                        ref={(el) => {
                          rowDomRefs.current[row.key] = el;
                        }}
                        role="button"
                        tabIndex={0}
                        aria-selected={isSelected}
                        onClick={() => handleSelectLeftRow(entry)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectLeftRow(entry);
                          }
                        }}
                        className={`p-4 transition-colors cursor-pointer focus:outline-none ${
                          isSelected
                            ? 'bg-accent-soft ring-1 ring-inset ring-[var(--accent-bg)]'
                            : isActiveStep
                              ? 'bg-accent-soft/50'
                              : 'hover:bg-slate-50 dark:hover:bg-[#192434]'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          {/* BOM 左侧参数 */}
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-mono-tabular text-sm font-semibold text-slate-900 dark:text-slate-50">
                                {row.value || '未命名元件'}
                              </span>
                              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                                {row.extractedPackage || row.footprint || '未知封装'}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                ·
                              </span>
                              <span className="text-xs font-mono-tabular text-accent font-semibold">
                                需 {needed} 颗
                              </span>
                              {row.layer !== 'Both' && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    {row.layer === 'F' ? '正面' : '背面'}
                                  </span>
                                </>
                              )}
                              {isSelected && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                  <span className="text-[11px] font-medium text-accent">
                                    已选中联动
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 break-all">
                              位号：{row.refs.join(', ') || '-'}
                              {row.partNumber ? ` · 料号 ${row.partNumber}` : ''}
                            </div>

                            {/* 库存匹配结果行 */}
                            {selectedItem ? (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs">
                                {isShort ? (
                                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    <span>库存不足</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>{isManualOverride ? '手动绑定' : '已匹配库存'}</span>
                                  </span>
                                )}
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                  ·
                                </span>
                                <span className="font-mono-tabular font-semibold text-accent">
                                  货位 {selectedItem.binCode}
                                </span>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                  ·
                                </span>
                                <span className="text-slate-700 dark:text-slate-200 font-mono-tabular">
                                  {selectedItem.value} ({selectedItem.package}) · 库存 {selectedItem.quantity}
                                </span>
                                {!isManualOverride && match.matchReason && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                      ·
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {match.matchReason}
                                    </span>
                                  </>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 pt-0.5 text-xs text-rose-600 dark:text-rose-400">
                                <XCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>库存中未找到对应元件</span>
                              </div>
                            )}
                          </div>

                          {/* 右侧控制按钮 */}
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {selectedItem ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectLeftRow(entry);
                                    void (isLit
                                      ? onLocateOff(selectedItem)
                                      : onLocateOn(selectedItem));
                                  }}
                                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                    isLit
                                      ? 'bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-300'
                                      : 'btn-accent'
                                  }`}
                                >
                                  {isLit ? (
                                    <>
                                      <PowerOff className="w-3.5 h-3.5" />
                                      <span>熄灯</span>
                                    </>
                                  ) : (
                                    <>
                                      <Lightbulb className="w-3.5 h-3.5" />
                                      <span>{isBusy ? '呼叫中...' : '亮灯'}</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={selectedItem.quantity < needed}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onDeductStock(
                                      selectedItem,
                                      needed,
                                      `iBOM 单项出库 (${row.refs.slice(0, 4).join(',')})`
                                    );
                                  }}
                                  title={`从库存扣除 ${needed} 颗`}
                                  className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                >
                                  <PackageMinus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                  <span>-{needed}</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCreateComponentFromBom({
                                    type: row.inferredType,
                                    packageName: row.extractedPackage || '0603',
                                    value: row.value,
                                    partNumber: row.partNumber,
                                    notes: `来自 iBOM: ${parsedDoc.metadata.title} (${row.refs.slice(0, 5).join(', ')})`,
                                  });
                                }}
                                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-accent hover:bg-slate-200 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>建档入库</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectLeftRow(entry);
                                setBindingRow(row);
                                setBindingQuery('');
                              }}
                              title="手动关联或更换匹配的库存元件"
                              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>{selectedItem ? '更换' : '匹配'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 右侧 / InteractiveHtmlBom 原生交互图纸沙箱预览 */}
            <div
              className={`${
                desktopMode === 'bom'
                  ? 'hidden'
                  : desktopMode === 'split'
                    ? 'lg:col-span-6'
                    : ''
              } ${mobileMode === 'bom' ? 'hidden lg:block' : 'block'} bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden flex flex-col`}
            >
              <div className="px-4 py-3 border-b border-slate-200 dark:border-[#233044] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <FileCode2 className="w-4 h-4 text-accent shrink-0" />
                  <span>InteractiveHtmlBom 原生交互浏览</span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  沙箱隔离视图 · 左右双向点击联动高亮
                </span>
              </div>
              <div className="flex-1 min-h-[540px] lg:min-h-[68vh] bg-[#0B1117]">
                <iframe
                  ref={iframeRef}
                  title="InteractiveHtmlBom 交互预览"
                  sandbox="allow-scripts"
                  srcDoc={bridgedHtml}
                  onLoad={() => {
                    if (!selectedRowKey) return;
                    const selectedEntry = resolvedEntries.find(
                      (entry) => entry.row.key === selectedRowKey
                    );
                    if (selectedEntry) {
                      highlightRowInIframe(selectedEntry.row);
                    }
                  }}
                  className="w-full h-full min-h-[540px] lg:min-h-[68vh] border-0"
                />
              </div>
            </div>
          </div>
        </>
      )}

      {/* 手动绑定库存元件弹窗 */}
      {bindingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/60">
          <div className="w-full max-w-lg bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden shadow-xl flex flex-col max-h-[calc(82vh-var(--safe-top)-var(--safe-bottom))]">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#233044] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                  为 BOM 行绑定库存元件
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular truncate mt-0.5">
                  {bindingRow.value} · {bindingRow.extractedPackage || bindingRow.footprint} ·{' '}
                  {bindingRow.refs.slice(0, 4).join(', ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBindingRow(null)}
                aria-label="关闭绑定弹窗"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-200 dark:border-[#233044] flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={bindingQuery}
                  onChange={(e) => setBindingQuery(e.target.value)}
                  placeholder="搜索库存元件值、封装、货位号或料号..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                />
              </div>
              {overrides[bindingRow.key] && (
                <button
                  type="button"
                  onClick={() => void handleSelectOverride(bindingRow.key, null)}
                  className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                >
                  恢复自动匹配
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-[#233044]">
              {bindingCandidates.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  没有找到匹配的库存元件。
                </div>
              ) : (
                bindingCandidates.slice(0, 60).map((item) => {
                  const candReason = bindingRowMatch?.candidates.find(
                    (c) => c.item.id === item.id
                  )?.reason;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleSelectOverride(bindingRow.key, item.id)}
                      className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-[#192434] flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.value}{' '}
                          <span className="font-mono-tabular font-normal text-slate-500 dark:text-slate-400">
                            · {item.type} · {item.package}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular truncate">
                          货位 {item.binCode} · 库存 {item.quantity}
                          {item.partNumber ? ` · ${item.partNumber}` : ''}
                          {candReason ? ` · ${candReason}` : ''}
                        </div>
                      </div>
                      <span className="text-xs font-medium text-accent shrink-0">
                        选择
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
