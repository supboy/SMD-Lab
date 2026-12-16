import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  CheckCircle2,
  AlertCircle,
  X,
  Settings,
  Sun,
  Moon,
  Camera,
} from 'lucide-react';
import {
  BUILTIN_PACKAGES,
  BUILTIN_TOLERANCES,
  BUILTIN_TYPES,
  DEFAULT_OFF_TEMPLATE,
  DEFAULT_ON_TEMPLATE,
  type ComponentItem,
  type DispatchLog,
  type Esp32Config,
  type NasConfig,
  type NavTab,
  type SettingsTab,
  type StockAction,
  type StockTransaction,
  type UserDictionaries,
} from './types/inventory';
import {
  apiAddDispatchLog,
  apiAdjustStock,
  apiBatchImportComponents,
  apiCreateComponent,
  apiDeleteComponent,
  apiSaveDictionaries,
  apiSaveEsp32Config,
  apiUpdateComponent,
  fetchAllData,
  fetchComponentPhoto,
} from './lib/apiClient';
import { useThemeSettings } from './hooks/useThemeSettings';
import { Sidebar } from './components/Sidebar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { InventoryView } from './components/InventoryView';
import { IbomViewerView } from './components/IbomViewerView';
import { TransactionsView } from './components/TransactionsView';
import { SystemSettingsModal } from './components/SystemSettingsModal';
import {
  ComponentFormModal,
  type ComponentFormPayload,
} from './components/ComponentFormModal';
import { CameraOcrModal, type OcrDraftForForm } from './components/CameraOcrModal';
import { StockAdjustModal } from './components/StockAdjustModal';
import { ComponentDetailDrawer } from './components/ComponentDetailDrawer';
import { CsvImportModal } from './components/CsvImportModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { exportComponentsToCsv, type ParsedCsvRow } from './utils/csv';
import {
  buildComponentContext,
  dispatchEsp32Locator,
} from './utils/esp32Dispatch';
import {
  checkGitHubReleaseUpdate,
  markAutoCheckRan,
  shouldRunAutoCheckNow,
  type UpdateCheckResult,
} from './utils/appUpdater';

const PAGE_TITLES: Record<NavTab, { section: string; desc: string }> = {
  inventory: {
    section: '元件库存清单',
    desc: '本地 SQLite 实时检索，点击「亮灯」呼叫 ESP32 RGB 指示灯定位货位',
  },
  bom: {
    section: 'InteractiveHtmlBom 匹配找料',
    desc: '导入并交互浏览 iBOM 图纸，自动换算元件值匹配库存并一键点亮 ESP32 指示灯',
  },
  transactions: {
    section: '出入库流水',
    desc: '记录每一笔入库、出库与盘点调整明细',
  },
};

const EMPTY_ESP32: Esp32Config = {
  endpointUrl: '',
  dispatchMode: 'direct',
  method: 'POST',
  customHeadersJson: '',
  defaultColorHex: '#14B8A6',
  durationSec: 15,
  onPayloadTemplate: DEFAULT_ON_TEMPLATE,
  offPayloadTemplate: DEFAULT_OFF_TEMPLATE,
};

const EMPTY_NAS: NasConfig = {
  syncProtocol: 'webdav',
  transportMode: 'proxy',
  nasUrl: '',
  username: '',
  hasSecret: false,
  remoteFilename: 'smd-inventory-sync.json',
  lastSyncAt: null,
  lastSyncStatus: 'idle',
  lastSyncMessage: '',
  updatedAt: 0,
};

