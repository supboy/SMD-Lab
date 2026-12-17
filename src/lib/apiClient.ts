import { Capacitor } from '@capacitor/core';
import type {
  AppPreferencesSnapshot,
  ComponentItem,
  DispatchLog,
  Esp32Config,
  NasConfig,
  StockAction,
  StockTransaction,
  SyncSnapshot,
  UserDictionaries,
} from '../types/inventory';
import {
  localAddDispatchLog,
  localAdjustStock,
  localApplySnapshot,
  localBatchImportComponents,
  localCreateComponent,
  localDeleteComponent,
  localExportSqliteBytes,
  localFetchAllData,
  localFetchComponentPhoto,
  localGetNasSecret,
  localGetSnapshot,
  localImportSqliteFile,
  localRecordNasStatus,
  localSaveAppPreferences,
  localSaveDictionaries,
  localSaveEsp32Config,
  localSaveNasConfig,
  localUpdateComponent,
} from './localClientDb';

type StorageBackend = 'server' | 'local-client';

let cachedBackend: StorageBackend | null = Capacitor.isNativePlatform()
  ? 'local-client'
  : null;
let backendProbePromise: Promise<StorageBackend> | null = null;

async function resolveStorageBackend(): Promise<StorageBackend> {
  if (cachedBackend) return cachedBackend;
  if (Capacitor.isNativePlatform()) {
    cachedBackend = 'local-client';
    return cachedBackend;
  }
  if (!backendProbePromise) {
    backendProbePromise = (async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const resp = await fetch('/api/health', {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (resp.ok) {
            const data = (await resp.json()) as { ok?: boolean; storage?: string };
            cachedBackend =
              data?.ok === true && data?.storage === 'sqlite' ? 'server' : 'local-client';
            return cachedBackend;
          }
          if (resp.status < 500) {
            cachedBackend = 'local-client';
            return cachedBackend;
          }
        } catch {
          // retry once on transient server restart
        } finally {
          clearTimeout(timer);
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
      cachedBackend = 'local-client';
      return cachedBackend;
    })();
  }
  return backendProbePromise;
}

export function isStandaloneLocalMode(): boolean {
  return Capacitor.isNativePlatform() || cachedBackend === 'local-client';
}

export async function resolveStandaloneLocalMode(): Promise<boolean> {
  const backend = await resolveStorageBackend();
  return backend === 'local-client';
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await resp.json()) as T & { ok?: boolean; error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `请求失败 (${resp.status})`);
  }
  return data;
}

export async function fetchAllData(): Promise<{
  components: ComponentItem[];
  transactions: StockTransaction[];
  dictionaries: UserDictionaries;
  esp32Config: Esp32Config;
  dispatchLogs: DispatchLog[];
  nasConfig: NasConfig;
  appPreferences: AppPreferencesSnapshot;
}> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localFetchAllData();
  }

  const [compRes, txRes, dictRes, espRes, logsRes, nasRes, prefRes] = await Promise.all([
    requestJson<{ items: ComponentItem[] }>('/api/components'),
    requestJson<{ items: StockTransaction[] }>('/api/transactions'),
    requestJson<UserDictionaries>('/api/dictionaries'),
    requestJson<Esp32Config>('/api/esp32/config'),
    requestJson<{ items: DispatchLog[] }>('/api/esp32/logs'),
    requestJson<NasConfig>('/api/nas/config'),
    requestJson<AppPreferencesSnapshot>('/api/preferences').catch(() => ({ updatedAt: 0 })),
  ]);

  return {
    components: compRes.items,
    transactions: txRes.items,
    dictionaries: dictRes,
    esp32Config: espRes,
    dispatchLogs: logsRes.items,
    nasConfig: nasRes,
    appPreferences: prefRes,
  };
}

export async function apiSaveAppPreferences(
  prefs: Partial<AppPreferencesSnapshot>
): Promise<AppPreferencesSnapshot> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localSaveAppPreferences(prefs);
  }
  const res = await requestJson<{ preferences: AppPreferencesSnapshot }>('/api/preferences', {
    method: 'PUT',
    body: JSON.stringify(prefs),
  });
  return res.preferences;
}

export async function fetchComponentPhoto(componentId: string): Promise<string | null> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localFetchComponentPhoto(componentId);
  }
  const resp = await fetch(`/api/components/${encodeURIComponent(componentId)}/photo`);
  if (resp.status === 404) return null;
  const data = (await resp.json()) as { imageData?: string };
  return data.imageData || null;
}

export async function apiCreateComponent(payload: Record<string, unknown>): Promise<ComponentItem> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localCreateComponent(payload);
  }
  const res = await requestJson<{ item: ComponentItem }>('/api/components', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.item;
}

export async function apiUpdateComponent(
  id: string,
  payload: Record<string, unknown>
): Promise<ComponentItem> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localUpdateComponent(id, payload);
  }
  const res = await requestJson<{ item: ComponentItem }>(
    `/api/components/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return res.item;
}

export async function apiDeleteComponent(id: string): Promise<void> {
  if ((await resolveStorageBackend()) === 'local-client') {
    await localDeleteComponent(id);
    return;
  }
  await requestJson(`/api/components/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function apiBatchImportComponents(
  items: Record<string, unknown>[],
  reason: string
): Promise<number> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localBatchImportComponents(items, reason);
  }
  const res = await requestJson<{ count: number }>('/api/components/batch', {
    method: 'POST',
    body: JSON.stringify({ items, reason }),
  });
  return res.count;
}

