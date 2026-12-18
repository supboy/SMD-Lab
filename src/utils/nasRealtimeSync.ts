import type { NasConfig, SyncSnapshot } from '../types/inventory';
import {
  apiApplySnapshot,
  apiGetLocalNasSecret,
  apiGetSnapshot,
  apiPingNasProxy,
  apiRecordNasStatus,
  apiSyncNasProxy,
  isStandaloneLocalMode,
} from '../lib/apiClient';

const AUTO_SYNC_KEY = 'smd_lab_nas_auto_sync_v1';
const AUTO_SYNC_TS_KEY = 'smd_lab_nas_auto_sync_ts_v1';

export function getNasAutoSyncEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_SYNC_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setNasAutoSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_SYNC_KEY, String(enabled));
    localStorage.setItem(AUTO_SYNC_TS_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}

export function importNasAutoSyncIfNewer(
  enabled: boolean | undefined,
  remoteUpdatedAt: number | undefined
): void {
  if (typeof enabled !== 'boolean' || !remoteUpdatedAt) return;
  try {
    const localTs = Number(localStorage.getItem(AUTO_SYNC_TS_KEY) || 0);
    if (localTs >= remoteUpdatedAt) return;
    localStorage.setItem(AUTO_SYNC_KEY, String(enabled));
    localStorage.setItem(AUTO_SYNC_TS_KEY, String(remoteUpdatedAt));
  } catch {
    // ignore
  }
}

function buildWebDavAuthHeaders(username: string, secret: string): Record<string, string> {
  if (!username.trim() && !secret) return {};
  const rawCreds = new TextEncoder().encode(`${username.trim()}:${secret}`);
  let bin = '';
  for (let i = 0; i < rawCreds.length; i++) {
    bin += String.fromCharCode(rawCreds[i]);
  }
  return { Authorization: `Basic ${btoa(bin)}` };
}

