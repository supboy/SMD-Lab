import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  X,
  Moon,
  Sun,
  Monitor,
  Lightbulb,
  HardDrive,
  SlidersHorizontal,
  Palette,
  Check,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ScrollText,
} from 'lucide-react';
import type { AccentScheme, ThemeMode } from '../hooks/useThemeSettings';
import type {
  DispatchLog,
  Esp32Config,
  NasConfig,
  NasLiveStatus,
  SettingsTab,
  UserDictionaries,
} from '../types/inventory';
import {
  APP_VERSION,
  DEFAULT_GITHUB_REPO,
  DEFAULT_GITHUB_URL,
  checkGitHubReleaseUpdate,
  compareSemver,
  downloadAndInstallRelease,
  formatBytes,
  getAutoCheckUpdatesEnabled,
  setAutoCheckUpdatesEnabled,
  type UpdateCheckResult,
} from '../utils/appUpdater';
import { Esp32SettingsView } from './Esp32SettingsView';
import { NasSyncView } from './NasSyncView';
import { DictionariesView } from './DictionariesView';
import { SystemLogsView } from './SystemLogsView';

interface SystemSettingsModalProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  themeMode: ThemeMode;
  accentScheme: AccentScheme;
  resolvedDark: boolean;
  componentsCount: number;
  initialUpdateResult?: UpdateCheckResult | null;
  onUpdateChecked?: (result: UpdateCheckResult) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeAccent: (accent: AccentScheme) => void;
  // Dictionaries
  dictionaries: UserDictionaries;
  onAddType: (val: string) => Promise<void>;
  onRemoveType: (val: string) => Promise<void>;
  onAddPackage: (val: string) => Promise<void>;
  onRemovePackage: (val: string) => Promise<void>;
  onAddTolerance: (val: string) => Promise<void>;
  onRemoveTolerance: (val: string) => Promise<void>;
  // ESP32
  esp32Config: Esp32Config;
  dispatchLogs: DispatchLog[];
  chaseTesting?: boolean;
  onSaveEsp32Config: (next: Omit<Esp32Config, 'updatedAt'>) => Promise<void>;
  onTestEsp32Dispatch: (
    binCode: string,
    mode: 'on' | 'off',
    colorHex: string,
    draftConfig: Esp32Config
  ) => Promise<void>;
  onTestRgbChase?: (draftConfig?: Esp32Config) => Promise<void>;
  // NAS
  nasConfig: NasConfig;
  nasLiveStatus?: NasLiveStatus;
  nasLiveMessage?: string;
  serverVersion?: string | null;
  onNasConfigUpdated: (next: NasConfig) => void;
  onAutoSyncChanged?: (enabled: boolean) => void;
  onDataChanged: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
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

const SETTINGS_TABS: {
  id: SettingsTab;
  label: string;
  icon: typeof Palette;
}[] = [
  { id: 'general', label: '外观与更新', icon: Palette },
  { id: 'esp32', label: 'ESP32 灯光', icon: Lightbulb },
  { id: 'nas', label: 'NAS 与数据库', icon: HardDrive },
  { id: 'dictionaries', label: '类型与封装字典', icon: SlidersHorizontal },
  { id: 'logs', label: '系统日志', icon: ScrollText },
];

