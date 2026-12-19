import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  CheckCircle2,
  AlertCircle,
  X,
  Settings,
  Sun,
  Moon,
  Camera,
  HardDrive,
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
  type Esp32LiveStatus,
  type NasConfig,
  type NasLiveStatus,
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
  apiSaveAppPreferences,
  apiSaveDictionaries,
  apiSaveEsp32Config,
  apiUpdateComponent,
  fetchAllData,
  fetchComponentPhoto,
  fetchServerHealth,
} from './lib/apiClient';
import {
  useThemeSettings,
  type AccentScheme,
  type ThemeMode,
} from './hooks/useThemeSettings';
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
import {
  StartupOverlay,
  type StartupTaskStatus,
} from './components/StartupOverlay';
import { exportComponentsToCsv, type ParsedCsvRow } from './utils/csv';
import {
  buildComponentContext,
  dispatchEsp32ChaseTest,
  dispatchEsp32Locator,
  probeEsp32Connection,
  runEsp32FallbackChase,
} from './utils/esp32Dispatch';
import {
  executeNasSync,
  getNasAutoSyncEnabled,
  importNasAutoSyncIfNewer,
  probeNasConnection,
} from './utils/nasRealtimeSync';
import { addSystemLog } from './utils/systemLogger';
import {
  getLastEntryDefaults,
  importLastEntryDefaultsIfNewer,
} from './utils/lastEntryDefaults';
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
    applyRemoteThemePreferences,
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
  const [chaseTesting, setChaseTesting] = useState(false);
  const litItemsRef = useRef<Map<string, ComponentItem>>(new Map());
  const chaseAbortRef = useRef<AbortController | null>(null);
  const chaseModeRef = useRef<'hardware' | 'fallback' | null>(null);
  const chaseAutoResetTimerRef = useRef<number | null>(null);
  const [nasLiveStatus, setNasLiveStatus] = useState<NasLiveStatus>('unconfigured');
  const [nasLiveMessage, setNasLiveMessage] = useState<string>('');
  const [esp32LiveStatus, setEsp32LiveStatus] = useState<Esp32LiveStatus>('unconfigured');
  const [serverVersion, setServerVersion] = useState<string | null>(null);

  const [bootVisible, setBootVisible] = useState(true);
  const [bootProgress, setBootProgress] = useState(12);
  const [dbTask, setDbTask] = useState<StartupTaskStatus>({
    state: 'running',
    detail: '正在读取本地 SQLite 数据...',
  });
  const [nasTask, setNasTask] = useState<StartupTaskStatus>({
    state: 'pending',
    detail: '等待检测 NAS 服务...',
  });
  const [esp32Task, setEsp32Task] = useState<StartupTaskStatus>({
    state: 'pending',
    detail: '等待探测 ESP32 灯光控制器...',
  });

  const bootSkippedRef = useRef(false);
  const nasConfigRef = useRef<NasConfig>(EMPTY_NAS);
  const nasLiveStatusRef = useRef<NasLiveStatus>('unconfigured');
  const syncInFlightRef = useRef(false);
  const pendingAutoSyncRef = useRef(false);
  const autoSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    nasConfigRef.current = nasConfig;
  }, [nasConfig]);

  useEffect(() => {
    nasLiveStatusRef.current = nasLiveStatus;
  }, [nasLiveStatus]);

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
      nasConfigRef.current = data.nasConfig;
      if (data.appPreferences) {
        applyRemoteThemePreferences(data.appPreferences);
        importLastEntryDefaultsIfNewer(data.appPreferences.lastEntryDefaults);
        importNasAutoSyncIfNewer(
          data.appPreferences.nasAutoSyncEnabled,
          data.appPreferences.updatedAt
        );
      }
      return data;
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '读取 SQLite 数据失败');
      return null;
    } finally {
      setLoading(false);
    }
  }, [applyRemoteThemePreferences, showToast]);

  const runRealtimeNasSync = useCallback(
    async (reason: string, quiet = true) => {
      const cfg = nasConfigRef.current;
      if (!cfg.nasUrl.trim()) {
        setNasLiveStatus('unconfigured');
        setNasLiveMessage('未配置 NAS 地址');
        return;
      }

      if (syncInFlightRef.current) {
        pendingAutoSyncRef.current = true;
        return;
      }

      syncInFlightRef.current = true;
      setNasLiveStatus('syncing');
      setNasLiveMessage(`正在同步（${reason}）...`);

      try {
        const res = await executeNasSync(cfg, 'merge', { timeoutMs: 8000 });
        setNasConfig(res.updatedConfig);
        nasConfigRef.current = res.updatedConfig;
        setNasLiveStatus('online');
        setNasLiveMessage(res.message);
        if (res.dataChanged) {
          await reloadAll();
        }
        addSystemLog('success', 'nas', `NAS 实时同步完成（${reason}）`, res.message);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'NAS 同步失败';
        setNasLiveStatus('offline');
        setNasLiveMessage(msg);
        addSystemLog('warn', 'nas', `NAS 同步失败，暂以本地离线运行（${reason}）`, msg);
        if (!quiet) {
          showToast('error', `NAS 同步失败：${msg}`);
        }
      } finally {
        syncInFlightRef.current = false;
        if (pendingAutoSyncRef.current) {
          pendingAutoSyncRef.current = false;
          setTimeout(() => {
            void runRealtimeNasSync('排队补同步', true);
          }, 300);
        }
      }
    },
    [reloadAll, showToast]
  );

  const scheduleRealtimeNasSync = useCallback(
    (reason: string) => {
      if (!nasConfigRef.current.nasUrl.trim() || !getNasAutoSyncEnabled()) {
        return;
      }
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
      autoSyncTimerRef.current = window.setTimeout(() => {
        autoSyncTimerRef.current = null;
        void runRealtimeNasSync(reason, true);
      }, 1500);
    },
    [runRealtimeNasSync]
  );

  const syncAppPreferencesNow = useCallback(
    (
      overrides?: Partial<{
        themeMode: ThemeMode;
        accentScheme: AccentScheme;
        nasAutoSyncEnabled: boolean;
      }>,
      reason = '软件配置同步'
    ) => {
      const payload = {
        themeMode: overrides?.themeMode ?? themeMode,
        accentScheme: overrides?.accentScheme ?? accentScheme,
        nasAutoSyncEnabled: overrides?.nasAutoSyncEnabled ?? getNasAutoSyncEnabled(),
        lastEntryDefaults: getLastEntryDefaults(),
        updatedAt: Date.now(),
      };
      void apiSaveAppPreferences(payload)
        .then(() => {
          scheduleRealtimeNasSync(reason);
        })
        .catch(() => {});
    },
    [accentScheme, scheduleRealtimeNasSync, themeMode]
  );

  const handleThemeModeChange = useCallback(
    (mode: ThemeMode) => {
      setThemeMode(mode);
      syncAppPreferencesNow({ themeMode: mode }, '主题模式变更');
    },
    [setThemeMode, syncAppPreferencesNow]
  );

  const handleAccentChange = useCallback(
    (accent: AccentScheme) => {
      setAccentScheme(accent);
      syncAppPreferencesNow({ accentScheme: accent }, '强调色变更');
    },
    [setAccentScheme, syncAppPreferencesNow]
  );

  const handleToggleLightDarkSynced = useCallback(() => {
    const nextMode: ThemeMode = resolvedDark ? 'light' : 'dark';
    toggleLightDark();
    syncAppPreferencesNow({ themeMode: nextMode }, '明暗模式切换');
  }, [resolvedDark, syncAppPreferencesNow, toggleLightDark]);

  useEffect(() => {
    return () => {
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, []);

  const handleSkipStartup = useCallback(() => {
    bootSkippedRef.current = true;
    setBootVisible(false);
    addSystemLog('info', 'startup', '用户手动跳过启动探测，已进入离线工作模式');
  }, []);

  // 启动加载序列：读取本地 SQLite + 并发进行 NAS 同步与 ESP32 连通性探测（超时自动跳过）
  useEffect(() => {
    let cancelled = false;

    const withHardTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error(`${label}超时（>${Math.round(ms / 1000)}秒），已自动离线跳过`));
        }, ms);
        promise.then(
          (val) => {
            window.clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          }
        );
      });

    const runStartup = async () => {
      addSystemLog('info', 'startup', '应用启动：开始初始化本地数据库与设备连接');
      setBootProgress(20);
      setDbTask({ state: 'running', detail: '正在加载本地 SQLite 库存与配置...' });

      const [data, health] = await Promise.all([reloadAll(), fetchServerHealth()]);
      if (cancelled) return;

      if (health.isServerMode && health.version) {
        setServerVersion(health.version);
      }

      if (data) {
        setDbTask({
          state: 'done',
          detail: `已就绪（${data.components.length} 条元件记录）`,
        });
        addSystemLog('success', 'startup', '本地 SQLite 初始化完成', `共 ${data.components.length} 条元件`);
      } else {
        setDbTask({ state: 'error', detail: '本地存储读取异常，已尝试降级运行' });
        addSystemLog('error', 'startup', '本地 SQLite 初始化异常');
      }

      if (bootSkippedRef.current) return;
      setBootProgress(48);

      const loadedNas = data?.nasConfig ?? EMPTY_NAS;
      const loadedEsp32 = data?.esp32Config ?? EMPTY_ESP32;

      const nasTaskPromise = (async () => {
        if (!loadedNas.nasUrl.trim()) {
          setNasLiveStatus('unconfigured');
          setNasLiveMessage('未配置 NAS 地址');
          setNasTask({ state: 'skipped', detail: '未配置 NAS 地址，本地离线运行' });
          addSystemLog('info', 'startup', '未配置 NAS，跳过启动同步');
          return;
        }
        setNasLiveStatus('syncing');
        setNasTask({ state: 'running', detail: '正在同步 NAS 数据（4.5秒超时自动跳过）...' });
        try {
          const res = await withHardTimeout(
            executeNasSync(loadedNas, 'merge', { timeoutMs: 4200 }),
            4500,
            'NAS 启动同步'
          );
          if (cancelled) return;
          setNasConfig(res.updatedConfig);
          nasConfigRef.current = res.updatedConfig;
          setNasLiveStatus('online');
          setNasLiveMessage(res.message);
          if (res.dataChanged) {
            await reloadAll();
          }
          setNasTask({ state: 'done', detail: res.message });
          addSystemLog('success', 'startup', '启动 NAS 同步成功', res.message);
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'NAS 连接失败';
          const isTimeout = msg.includes('超时');
          setNasLiveStatus('offline');
          setNasLiveMessage(msg);
          setNasTask({ state: isTimeout ? 'timeout' : 'error', detail: msg });
          addSystemLog('warn', 'startup', 'NAS 暂不可达，已降级离线模式', msg);
        }
      })();

      const esp32TaskPromise = (async () => {
        if (!loadedEsp32.endpointUrl.trim()) {
          setEsp32LiveStatus('unconfigured');
          setEsp32Task({ state: 'skipped', detail: '未配置 ESP32 地址，已跳过' });
          addSystemLog('info', 'startup', '未配置 ESP32，跳过连接探测');
          return;
        }
        setEsp32Task({ state: 'running', detail: '正在探测 ESP32 控制器连通性...' });
        try {
          const probe = await withHardTimeout(
            probeEsp32Connection(loadedEsp32, 4000),
            4300,
            'ESP32 探测'
          );
          if (cancelled) return;
          if (probe.online) {
            setEsp32LiveStatus('online');
            setEsp32Task({
              state: 'done',
              detail: `${probe.message} (${probe.latencyMs}ms)`,
            });
            addSystemLog(
              'success',
              'startup',
              'ESP32 控制器在线',
              `${probe.message} · ${probe.latencyMs}ms`
            );
          } else {
            setEsp32LiveStatus('offline');
            const isTimeout = probe.message.includes('超时');
            setEsp32Task({
              state: isTimeout ? 'timeout' : 'error',
              detail: probe.message,
            });
            addSystemLog('warn', 'startup', 'ESP32 离线或未响应，暂时跳过', probe.message);
          }
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'ESP32 连接超时';
          setEsp32LiveStatus('offline');
          setEsp32Task({ state: 'timeout', detail: msg });
          addSystemLog('warn', 'startup', 'ESP32 连接超时，已自动跳过', msg);
        }
      })();

      await Promise.allSettled([
        nasTaskPromise.then(() => {
          if (!cancelled) setBootProgress((p) => Math.max(p, 74));
        }),
        esp32TaskPromise.then(() => {
          if (!cancelled) setBootProgress((p) => Math.max(p, 88));
        }),
      ]);

      if (cancelled || bootSkippedRef.current) return;
      setBootProgress(100);
      window.setTimeout(() => {
        if (!cancelled) setBootVisible(false);
      }, 360);
    };

    void runStartup();
    return () => {
      cancelled = true;
    };
  }, [reloadAll]);

  // 后台实时监测 NAS 与后端在线状态，并在需要时定期增量合并
  useEffect(() => {
    if (bootVisible) return;

    let tickCount = 0;

    const runHealthAndSync = async () => {
      if (document.visibilityState === 'hidden') return;
      tickCount += 1;

      const health = await fetchServerHealth();
      const backendOk = health.online;
      if (health.isServerMode && health.version) {
        setServerVersion(health.version);
      }
      const cfg = nasConfigRef.current;

      if (!cfg.nasUrl.trim()) {
        setNasLiveStatus('unconfigured');
        setNasLiveMessage(backendOk ? '本地服务正常 · 未配置 NAS' : '离线模式');
        return;
      }

      if (!backendOk && cfg.transportMode === 'proxy') {
        if (nasLiveStatusRef.current !== 'offline') {
          addSystemLog('warn', 'nas', '后台服务离线，NAS 代理通道暂不可用');
        }
        setNasLiveStatus('offline');
        setNasLiveMessage('后台服务离线');
        return;
      }

      if (syncInFlightRef.current) return;

      const probe = await probeNasConnection(cfg, { timeoutMs: 3500 });
      const prevStatus = nasLiveStatusRef.current;
      if (probe.online) {
        if (prevStatus === 'offline') {
          addSystemLog('success', 'nas', 'NAS 服务已恢复在线', probe.message);
        }
        setNasLiveStatus('online');
        setNasLiveMessage(`${probe.message} (${probe.latencyMs}ms)`);

        // 每两轮 (~40秒) 或刚恢复在线时执行一次静默合并，保持多端数据一致
        if (getNasAutoSyncEnabled() && (prevStatus === 'offline' || tickCount % 2 === 0)) {
          void runRealtimeNasSync('后台定时合并', true);
        }
      } else {
        if (prevStatus === 'online') {
          addSystemLog('warn', 'nas', '检测到 NAS 服务离线', probe.message);
        }
        setNasLiveStatus('offline');
        setNasLiveMessage(probe.message);
      }
    };

    const intervalId = window.setInterval(() => {
      void runHealthAndSync();
    }, 20000);

    const onNetworkOnline = () => {
      addSystemLog('info', 'system', '网络恢复，重新检测 NAS 状态并同步');
      void runHealthAndSync();
    };
    const onNetworkOffline = () => {
      addSystemLog('warn', 'system', '设备网络断开，已切换本地离线运行');
      if (nasConfigRef.current.nasUrl.trim()) {
        setNasLiveStatus('offline');
        setNasLiveMessage('网络已断开');
      }
    };

    window.addEventListener('online', onNetworkOnline);
    window.addEventListener('offline', onNetworkOffline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onNetworkOnline);
      window.removeEventListener('offline', onNetworkOffline);
    };
  }, [bootVisible, runRealtimeNasSync]);

  useEffect(() => {
    if (!shouldRunAutoCheckNow()) return;
    markAutoCheckRan();
    let cancelled = false;
    void checkGitHubReleaseUpdate()
      .then((res) => {
        if (cancelled) return;
        setLatestUpdateResult(res);
        if (res.hasUpdate) {
          addSystemLog('info', 'update', `检测到新版本 ${res.tagName}`, res.releaseName);
          showToast('success', `发现新版本 ${res.tagName}，请在系统设置中下载更新`);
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
    addSystemLog('info', 'system', '已更新元件字典选项');
    scheduleRealtimeNasSync('字典更新');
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
      addSystemLog('success', 'inventory', `编辑元件 ${updated.value}`, `货位 ${updated.binCode} · 库存 ${updated.quantity}`);
      scheduleRealtimeNasSync('编辑元件');
      showToast('success', '元件信息已更新至 SQLite');
    } else {
      const created = await apiCreateComponent({ ...payload });
      setComponents((prev) => [created, ...prev]);
      if (payload.photoData) {
        setPhotoCache((prev) => ({ ...prev, [created.id]: payload.photoData! }));
      }
      await reloadAll();
      syncAppPreferencesNow(undefined, '新增元件同步配置');
      addSystemLog('success', 'inventory', `新增入库 ${created.value}`, `${created.type} · ${created.package} · 货位 ${created.binCode} · 数量 ${created.quantity}`);
      scheduleRealtimeNasSync('新增元件');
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
    addSystemLog('info', 'inventory', `库存调整 ${item.value} (${item.quantity} → ${newQty})`, reason);
    scheduleRealtimeNasSync('库存变动');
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
      minStock: getLastEntryDefaults()?.minStock ?? 10,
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
    syncAppPreferencesNow(undefined, '拍照入库同步配置');
    addSystemLog('success', 'ocr', `拍照入库 ${created.value}`, `${created.type} · ${created.package} · 货位 ${created.binCode} · 数量 ${created.quantity}`);
    scheduleRealtimeNasSync('拍照快速入库');
    showToast('success', `拍照识别元件「${created.value}」已入库至货位 ${created.binCode}`);
  };

  const handleOcrIncrementExisting = async (
    item: ComponentItem,
    addQty: number,
    photoData: string | null,
    reason = '拍照识别快速入库累加'
  ) => {
    const nextQty = item.quantity + addQty;
    await handleStockAdjust(item, 'IN', nextQty, addQty, reason);
    syncAppPreferencesNow(undefined, '合并入库同步配置');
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
    addSystemLog('warn', 'inventory', `删除元件 ${item.value}`, `货位 ${item.binCode}`);
    scheduleRealtimeNasSync('删除元件');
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
    addSystemLog('success', 'inventory', `CSV 批量导入 ${count} 条元件`);
    scheduleRealtimeNasSync('CSV 导入');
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
    addSystemLog('info', 'inventory', '导入 5 条常用贴片示例元件');
    scheduleRealtimeNasSync('导入示例元件');
    showToast('success', '已导入 5 条常用贴片示例元件');
  };

  const handleSaveEsp32Config = async (next: Omit<Esp32Config, 'updatedAt'>) => {
    const saved = await apiSaveEsp32Config(next);
    setEsp32Config(saved);
    addSystemLog('info', 'esp32', '已保存 ESP32 灯光设置', saved.endpointUrl || '未填写地址');
    scheduleRealtimeNasSync('更新 ESP32 设置');
  };

  const handleLocateComponent = async (
    item: ComponentItem,
    mode: 'on' | 'off',
    colorOverride?: string,
    options?: { keepPreviousLit?: boolean }
  ) => {
    if (!esp32Config.endpointUrl.trim()) {
      showToast('error', '尚未配置 ESP32 接口地址，已为您打开灯光设置。');
      openSettingsModal('esp32');
      return;
    }

    const colorHex = colorOverride || esp32Config.defaultColorHex;
    setDispatchingId(item.id);
    try {
      const closedBins: string[] = [];
      if (mode === 'on' && !options?.keepPreviousLit) {
        const prevItems = Array.from(litItemsRef.current.values()).filter(
          (prev) => prev.binCode !== item.binCode
        );
        for (const prevItem of prevItems) {
          try {
            const offCtx = buildComponentContext(prevItem, 'off', '#000000', 0);
            await dispatchEsp32Locator(esp32Config, offCtx);
          } catch {
            // 忽略关闭前灯时的瞬时异常，确保继续点亮当前目标货位
          }
          litItemsRef.current.delete(prevItem.binCode);
          closedBins.push(prevItem.binCode);
        }
        if (closedBins.length > 0) {
          setActiveLitBin(litItemsRef.current.has(item.binCode) ? item.binCode : null);
          addSystemLog(
            'info',
            'esp32',
            `切换查找，自动熄灭上一货位 ${closedBins.join('、')}`
          );
        }
      }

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
        setEsp32LiveStatus('offline');
        addSystemLog('error', 'esp32', `货位 ${item.binCode} 亮灯呼叫失败`, res.message);
        showToast('error', `货位 ${item.binCode} 呼叫失败：${res.message}`);
      } else {
        setEsp32LiveStatus('online');
        if (mode === 'on') {
          litItemsRef.current.set(item.binCode, item);
          setActiveLitBin(item.binCode);
        } else {
          litItemsRef.current.delete(item.binCode);
          const remaining = Array.from(litItemsRef.current.keys());
          setActiveLitBin(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        addSystemLog(
          'success',
          'esp32',
          mode === 'on' ? `点亮货位 ${item.binCode}` : `熄灭货位 ${item.binCode}`,
          `${item.value} · ${res.latencyMs}ms`
        );
        const autoClosedHint =
          mode === 'on' && closedBins.length > 0
            ? closedBins.length === 1
              ? `（已自动熄灭 ${closedBins[0]}）`
              : `（已自动熄灭前 ${closedBins.length} 个货位）`
            : '';
        showToast(
          'success',
          mode === 'on'
            ? `已点亮货位 ${item.binCode} RGB 指示灯${autoClosedHint}`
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
      setEsp32LiveStatus('offline');
      addSystemLog('error', 'esp32', `ESP32 测试失败 (${binCode})`, res.message);
      showToast('error', `测试失败：${res.message}`);
    } else {
      setEsp32LiveStatus('online');
      setActiveLitBin(mode === 'on' ? binCode : null);
      addSystemLog('success', 'esp32', `ESP32 测试${mode === 'on' ? '亮灯' : '熄灯'}成功 (${binCode})`, `${res.latencyMs}ms`);
      showToast(
        'success',
        mode === 'on'
          ? `测试指令已发送至货位 ${binCode} (${res.latencyMs}ms)`
          : `测试熄灯指令已发送 (${res.latencyMs}ms)`
      );
    }
  };

  const handleTestRgbChase = useCallback(
    async (draftConfig?: Esp32Config) => {
      const targetConfig = draftConfig ?? esp32Config;

      // 若正在运行流水灯自检，点击则立即停止
      if (chaseTesting) {
        if (chaseAutoResetTimerRef.current !== null) {
          window.clearTimeout(chaseAutoResetTimerRef.current);
          chaseAutoResetTimerRef.current = null;
        }
        if (chaseModeRef.current === 'fallback') {
          chaseAbortRef.current?.abort();
          chaseAbortRef.current = null;
          setChaseTesting(false);
          chaseModeRef.current = null;
          return;
        }
        try {
          await dispatchEsp32ChaseTest(targetConfig, { action: 'stop' });
        } catch {
          // ignore
        }
        setChaseTesting(false);
        chaseModeRef.current = null;
        addSystemLog('info', 'esp32', '已手动停止 RGB 流水灯自检');
        showToast('success', '已发送停止流水灯指令');
        return;
      }

      if (!targetConfig.endpointUrl.trim()) {
        showToast('error', '尚未配置 ESP32 接口地址，已为您打开灯光设置。');
        openSettingsModal('esp32');
        return;
      }

      litItemsRef.current.clear();
      setActiveLitBin(null);
      setChaseTesting(true);
      chaseModeRef.current = 'hardware';

      const res = await dispatchEsp32ChaseTest(targetConfig, {
        action: 'start',
        count: 1000,
        step: 5,
      });

      // 旧版固件未包含 /api/test（返回 404）时，自动降级为前端 /api/led 兼容三色流水灯
      if (res.status === 'error' && res.httpStatus === 404) {
        chaseModeRef.current = 'fallback';
        const abortCtrl = new AbortController();
        chaseAbortRef.current = abortCtrl;
        addSystemLog('warn', 'esp32', 'ESP32 固件暂未提供 /api/test，切换为兼容流水灯自检');
        showToast('success', '正在跑前 12 位兼容 R/G/B 流水灯（升级固件至 v1.1.0 可跑全 1000 灯）');

        const existingBins = Array.from(new Set(components.map((c) => c.binCode))).sort();
        const fallbackRes = await runEsp32FallbackChase(targetConfig, existingBins, {
          signal: abortCtrl.signal,
          stepMs: 220,
        });

        chaseAbortRef.current = null;
        chaseModeRef.current = null;
        setChaseTesting(false);

        const savedLog = await apiAddDispatchLog({
          componentId: '',
          binCode: 'CHASE',
          actionMode: 'test',
          dispatchMode: targetConfig.dispatchMode,
          colorHex: '#14B8A6',
          status: fallbackRes.status,
          httpStatus: fallbackRes.httpStatus,
          latencyMs: fallbackRes.latencyMs,
          message: fallbackRes.message.slice(0, 400),
        });
        setDispatchLogs((prev) => [savedLog, ...prev].slice(0, 50));

        if (fallbackRes.status === 'error') {
          setEsp32LiveStatus('offline');
          addSystemLog('error', 'esp32', 'RGB 流水灯自检失败', fallbackRes.message);
          showToast('error', `流水灯检测失败：${fallbackRes.message}`);
        } else {
          setEsp32LiveStatus('online');
          addSystemLog('success', 'esp32', 'RGB 兼容流水灯自检完成', fallbackRes.message);
          showToast('success', fallbackRes.message);
        }
        return;
      }

      const savedLog = await apiAddDispatchLog({
        componentId: '',
        binCode: 'CHASE',
        actionMode: 'test',
        dispatchMode: targetConfig.dispatchMode,
        colorHex: '#14B8A6',
        status: res.status,
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        message: res.message.slice(0, 400),
      });
      setDispatchLogs((prev) => [savedLog, ...prev].slice(0, 50));

      if (res.status === 'error') {
        setChaseTesting(false);
        chaseModeRef.current = null;
        setEsp32LiveStatus('offline');
        addSystemLog('error', 'esp32', 'ESP32 RGB 流水灯自检失败', res.message);
        showToast('error', `流水灯检测失败：${res.message}`);
      } else {
        setEsp32LiveStatus('online');
        addSystemLog('success', 'esp32', '已启动 ESP32 RGB 流水灯自检', `${res.latencyMs}ms`);
        showToast('success', `已启动 RGB 流水灯自检，请观察红/绿/蓝依次跑马（${res.latencyMs}ms）`);
        if (chaseAutoResetTimerRef.current !== null) {
          window.clearTimeout(chaseAutoResetTimerRef.current);
        }
        // 约 8.5 秒后自动复位按钮状态（与固件 1000 灯跑完耗时匹配）
        chaseAutoResetTimerRef.current = window.setTimeout(() => {
          setChaseTesting(false);
          chaseModeRef.current = null;
          chaseAutoResetTimerRef.current = null;
        }, 8500);
      }
    },
    [chaseTesting, components, esp32Config, showToast]
  );

  useEffect(() => {
    return () => {
      chaseAbortRef.current?.abort();
      if (chaseAutoResetTimerRef.current !== null) {
        window.clearTimeout(chaseAutoResetTimerRef.current);
      }
    };
  }, []);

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
            {/* 精简 NAS 实时连接状态指示器 */}
            <button
              type="button"
              onClick={() => openSettingsModal('nas')}
              title={`NAS 状态：${nasLiveMessage || (nasLiveStatus === 'online' ? '在线' : nasLiveStatus === 'syncing' ? '同步中' : nasLiveStatus === 'offline' ? '离线' : '未配置')}${esp32Config.endpointUrl.trim() ? ` ｜ ESP32：${esp32LiveStatus === 'online' ? '在线' : esp32LiveStatus === 'offline' ? '离线' : '未知'}` : ''}`}
              aria-label="NAS 连接状态"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-2.5 rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  nasLiveStatus === 'online'
                    ? 'bg-emerald-500'
                    : nasLiveStatus === 'syncing'
                      ? 'bg-amber-400 animate-pulse'
                      : nasLiveStatus === 'offline'
                        ? 'bg-rose-500'
                        : 'bg-slate-400'
                }`}
              />
              <span className="hidden sm:inline text-[11px] text-slate-600 dark:text-slate-300">
                {nasLiveStatus === 'online'
                  ? 'NAS'
                  : nasLiveStatus === 'syncing'
                    ? '同步'
                    : nasLiveStatus === 'offline'
                      ? '离线'
                      : '未连'}
              </span>
            </button>

            <PWAInstallButton />

            {/* 快速明暗切换按钮 */}
            <button
              type="button"
              onClick={handleToggleLightDarkSynced}
              title={resolvedDark ? '切换到浅色模式' : '切换到深色模式'}
              aria-label={resolvedDark ? '切换到浅色模式' : '切换到深色模式'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors shrink-0 cursor-pointer"
            >
              {resolvedDark ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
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

            {/* 系统设置齿轮图标（置于最右侧，不显示文字） */}
            <button
              type="button"
              onClick={() => openSettingsModal('general')}
              title={latestUpdateResult?.hasUpdate ? `系统设置（发现新版本 ${latestUpdateResult.tagName}）` : '系统设置'}
              aria-label="系统设置"
              className="relative min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-200 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] transition-colors shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4 text-accent" />
              {latestUpdateResult?.hasUpdate && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--accent-bg)' }}
                />
              )}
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
              chaseTesting={chaseTesting}
              onLocateOn={(item) => handleLocateComponent(item, 'on')}
              onLocateOff={(item) => handleLocateComponent(item, 'off')}
              onTestRgbChase={() => handleTestRgbChase()}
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
              onLocateOn={(item, color, options) => handleLocateComponent(item, 'on', color, options)}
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
        onChangeThemeMode={handleThemeModeChange}
        onChangeAccent={handleAccentChange}
        dictionaries={dictionaries}
        onAddType={handleAddCustomType}
        onRemoveType={handleRemoveCustomType}
        onAddPackage={handleAddCustomPackage}
        onRemovePackage={handleRemoveCustomPackage}
        onAddTolerance={handleAddCustomTolerance}
        onRemoveTolerance={handleRemoveCustomTolerance}
        esp32Config={esp32Config}
        dispatchLogs={dispatchLogs}
        chaseTesting={chaseTesting}
        onSaveEsp32Config={handleSaveEsp32Config}
        onTestEsp32Dispatch={handleTestDispatch}
        onTestRgbChase={handleTestRgbChase}
        nasConfig={nasConfig}
        nasLiveStatus={nasLiveStatus}
        nasLiveMessage={nasLiveMessage}
        serverVersion={serverVersion}
        onNasConfigUpdated={(next) => {
          setNasConfig(next);
          nasConfigRef.current = next;
          if (!next.nasUrl.trim()) {
            setNasLiveStatus('unconfigured');
            setNasLiveMessage('未配置 NAS 地址');
          } else if (next.lastSyncStatus === 'success') {
            setNasLiveStatus('online');
            setNasLiveMessage(next.lastSyncMessage || 'NAS 在线');
          } else if (next.lastSyncStatus === 'error') {
            setNasLiveStatus('offline');
            setNasLiveMessage(next.lastSyncMessage || 'NAS 离线');
          }
        }}
        onAutoSyncChanged={(enabled) => {
          syncAppPreferencesNow({ nasAutoSyncEnabled: enabled }, '自动同步开关变更');
        }}
        onDataChanged={async () => {
          await reloadAll();
        }}
        onToast={showToast}
        onClose={() => setSettingsOpen(false)}
      />

      <ComponentFormModal
        open={formModalOpen}
        editingItem={editingItem}
        initialDraft={ocrDraft}
        initialPhotoData={editingItem ? photoCache[editingItem.id] || null : null}
        existingItems={components}
        esp32Config={esp32Config}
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
        onInboundExisting={handleOcrIncrementExisting}
        onLocateExisting={(item) => handleLocateComponent(item, 'on')}
      />

      <CameraOcrModal
        open={ocrModalOpen}
        allTypes={allTypes}
        allPackages={allPackages}
        allTolerances={allTolerances}
        existingItems={components}
        esp32Config={esp32Config}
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
        esp32Config={esp32Config}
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

      <StartupOverlay
        visible={bootVisible}
        progress={bootProgress}
        dbTask={dbTask}
        nasTask={nasTask}
        esp32Task={esp32Task}
        onSkipOffline={handleSkipStartup}
      />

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
