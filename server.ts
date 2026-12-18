import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import net from 'net';
import dotenv from 'dotenv';
import {
  addDispatchLog,
  adjustComponentStock,
  applySyncSnapshot,
  batchImportComponents,
  createComponent,
  deleteComponent,
  exportFullSnapshot,
  exportSqliteBinaryBuffer,
  getAppPreferences,
  getComponentPhoto,
  getDb,
  getDictionaries,
  getEsp32Config,
  getNasConfig,
  importSqliteBinaryBuffer,
  listComponents,
  listDispatchLogs,
  listTransactions,
  recordNasSyncStatus,
  saveAppPreferences,
  saveDictionaries,
  saveEsp32Config,
  saveNasConfig,
  updateComponent,
  type DbAppPreferences,
  type SyncSnapshot,
  type UpsertComponentInput,
} from './src/server/sqliteDb.ts';

dotenv.config();

const PORT = 3000;

function resolveServerVersion(): string {
  const fromEnv = (process.env.APP_VERSION || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
    ) as { version?: string };
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

const SERVER_APP_VERSION = resolveServerVersion();

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const octets = lower.split('.').map(Number);
    if (octets.length !== 4) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    return false;
  }

  return false;
}

function validateExternalUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new Error('目标接口 URL 无效或超出长度限制。');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('目标 URL 格式不正确，请包含 http:// 或 https://。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议。');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error(
      '服务端代理无法访问局域网私有地址（如 192.168.x.x / localhost / .local）。若设备在家庭局域网内，请将通道切换为「局域网浏览器直连模式」；若需公网同步，请填写 DDNS 或内网穿透域名。'
    );
  }
  return parsed;
}

function sanitizeComponentInput(body: Record<string, unknown>): UpsertComponentInput {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v: unknown) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 ? Math.min(10000000, n) : 0;
  };

  const type = str(body.type, 60);
  const pkg = str(body.package, 40);
  const value = str(body.value, 80);
  const tolerance = str(body.tolerance, 40) || '通用';
  const binCode = str(body.binCode, 60);

  if (!type || !pkg || !value || !binCode) {
    throw new Error('元件类型、封装、元件值与货位号均为必填项。');
  }

  const photoUrl = str(body.photoUrl, 500);
  if (photoUrl && !/^https?:\/\/.+/i.test(photoUrl)) {
    throw new Error('外部图片链接需以 http:// 或 https:// 开头。');
  }

  let photoData: string | null = null;
  if (typeof body.photoData === 'string' && body.photoData.length > 0) {
    if (
      body.photoData.length > 120000 ||
      !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(body.photoData)
    ) {
      throw new Error('实物照片格式无效或体积超出限制。');
    }
    photoData = body.photoData;
  }

  return {
    type,
    package: pkg,
    value,
    tolerance,
    binCode,
    partNumber: str(body.partNumber, 80),
    brand: str(body.brand, 60),
    quantity: num(body.quantity),
    minStock: num(body.minStock),
    photoUrl,
    notes: str(body.notes, 500),
    photoData,
    photoChanged: Boolean(body.photoChanged),
  };
}