export async function probeNasConnection(
  config: NasConfig,
  options?: { secretOverride?: string; standalone?: boolean; timeoutMs?: number }
): Promise<{ online: boolean; latencyMs: number; message: string }> {
  const baseUrl = config.nasUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return { online: false, latencyMs: 0, message: '未配置 NAS 地址' };
  }

  const standalone = options?.standalone ?? isStandaloneLocalMode();
  const effectiveMode = standalone ? 'direct' : config.transportMode;
  const timeoutMs = options?.timeoutMs ?? 4000;

  if (effectiveMode === 'proxy') {
    const startedAt = performance.now();
    try {
      const res = await apiPingNasProxy();
      return {
        online: res.online,
        latencyMs: res.latencyMs ?? Math.round(performance.now() - startedAt),
        message: res.message,
      };
    } catch (err) {
      return {
        online: false,
        latencyMs: Math.round(performance.now() - startedAt),
        message: err instanceof Error ? err.message : 'NAS 状态检测失败',
      };
    }
  }

  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let effectiveSecret = options?.secretOverride?.trim() || '';
  if (!effectiveSecret && standalone) {
    effectiveSecret = await apiGetLocalNasSecret();
  }

  try {
    if (config.syncProtocol === 'webdav') {
      const fileUrl = `${baseUrl}/${encodeURIComponent(
        config.remoteFilename.trim() || 'smd-inventory-sync.json'
      )}`;
      const headers = buildWebDavAuthHeaders(config.username, effectiveSecret);
      const resp = await fetch(fileUrl, {
        method: 'HEAD',
        headers,
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timer);
      const online = resp.ok || resp.status === 404 || resp.status === 207 || resp.status === 405;
      return {
        online,
        latencyMs: Math.round(performance.now() - startedAt),
        message: online ? `WebDAV 在线 (HTTP ${resp.status})` : `WebDAV HTTP ${resp.status}`,
      };
    }

    const healthUrl = baseUrl.endsWith('/sync')
      ? `${baseUrl.slice(0, -5)}/health`
      : `${baseUrl}/health`;
    const headers: Record<string, string> = {};
    if (effectiveSecret) {
      headers['Authorization'] = `Bearer ${effectiveSecret}`;
    }
    const resp = await fetch(healthUrl, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (resp.ok && !ct.includes('application/json')) {
      return {
        online: false,
        latencyMs: Math.round(performance.now() - startedAt),
        message: 'NAS 服务端未开启 /sync 接口（请升级 NAS Docker 镜像后重试）',
      };
    }
    return {
      online: resp.ok,
      latencyMs: Math.round(performance.now() - startedAt),
      message: resp.ok ? `NAS 同步服务在线` : `NAS HTTP ${resp.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      online: false,
      latencyMs: Math.round(performance.now() - startedAt),
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'NAS 连接超时'
          : err instanceof Error
            ? err.message
            : 'NAS 服务离线',
    };
  }
}

export async function executeNasSync(
  config: NasConfig,
  direction: 'merge' | 'push' | 'pull',
  options?: { secretOverride?: string; standalone?: boolean; timeoutMs?: number }
): Promise<{
  message: string;
  updatedConfig: NasConfig;
  dataChanged: boolean;
}> {
  const baseUrl = config.nasUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('请先填写 NAS 服务器地址');
  }

  const standalone = options?.standalone ?? isStandaloneLocalMode();
  const effectiveMode = standalone ? 'direct' : config.transportMode;
  const timeoutMs = options?.timeoutMs ?? 8000;

  if (effectiveMode === 'proxy') {
    const res = await apiSyncNasProxy(direction);
    return {
      message: res.message,
      updatedConfig: res.config,
      dataChanged: direction !== 'push',
    };
  }

  const localSnapshot = await apiGetSnapshot();
  let effectiveSecret = options?.secretOverride?.trim() || '';
  if (!effectiveSecret && standalone) {
    effectiveSecret = await apiGetLocalNasSecret();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let dataChanged = false;

  try {
    if (config.syncProtocol === 'webdav') {
      const fileUrl = `${baseUrl}/${encodeURIComponent(
        config.remoteFilename.trim() || 'smd-inventory-sync.json'
      )}`;
      const headers = buildWebDavAuthHeaders(config.username, effectiveSecret);

      if (direction === 'pull' || direction === 'merge') {
        const getResp = await fetch(fileUrl, {
          method: 'GET',
          headers,
          cache: 'no-store',
          signal: controller.signal,
        });
        if (getResp.ok) {
          const remote = (await getResp.json()) as SyncSnapshot;
          if (remote && Array.isArray(remote.components)) {
            await apiApplySnapshot(remote, direction === 'pull' ? 'replace' : 'merge');
            dataChanged = true;
          }
        } else if (getResp.status !== 404 || direction === 'pull') {
          throw new Error(`WebDAV 读取失败 (HTTP ${getResp.status})`);
        }
      }

      if (direction === 'push' || direction === 'merge') {
        const latest = await apiGetSnapshot();
        const putResp = await fetch(fileUrl, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(latest),
          signal: controller.signal,
        });
        if (!putResp.ok) {
          throw new Error(`WebDAV 写入失败 (HTTP ${putResp.status})`);
        }
      }
    } else {
      const apiUrl = baseUrl.endsWith('/sync') ? baseUrl : `${baseUrl}/sync`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (effectiveSecret) {
        headers['Authorization'] = `Bearer ${effectiveSecret}`;
      }
      const resp = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ direction, snapshot: localSnapshot }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`NAS 同步服务返回 HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { snapshot?: SyncSnapshot };
      if ((direction === 'pull' || direction === 'merge') && data.snapshot) {
        await apiApplySnapshot(data.snapshot, direction === 'pull' ? 'replace' : 'merge');
        dataChanged = true;
      }
    }

    clearTimeout(timer);
    const msg = `${standalone ? '单机直连' : '局域网直连'} ${
      direction === 'push' ? '上传' : direction === 'pull' ? '拉取' : '双向合并'
    }完成`;
    const updatedConfig = await apiRecordNasStatus('success', msg);
    return { message: msg, updatedConfig, dataChanged };
  } catch (err) {
    clearTimeout(timer);
    const rawMsg =
      err instanceof Error && err.name === 'AbortError'
        ? `NAS 同步超时（${Math.round(timeoutMs / 1000)}秒）`
        : err instanceof Error
          ? err.message
          : 'NAS 同步失败';
    await apiRecordNasStatus('error', rawMsg).catch(() => {});
    throw new Error(rawMsg);
  }
}