export function SystemSettingsModal({
  open,
  activeTab,
  onChangeTab,
  themeMode,
  accentScheme,
  resolvedDark,
  componentsCount,
  initialUpdateResult = null,
  onUpdateChecked,
  onChangeThemeMode,
  onChangeAccent,
  dictionaries,
  onAddType,
  onRemoveType,
  onAddPackage,
  onRemovePackage,
  onAddTolerance,
  onRemoveTolerance,
  esp32Config,
  dispatchLogs,
  chaseTesting,
  onSaveEsp32Config,
  onTestEsp32Dispatch,
  onTestRgbChase,
  nasConfig,
  nasLiveStatus,
  nasLiveMessage,
  serverVersion,
  onNasConfigUpdated,
  onAutoSyncChanged,
  onDataChanged,
  onToast,
  onClose,
}: SystemSettingsModalProps) {
  const [autoCheckEnabled, setAutoCheckEnabled] = useState<boolean>(() =>
    getAutoCheckUpdatesEnabled()
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [manualUpdateResult, setManualUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  if (!open) return null;

  const updateResult = manualUpdateResult ?? initialUpdateResult;

  const isNativeAndroid =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  const handleToggleAutoCheck = (next: boolean) => {
    setAutoCheckEnabled(next);
    setAutoCheckUpdatesEnabled(next);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    setDownloadNotice(null);
    try {
      const result = await checkGitHubReleaseUpdate(DEFAULT_GITHUB_REPO);
      setManualUpdateResult(result);
      onUpdateChecked?.(result);
    } catch (err) {
      setManualUpdateResult(null);
      setUpdateError(err instanceof Error ? err.message : '检查更新失败');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateResult) return;
    const downloadUrl =
      updateResult.apkAsset?.downloadUrl || updateResult.fallbackZipUrl;
    const fileName =
      updateResult.apkAsset?.name || `SMD-Lab-${updateResult.tagName}.zip`;

    setDownloadingUpdate(true);
    setDownloadProgress(isNativeAndroid ? 0 : null);
    setUpdateError(null);
    setDownloadNotice(null);

    try {
      const res = await downloadAndInstallRelease({
        url: downloadUrl,
        fileName,
        onProgress: (pct) => setDownloadProgress(pct),
      });
      setDownloadNotice(res.message);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : '下载更新失败');
    } finally {
      setDownloadingUpdate(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(0.75rem,var(--safe-top))] pb-[max(0.75rem,var(--safe-bottom))] px-3 sm:px-5 bg-black/60">
      <div className="w-full max-w-4xl max-h-[calc(92vh-var(--safe-top)-var(--safe-bottom))] flex flex-col bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="bg-white dark:bg-[#141D29] border-b border-slate-200 dark:border-[#233044] shrink-0">
          <div className="flex items-center justify-between px-5 sm:px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
                系统设置
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                外观更新、ESP32 灯光控制、NAS 数据库同步与自定义元件字典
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

          {/* Settings Section Tabs */}
          <div
            role="tablist"
            aria-label="系统设置分类"
            className="flex items-center gap-1.5 px-5 sm:px-6 pb-3 overflow-x-auto"
          >
            {SETTINGS_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeTab(tab.id)}
                  className={`min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                    active
                      ? 'bg-accent-soft border-accent text-accent'
                      : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2535]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                  {tab.id === 'nas' && nasConfig.lastSyncStatus === 'success' && (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      · 已同步
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Tab Content */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">
          {activeTab === 'general' && (
            <div className="max-w-2xl mx-auto bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-5 sm:p-6 space-y-6">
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

              {/* 版本检测与更新 */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-[#233044]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    应用版本与在线更新
                  </span>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    当前版本 v{APP_VERSION} · {isNativeAndroid ? 'Android 版' : 'Web 版'}
                    {serverVersion ? ` ｜ NAS 服务端 v${serverVersion}` : ''}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs text-slate-700 dark:text-slate-200 flex items-center gap-1.5 flex-wrap">
                      <span>官方发布源：</span>
                      <a
                        href={`${DEFAULT_GITHUB_URL}/releases`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono-tabular text-accent hover:underline truncate"
                      >
                        {DEFAULT_GITHUB_REPO}
                      </a>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoCheckEnabled}
                        onChange={(e) => handleToggleAutoCheck(e.target.checked)}
                        className="rounded border-slate-300 dark:border-[#2B3B52] accent-[var(--accent-bg)]"
                      />
                      <span>启动应用时自动检测 GitHub Releases 新版本</span>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={() => void handleCheckUpdate()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {checkingUpdate ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{checkingUpdate ? '检测中...' : '立即检测更新'}</span>
                  </button>
                </div>

                {updateError && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 dark:bg-[#1F141A] border border-rose-200 dark:border-rose-500/35 text-xs text-rose-700 dark:text-rose-300">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{updateError}</span>
                  </div>
                )}

                {updateResult && (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {updateResult.hasUpdate ? (
                          <Download className="w-4 h-4 text-accent shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {updateResult.hasUpdate
                            ? `发现新版本 ${updateResult.tagName}`
                            : `当前已是最新版本 (${updateResult.tagName})`}
                        </span>
                      </div>
                      {updateResult.publishedAt && (
                        <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                          {updateResult.publishedAt.slice(0, 10)}
                        </span>
                      )}
                    </div>

                    {updateResult.releaseNotes && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed max-h-24 overflow-y-auto">
                        {updateResult.releaseNotes}
                      </p>
                    )}

                    {updateResult.apkAsset && (
                      <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                        安装包：{updateResult.apkAsset.name} ({formatBytes(updateResult.apkAsset.sizeBytes)})
                      </div>
                    )}

                    {serverVersion && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono-tabular">
                        {compareSemver(updateResult.latestVersion, serverVersion) > 0
                          ? `NAS Docker 镜像（v${serverVersion}）可升级至 ${updateResult.tagName}：已配置 Watchtower 将自动拉取更新，或拉取 ghcr.io/supboy/smd-lab:latest`
                          : `NAS Docker 镜像（v${serverVersion}）已与发布版本同步`}
                      </div>
                    )}

                    {downloadingUpdate && downloadProgress !== null && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          <span>正在下载更新包...</span>
                          <span>{downloadProgress}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1E2A3B] overflow-hidden">
                          <div
                            className="h-full bg-[var(--accent-bg)] transition-all"
                            style={{ width: `${downloadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {downloadNotice && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                        {downloadNotice}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {(updateResult.hasUpdate || updateResult.apkAsset) && (
                        <button
                          type="button"
                          disabled={downloadingUpdate}
                          onClick={() => void handleDownloadUpdate()}
                          className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap ${
                            updateResult.hasUpdate
                              ? 'btn-accent'
                              : 'bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B]'
                          }`}
                        >
                          {downloadingUpdate ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {downloadingUpdate
                              ? '正在下载...'
                              : !updateResult.hasUpdate
                                ? '重新下载安装包'
                                : updateResult.apkAsset
                                  ? isNativeAndroid
                                    ? '立即下载并安装更新'
                                    : '直接下载新版 APK'
                                  : '下载 Release 更新包'}
                          </span>
                        </button>
                      )}
                      <a
                        href={updateResult.releasePageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] inline-flex items-center px-3 py-1.5 rounded-lg bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                      >
                        查看发布详情
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* 快捷切换至各配置分页 */}
              <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-[#233044]">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">
                  硬件与字典配置项
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onChangeTab('esp32')}
                    className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
                  >
                    <Lightbulb className="w-3.5 h-3.5 text-accent" />
                    <span>ESP32 接口</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab('nas')}
                    className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
                  >
                    <HardDrive className="w-3.5 h-3.5 text-accent" />
                    <span>NAS 同步</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab('dictionaries')}
                    className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] cursor-pointer whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
                    <span>类型与封装</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-[#233044]">
                <span>当前引擎：SQLite 本地存储</span>
                <span className="font-mono-tabular">已存 {componentsCount} 项元件</span>
              </div>
            </div>
          )}

          {activeTab === 'esp32' && (
            <Esp32SettingsView
              config={esp32Config}
              logs={dispatchLogs}
              chaseTesting={chaseTesting}
              onSaveConfig={onSaveEsp32Config}
              onTestDispatch={onTestEsp32Dispatch}
              onTestRgbChase={onTestRgbChase}
            />
          )}

          {activeTab === 'nas' && (
            <NasSyncView
              nasConfig={nasConfig}
              nasLiveStatus={nasLiveStatus}
              nasLiveMessage={nasLiveMessage}
              componentsCount={componentsCount}
              onConfigUpdated={onNasConfigUpdated}
              onAutoSyncChanged={onAutoSyncChanged}
              onDataChanged={onDataChanged}
              onToast={onToast}
            />
          )}

          {activeTab === 'dictionaries' && (
            <DictionariesView
              customTypes={dictionaries.customTypes}
              customPackages={dictionaries.customPackages}
              customTolerances={dictionaries.customTolerances}
              onAddType={onAddType}
              onRemoveType={onRemoveType}
              onAddPackage={onAddPackage}
              onRemovePackage={onRemovePackage}
              onAddTolerance={onAddTolerance}
              onRemoveTolerance={onRemoveTolerance}
            />
          )}

          {activeTab === 'logs' && <SystemLogsView />}
        </div>
      </div>
    </div>
  );
}