async function createServer() {
  // Initialize SQLite database on boot
  getDb();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  const SYNC_TOKEN = (process.env.SYNC_TOKEN || '').trim();
  const applySyncCors = (res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  };
  const isSyncAuthorized = (req: Request): boolean => {
    if (!SYNC_TOKEN) return true;
    return req.headers.authorization === `Bearer ${SYNC_TOKEN}`;
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'sqlite', version: SERVER_APP_VERSION });
  });

  // Mobile APK / LAN client direct NAS sync endpoints (port 3000 unified server)
  app.options('/health', (_req, res) => {
    applySyncCors(res);
    res.sendStatus(204);
  });

  app.get('/health', (req, res) => {
    applySyncCors(res);
    if (!isSyncAuthorized(req)) {
      res.status(401).json({ ok: false, error: 'Unauthorized: SYNC_TOKEN 不匹配' });
      return;
    }
    res.json({
      ok: true,
      service: 'smd-lab-web',
      storage: 'sqlite',
      version: SERVER_APP_VERSION,
    });
  });

  app.options('/sync', (_req, res) => {
    applySyncCors(res);
    res.sendStatus(204);
  });

  app.post('/sync', (req, res) => {
    applySyncCors(res);
    if (!isSyncAuthorized(req)) {
      res.status(401).json({ ok: false, error: 'Unauthorized: SYNC_TOKEN 不匹配' });
      return;
    }
    try {
      const { direction, snapshot } = (req.body || {}) as {
        direction?: 'merge' | 'push' | 'pull';
        snapshot?: SyncSnapshot;
      };
      const mode = direction === 'push' || direction === 'pull' ? direction : 'merge';

      if (mode === 'push') {
        if (!snapshot || !Array.isArray(snapshot.components)) {
          res.status(400).json({ ok: false, error: '同步快照格式无效。' });
          return;
        }
        applySyncSnapshot(snapshot, 'replace');
      } else if (mode === 'merge' && snapshot && Array.isArray(snapshot.components)) {
        applySyncSnapshot(snapshot, 'merge');
      }

      const latest = exportFullSnapshot();
      res.json({ ok: true, snapshot: latest });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'NAS 同步处理失败',
      });
    }
  });

  // --- Components CRUD ---
  app.get('/api/components', (_req, res) => {
    res.json({ items: listComponents() });
  });

  app.get('/api/components/:id/photo', (req, res) => {
    const imageData = getComponentPhoto(req.params.id);
    if (!imageData) {
      res.status(404).json({ ok: false, error: '未找到实物图片' });
      return;
    }
    res.json({ ok: true, imageData });
  });

  app.post('/api/components', (req, res) => {
    try {
      const input = sanitizeComponentInput(req.body as Record<string, unknown>);
      const created = createComponent(input);
      res.status(201).json({ ok: true, item: created });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '创建元件失败',
      });
    }
  });

  app.put('/api/components/:id', (req, res) => {
    try {
      const input = sanitizeComponentInput(req.body as Record<string, unknown>);
      const updated = updateComponent(req.params.id, input);
      if (!updated) {
        res.status(404).json({ ok: false, error: '元件不存在' });
        return;
      }
      res.json({ ok: true, item: updated });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '更新元件失败',
      });
    }
  });

  app.delete('/api/components/:id', (req, res) => {
    const deleted = deleteComponent(req.params.id);
    if (!deleted) {
      res.status(404).json({ ok: false, error: '元件不存在' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/components/batch', (req, res) => {
    try {
      const { items, reason } = req.body as {
        items?: Record<string, unknown>[];
        reason?: unknown;
      };
      if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
        res.status(400).json({ ok: false, error: '批量导入列表必须包含 1 到 500 条记录。' });
        return;
      }
      const sanitized = items.map((item) => sanitizeComponentInput(item));
      const count = batchImportComponents(
        sanitized,
        typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 200) : '批量导入'
      );
      res.json({ ok: true, count });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '批量导入失败',
      });
    }
  });

  app.post('/api/components/:id/stock', (req, res) => {
    try {
      const { action, newQty, reason } = req.body as {
        action?: unknown;
        newQty?: unknown;
        reason?: unknown;
      };
      if (action !== 'IN' && action !== 'OUT' && action !== 'ADJUST') {
        res.status(400).json({ ok: false, error: '无效的库存操作类型。' });
        return;
      }
      const parsedQty = Math.round(Number(newQty));
      if (!Number.isFinite(parsedQty) || parsedQty < 0 || parsedQty > 10000000) {
        res.status(400).json({ ok: false, error: '库存数量必须为非负整数。' });
        return;
      }
      const cleanReason =
        typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
      const result = adjustComponentStock(req.params.id, action, parsedQty, cleanReason);
      if (!result) {
        res.status(404).json({ ok: false, error: '元件不存在' });
        return;
      }
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '库存调整失败',
      });
    }
  });

  // --- Transactions & Dictionaries ---
  app.get('/api/transactions', (_req, res) => {
    res.json({ items: listTransactions() });
  });

  app.get('/api/dictionaries', (_req, res) => {
    res.json(getDictionaries());
  });

  app.put('/api/dictionaries', (req, res) => {
    const body = req.body as {
      customTypes?: unknown;
      customPackages?: unknown;
      customTolerances?: unknown;
    };
    const toStrArr = (v: unknown, maxLen: number) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim().slice(0, maxLen))
        : [];

    const saved = saveDictionaries({
      customTypes: toStrArr(body.customTypes, 60),
      customPackages: toStrArr(body.customPackages, 40),
      customTolerances: toStrArr(body.customTolerances, 40),
    });
    res.json({ ok: true, dictionaries: saved });
  });

  // --- ESP32 Config & Logs & Proxy Dispatch ---
  app.get('/api/esp32/config', (_req, res) => {
    res.json(getEsp32Config());
  });

  app.put('/api/esp32/config', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const endpointUrl =
      typeof body.endpointUrl === 'string' ? body.endpointUrl.trim().slice(0, 500) : '';
    if (endpointUrl && !/^https?:\/\/.+/i.test(endpointUrl)) {
      res.status(400).json({ ok: false, error: 'ESP32 地址必须以 http:// 或 https:// 开头。' });
      return;
    }

    const saved = saveEsp32Config({
      endpointUrl,
      dispatchMode: body.dispatchMode === 'proxy' ? 'proxy' : 'direct',
      method: body.method === 'PUT' || body.method === 'GET' ? body.method : 'POST',
      customHeadersJson:
        typeof body.customHeadersJson === 'string' ? body.customHeadersJson.slice(0, 1000) : '',
      defaultColorHex:
        typeof body.defaultColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.defaultColorHex)
          ? body.defaultColorHex
          : '#14B8A6',
      durationSec: Math.max(0, Math.min(3600, Math.round(Number(body.durationSec) || 0))),
      onPayloadTemplate:
        typeof body.onPayloadTemplate === 'string' && body.onPayloadTemplate.trim()
          ? body.onPayloadTemplate.slice(0, 1500)
          : getEsp32Config().onPayloadTemplate,
      offPayloadTemplate:
        typeof body.offPayloadTemplate === 'string' && body.offPayloadTemplate.trim()
          ? body.offPayloadTemplate.slice(0, 1500)
          : getEsp32Config().offPayloadTemplate,
    });
    res.json({ ok: true, config: saved });
  });

  app.get('/api/esp32/logs', (_req, res) => {
    res.json({ items: listDispatchLogs() });
  });

  app.post('/api/esp32/logs', (req, res) => {
    const b = req.body as Record<string, unknown>;
    const created = addDispatchLog({
      componentId: typeof b.componentId === 'string' ? b.componentId.slice(0, 128) : '',
      binCode: typeof b.binCode === 'string' && b.binCode.trim() ? b.binCode.slice(0, 60) : '-',
      actionMode: b.actionMode === 'off' || b.actionMode === 'test' ? b.actionMode : 'on',
      dispatchMode: b.dispatchMode === 'proxy' ? 'proxy' : 'direct',
      colorHex: typeof b.colorHex === 'string' ? b.colorHex.slice(0, 20) : '#14B8A6',
      status:
        b.status === 'success' || b.status === 'sent_opaque' ? b.status : 'error',
      httpStatus: Math.max(0, Math.min(999, Math.round(Number(b.httpStatus) || 0))),
      latencyMs: Math.max(0, Math.min(120000, Math.round(Number(b.latencyMs) || 0))),
      message: typeof b.message === 'string' ? b.message.slice(0, 400) : '',
    });
    res.json({ ok: true, item: created });
  });

  app.post('/api/dispatch-bin', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const { url, method, headers, body } = req.body as {
        url?: unknown;
        method?: unknown;
        headers?: unknown;
        body?: unknown;
      };

      if (typeof url !== 'string') {
        res.status(400).json({ ok: false, error: '目标接口 URL 无效。' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = validateExternalUrl(url);
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'URL 校验失败',
        });
        return;
      }

      const allowedMethod =
        method === 'POST' || method === 'PUT' || method === 'GET' ? method : 'POST';

      const sanitizedHeaders: Record<string, string> = {};
      if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
        for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
          const key = k.trim();
          if (!key || key.length > 80 || /[\r\n]/.test(key)) continue;
          const lowerKey = key.toLowerCase();
          if (lowerKey === 'host' || lowerKey === 'content-length' || lowerKey === 'connection') {
            continue;
          }
          if (typeof v === 'string' && v.length <= 500 && !/[\r\n]/.test(v)) {
            sanitizedHeaders[key] = v;
          }
        }
      }

      if (
        allowedMethod !== 'GET' &&
        !Object.keys(sanitizedHeaders).some((k) => k.toLowerCase() === 'content-type')
      ) {
        sanitizedHeaders['Content-Type'] = 'application/json';
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const fetchInit: RequestInit = {
          method: allowedMethod,
          headers: sanitizedHeaders,
          redirect: 'manual',
          signal: controller.signal,
        };
        if (allowedMethod !== 'GET' && typeof body === 'string') {
          fetchInit.body = body;
        }
        const upstream = await fetch(parsedUrl.toString(), fetchInit);
        clearTimeout(timeoutId);
        const latencyMs = Date.now() - startedAt;
        const preview = (await upstream.text()).slice(0, 300);
        res.json({
          ok: upstream.ok,
          httpStatus: upstream.status,
          latencyMs,
          responsePreview: preview || `HTTP ${upstream.status}`,
        });
      } catch (fetchErr) {
        clearTimeout(timeoutId);
        const latencyMs = Date.now() - startedAt;
        const msg =
          fetchErr instanceof Error && fetchErr.name === 'AbortError'
            ? '请求外部接口超时（8秒）'
            : fetchErr instanceof Error
              ? fetchErr.message
              : '外部接口连接失败';
        res.status(502).json({
          ok: false,
          httpStatus: 0,
          latencyMs,
          error: msg,
        });
      }
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : '服务端转发异常',
      });
    }
  });

  app.post('/api/esp32/ping', async (req, res) => {
    const { url } = req.body as { url?: unknown };
    if (typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ ok: false, online: false, error: '未配置 ESP32 地址' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = validateExternalUrl(url);
    } catch (err) {
      res.status(400).json({
        ok: false,
        online: false,
        error: err instanceof Error ? err.message : 'ESP32 地址校验失败',
      });
      return;
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    try {
      const probeUrl = `${parsedUrl.origin}/`;
      const upstream = await fetch(probeUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      res.json({
        ok: true,
        online: true,
        latencyMs: Date.now() - startedAt,
        message: `HTTP ${upstream.status}`,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      res.json({
        ok: false,
        online: false,
        latencyMs: Date.now() - startedAt,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'ESP32 连接超时'
            : err instanceof Error
              ? err.message
              : 'ESP32 无法连接',
      });
    }
  });

  // --- SQLite Binary Export / Import & Snapshot Sync ---
  app.get('/api/sqlite/export', (_req, res) => {
    try {
      const buf = exportSqliteBinaryBuffer();
      res.setHeader('Content-Type', 'application/x-sqlite3');
      res.setHeader('Content-Disposition', 'attachment; filename="smd_inventory.db"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : '导出 SQLite 数据库失败',
      });
    }
  });

  app.post('/api/sqlite/import', (req, res) => {
    try {
      const { base64Data } = req.body as { base64Data?: unknown };
      if (typeof base64Data !== 'string' || !base64Data) {
        res.status(400).json({ ok: false, error: '未收到 SQLite 数据库文件数据。' });
        return;
      }
      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.length > 12 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: '数据库文件大小不能超过 12MB。' });
        return;
      }
      importSqliteBinaryBuffer(buffer);
      res.json({ ok: true, itemsCount: listComponents().length });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '导入 SQLite 文件失败',
      });
    }
  });

  app.get('/api/sync/snapshot', (_req, res) => {
    res.json(exportFullSnapshot());
  });

  app.post('/api/sync/snapshot', (req, res) => {
    try {
      const { snapshot, strategy } = req.body as {
        snapshot?: SyncSnapshot;
        strategy?: 'merge' | 'replace';
      };
      if (!snapshot || !Array.isArray(snapshot.components)) {
        res.status(400).json({ ok: false, error: '同步快照格式无效。' });
        return;
      }
      const summary = applySyncSnapshot(snapshot, strategy === 'replace' ? 'replace' : 'merge');
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '应用同步快照失败',
      });
    }
  });

  // --- App Preferences Sync ---
  app.get('/api/preferences', (_req, res) => {
    res.json(getAppPreferences());
  });

  app.put('/api/preferences', (req, res) => {
    try {
      const body = (req.body || {}) as Partial<DbAppPreferences>;
      const saved = saveAppPreferences(body);
      res.json({ ok: true, preferences: saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '保存软件偏好配置失败',
      });
    }
  });

  // --- Personal NAS Server Config & Sync ---
  app.get('/api/nas/config', (_req, res) => {
    res.json(getNasConfig().config);
  });

  app.put('/api/nas/config', (req, res) => {
    const b = req.body as Record<string, unknown>;
    const nasUrl = typeof b.nasUrl === 'string' ? b.nasUrl.trim().slice(0, 500) : '';
    if (nasUrl && !/^https?:\/\/.+/i.test(nasUrl)) {
      res.status(400).json({ ok: false, error: 'NAS 地址需以 http:// 或 https:// 开头。' });
      return;
    }
    const remoteFilename =
      typeof b.remoteFilename === 'string'
        ? b.remoteFilename.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80)
        : 'smd-inventory-sync.json';

    const saved = saveNasConfig({
      syncProtocol: b.syncProtocol === 'api' ? 'api' : 'webdav',
      transportMode: b.transportMode === 'direct' ? 'direct' : 'proxy',
      nasUrl,
      username: typeof b.username === 'string' ? b.username.trim().slice(0, 120) : '',
      secret: typeof b.secret === 'string' ? b.secret.slice(0, 300) : undefined,
      clearSecret: Boolean(b.clearSecret),
      remoteFilename: remoteFilename || 'smd-inventory-sync.json',
    });
    res.json({ ok: true, config: saved });
  });

  app.post('/api/nas/status', (req, res) => {
    const { status, message } = req.body as { status?: unknown; message?: unknown };
    const saved = recordNasSyncStatus(
      status === 'success' ? 'success' : 'error',
      typeof message === 'string' ? message : ''
    );
    res.json({ ok: true, config: saved });
  });

  app.get('/api/nas/ping', async (_req, res) => {
    const { config, secret } = getNasConfig();
    if (!config.nasUrl) {
      res.json({ ok: false, online: false, unconfigured: true, message: '未配置 NAS 地址' });
      return;
    }
    let parsedBase: URL;
    try {
      parsedBase = validateExternalUrl(config.nasUrl);
    } catch (err) {
      res.json({
        ok: false,
        online: false,
        message: err instanceof Error ? err.message : 'NAS 地址无效',
      });
      return;
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    try {
      const cleanBase = parsedBase.toString().replace(/\/+$/, '');
      if (config.syncProtocol === 'webdav') {
        const headers: Record<string, string> = {};
        if (config.username || secret) {
          headers['Authorization'] = `Basic ${Buffer.from(`${config.username}:${secret}`).toString('base64')}`;
        }
        const fileName = encodeURIComponent(config.remoteFilename || 'smd-inventory-sync.json');
        const resp = await fetch(`${cleanBase}/${fileName}`, {
          method: 'HEAD',
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const online = resp.ok || resp.status === 404 || resp.status === 207 || resp.status === 405;
        res.json({
          ok: online,
          online,
          latencyMs: Date.now() - startedAt,
          message: online ? `WebDAV 在线 (HTTP ${resp.status})` : `WebDAV 返回 HTTP ${resp.status}`,
        });
        return;
      }

      const healthUrl = cleanBase.endsWith('/sync')
        ? cleanBase.slice(0, -5) + '/health'
        : `${cleanBase}/health`;
      const headers: Record<string, string> = {};
      if (secret) {
        headers['Authorization'] = `Bearer ${secret}`;
      }
      const resp = await fetch(healthUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (resp.ok && !ct.includes('application/json')) {
        res.json({
          ok: false,
          online: false,
          latencyMs: Date.now() - startedAt,
          message: '目标地址返回网页而非同步 API（请更新 NAS 镜像或检查端口/路径）',
        });
        return;
      }
      res.json({
        ok: resp.ok,
        online: resp.ok,
        latencyMs: Date.now() - startedAt,
        message: resp.ok ? `NAS API 在线 (${Date.now() - startedAt}ms)` : `NAS API HTTP ${resp.status}`,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      res.json({
        ok: false,
        online: false,
        latencyMs: Date.now() - startedAt,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'NAS 检测超时'
            : err instanceof Error
              ? err.message
              : 'NAS 离线',
      });
    }
  });

  app.post('/api/nas/sync', async (req, res) => {
    const { direction } = req.body as { direction?: 'push' | 'pull' | 'merge' };
    const mode = direction === 'push' || direction === 'pull' ? direction : 'merge';
    const { config, secret } = getNasConfig();

    if (!config.nasUrl) {
      res.status(400).json({ ok: false, error: '请先填写并保存个人 NAS 服务器地址。' });
      return;
    }

    let parsedBase: URL;
    try {
      parsedBase = validateExternalUrl(config.nasUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'NAS 地址校验失败';
      recordNasSyncStatus('error', msg);
      res.status(400).json({ ok: false, error: msg });
      return;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      if (config.syncProtocol === 'webdav') {
        const cleanBase = parsedBase.toString().replace(/\/+$/, '');
        const fileName = encodeURIComponent(config.remoteFilename || 'smd-inventory-sync.json');
        const targetFileUrl = `${cleanBase}/${fileName}`;
        const authHeaders: Record<string, string> = {};
        if (config.username || secret) {
          const basic = Buffer.from(`${config.username}:${secret}`).toString('base64');
          authHeaders['Authorization'] = `Basic ${basic}`;
        }

        let remoteSnapshot: SyncSnapshot | null = null;
        if (mode === 'pull' || mode === 'merge') {
          const getResp = await fetch(targetFileUrl, {
            method: 'GET',
            headers: authHeaders,
            redirect: 'manual',
            signal: controller.signal,
          });
          if (getResp.ok) {
            remoteSnapshot = (await getResp.json()) as SyncSnapshot;
          } else if (getResp.status !== 404 || mode === 'pull') {
            throw new Error(`NAS WebDAV 读取失败 (HTTP ${getResp.status})`);
          }
        }

        if (remoteSnapshot && Array.isArray(remoteSnapshot.components)) {
          applySyncSnapshot(remoteSnapshot, mode === 'pull' ? 'replace' : 'merge');
        }

        if (mode === 'push' || mode === 'merge') {
          const latestSnapshot = exportFullSnapshot();
          const putResp = await fetch(targetFileUrl, {
            method: 'PUT',
            headers: {
              ...authHeaders,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(latestSnapshot),
            redirect: 'manual',
            signal: controller.signal,
          });
          if (!putResp.ok) {
            throw new Error(`NAS WebDAV 写入失败 (HTTP ${putResp.status})`);
          }
        }

        clearTimeout(timeoutId);
        const finalCount = listComponents().length;
        const msg = `WebDAV ${mode === 'push' ? '上传' : mode === 'pull' ? '拉取' : '双向合并'}同步成功（当前共 ${finalCount} 条元件）`;
        const updatedConfig = recordNasSyncStatus('success', msg);
        res.json({ ok: true, message: msg, config: updatedConfig });
        return;
      }

      // Custom NAS Docker/REST API Sync Protocol
      const cleanBase = parsedBase.toString().replace(/\/+$/, '');
      const apiUrl = cleanBase.endsWith('/sync') ? cleanBase : `${cleanBase}/sync`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (secret) {
        headers['Authorization'] = `Bearer ${secret}`;
      }

      const localSnapshot = exportFullSnapshot();
      const resp = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ direction: mode, snapshot: localSnapshot }),
        redirect: 'manual',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      if (!resp.ok) {
        const text = (await resp.text()).slice(0, 200);
        throw new Error(`NAS 同步服务返回 HTTP ${resp.status}：${text || '请求失败'}`);
      }

      const remoteResult = (await resp.json()) as { snapshot?: SyncSnapshot };
      if ((mode === 'pull' || mode === 'merge') && remoteResult.snapshot) {
        applySyncSnapshot(remoteResult.snapshot, mode === 'pull' ? 'replace' : 'merge');
      }

      const finalCount = listComponents().length;
      const msg = `NAS 数据库 API 同步成功（当前共 ${finalCount} 条元件）`;
      const updatedConfig = recordNasSyncStatus('success', msg);
      res.json({ ok: true, message: msg, config: updatedConfig });
    } catch (err) {
      clearTimeout(timeoutId);
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? '连接个人 NAS 服务器超时（12秒）'
          : err instanceof Error
            ? err.message
            : 'NAS 同步失败';
      const updatedConfig = recordNasSyncStatus('error', msg);
      res.status(502).json({ ok: false, error: msg, config: updatedConfig });
    }
  });

  const modelsDir = path.resolve(process.cwd(), 'node_modules/@gutenye/ocr-models/assets');
  const ortDir = path.resolve(process.cwd(), 'node_modules/onnxruntime-web/dist');
  const sqljsDir = path.resolve(process.cwd(), 'node_modules/sql.js/dist');
  app.use('/ocr-models', express.static(modelsDir, { maxAge: '30d' }));
  app.use('/ort', express.static(ortDir, { maxAge: '30d' }));
  app.use('/sqljs', express.static(sqljsDir, { maxAge: '30d' }));

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(`
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export function updateStyle(id, content) {
  let style = document.querySelector('style[data-vite-dev-id="' + id + '"]');
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = document.querySelector('style[data-vite-dev-id="' + id + '"]');
  if (style) style.remove();
}
`);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SMD Lab Inventory SQLite server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
