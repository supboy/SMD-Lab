import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import sqlWasmBrowserUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import {
  DEFAULT_OFF_TEMPLATE,
  DEFAULT_ON_TEMPLATE,
  type AppPreferencesSnapshot,
  type ComponentItem,
  type DispatchLog,
  type Esp32Config,
  type NasConfig,
  type StockAction,
  type StockTransaction,
  type SyncSnapshot,
  type UserDictionaries,
} from '../types/inventory';

const IDB_NAME = 'smd_lab_client_sqlite';
const IDB_STORE = 'db_blobs';
const IDB_KEY = 'smd_inventory_v1';

let sqlModulePromise: Promise<SqlJsStatic> | null = null;
let dbPromise: Promise<Database> | null = null;
let persistQueue: Promise<void> = Promise.resolve();

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
  });
}

async function readIdbBlob(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null;
  const idb = await openIdb();
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const res = req.result;
        resolve(res instanceof Uint8Array ? res : null);
      };
      req.onerror = () => reject(req.error || new Error('读取本地 SQLite 失败'));
    });
  } finally {
    idb.close();
  }
}

async function writeIdbBlob(bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const idb = await openIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('写入本地 SQLite 失败'));
    });
  } finally {
    idb.close();
  }
}

async function persistDb(db: Database): Promise<void> {
  const bytes = db.export();
  persistQueue = persistQueue.then(() => writeIdbBlob(bytes));
  await persistQueue;
}