export async function apiAdjustStock(
  id: string,
  action: StockAction,
  newQty: number,
  reason: string
): Promise<{ component: ComponentItem; transaction: StockTransaction }> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localAdjustStock(id, action, newQty, reason);
  }
  return requestJson<{ component: ComponentItem; transaction: StockTransaction }>(
    `/api/components/${encodeURIComponent(id)}/stock`,
    {
      method: 'POST',
      body: JSON.stringify({ action, newQty, reason }),
    }
  );
}

export async function apiSaveDictionaries(next: {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
}): Promise<UserDictionaries> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localSaveDictionaries(next);
  }
  const res = await requestJson<{ dictionaries: UserDictionaries }>('/api/dictionaries', {
    method: 'PUT',
    body: JSON.stringify(next),
  });
  return res.dictionaries;
}

export async function apiSaveEsp32Config(
  next: Omit<Esp32Config, 'updatedAt'>
): Promise<Esp32Config> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localSaveEsp32Config(next);
  }
  const res = await requestJson<{ config: Esp32Config }>('/api/esp32/config', {
    method: 'PUT',
    body: JSON.stringify(next),
  });
  return res.config;
}

export async function apiAddDispatchLog(
  entry: Omit<DispatchLog, 'id' | 'createdAt'>
): Promise<DispatchLog> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localAddDispatchLog(entry);
  }
  const res = await requestJson<{ item: DispatchLog }>('/api/esp32/logs', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
  return res.item;
}

export async function apiSaveNasConfig(input: {
  syncProtocol: 'webdav' | 'api';
  transportMode: 'proxy' | 'direct';
  nasUrl: string;
  username: string;
  secret?: string;
  clearSecret?: boolean;
  remoteFilename: string;
}): Promise<NasConfig> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localSaveNasConfig(input);
  }
  const res = await requestJson<{ config: NasConfig }>('/api/nas/config', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return res.config;
}

export async function apiGetLocalNasSecret(): Promise<string> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localGetNasSecret();
  }
  return '';
}

export async function apiSyncNasProxy(
  direction: 'push' | 'pull' | 'merge'
): Promise<{ message: string; config: NasConfig }> {
  if ((await resolveStorageBackend()) === 'local-client') {
    throw new Error('单机版客户端无后端代理，请使用「直连 NAS」模式进行同步。');
  }
  return requestJson<{ message: string; config: NasConfig }>('/api/nas/sync', {
    method: 'POST',
    body: JSON.stringify({ direction }),
  });
}

export async function apiGetSnapshot(): Promise<SyncSnapshot> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localGetSnapshot();
  }
  return requestJson<SyncSnapshot>('/api/sync/snapshot');
}

export async function apiApplySnapshot(
  snapshot: SyncSnapshot,
  strategy: 'merge' | 'replace'
): Promise<void> {
  if ((await resolveStorageBackend()) === 'local-client') {
    await localApplySnapshot(snapshot, strategy);
    return;
  }
  await requestJson('/api/sync/snapshot', {
    method: 'POST',
    body: JSON.stringify({ snapshot, strategy }),
  });
}

export async function apiRecordNasStatus(
  status: 'success' | 'error',
  message: string
): Promise<NasConfig> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localRecordNasStatus(status, message);
  }
  const res = await requestJson<{ config: NasConfig }>('/api/nas/status', {
    method: 'POST',
    body: JSON.stringify({ status, message }),
  });
  return res.config;
}

export async function apiPingNasProxy(): Promise<{
  online: boolean;
  latencyMs?: number;
  message: string;
}> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return { online: false, message: '单机直连模式' };
  }
  return requestJson<{ online: boolean; latencyMs?: number; message: string }>('/api/nas/ping');
}

export async function apiPingEsp32Proxy(url: string): Promise<{
  online: boolean;
  latencyMs?: number;
  message: string;
}> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return { online: false, message: '单机直连模式' };
  }
  return requestJson<{ online: boolean; latencyMs?: number; message: string }>('/api/esp32/ping', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export async function fetchServerHealth(): Promise<{
  online: boolean;
  isServerMode: boolean;
  version?: string;
}> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return {
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      isServerMode: false,
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { online: false, isServerMode: true };
    }
    const data = (await resp.json()) as { ok?: boolean; version?: string };
    return {
      online: data.ok === true,
      isServerMode: true,
      version: typeof data.version === 'string' ? data.version : undefined,
    };
  } catch {
    return { online: false, isServerMode: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkBackendOnline(): Promise<boolean> {
  const health = await fetchServerHealth();
  return health.online;
}

export async function apiExportSqliteFile(): Promise<void> {
  let blob: Blob;
  if ((await resolveStorageBackend()) === 'local-client') {
    const bytes = await localExportSqliteBytes();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    blob = new Blob([copy], { type: 'application/x-sqlite3' });
  } else {
    const resp = await fetch('/api/sqlite/export');
    if (!resp.ok) {
      throw new Error(`导出 SQLite 数据库失败 (HTTP ${resp.status})`);
    }
    blob = await resp.blob();
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'smd_inventory.db';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function apiImportSqliteFile(file: File): Promise<number> {
  if ((await resolveStorageBackend()) === 'local-client') {
    return localImportSqliteFile(file);
  }

  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Data = btoa(binary);
  const res = await requestJson<{ itemsCount: number }>('/api/sqlite/import', {
    method: 'POST',
    body: JSON.stringify({ base64Data }),
  });
  return res.itemsCount;
}
