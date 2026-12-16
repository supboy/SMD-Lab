import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  HardDrive,
  RefreshCw,
  UploadCloud,
  DownloadCloud,
  Save,
  Database,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type {
  NasConfig,
  NasTransportMode,
  SyncProtocol,
  SyncSnapshot,
} from '../types/inventory';
import {
  apiApplySnapshot,
  apiExportSqliteFile,
  apiGetLocalNasSecret,
  apiGetSnapshot,
  apiImportSqliteFile,
  apiRecordNasStatus,
  apiSaveNasConfig,
  apiSyncNasProxy,
  isStandaloneLocalMode,
  resolveStandaloneLocalMode,
} from '../lib/apiClient';

interface NasSyncViewProps {
  nasConfig: NasConfig;
  componentsCount: number;
  onConfigUpdated: (next: NasConfig) => void;
  onDataChanged: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const NAS_DOCKER_COMPOSE = `services:
  smd-nas-sync:
    image: node:22-alpine
    container_name: smd-nas-sync
    restart: unless-stopped
    ports:
      - "3800:3800"
    volumes:
      - ./smd_data:/app/data
      - ./nas-sync-server.mjs:/app/server.mjs:ro
    environment:
      - SYNC_TOKEN=change-this-secret-token
    command: ["node", "/app/server.mjs"]`;

const NAS_SERVER_SCRIPT = `// nas-sync-server.mjs — 放在个人 NAS Docker 中运行独立的 SQLite 同步服务
import http from 'node:http';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

fs.mkdirSync('/app/data', { recursive: true });
const db = new DatabaseSync('/app/data/nas_smd_inventory.db');
db.exec(\`
  CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
\`);

const TOKEN = process.env.SYNC_TOKEN || '';

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (TOKEN && req.headers.authorization !== \`Bearer \${TOKEN}\`) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  if (req.url === '/sync' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        const { direction, snapshot } = JSON.parse(raw || '{}');
        const row = db.prepare('SELECT payload FROM snapshots WHERE id = 1').get();
        const remote = row ? JSON.parse(row.payload) : null;
        if (direction === 'push' || (!remote && snapshot)) {
          db.prepare('INSERT OR REPLACE INTO snapshots (id, payload, updated_at) VALUES (1, ?, ?)').run(
            JSON.stringify(snapshot), Date.now()
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, snapshot }));
          return;
        }
        if (direction === 'pull') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, snapshot: remote }));
          return;
        }
        // 按 updatedAt 双向合并元件、实物图、字典与流水并写回 NAS SQLite
        const base = remote || { version: 1, exportedAt: 0, components: [], photos: [], dictionaries: { customTypes: [], customPackages: [], customTolerances: [], updatedAt: 0 }, transactions: [] };
        const compMap = new Map((base.components || []).map((c) => [c.id, c]));
        for (const c of snapshot?.components || []) {
          const prev = compMap.get(c.id);
          if (!prev || (c.updatedAt || 0) >= (prev.updatedAt || 0)) compMap.set(c.id, c);
        }
        const photoMap = new Map((base.photos || []).map((p) => [p.componentId, p]));
        for (const p of snapshot?.photos || []) {
          const prev = photoMap.get(p.componentId);
          if (!prev || (p.updatedAt || 0) >= (prev.updatedAt || 0)) photoMap.set(p.componentId, p);
        }
        const txMap = new Map((base.transactions || []).map((t) => [t.id, t]));
        for (const t of snapshot?.transactions || []) {
          if (!txMap.has(t.id)) txMap.set(t.id, t);
        }
        const mergeDictList = (a = [], b = [], max) => Array.from(new Set([...a, ...b])).slice(0, max);
        const merged = {
          version: 1,
          exportedAt: Date.now(),
          components: Array.from(compMap.values()),
          photos: Array.from(photoMap.values()),
          transactions: Array.from(txMap.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 500),
          dictionaries: {
            customTypes: mergeDictList(base.dictionaries?.customTypes, snapshot?.dictionaries?.customTypes, 50),
            customPackages: mergeDictList(base.dictionaries?.customPackages, snapshot?.dictionaries?.customPackages, 80),
            customTolerances: mergeDictList(base.dictionaries?.customTolerances, snapshot?.dictionaries?.customTolerances, 40),
            updatedAt: Math.max(base.dictionaries?.updatedAt || 0, snapshot?.dictionaries?.updatedAt || 0),
          },
        };
        db.prepare('INSERT OR REPLACE INTO snapshots (id, payload, updated_at) VALUES (1, ?, ?)').run(
          JSON.stringify(merged), Date.now()
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, snapshot: merged }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e) }));
      }
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
});

server.listen(3800, '0.0.0.0', () => console.log('NAS SQLite sync server listening on 3800'));`;

export function NasSyncView({
  nasConfig,
  componentsCount,
  onConfigUpdated,
  onDataChanged,
  onToast,
}: NasSyncViewProps) {
  const [standalone, setStandalone] = useState<boolean>(() => isStandaloneLocalMode());
  const [syncProtocol, setSyncProtocol] = useState<SyncProtocol>(nasConfig.syncProtocol);
  const [transportMode, setTransportMode] = useState<NasTransportMode>(
    isStandaloneLocalMode() ? 'direct' : nasConfig.transportMode
  );
  const [nasUrl, setNasUrl] = useState(nasConfig.nasUrl);
  const [username, setUsername] = useState(nasConfig.username);
  const [secretInput, setSecretInput] = useState('');
  const [remoteFilename, setRemoteFilename] = useState(nasConfig.remoteFilename);

  const [saving, setSaving] = useState(false);
  const [syncingDir, setSyncingDir] = useState<'merge' | 'push' | 'pull' | null>(null);
  const [importingDb, setImportingDb] = useState(false);
  const [exportingDb, setExportingDb] = useState(false);

  useEffect(() => {
    void resolveStandaloneLocalMode().then((isLocal) => {
      setStandalone(isLocal);
      if (isLocal) {
        setTransportMode('direct');
      }
    });
  }, []);

  useEffect(() => {
    setSyncProtocol(nasConfig.syncProtocol);
    setTransportMode(standalone ? 'direct' : nasConfig.transportMode);
    setNasUrl(nasConfig.nasUrl);
    setUsername(nasConfig.username);
    setRemoteFilename(nasConfig.remoteFilename);
  }, [nasConfig, standalone]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await apiSaveNasConfig({
        syncProtocol,
        transportMode: standalone ? 'direct' : transportMode,
        nasUrl: nasUrl.trim(),
        username: username.trim(),
        secret: secretInput.trim() || undefined,
        remoteFilename: remoteFilename.trim() || 'smd-inventory-sync.json',
      });
      setSecretInput('');
      onConfigUpdated(saved);
      onToast('success', 'NAS 同步配置已保存至本地 SQLite');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDirectLanSync = async (direction: 'merge' | 'push' | 'pull') => {
    const baseUrl = nasUrl.trim().replace(/\/+$/, '');
    if (!baseUrl) {
      onToast('error', '请先填写 NAS 服务器地址');
      return;
    }
    const localSnapshot = await apiGetSnapshot();
    let effectiveSecret = secretInput.trim();
    if (!effectiveSecret && standalone) {
      effectiveSecret = await apiGetLocalNasSecret();
    }

    if (syncProtocol === 'webdav') {
      const fileUrl = `${baseUrl}/${encodeURIComponent(remoteFilename.trim() || 'smd-inventory-sync.json')}`;
      const headers: Record<string, string> = {};
      if (username.trim() || effectiveSecret) {
        const rawCreds = new TextEncoder().encode(`${username.trim()}:${effectiveSecret}`);
        let bin = '';
        for (let i = 0; i < rawCreds.length; i++) {
          bin += String.fromCharCode(rawCreds[i]);
        }
        headers['Authorization'] = `Basic ${btoa(bin)}`;
      }

      if (direction === 'pull' || direction === 'merge') {
        const getResp = await fetch(fileUrl, { method: 'GET', headers });
        if (getResp.ok) {
          const remote = (await getResp.json()) as SyncSnapshot;
          await apiApplySnapshot(remote, direction === 'pull' ? 'replace' : 'merge');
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
        });
        if (!putResp.ok) {
          throw new Error(`WebDAV 写入失败 (HTTP ${putResp.status})`);
        }
      }
      return;
    }

    const apiUrl = baseUrl.endsWith('/sync') ? baseUrl : `${baseUrl}/sync`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (effectiveSecret) {
      headers['Authorization'] = `Bearer ${effectiveSecret}`;
    }
    const resp = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ direction, snapshot: localSnapshot }),
    });
    if (!resp.ok) {
      throw new Error(`NAS 同步服务返回 HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { snapshot?: SyncSnapshot };
    if ((direction === 'pull' || direction === 'merge') && data.snapshot) {
      await apiApplySnapshot(data.snapshot, direction === 'pull' ? 'replace' : 'merge');
    }
  };

  const handleSync = async (direction: 'merge' | 'push' | 'pull') => {
    setSyncingDir(direction);
    try {
      const effectiveMode = standalone ? 'direct' : transportMode;
      // Save latest non-secret fields before syncing
      const savedCfg = await apiSaveNasConfig({
        syncProtocol,
        transportMode: effectiveMode,
        nasUrl: nasUrl.trim(),
        username: username.trim(),
        secret: secretInput.trim() || undefined,
        remoteFilename: remoteFilename.trim() || 'smd-inventory-sync.json',
      });
      onConfigUpdated(savedCfg);

      if (effectiveMode === 'direct') {
        await handleDirectLanSync(direction);
        const msg = `${standalone ? '单机直连' : '局域网直连'} ${direction === 'push' ? '上传' : direction === 'pull' ? '拉取' : '双向合并'}完成`;
        const updated = await apiRecordNasStatus('success', msg);
        onConfigUpdated(updated);
        await onDataChanged();
        onToast('success', msg);
      } else {
        const res = await apiSyncNasProxy(direction);
        onConfigUpdated(res.config);
        await onDataChanged();
        onToast('success', res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'NAS 同步失败';
      const updated = await apiRecordNasStatus('error', msg);
      onConfigUpdated(updated);
      onToast('error', msg);
    } finally {
      setSyncingDir(null);
    }
  };

  const handleExportDbFile = async () => {
    setExportingDb(true);
    try {
      await apiExportSqliteFile();
      onToast('success', 'SQLite 数据库 (.db) 导出完成');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '导出 .db 文件失败');
    } finally {
      setExportingDb(false);
    }
  };

  const handleImportDbFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingDb(true);
    try {
      const count = await apiImportSqliteFile(file);
      await onDataChanged();
      onToast('success', `SQLite 数据库恢复成功，共加载 ${count} 条元件`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '导入 .db 文件失败');
    } finally {
      setImportingDb(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* 左侧：NAS 同步参数 */}
        <form
          onSubmit={handleSave}
          className="xl:col-span-2 bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-[#233044]">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                个人 NAS 服务器数据库同步
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                支持群晖 / 威联通 / 飞牛 WebDAV 直接读写，或连接 NAS Docker SQLite 同步服务
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 self-start transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '保存中...' : '保存配置'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSyncProtocol('webdav')}
              className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                syncProtocol === 'webdav'
                  ? 'bg-accent-soft border-accent text-slate-900 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <div className="text-xs font-semibold text-accent">
                NAS WebDAV 同步（无需部署容器）
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                直接使用群晖 / 威联通 / 飞牛自带的 WebDAV 服务保存与合并库存快照。
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSyncProtocol('api')}
              className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                syncProtocol === 'api'
                  ? 'bg-accent-soft border-accent text-slate-900 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <div className="text-xs font-semibold text-accent">
                NAS SQLite 同步服务（Docker API）
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                在 NAS 运行轻量 SQLite 同步容器，通过 REST API 实时合并元件与图片。
              </p>
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
              网络传输通道
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={standalone}
                onClick={() => setTransportMode('proxy')}
                className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium text-left ${
                  standalone
                    ? 'opacity-50 cursor-not-allowed bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-400'
                    : transportMode === 'proxy'
                      ? 'cursor-pointer bg-accent-soft border-accent text-accent'
                      : 'cursor-pointer bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {standalone
                  ? '服务端代理模式（仅 PC / NAS 网页端可用）'
                  : '公网 / DDNS 代理模式（如 https://nas.example.com:5006）'}
              </button>
              <button
                type="button"
                onClick={() => setTransportMode('direct')}
                className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium text-left cursor-pointer ${
                  transportMode === 'direct' || standalone
                    ? 'bg-accent-soft border-accent text-accent'
                    : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {standalone
                  ? '手机单机直连 NAS（内置原生 HTTP 免跨域，支持局域网 / DDNS）'
                  : '局域网浏览器直连（同 Wi-Fi 下直连 192.168.x.x）'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {syncProtocol === 'webdav'
                  ? 'NAS WebDAV 目录地址'
                  : 'NAS 同步服务地址'}
              </label>
              <input
                type="url"
                value={nasUrl}
                onChange={(e) => setNasUrl(e.target.value)}
                placeholder={
                  syncProtocol === 'webdav'
                    ? 'https://my-nas.synology.me:5006/smd-lab'
                    : 'https://my-nas.example.com:3800'
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            {syncProtocol === 'webdav' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    WebDAV 用户名
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="nas-user"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    远程同步文件名
                  </label>
                  <input
                    type="text"
                    value={remoteFilename}
                    onChange={(e) => setRemoteFilename(e.target.value)}
                    placeholder="smd-inventory-sync.json"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                </div>
              </>
            )}

            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {syncProtocol === 'webdav'
                  ? `WebDAV 密码${nasConfig.hasSecret ? '（已安全保存，留空保持不变）' : ''}`
                  : `同步访问令牌 Token${nasConfig.hasSecret ? '（已安全保存，留空保持不变）' : ''}`}
              </label>
              <input
                type="password"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder={nasConfig.hasSecret ? '••••••••（如需修改请输入新密码/Token）' : '输入密码或 Token'}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>
          </div>

          {/* 同步操作按钮 */}
          <div className="pt-2 border-t border-slate-200 dark:border-[#233044] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={Boolean(syncingDir)}
                onClick={() => void handleSync('merge')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${syncingDir === 'merge' ? 'animate-spin' : ''}`} />
                <span>{syncingDir === 'merge' ? '合并中...' : '双向合并同步'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(syncingDir)}
                onClick={() => void handleSync('push')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-100 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <UploadCloud className="w-4 h-4 text-accent" />
                <span>{syncingDir === 'push' ? '上传中...' : '上传覆盖 NAS'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(syncingDir)}
                onClick={() => void handleSync('pull')}
                className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-100 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <DownloadCloud className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>{syncingDir === 'pull' ? '拉取中...' : '从 NAS 拉取覆盖'}</span>
              </button>
            </div>

            {nasConfig.lastSyncStatus !== 'idle' && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  nasConfig.lastSyncStatus === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                {nasConfig.lastSyncStatus === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <span>{nasConfig.lastSyncMessage}</span>
                  {nasConfig.lastSyncAt && (
                    <span className="ml-2 text-slate-500 dark:text-slate-400 font-mono-tabular">
                      ({new Date(nasConfig.lastSyncAt).toLocaleString('zh-CN')})
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </form>

        {/* 右侧：本地 SQLite .db 备份恢复与 NAS 部署参考 */}
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-accent" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                SQLite 数据库文件 (.db)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              当前所有元件（{componentsCount} 条）、实物图片与流水均保存在本地 SQLite 数据库中，可直接导出为标准 <span className="font-mono-tabular text-slate-800 dark:text-slate-200">.db</span> 文件备份到 NAS 共享文件夹。
            </p>
            <div className="grid grid-cols-1 gap-2.5">
              <button
                type="button"
                disabled={exportingDb}
                onClick={() => void handleExportDbFile()}
                className="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#192434] disabled:opacity-60 cursor-pointer"
              >
                <Download className="w-4 h-4 text-accent" />
                <span>{exportingDb ? '正在导出...' : '下载 SQLite 数据库 (.db)'}</span>
              </button>

              <label className="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#192434] cursor-pointer">
                <Upload className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>{importingDb ? '正在导入恢复...' : '导入 .db 文件恢复'}</span>
                <input
                  type="file"
                  accept=".db,.sqlite,.sqlite3"
                  onChange={handleImportDbFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <details className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-5">
            <summary className="flex items-center gap-2 text-xs font-medium text-accent cursor-pointer select-none">
              <HardDrive className="w-3.5 h-3.5" />
              <span>查看 NAS 端 SQLite 同步服务 Docker 部署脚本</span>
            </summary>
            <div className="mt-3 space-y-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                1. docker-compose.yml：
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 dark:bg-[#0B1117] border border-slate-800 dark:border-[#233044] text-[11px] font-mono-tabular text-slate-200 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {NAS_DOCKER_COMPOSE}
              </pre>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                2. nas-sync-server.mjs：
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 dark:bg-[#0B1117] border border-slate-800 dark:border-[#233044] text-[11px] font-mono-tabular text-slate-200 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {NAS_SERVER_SCRIPT}
              </pre>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