function ensureSchema(db: Database): void {
  db.run(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS components (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      package TEXT NOT NULL,
      value TEXT NOT NULL,
      tolerance TEXT NOT NULL,
      bin_code TEXT NOT NULL,
      part_number TEXT NOT NULL DEFAULT '',
      brand TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 0,
      has_photo INTEGER NOT NULL DEFAULT 0,
      photo_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_components_updated ON components(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_components_bin ON components(bin_code);

    CREATE TABLE IF NOT EXISTS component_photos (
      component_id TEXT PRIMARY KEY,
      image_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (component_id) REFERENCES components(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS dictionaries (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      custom_types_json TEXT NOT NULL,
      custom_packages_json TEXT NOT NULL,
      custom_tolerances_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      component_id TEXT NOT NULL,
      component_summary TEXT NOT NULL,
      bin_code TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('IN', 'OUT', 'ADJUST')),
      delta INTEGER NOT NULL,
      before_qty INTEGER NOT NULL,
      after_qty INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at DESC);

    CREATE TABLE IF NOT EXISTS esp32_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      endpoint_url TEXT NOT NULL,
      dispatch_mode TEXT NOT NULL,
      method TEXT NOT NULL,
      custom_headers_json TEXT NOT NULL,
      default_color_hex TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      on_payload_template TEXT NOT NULL,
      off_payload_template TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dispatch_logs (
      id TEXT PRIMARY KEY,
      component_id TEXT NOT NULL,
      bin_code TEXT NOT NULL,
      action_mode TEXT NOT NULL,
      dispatch_mode TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dispatch_logs_created ON dispatch_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS nas_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sync_protocol TEXT NOT NULL,
      transport_mode TEXT NOT NULL,
      nas_url TEXT NOT NULL,
      username TEXT NOT NULL,
      secret TEXT NOT NULL,
      remote_filename TEXT NOT NULL,
      last_sync_at INTEGER,
      last_sync_status TEXT NOT NULL,
      last_sync_message TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const now = Date.now();
  db.run(
    `INSERT OR IGNORE INTO dictionaries (id, custom_types_json, custom_packages_json, custom_tolerances_json, updated_at)
     VALUES (1, '[]', '[]', '[]', ?)`,
    [now]
  );

  db.run(
    `INSERT OR IGNORE INTO esp32_config (
      id, endpoint_url, dispatch_mode, method, custom_headers_json,
      default_color_hex, duration_sec, on_payload_template, off_payload_template, updated_at
    ) VALUES (1, '', 'direct', 'POST', '', '#14B8A6', 15, ?, ?, ?)`,
    [DEFAULT_ON_TEMPLATE, DEFAULT_OFF_TEMPLATE, now]
  );

  db.run(
    `INSERT OR IGNORE INTO nas_config (
      id, sync_protocol, transport_mode, nas_url, username, secret,
      remote_filename, last_sync_at, last_sync_status, last_sync_message, updated_at
    ) VALUES (1, 'webdav', 'direct', '', '', '', 'smd-inventory-sync.json', NULL, 'idle', '', ?)`,
    [now]
  );

  db.run(
    `INSERT OR IGNORE INTO app_preferences (id, payload_json, updated_at) VALUES (1, '{}', 0)`
  );
}

async function loadSqlJsWasmBinary(): Promise<ArrayBuffer | undefined> {
  const candidates = Array.from(
    new Set([sqlWasmBrowserUrl, '/sqljs/sql-wasm-browser.wasm', '/sqljs/sql-wasm.wasm'].filter(Boolean))
  );
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      // Verify WebAssembly magic bytes (\0asm) so an HTML SPA fallback never poisons instantiation
      if (head.length === 4 && head[0] === 0x00 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d) {
        return buf;
      }
    } catch {
      // try next candidate URL
    }
  }
  return undefined;
}

async function getSqlModule(): Promise<SqlJsStatic> {
  if (!sqlModulePromise) {
    sqlModulePromise = (async () => {
      const wasmBinary = await loadSqlJsWasmBinary();
      return initSqlJs({
        ...(wasmBinary ? { wasmBinary } : {}),
        locateFile: (file) =>
          file.includes('browser') ? sqlWasmBrowserUrl : `/sqljs/${file}`,
      });
    })().catch((err) => {
      sqlModulePromise = null;
      throw err;
    });
  }
  return sqlModulePromise;
}

async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const SQL = await getSqlModule();
      const savedBytes = await readIdbBlob();
      const db = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();
      ensureSchema(db);
      if (!savedBytes) {
        await persistDb(db);
      }
      return db;
    })().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

function queryRows(db: Database, sql: string, params: (string | number | null)[] = []): Record<string, unknown>[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows: Record<string, unknown>[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as Record<string, unknown>);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function queryOne(db: Database, sql: string, params: (string | number | null)[] = []): Record<string, unknown> | null {
  const rows = queryRows(db, sql, params);
  return rows[0] || null;
}

function mapComponent(row: Record<string, unknown>): ComponentItem {
  return {
    id: String(row.id),
    type: String(row.type),
    package: String(row.package),
    value: String(row.value),
    tolerance: String(row.tolerance),
    binCode: String(row.bin_code),
    partNumber: String(row.part_number || ''),
    brand: String(row.brand || ''),
    quantity: Number(row.quantity || 0),
    minStock: Number(row.min_stock || 0),
    hasPhoto: Number(row.has_photo) === 1,
    photoUrl: String(row.photo_url || ''),
    notes: String(row.notes || ''),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function listComponentsSync(db: Database): ComponentItem[] {
  return queryRows(db, 'SELECT * FROM components ORDER BY updated_at DESC LIMIT 1000').map(mapComponent);
}

function listTransactionsSync(db: Database): StockTransaction[] {
  return queryRows(db, 'SELECT * FROM transactions ORDER BY created_at DESC LIMIT 300').map((r) => ({
    id: String(r.id),
    componentId: String(r.component_id),
    componentSummary: String(r.component_summary),
    binCode: String(r.bin_code),
    action: r.action as StockAction,
    delta: Number(r.delta),
    beforeQty: Number(r.before_qty),
    afterQty: Number(r.after_qty),
    reason: String(r.reason || ''),
    createdAt: Number(r.created_at),
  }));
}

function getDictionariesSync(db: Database): UserDictionaries {
  const row = queryOne(db, 'SELECT * FROM dictionaries WHERE id = 1') || {};
  return {
    customTypes: JSON.parse(String(row.custom_types_json || '[]')) as string[],
    customPackages: JSON.parse(String(row.custom_packages_json || '[]')) as string[],
    customTolerances: JSON.parse(String(row.custom_tolerances_json || '[]')) as string[],
    updatedAt: Number(row.updated_at || 0),
  };
}

function getEsp32ConfigSync(db: Database): Esp32Config {
  const r = queryOne(db, 'SELECT * FROM esp32_config WHERE id = 1') || {};
  return {
    endpointUrl: String(r.endpoint_url || ''),
    dispatchMode: r.dispatch_mode === 'proxy' ? 'proxy' : 'direct',
    method: (r.method === 'PUT' || r.method === 'GET' ? r.method : 'POST') as Esp32Config['method'],
    customHeadersJson: String(r.custom_headers_json || ''),
    defaultColorHex: String(r.default_color_hex || '#14B8A6'),
    durationSec: Number(r.duration_sec ?? 15),
    onPayloadTemplate: String(r.on_payload_template || DEFAULT_ON_TEMPLATE),
    offPayloadTemplate: String(r.off_payload_template || DEFAULT_OFF_TEMPLATE),
    updatedAt: Number(r.updated_at || 0),
  };
}

function listDispatchLogsSync(db: Database): DispatchLog[] {
  return queryRows(db, 'SELECT * FROM dispatch_logs ORDER BY created_at DESC LIMIT 50').map((r) => ({
    id: String(r.id),
    componentId: String(r.component_id || ''),
    binCode: String(r.bin_code),
    actionMode: r.action_mode as DispatchLog['actionMode'],
    dispatchMode: (r.dispatch_mode === 'proxy' ? 'proxy' : 'direct') as DispatchLog['dispatchMode'],
    colorHex: String(r.color_hex),
    status: r.status as DispatchLog['status'],
    httpStatus: Number(r.http_status || 0),
    latencyMs: Number(r.latency_ms || 0),
    message: String(r.message || ''),
    createdAt: Number(r.created_at),
  }));
}

function getNasConfigSync(db: Database): { config: NasConfig; secret: string } {
  const r = queryOne(db, 'SELECT * FROM nas_config WHERE id = 1') || {};
  const secret = String(r.secret || '');
  return {
    config: {
      syncProtocol: r.sync_protocol === 'api' ? 'api' : 'webdav',
      transportMode: 'direct',
      nasUrl: String(r.nas_url || ''),
      username: String(r.username || ''),
      hasSecret: secret.length > 0,
      remoteFilename: String(r.remote_filename || 'smd-inventory-sync.json'),
      lastSyncAt: r.last_sync_at != null ? Number(r.last_sync_at) : null,
      lastSyncStatus: (r.last_sync_status === 'success' || r.last_sync_status === 'error'
        ? r.last_sync_status
        : 'idle') as NasConfig['lastSyncStatus'],
      lastSyncMessage: String(r.last_sync_message || ''),
      updatedAt: Number(r.updated_at || 0),
    },
    secret,
  };
}

function getAppPreferencesSync(db: Database): AppPreferencesSnapshot {
  const row = queryOne(db, 'SELECT payload_json, updated_at FROM app_preferences WHERE id = 1');
  try {
    const parsed: Partial<AppPreferencesSnapshot> = row?.payload_json
      ? (JSON.parse(String(row.payload_json)) as Partial<AppPreferencesSnapshot>)
      : {};
    return {
      ...parsed,
      updatedAt: Number(row?.updated_at ?? parsed?.updatedAt ?? 0),
    };
  } catch {
    return { updatedAt: 0 };
  }
}

export async function localGetAppPreferences(): Promise<AppPreferencesSnapshot> {
  const db = await getDb();
  return getAppPreferencesSync(db);
}

export async function localSaveAppPreferences(
  input: Partial<AppPreferencesSnapshot>
): Promise<AppPreferencesSnapshot> {
  const db = await getDb();
  const current = getAppPreferencesSync(db);
  const nextUpdatedAt =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) && input.updatedAt > 0
      ? Math.round(input.updatedAt)
      : Date.now();
  const merged: AppPreferencesSnapshot = {
    ...current,
    ...input,
    updatedAt: nextUpdatedAt,
  };
  db.run(
    `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at) VALUES (1, ?, ?)`,
    [JSON.stringify(merged), nextUpdatedAt]
  );
  await persistDb(db);
  return merged;
}

export async function localFetchAllData() {
  const db = await getDb();
  return {
    components: listComponentsSync(db),
    transactions: listTransactionsSync(db),
    dictionaries: getDictionariesSync(db),
    esp32Config: getEsp32ConfigSync(db),
    dispatchLogs: listDispatchLogsSync(db),
    nasConfig: getNasConfigSync(db).config,
    appPreferences: getAppPreferencesSync(db),
  };
}

export async function localFetchComponentPhoto(componentId: string): Promise<string | null> {
  const db = await getDb();
  const row = queryOne(db, 'SELECT image_data FROM component_photos WHERE component_id = ?', [componentId]);
  return row?.image_data ? String(row.image_data) : null;
}

export async function localCreateComponent(payload: Record<string, unknown>): Promise<ComponentItem> {
  const db = await getDb();
  const id = generateId();
  const now = Date.now();
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const qty = Math.max(0, Math.min(10000000, Math.round(Number(payload.quantity) || 0)));
  const minStock = Math.max(0, Math.min(10000000, Math.round(Number(payload.minStock) || 0)));
  const type = str(payload.type, 60);
  const pkg = str(payload.package, 40);
  const value = str(payload.value, 80);
  const tolerance = str(payload.tolerance, 40) || '通用';
  const binCode = str(payload.binCode, 60);
  const partNumber = str(payload.partNumber, 80);
  const brand = str(payload.brand, 60);
  const photoUrl = str(payload.photoUrl, 500);
  const notes = str(payload.notes, 500);
  const photoData = typeof payload.photoData === 'string' && payload.photoData ? payload.photoData : null;
  const hasPhoto = Boolean(photoData);

  if (!type || !pkg || !value || !binCode) {
    throw new Error('元件类型、封装、元件值和货位号均为必填项。');
  }

  db.run('BEGIN TRANSACTION');
  try {
    db.run(
      `INSERT INTO components (
        id, type, package, value, tolerance, bin_code, part_number, brand,
        quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        type,
        pkg,
        value,
        tolerance,
        binCode,
        partNumber,
        brand,
        qty,
        minStock,
        hasPhoto ? 1 : 0,
        photoUrl,
        notes,
        now,
        now,
      ]
    );

    if (photoData) {
      db.run(
        'INSERT INTO component_photos (component_id, image_data, updated_at) VALUES (?, ?, ?)',
        [id, photoData, now]
      );
    }

    if (qty > 0) {
      const txId = generateId();
      const summary = `${type} · ${pkg} · ${value} (${tolerance})`.slice(0, 160);
      db.run(
        `INSERT INTO transactions (
          id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
        ) VALUES (?, ?, ?, ?, 'IN', ?, 0, ?, '建档初始入库', ?)`,
        [txId, id, summary, binCode, qty, qty, now]
      );
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb(db);
  const created = queryOne(db, 'SELECT * FROM components WHERE id = ?', [id]);
  return mapComponent(created!);
}

export async function localUpdateComponent(
  id: string,
  payload: Record<string, unknown>
): Promise<ComponentItem> {
  const db = await getDb();
  const existing = queryOne(db, 'SELECT * FROM components WHERE id = ?', [id]);
  if (!existing) {
    throw new Error('元件不存在');
  }

  const now = Date.now();
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const qty = Math.max(0, Math.min(10000000, Math.round(Number(payload.quantity) || 0)));
  const minStock = Math.max(0, Math.min(10000000, Math.round(Number(payload.minStock) || 0)));
  const photoChanged = Boolean(payload.photoChanged);
  const photoData = typeof payload.photoData === 'string' && payload.photoData ? payload.photoData : null;
  const nextHasPhoto = photoChanged ? Boolean(photoData) : Number(existing.has_photo) === 1;

  db.run('BEGIN TRANSACTION');
  try {
    db.run(
      `UPDATE components SET
        type = ?, package = ?, value = ?, tolerance = ?, bin_code = ?,
        part_number = ?, brand = ?, quantity = ?, min_stock = ?,
        has_photo = ?, photo_url = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        str(payload.type, 60),
        str(payload.package, 40),
        str(payload.value, 80),
        str(payload.tolerance, 40) || '通用',
        str(payload.binCode, 60),
        str(payload.partNumber, 80),
        str(payload.brand, 60),
        qty,
        minStock,
        nextHasPhoto ? 1 : 0,
        str(payload.photoUrl, 500),
        str(payload.notes, 500),
        now,
        id,
      ]
    );

    if (photoChanged) {
      if (photoData) {
        db.run(
          `INSERT INTO component_photos (component_id, image_data, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(component_id) DO UPDATE SET image_data = excluded.image_data, updated_at = excluded.updated_at`,
          [id, photoData, now]
        );
      } else {
        db.run('DELETE FROM component_photos WHERE component_id = ?', [id]);
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb(db);
  const updated = queryOne(db, 'SELECT * FROM components WHERE id = ?', [id]);
  return mapComponent(updated!);
}

export async function localDeleteComponent(id: string): Promise<void> {
  const db = await getDb();
  db.run('DELETE FROM components WHERE id = ?', [id]);
  await persistDb(db);
}

export async function localBatchImportComponents(
  items: Record<string, unknown>[],
  reason: string
): Promise<number> {
  const db = await getDb();
  const now = Date.now();
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  db.run('BEGIN TRANSACTION');
  try {
    items.forEach((item, index) => {
      const id = generateId();
      const ts = now + index;
      const type = str(item.type, 60);
      const pkg = str(item.package, 40);
      const value = str(item.value, 80);
      const tolerance = str(item.tolerance, 40) || '通用';
      const binCode = str(item.binCode, 60);
      const qty = Math.max(0, Math.min(10000000, Math.round(Number(item.quantity) || 0)));
      const minStock = Math.max(0, Math.min(10000000, Math.round(Number(item.minStock) || 0)));

      db.run(
        `INSERT INTO components (
          id, type, package, value, tolerance, bin_code, part_number, brand,
          quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [
          id,
          type,
          pkg,
          value,
          tolerance,
          binCode,
          str(item.partNumber, 80),
          str(item.brand, 60),
          qty,
          minStock,
          str(item.photoUrl, 500),
          str(item.notes, 500),
          ts,
          ts,
        ]
      );

      if (qty > 0) {
        const txId = generateId();
        const summary = `${type} · ${pkg} · ${value} (${tolerance})`.slice(0, 160);
        db.run(
          `INSERT INTO transactions (
            id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
          ) VALUES (?, ?, ?, ?, 'IN', ?, 0, ?, ?, ?)`,
          [txId, id, summary, binCode, qty, qty, reason, ts]
        );
      }
    });
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb(db);
  return items.length;
}

export async function localAdjustStock(
  id: string,
  action: StockAction,
  newQty: number,
  reason: string
): Promise<{ component: ComponentItem; transaction: StockTransaction }> {
  const db = await getDb();
  const existingRow = queryOne(db, 'SELECT * FROM components WHERE id = ?', [id]);
  if (!existingRow) {
    throw new Error('元件不存在');
  }

  const existing = mapComponent(existingRow);
  const beforeQty = existing.quantity;
  const afterQty = Math.max(0, Math.min(10000000, Math.round(newQty)));
  const delta = afterQty - beforeQty;
  const now = Date.now();
  const txId = generateId();
  const summary = `${existing.type} · ${existing.package} · ${existing.value} (${existing.tolerance})`.slice(0, 160);

  db.run('BEGIN TRANSACTION');
  try {
    db.run('UPDATE components SET quantity = ?, updated_at = ? WHERE id = ?', [afterQty, now, id]);
    db.run(
      `INSERT INTO transactions (
        id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [txId, id, summary, existing.binCode, action, delta, beforeQty, afterQty, reason, now]
    );
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb(db);
  const updatedRow = queryOne(db, 'SELECT * FROM components WHERE id = ?', [id])!;
  const txRow = queryOne(db, 'SELECT * FROM transactions WHERE id = ?', [txId])!;
  return {
    component: mapComponent(updatedRow),
    transaction: {
      id: String(txRow.id),
      componentId: String(txRow.component_id),
      componentSummary: String(txRow.component_summary),
      binCode: String(txRow.bin_code),
      action: txRow.action as StockAction,
      delta: Number(txRow.delta),
      beforeQty: Number(txRow.before_qty),
      afterQty: Number(txRow.after_qty),
      reason: String(txRow.reason || ''),
      createdAt: Number(txRow.created_at),
    },
  };
}

export async function localSaveDictionaries(next: {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
}): Promise<UserDictionaries> {
  const db = await getDb();
  const now = Date.now();
  const cleanTypes = next.customTypes.slice(0, 50);
  const cleanPkgs = next.customPackages.slice(0, 80);
  const cleanTols = next.customTolerances.slice(0, 40);

  db.run(
    `UPDATE dictionaries SET
      custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ?
     WHERE id = 1`,
    [JSON.stringify(cleanTypes), JSON.stringify(cleanPkgs), JSON.stringify(cleanTols), now]
  );
  await persistDb(db);
  return {
    customTypes: cleanTypes,
    customPackages: cleanPkgs,
    customTolerances: cleanTols,
    updatedAt: now,
  };
}

export async function localSaveEsp32Config(
  next: Omit<Esp32Config, 'updatedAt'>
): Promise<Esp32Config> {
  const db = await getDb();
  const now = Date.now();
  db.run(
    `UPDATE esp32_config SET
      endpoint_url = ?, dispatch_mode = ?, method = ?, custom_headers_json = ?,
      default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
      off_payload_template = ?, updated_at = ?
     WHERE id = 1`,
    [
      next.endpointUrl,
      next.dispatchMode,
      next.method,
      next.customHeadersJson,
      next.defaultColorHex,
      next.durationSec,
      next.onPayloadTemplate,
      next.offPayloadTemplate,
      now,
    ]
  );
  await persistDb(db);
  return { ...next, updatedAt: now };
}

export async function localAddDispatchLog(
  entry: Omit<DispatchLog, 'id' | 'createdAt'>
): Promise<DispatchLog> {
  const db = await getDb();
  const id = generateId();
  const now = Date.now();
  db.run(
    `INSERT INTO dispatch_logs (
      id, component_id, bin_code, action_mode, dispatch_mode, color_hex,
      status, http_status, latency_ms, message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.componentId,
      entry.binCode,
      entry.actionMode,
      entry.dispatchMode,
      entry.colorHex,
      entry.status,
      entry.httpStatus,
      entry.latencyMs,
      entry.message,
      now,
    ]
  );
  await persistDb(db);
  return { id, ...entry, createdAt: now };
}

export async function localSaveNasConfig(input: {
  syncProtocol: 'webdav' | 'api';
  transportMode: 'proxy' | 'direct';
  nasUrl: string;
  username: string;
  secret?: string;
  clearSecret?: boolean;
  remoteFilename: string;
}): Promise<NasConfig> {
  const db = await getDb();
  const current = getNasConfigSync(db);
  const nextSecret = input.clearSecret
    ? ''
    : typeof input.secret === 'string' && input.secret.length > 0
      ? input.secret
      : current.secret;
  const now = Date.now();

  db.run(
    `UPDATE nas_config SET
      sync_protocol = ?, transport_mode = ?, nas_url = ?, username = ?,
      secret = ?, remote_filename = ?, updated_at = ?
     WHERE id = 1`,
    [
      input.syncProtocol,
      'direct',
      input.nasUrl,
      input.username,
      nextSecret,
      input.remoteFilename || 'smd-inventory-sync.json',
      now,
    ]
  );
  await persistDb(db);
  return getNasConfigSync(db).config;
}

export async function localGetNasSecret(): Promise<string> {
  const db = await getDb();
  return getNasConfigSync(db).secret;
}

export async function localRecordNasStatus(
  status: 'success' | 'error',
  message: string
): Promise<NasConfig> {
  const db = await getDb();
  const now = Date.now();
  db.run(
    `UPDATE nas_config SET
      last_sync_at = ?, last_sync_status = ?, last_sync_message = ?, updated_at = ?
     WHERE id = 1`,
    [now, status, message.slice(0, 300), now]
  );
  await persistDb(db);
  return getNasConfigSync(db).config;
}

export async function localGetSnapshot(): Promise<SyncSnapshot> {
  const db = await getDb();
  const photos = queryRows(db, 'SELECT component_id, image_data, updated_at FROM component_photos').map(
    (p) => ({
      componentId: String(p.component_id),
      imageData: String(p.image_data),
      updatedAt: Number(p.updated_at),
    })
  );
  const esp32 = getEsp32ConfigSync(db);
  const prefs = getAppPreferencesSync(db);
  return {
    version: 1,
    exportedAt: Date.now(),
    components: listComponentsSync(db),
    photos,
    dictionaries: getDictionariesSync(db),
    transactions: listTransactionsSync(db),
    appSettings: {
      esp32: {
        endpointUrl: esp32.endpointUrl,
        method: esp32.method,
        customHeadersJson: esp32.customHeadersJson,
        defaultColorHex: esp32.defaultColorHex,
        durationSec: esp32.durationSec,
        onPayloadTemplate: esp32.onPayloadTemplate,
        offPayloadTemplate: esp32.offPayloadTemplate,
        updatedAt: Number(esp32.updatedAt || 0),
      },
      preferences: prefs,
      updatedAt: Math.max(Number(esp32.updatedAt || 0), Number(prefs.updatedAt || 0)),
    },
  };
}

export async function localApplySnapshot(
  remote: SyncSnapshot,
  strategy: 'merge' | 'replace'
): Promise<void> {
  const db = await getDb();
  const now = Date.now();

  db.run('BEGIN TRANSACTION');
  try {
    if (strategy === 'replace') {
      db.run('DELETE FROM component_photos');
      db.run('DELETE FROM components');
      db.run('DELETE FROM transactions');

      for (const c of remote.components || []) {
        db.run(
          `INSERT INTO components (
            id, type, package, value, tolerance, bin_code, part_number, brand,
            quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.id,
            c.type,
            c.package,
            c.value,
            c.tolerance,
            c.binCode,
            c.partNumber || '',
            c.brand || '',
            c.quantity,
            c.minStock,
            c.hasPhoto ? 1 : 0,
            c.photoUrl || '',
            c.notes || '',
            c.createdAt || now,
            c.updatedAt || now,
          ]
        );
      }

      for (const p of remote.photos || []) {
        db.run(
          'INSERT OR REPLACE INTO component_photos (component_id, image_data, updated_at) VALUES (?, ?, ?)',
          [p.componentId, p.imageData, p.updatedAt || now]
        );
      }

      for (const t of remote.transactions || []) {
        db.run(
          `INSERT OR IGNORE INTO transactions (
            id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            t.id,
            t.componentId,
            t.componentSummary,
            t.binCode,
            t.action,
            t.delta,
            t.beforeQty,
            t.afterQty,
            t.reason || '',
            t.createdAt || now,
          ]
        );
      }

      if (remote.dictionaries) {
        db.run(
          `UPDATE dictionaries SET custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ? WHERE id = 1`,
          [
            JSON.stringify((remote.dictionaries.customTypes || []).slice(0, 50)),
            JSON.stringify((remote.dictionaries.customPackages || []).slice(0, 80)),
            JSON.stringify((remote.dictionaries.customTolerances || []).slice(0, 40)),
            remote.dictionaries.updatedAt || now,
          ]
        );
      }

      if (remote.appSettings?.esp32) {
        const re = remote.appSettings.esp32;
        db.run(
          `UPDATE esp32_config SET
            endpoint_url = ?, method = ?, custom_headers_json = ?,
            default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
            off_payload_template = ?, updated_at = ?
           WHERE id = 1`,
          [
            re.endpointUrl || '',
            re.method === 'PUT' || re.method === 'GET' ? re.method : 'POST',
            re.customHeadersJson || '',
            re.defaultColorHex || '#14B8A6',
            Math.max(0, Math.round(Number(re.durationSec) || 0)),
            re.onPayloadTemplate || DEFAULT_ON_TEMPLATE,
            re.offPayloadTemplate || DEFAULT_OFF_TEMPLATE,
            re.updatedAt || now,
          ]
        );
      }

      if (remote.appSettings?.preferences) {
        const rp = remote.appSettings.preferences;
        const ts = rp.updatedAt || now;
        db.run(
          `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at) VALUES (1, ?, ?)`,
          [JSON.stringify({ ...rp, updatedAt: ts }), ts]
        );
      }
    } else {
      for (const c of remote.components || []) {
        db.run(
          `INSERT INTO components (
            id, type, package, value, tolerance, bin_code, part_number, brand,
            quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            type = excluded.type,
            package = excluded.package,
            value = excluded.value,
            tolerance = excluded.tolerance,
            bin_code = excluded.bin_code,
            part_number = excluded.part_number,
            brand = excluded.brand,
            quantity = excluded.quantity,
            min_stock = excluded.min_stock,
            has_photo = excluded.has_photo,
            photo_url = excluded.photo_url,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE excluded.updated_at > components.updated_at`,
          [
            c.id,
            c.type,
            c.package,
            c.value,
            c.tolerance,
            c.binCode,
            c.partNumber || '',
            c.brand || '',
            c.quantity,
            c.minStock,
            c.hasPhoto ? 1 : 0,
            c.photoUrl || '',
            c.notes || '',
            c.createdAt || now,
            c.updatedAt || now,
          ]
        );
      }

      for (const p of remote.photos || []) {
        const exists = queryOne(db, 'SELECT 1 FROM components WHERE id = ?', [p.componentId]);
        if (exists) {
          db.run(
            `INSERT INTO component_photos (component_id, image_data, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(component_id) DO UPDATE SET
               image_data = excluded.image_data,
               updated_at = excluded.updated_at
             WHERE excluded.updated_at > component_photos.updated_at`,
            [p.componentId, p.imageData, p.updatedAt || now]
          );
        }
      }

      for (const t of remote.transactions || []) {
        db.run(
          `INSERT OR IGNORE INTO transactions (
            id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            t.id,
            t.componentId,
            t.componentSummary,
            t.binCode,
            t.action,
            t.delta,
            t.beforeQty,
            t.afterQty,
            t.reason || '',
            t.createdAt || now,
          ]
        );
      }

      if (remote.dictionaries) {
        const cur = getDictionariesSync(db);
        const mergedTypes = Array.from(
          new Set([...cur.customTypes, ...(remote.dictionaries.customTypes || [])])
        ).slice(0, 50);
        const mergedPkgs = Array.from(
          new Set([...cur.customPackages, ...(remote.dictionaries.customPackages || [])])
        ).slice(0, 80);
        const mergedTols = Array.from(
          new Set([...cur.customTolerances, ...(remote.dictionaries.customTolerances || [])])
        ).slice(0, 40);

        db.run(
          `UPDATE dictionaries SET custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ? WHERE id = 1`,
          [
            JSON.stringify(mergedTypes),
            JSON.stringify(mergedPkgs),
            JSON.stringify(mergedTols),
            Math.max(cur.updatedAt, remote.dictionaries.updatedAt || now),
          ]
        );
      }

      if (remote.appSettings?.esp32) {
        const curEsp = getEsp32ConfigSync(db);
        const re = remote.appSettings.esp32;
        if ((re.updatedAt || 0) > (curEsp.updatedAt || 0)) {
          db.run(
            `UPDATE esp32_config SET
              endpoint_url = ?, method = ?, custom_headers_json = ?,
              default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
              off_payload_template = ?, updated_at = ?
             WHERE id = 1`,
            [
              re.endpointUrl || '',
              re.method === 'PUT' || re.method === 'GET' ? re.method : 'POST',
              re.customHeadersJson || '',
              re.defaultColorHex || '#14B8A6',
              Math.max(0, Math.round(Number(re.durationSec) || 0)),
              re.onPayloadTemplate || DEFAULT_ON_TEMPLATE,
              re.offPayloadTemplate || DEFAULT_OFF_TEMPLATE,
              re.updatedAt || now,
            ]
          );
        }
      }

      if (remote.appSettings?.preferences) {
        const curPrefs = getAppPreferencesSync(db);
        const rp = remote.appSettings.preferences;
        if ((rp.updatedAt || 0) > (curPrefs.updatedAt || 0)) {
          const ts = rp.updatedAt || now;
          db.run(
            `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at) VALUES (1, ?, ?)`,
            [JSON.stringify({ ...rp, updatedAt: ts }), ts]
          );
        }
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  await persistDb(db);
}

export async function localExportSqliteBytes(): Promise<Uint8Array> {
  const db = await getDb();
  return db.export();
}

export async function localImportSqliteFile(file: File): Promise<number> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const header = new TextDecoder().decode(bytes.subarray(0, 16));
  if (!header.startsWith('SQLite format 3')) {
    throw new Error('无效的 SQLite 数据库文件（文件头校验失败）。');
  }

  const SQL = await getSqlModule();
  const testDb = new SQL.Database(bytes);
  try {
    const tables = queryRows(
      testDb,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='components'"
    );
    if (tables.length === 0) {
      throw new Error('导入的 SQLite 文件中不包含 components 库存表。');
    }
    ensureSchema(testDb);
    const count = listComponentsSync(testDb).length;
    const oldDb = await getDb();
    oldDb.close();
    dbPromise = Promise.resolve(testDb);
    await persistDb(testDb);
    return count;
  } catch (err) {
    testDb.close();
    throw err;
  }
}