function LabWorkspace() {
  const {
    themeMode,
    setThemeMode,
    accentScheme,
    setAccentScheme,
    resolvedDark,
    toggleLightDark,
  } = useThemeSettings();

  const [activeTab, setActiveTab] = useState<NavTab>('inventory');
  const [loading, setLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [latestUpdateResult, setLatestUpdateResult] = useState<UpdateCheckResult | null>(null);

  const openSettingsModal = useCallback((tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const [components, setComponents] = useState<ComponentItem[]>([]);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [dispatchLogs, setDispatchLogs] = useState<DispatchLog[]>([]);
  const [dictionaries, setDictionaries] = useState<UserDictionaries>({
    customTypes: [],
    customPackages: [],
    customTolerances: [],
    updatedAt: 0,
  });
  const [esp32Config, setEsp32Config] = useState<Esp32Config>(EMPTY_ESP32);
  const [nasConfig, setNasConfig] = useState<NasConfig>(EMPTY_NAS);

  const [photoCache, setPhotoCache] = useState<Record<string, string>>({});
  const [photoLoadingId, setPhotoLoadingId] = useState<string | null>(null);

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ComponentItem | null>(null);
  const [ocrDraft, setOcrDraft] = useState<OcrDraftForForm | null>(null);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [stockModalItem, setStockModalItem] = useState<ComponentItem | null>(null);
  const [stockInitialAction, setStockInitialAction] = useState<StockAction>('OUT');
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [csvImportOpen, setCsvImportOpen] = useState(false);

  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [activeLitBin, setActiveLitBin] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const reloadAll = useCallback(async () => {
    try {
      const data = await fetchAllData();
      setComponents(data.components);
      setTransactions(data.transactions);
      setDictionaries(data.dictionaries);
      setEsp32Config(data.esp32Config);
      setDispatchLogs(data.dispatchLogs);
      setNasConfig(data.nasConfig);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '读取 SQLite 数据失败');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  useEffect(() => {
    if (!shouldRunAutoCheckNow()) return;
    markAutoCheckRan();
    let cancelled = false;
    void checkGitHubReleaseUpdate()
      .then((res) => {
        if (cancelled) return;
        setLatestUpdateResult(res);
        if (res.hasUpdate) {
          showToast('success', `发现新版本 ${res.tagName}，请在「系统设置」中下载更新`);
        }
      })
      .catch(() => {
        // 离线或限流时静默跳过，不干扰本地使用
      });
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  const allTypes = useMemo(
    () => Array.from(new Set([...BUILTIN_TYPES, ...dictionaries.customTypes])),
    [dictionaries.customTypes]
  );

  const allPackages = useMemo(
    () => Array.from(new Set([...BUILTIN_PACKAGES, ...dictionaries.customPackages])),
    [dictionaries.customPackages]
  );

  const allTolerances = useMemo(
    () => Array.from(new Set([...BUILTIN_TOLERANCES, ...dictionaries.customTolerances])),
    [dictionaries.customTolerances]
  );

  const lowStockCount = useMemo(
    () => components.filter((c) => c.quantity <= c.minStock).length,
    [components]
  );

  const detailItem = useMemo(
    () => components.find((c) => c.id === detailItemId) || null,
    [components, detailItemId]
  );

  const loadPhotoIfNeeded = useCallback(
    async (item: ComponentItem) => {
      if (!item.hasPhoto || photoCache[item.id]) return;
      setPhotoLoadingId(item.id);
      try {
        const img = await fetchComponentPhoto(item.id);
        if (img) {
          setPhotoCache((prev) => ({ ...prev, [item.id]: img }));
        }
      } finally {
        setPhotoLoadingId(null);
      }
    },
    [photoCache]
  );

  const handleOpenDetail = (item: ComponentItem) => {
    setDetailItemId(item.id);
    void loadPhotoIfNeeded(item);
  };

  const handleOpenEdit = async (item: ComponentItem) => {
    await loadPhotoIfNeeded(item);
    setEditingItem(item);
    setFormModalOpen(true);
  };

  const persistDictionaries = async (next: {
    customTypes: string[];
    customPackages: string[];
    customTolerances: string[];
  }) => {
    const saved = await apiSaveDictionaries(next);
    setDictionaries(saved);
  };

  const handleAddCustomType = async (val: string) => {
    if (allTypes.includes(val)) return;
    await persistDictionaries({
      customTypes: [...dictionaries.customTypes, val],
      customPackages: dictionaries.customPackages,
      customTolerances: dictionaries.customTolerances,
    });
  };

  const handleRemoveCustomType = async (val: string) => {
    await persistDictionaries({
      customTypes: dictionaries.customTypes.filter((t) => t !== val),
      customPackages: dictionaries.customPackages,
      customTolerances: dictionaries.customTolerances,
    });
  };

  const handleAddCustomPackage = async (val: string) => {
    if (allPackages.includes(val)) return;
    await persistDictionaries({
      customTypes: dictionaries.customTypes,
      customPackages: [...dictionaries.customPackages, val],
      customTolerances: dictionaries.customTolerances,
    });
  };

  const handleRemoveCustomPackage = async (val: string) => {
    await persistDictionaries({
      customTypes: dictionaries.customTypes,
      customPackages: dictionaries.customPackages.filter((p) => p !== val),
      customTolerances: dictionaries.customTolerances,
    });
  };

  const handleAddCustomTolerance = async (val: string) => {
    if (allTolerances.includes(val)) return;
    await persistDictionaries({
      customTypes: dictionaries.customTypes,
      customPackages: dictionaries.customPackages,
      customTolerances: [...dictionaries.customTolerances, val],
    });
  };

  const handleRemoveCustomTolerance = async (val: string) => {
    await persistDictionaries({
      customTypes: dictionaries.customTypes,
      customPackages: dictionaries.customPackages,
      customTolerances: dictionaries.customTolerances.filter((t) => t !== val),
    });
  };

  const handleSaveComponent = async (payload: ComponentFormPayload) => {
    if (editingItem) {
      const updated = await apiUpdateComponent(editingItem.id, { ...payload });
      setComponents((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      if (payload.photoChanged) {
        setPhotoCache((prev) => {
          const copy = { ...prev };
          if (payload.photoData) {
            copy[updated.id] = payload.photoData;
          } else {
            delete copy[updated.id];
          }
          return copy;
        });
      }
      showToast('success', '元件信息已更新至 SQLite');
    } else {
      const created = await apiCreateComponent({ ...payload });
      setComponents((prev) => [created, ...prev]);
      if (payload.photoData) {
        setPhotoCache((prev) => ({ ...prev, [created.id]: payload.photoData! }));
      }
      await reloadAll();
      showToast('success', '新元件已存入 SQLite 库存');
    }
  };

  const handleStockAdjust = async (
    item: ComponentItem,
    action: StockAction,
    newQty: number,
    _delta: number,
    reason: string
  ) => {
    const res = await apiAdjustStock(item.id, action, newQty, reason);
    setComponents((prev) => prev.map((c) => (c.id === res.component.id ? res.component : c)));
    setTransactions((prev) => [res.transaction, ...prev]);
    showToast('success', `${item.value} 已更新库存：${item.quantity} → ${newQty}`);
  };

  const handleOcrQuickCreate = async (draft: OcrDraftForForm & { binCode: string }) => {
    const created = await apiCreateComponent({
      type: draft.type,
      package: draft.packageName,
      value: draft.value,
      tolerance: draft.tolerance,
      binCode: draft.binCode,
      partNumber: draft.partNumber,
      brand: draft.brand,
      quantity: draft.quantity,
      minStock: 10,
      photoUrl: '',
      notes: draft.notes,
      photoData: draft.photoData,
      photoChanged: Boolean(draft.photoData),
    });
    setComponents((prev) => [created, ...prev]);
    if (draft.photoData) {
      setPhotoCache((prev) => ({ ...prev, [created.id]: draft.photoData! }));
    }
    await reloadAll();
    showToast('success', `拍照识别元件「${created.value}」已入库至货位 ${created.binCode}`);
  };

  const handleOcrIncrementExisting = async (
    item: ComponentItem,
    addQty: number,
    photoData: string | null
  ) => {
    const nextQty = item.quantity + addQty;
    await handleStockAdjust(item, 'IN', nextQty, addQty, '拍照识别快速入库累加');
    if (photoData && !item.hasPhoto) {
      try {
        const updated = await apiUpdateComponent(item.id, {
          type: item.type,
          package: item.package,
          value: item.value,
          tolerance: item.tolerance,
          binCode: item.binCode,
          partNumber: item.partNumber,
          brand: item.brand,
          quantity: nextQty,
          minStock: item.minStock,
          photoUrl: item.photoUrl,
          notes: item.notes,
          photoData,
          photoChanged: true,
        });
        setComponents((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        setPhotoCache((prev) => ({ ...prev, [updated.id]: photoData }));
      } catch {
        // Stock increment already succeeded
      }
    }
  };

  const handleDeleteComponent = async (item: ComponentItem) => {
    await apiDeleteComponent(item.id);
    setComponents((prev) => prev.filter((c) => c.id !== item.id));
    setPhotoCache((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    showToast('success', `已删除元件「${item.value}」`);
  };

  const handleImportCsvRows = async (rows: ParsedCsvRow[]) => {
    if (rows.length === 0) return;

    const newTypes = new Set(dictionaries.customTypes);
    const newPackages = new Set(dictionaries.customPackages);
    const newTolerances = new Set(dictionaries.customTolerances);

    rows.forEach((r) => {
      if (!BUILTIN_TYPES.includes(r.type)) newTypes.add(r.type);
      if (!BUILTIN_PACKAGES.includes(r.package)) newPackages.add(r.package);
      if (!BUILTIN_TOLERANCES.includes(r.tolerance)) newTolerances.add(r.tolerance);
    });

    const count = await apiBatchImportComponents(
      rows.map((r) => ({
        type: r.type,
        package: r.package,
        value: r.value,
        tolerance: r.tolerance,
        binCode: r.binCode,
        partNumber: r.partNumber,
        brand: r.brand,
        quantity: r.quantity,
        minStock: r.minStock,
        photoUrl: r.photoUrl,
        notes: r.notes,
      })),
      'CSV 批量导入'
    );

    await persistDictionaries({
      customTypes: Array.from(newTypes),
      customPackages: Array.from(newPackages),
      customTolerances: Array.from(newTolerances),
    });

    await reloadAll();
    showToast('success', `成功导入 ${count} 条电子元件到 SQLite`);
  };

  const handleSeedSamples = async () => {
    const samples = [
      {
        type: '贴片电容',
        package: '0603',
        value: '0.1µF / 50V',
        tolerance: 'X7R',
        binCode: 'A-01-01',
        partNumber: 'CL10B104KB8NNNC',
        brand: 'Samsung',
        quantity: 240,
        minStock: 50,
        photoUrl: '',
        notes: 'MCU 与电源芯片去耦必备',
      },
      {
        type: '贴片电阻',
        package: '0603',
        value: '10kΩ',
        tolerance: '±1%',
        binCode: 'A-01-02',
        partNumber: 'RC0603FR-0710KL',
        brand: 'YAGEO',
        quantity: 180,
        minStock: 40,
        photoUrl: '',
        notes: 'I2C / GPIO 上拉常用阻值',
      },
      {
        type: '贴片电阻',
        package: '0805',
        value: '1kΩ',
        tolerance: '±1%',
        binCode: 'A-01-03',
        partNumber: 'RC0805FR-071KL',
        brand: 'YAGEO',
        quantity: 15,
        minStock: 30,
        photoUrl: '',
        notes: 'LED 限流电阻（待补货）',
      },
      {
        type: '贴片二极管',
        package: 'SOD-123',
        value: '1N4148W',
        tolerance: '通用',
        binCode: 'B-02-01',
        partNumber: '1N4148W-7-F',
        brand: 'Diodes',
        quantity: 65,
        minStock: 20,
        photoUrl: '',
        notes: '高速开关二极管',
      },
      {
        type: '贴片二极管',
        package: '0204',
        value: 'LL4148',
        tolerance: '通用',
        binCode: 'B-02-02',
        partNumber: 'LL4148',
        brand: 'Vishay',
        quantity: 90,
        minStock: 20,
        photoUrl: '',
        notes: 'MiniMELF 0204 玻璃封装',
      },
    ];

    await apiBatchImportComponents(samples, '导入示例元件');
    await reloadAll();
    showToast('success', '已导入 5 条常用贴片示例元件');
  };

  const handleSaveEsp32Config = async (next: Omit<Esp32Config, 'updatedAt'>) => {
    const saved = await apiSaveEsp32Config(next);
    setEsp32Config(saved);
  };

  const handleLocateComponent = async (
    item: ComponentItem,
    mode: 'on' | 'off',
    colorOverride?: string
  ) => {
    if (!esp32Config.endpointUrl.trim()) {
      showToast('error', '尚未配置 ESP32 接口地址，已为您打开灯光设置。');
      openSettingsModal('esp32');
      return;
    }

    const colorHex = colorOverride || esp32Config.defaultColorHex;
    setDispatchingId(item.id);
    try {
      const ctx = buildComponentContext(item, mode, colorHex, esp32Config.durationSec);
      const res = await dispatchEsp32Locator(esp32Config, ctx);

      const savedLog = await apiAddDispatchLog({
        componentId: item.id,
        binCode: item.binCode,
        actionMode: mode,
        dispatchMode: esp32Config.dispatchMode,
        colorHex: mode === 'off' ? '#000000' : colorHex,
        status: res.status,
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        message: res.message.slice(0, 400),
      });
      setDispatchLogs((prev) => [savedLog, ...prev].slice(0, 50));

      if (res.status === 'error') {
        showToast('error', `货位 ${item.binCode} 呼叫失败：${res.message}`);
      } else {
        setActiveLitBin(mode === 'on' ? item.binCode : null);
        showToast(
          'success',
          mode === 'on'
            ? `已点亮货位 ${item.binCode} RGB 指示灯`
            : `已熄灭货位 ${item.binCode} 指示灯`
        );
      }
    } finally {
      setDispatchingId(null);
    }
  };

  const handleTestDispatch = async (
    binCode: string,
    mode: 'on' | 'off',
    colorHex: string,
    draftConfig: Esp32Config
  ) => {
    const res = await dispatchEsp32Locator(draftConfig, {
      binCode,
      mode,
      colorHex,
      duration: draftConfig.durationSec,
      type: '贴片电容',
      packageName: '0603',
      value: '100nF',
      tolerance: 'X7R',
      partNumber: 'TEST-PART',
      quantity: 100,
    });

    const savedLog = await apiAddDispatchLog({
      componentId: '',
      binCode,
      actionMode: 'test',
      dispatchMode: draftConfig.dispatchMode,
      colorHex: mode === 'off' ? '#000000' : colorHex,
      status: res.status,
      httpStatus: res.httpStatus,
      latencyMs: res.latencyMs,
      message: res.message.slice(0, 400),
    });
    setDispatchLogs((prev) => [savedLog, ...prev].slice(0, 50));

    if (res.status === 'error') {
      showToast('error', `测试失败：${res.message}`);
    } else {
      setActiveLitBin(mode === 'on' ? binCode : null);
      showToast(
        'success',
        mode === 'on'
          ? `测试指令已发送至货位 ${binCode} (${res.latencyMs}ms)`
          : `测试熄灯指令已发送 (${res.latencyMs}ms)`
      );
    }
  };

  const pageMeta = PAGE_TITLES[activeTab];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1117] text-slate-900 dark:text-slate-100 flex pl-[var(--safe-left)] pr-[var(--safe-right)] transition-colors">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        lowStockCount={lowStockCount}
        lastNasSyncStatus={nasConfig.lastSyncStatus}
        hasAppUpdate={Boolean(latestUpdateResult?.hasUpdate)}
        onOpenSettings={() => openSettingsModal('general')}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="pt-[var(--safe-top)] min-h-[calc(3.5rem+var(--safe-top))] lg:min-h-[calc(4rem+var(--safe-top))] px-4 sm:px-6 border-b border-slate-200 dark:border-[#233044] bg-white/95 dark:bg-[#0B1117]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 sticky top-0 z-30">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              <span className="font-display font-bold text-slate-900 dark:text-slate-50 lg:text-slate-500 dark:lg:text-slate-400">
                SMD Lab
              </span>
              <span className="text-slate-300 dark:text-slate-600">/</span>
              <span className="truncate">{pageMeta.section}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate hidden md:block">
              {pageMeta.desc}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            {/* 快速明暗切换按钮 */}
            <button
              type="button"
              onClick={toggleLightDark}
              title={resolvedDark ? '切换到浅色模式' : '切换到深色模式'}
              aria-label={resolvedDark ? '切换到浅色模式' : '切换到深色模式'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors cursor-pointer"
            >
              {resolvedDark ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
              )}
            </button>

            {/* 系统设置按钮 */}
            <button
              type="button"
              onClick={() => openSettingsModal('general')}
              title="系统设置"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4 text-accent" />
              <span className="hidden sm:inline">系统设置</span>
              {latestUpdateResult?.hasUpdate && (
                <span className="text-[11px] font-semibold text-accent">
                  新版本
                </span>
              )}
            </button>

            {/* 拍照识别入库（图标按钮） */}
            <button
              type="button"
              onClick={() => setOcrModalOpen(true)}
              title="拍照识别入库"
              aria-label="拍照识别入库"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors shrink-0 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-accent" />
            </button>

            {/* 新增元件（加号图标按钮） */}
            <button
              type="button"
              onClick={() => {
                setEditingItem(null);
                setOcrDraft(null);
                setFormModalOpen(true);
              }}
              title="新增元件"
              aria-label="新增元件"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg btn-accent transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 pb-[calc(5.5rem+var(--safe-bottom))] lg:pb-[calc(1.5rem+var(--safe-bottom))] max-w-[1440px] w-full mx-auto">
          {activeTab === 'inventory' && (
            <InventoryView
              items={components}
              loading={loading}
              allTypes={allTypes}
              allPackages={allPackages}
              dispatchingId={dispatchingId}
              activeLitBin={activeLitBin}
              onLocateOn={(item) => handleLocateComponent(item, 'on')}
              onLocateOff={(item) => handleLocateComponent(item, 'off')}
              onOpenDetail={handleOpenDetail}
              onOpenStock={(item, action) => {
                setStockInitialAction(action);
                setStockModalItem(item);
              }}
              onOpenCreate={() => {
                setEditingItem(null);
                setOcrDraft(null);
                setFormModalOpen(true);
              }}
              onOpenOcrScan={() => setOcrModalOpen(true)}
              onOpenImportCsv={() => setCsvImportOpen(true)}
              onExportCsv={(list) => exportComponentsToCsv(list)}
              onSeedSamples={handleSeedSamples}
            />
          )}

          {activeTab === 'bom' && (
            <IbomViewerView
              inventory={components}
              dispatchingId={dispatchingId}
              activeLitBin={activeLitBin}
              onLocateOn={(item, color) => handleLocateComponent(item, 'on', color)}
              onLocateOff={(item) => handleLocateComponent(item, 'off')}
              onDeductStock={async (item, qtyToDeduct, reason) => {
                const nextQty = Math.max(0, item.quantity - qtyToDeduct);
                await handleStockAdjust(item, 'OUT', nextQty, -qtyToDeduct, reason);
              }}
              onCreateComponentFromBom={(prefill) => {
                setEditingItem(null);
                setOcrDraft({
                  type: prefill.type,
                  packageName: prefill.packageName,
                  value: prefill.value,
                  tolerance: '通用',
                  brand: '',
                  partNumber: prefill.partNumber,
                  quantity: 10,
                  notes: prefill.notes,
                  photoData: null,
                });
                setFormModalOpen(true);
              }}
              onToast={showToast}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView transactions={transactions} loading={loading} />
          )}
        </main>
      </div>

      {/* Android Mobile Thumb Navigation */}
      <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />

      {/* Modals & Drawers */}
      <SystemSettingsModal
        open={settingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        themeMode={themeMode}
        accentScheme={accentScheme}
        resolvedDark={resolvedDark}
        componentsCount={components.length}
        initialUpdateResult={latestUpdateResult}
        onUpdateChecked={setLatestUpdateResult}
        onChangeThemeMode={setThemeMode}
        onChangeAccent={setAccentScheme}
        dictionaries={dictionaries}
        onAddType={handleAddCustomType}
        onRemoveType={handleRemoveCustomType}
        onAddPackage={handleAddCustomPackage}
        onRemovePackage={handleRemoveCustomPackage}
        onAddTolerance={handleAddCustomTolerance}
        onRemoveTolerance={handleRemoveCustomTolerance}
        esp32Config={esp32Config}
        dispatchLogs={dispatchLogs}
        onSaveEsp32Config={handleSaveEsp32Config}
        onTestEsp32Dispatch={handleTestDispatch}
        nasConfig={nasConfig}
        onNasConfigUpdated={setNasConfig}
        onDataChanged={reloadAll}
        onToast={showToast}
        onClose={() => setSettingsOpen(false)}
      />

      <ComponentFormModal
        open={formModalOpen}
        editingItem={editingItem}
        initialDraft={ocrDraft}
        initialPhotoData={editingItem ? photoCache[editingItem.id] || null : null}
        allTypes={allTypes}
        allPackages={allPackages}
        allTolerances={allTolerances}
        onClose={() => {
          setFormModalOpen(false);
          setEditingItem(null);
          setOcrDraft(null);
        }}
        onOpenOcrScan={() => {
          setFormModalOpen(false);
          setOcrModalOpen(true);
        }}
        onAddCustomType={handleAddCustomType}
        onAddCustomPackage={handleAddCustomPackage}
        onAddCustomTolerance={handleAddCustomTolerance}
        onSubmit={handleSaveComponent}
      />

      <CameraOcrModal
        open={ocrModalOpen}
        allTypes={allTypes}
        allPackages={allPackages}
        allTolerances={allTolerances}
        existingItems={components}
        onClose={() => setOcrModalOpen(false)}
        onApplyToForm={(draft) => {
          setEditingItem(null);
          setOcrDraft(draft);
          setFormModalOpen(true);
        }}
        onQuickCreate={handleOcrQuickCreate}
        onIncrementExisting={handleOcrIncrementExisting}
        onLocateExisting={(item) => handleLocateComponent(item, 'on')}
      />

      <StockAdjustModal
        open={Boolean(stockModalItem)}
        item={stockModalItem}
        initialAction={stockInitialAction}
        onClose={() => setStockModalItem(null)}
        onConfirm={handleStockAdjust}
      />

      <ComponentDetailDrawer
        item={detailItem}
        photoData={detailItem ? photoCache[detailItem.id] || null : null}
        photoLoading={Boolean(detailItem && photoLoadingId === detailItem.id)}
        defaultColorHex={esp32Config.defaultColorHex}
        dispatchingId={dispatchingId}
        onClose={() => setDetailItemId(null)}
        onLocateOn={(item, color) => handleLocateComponent(item, 'on', color)}
        onLocateOff={(item) => handleLocateComponent(item, 'off')}
        onOpenStock={(item, action) => {
          setStockInitialAction(action);
          setStockModalItem(item);
        }}
        onEdit={(item) => void handleOpenEdit(item)}
        onDelete={handleDeleteComponent}
      />

      <CsvImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        onImportRows={handleImportCsvRows}
      />

      <OfflineIndicator />

      {toast && (
        <div
          className={`fixed bottom-[calc(4.75rem+var(--safe-bottom))] lg:bottom-5 right-4 z-50 max-w-sm flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs ${
            toast.type === 'success'
              ? 'bg-white dark:bg-[#141D29] border-accent text-slate-900 dark:text-slate-100'
              : 'bg-rose-50 dark:bg-[#1F141A] border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
          )}
          <span className="flex-1 leading-relaxed">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭通知"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LabWorkspace />
    </ErrorBoundary>
  );
}
