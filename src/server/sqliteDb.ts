import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';

export const DB_PATH = process.env.SQLITE_DB_PATH
  ? path.resolve(process.env.SQLITE_DB_PATH)
  : path.join(path.resolve(process.cwd(), 'data'), 'smd_inventory.db');
export const DATA_DIR = path.dirname(DB_PATH);

export interface DbComponentRow {
  id: string;
  type: string;
  package: string;
  value: string;
  tolerance: string;
  binCode: string;
  partNumber: string;
  brand: string;
  quantity: number;
  minStock: number;
  hasPhoto: boolean;
  photoUrl: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface DbTransactionRow {
  id: string;
  componentId: string;
  componentSummary: string;
  binCode: string;
  action: 'IN' | 'OUT' | 'ADJUST';
  delta: number;
  beforeQty: number;
  afterQty: number;
  reason: string;
  createdAt: number;
}

export interface DbDictionaries {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
  updatedAt: number;
}

export interface DbEsp32Config {
  endpointUrl: string;
  dispatchMode: 'direct' | 'proxy';
  method: 'POST' | 'PUT' | 'GET';
  customHeadersJson: string;
  defaultColorHex: string;
  durationSec: number;
  onPayloadTemplate: string;
  offPayloadTemplate: string;
  updatedAt: number;
}

export interface DbDispatchLog {
  id: string;
  componentId: string;
  binCode: string;
  actionMode: 'on' | 'off' | 'test';
  dispatchMode: 'direct' | 'proxy';
  colorHex: string;
  status: 'success' | 'error' | 'sent_opaque';
  httpStatus: number;
  latencyMs: number;
  message: string;
  createdAt: number;
}

export interface DbNasConfig {
  syncProtocol: 'webdav' | 'api';
  transportMode: 'proxy' | 'direct';
  nasUrl: string;
  username: string;
  hasSecret: boolean;
  remoteFilename: string;
  lastSyncAt: number | null;
  lastSyncStatus: 'idle' | 'success' | 'error';
  lastSyncMessage: string;
  updatedAt: number;
}

export interface DbAppPreferences {
  themeMode?: 'dark' | 'light' | 'system';
  accentScheme?: 'teal' | 'blue' | 'emerald' | 'amber';
  nasAutoSyncEnabled?: boolean;
  lastEntryDefaults?: {
    type: string;
    packageName: string;
    tolerance: string;
    brand: string;
    quantity: number;
    minStock: number;
    notes: string;
    lastBinCode?: string;
    updatedAt: number;
  } | null;
  updatedAt: number;
}

export interface SyncSnapshot {
  version: number;
  exportedAt: number;
  components: DbComponentRow[];
  photos: { componentId: string; imageData: string; updatedAt: number }[];
  dictionaries: DbDictionaries;
  transactions: DbTransactionRow[];
  appSettings?: {
    esp32?: Omit<DbEsp32Config, 'dispatchMode'> & { updatedAt: number };
    preferences?: DbAppPreferences;
    updatedAt: number;
  };
}

const DEFAULT_ON_TEMPLATE = `{
  "bin": "{{binCode}}",
  "mode": "{{mode}}",
  "r": {{r}},
  "g": {{g}},
  "b": {{b}},
  "color": "{{colorHex}}",
  "duration": {{duration}},
  "component": "{{type}} {{package}} {{value}}"
}`;

const DEFAULT_OFF_TEMPLATE = `{
  "bin": "{{binCode}}",
  "mode": "off",
  "r": 0,
  "g": 0,
  "b": 0,
  "duration": 0
}`;

let dbInstance: DatabaseSync | null = null;

function ensureSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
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
  db.prepare(
    `INSERT OR IGNORE INTO dictionaries (id, custom_types_json, custom_packages_json, custom_tolerances_json, updated_at)
     VALUES (1, '[]', '[]', '[]', ?)`
  ).run(now);

  db.prepare(
    `INSERT OR IGNORE INTO esp32_config (
      id, endpoint_url, dispatch_mode, method, custom_headers_json,
      default_color_hex, duration_sec, on_payload_template, off_payload_template, updated_at
    ) VALUES (1, '', 'direct', 'POST', '', '#14B8A6', 15, ?, ?, ?)`
  ).run(DEFAULT_ON_TEMPLATE, DEFAULT_OFF_TEMPLATE, now);

  db.prepare(
    `INSERT OR IGNORE INTO nas_config (
      id, sync_protocol, transport_mode, nas_url, username, secret,
      remote_filename, last_sync_at, last_sync_status, last_sync_message, updated_at
    ) VALUES (1, 'webdav', 'proxy', '', '', '', 'smd-inventory-sync.json', NULL, 'idle', '', ?)`
  ).run(now);

  db.prepare(
    `INSERT OR IGNORE INTO app_preferences (id, payload_json, updated_at)
     VALUES (1, '{}', 0)`
  ).run();
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  dbInstance = new DatabaseSync(DB_PATH);
  ensureSchema(dbInstance);
  return dbInstance;
}

function mapComponent(row: Record<string, unknown>): DbComponentRow {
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

export function listComponents(): DbComponentRow[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM components ORDER BY updated_at DESC LIMIT 1000')
    .all() as Record<string, unknown>[];
  return rows.map(mapComponent);
}

export function getComponentPhoto(componentId: string): string | null {
  const db = getDb();
  const row = db
    .prepare('SELECT image_data FROM component_photos WHERE component_id = ?')
    .get(componentId) as { image_data?: string } | undefined;
  return row?.image_data ?? null;
}

export interface UpsertComponentInput {
  type: string;
  package: string;
  value: string;
  tolerance: string;
  binCode: string;
  partNumber: string;
  brand: string;
  quantity: number;
  minStock: number;
  photoUrl: string;
  notes: string;
  photoData: string | null;
  photoChanged: boolean;
}

export function createComponent(input: UpsertComponentInput): DbComponentRow {
  const db = getDb();
  const id = crypto.randomUUID().replace(/-/g, '');
  const now = Date.now();
  const hasPhoto = Boolean(input.photoData);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO components (
        id, type, package, value, tolerance, bin_code, part_number, brand,
        quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.type,
      input.package,
      input.value,
      input.tolerance,
      input.binCode,
      input.partNumber,
      input.brand,
      input.quantity,
      input.minStock,
      hasPhoto ? 1 : 0,
      input.photoUrl,
      input.notes,
      now,
      now
    );

    if (input.photoData) {
      db.prepare(
        `INSERT INTO component_photos (component_id, image_data, updated_at) VALUES (?, ?, ?)`
      ).run(id, input.photoData, now);
    }

    if (input.quantity > 0) {
      const txId = crypto.randomUUID().replace(/-/g, '');
      const summary = `${input.type} · ${input.package} · ${input.value} (${input.tolerance})`.slice(0, 160);
      db.prepare(
        `INSERT INTO transactions (
          id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
        ) VALUES (?, ?, ?, ?, 'IN', ?, 0, ?, '建档初始入库', ?)`
      ).run(txId, id, summary, input.binCode, input.quantity, input.quantity, now);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const created = db.prepare('SELECT * FROM components WHERE id = ?').get(id) as Record<string, unknown>;
  return mapComponent(created);
}

export function updateComponent(id: string, input: UpsertComponentInput): DbComponentRow | null {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM components WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const now = Date.now();
  const nextHasPhoto = input.photoChanged
    ? Boolean(input.photoData)
    : Number(existing.has_photo) === 1;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE components SET
        type = ?, package = ?, value = ?, tolerance = ?, bin_code = ?,
        part_number = ?, brand = ?, quantity = ?, min_stock = ?,
        has_photo = ?, photo_url = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.type,
      input.package,
      input.value,
      input.tolerance,
      input.binCode,
      input.partNumber,
      input.brand,
      input.quantity,
      input.minStock,
      nextHasPhoto ? 1 : 0,
      input.photoUrl,
      input.notes,
      now,
      id
    );

    if (input.photoChanged) {
      if (input.photoData) {
        db.prepare(
          `INSERT INTO component_photos (component_id, image_data, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(component_id) DO UPDATE SET image_data = excluded.image_data, updated_at = excluded.updated_at`
        ).run(id, input.photoData, now);
      } else {
        db.prepare('DELETE FROM component_photos WHERE component_id = ?').run(id);
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const updated = db.prepare('SELECT * FROM components WHERE id = ?').get(id) as Record<string, unknown>;
  return mapComponent(updated);
}

export function deleteComponent(id: string): boolean {
  const db = getDb();
  const result = db.prepare('DELETE FROM components WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function adjustComponentStock(
  id: string,
  action: 'IN' | 'OUT' | 'ADJUST',
  newQty: number,
  reason: string
): { component: DbComponentRow; transaction: DbTransactionRow } | null {
  const db = getDb();
  const existingRow = db.prepare('SELECT * FROM components WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existingRow) return null;

  const existing = mapComponent(existingRow);
  const beforeQty = existing.quantity;
  const afterQty = Math.max(0, Math.min(10000000, Math.round(newQty)));
  const delta = afterQty - beforeQty;
  const now = Date.now();
  const txId = crypto.randomUUID().replace(/-/g, '');
  const summary = `${existing.type} · ${existing.package} · ${existing.value} (${existing.tolerance})`.slice(0, 160);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE components SET quantity = ?, updated_at = ? WHERE id = ?').run(
      afterQty,
      now,
      id
    );
    db.prepare(
      `INSERT INTO transactions (
        id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(txId, id, summary, existing.binCode, action, delta, beforeQty, afterQty, reason, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const updatedRow = db.prepare('SELECT * FROM components WHERE id = ?').get(id) as Record<string, unknown>;
  const txRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId) as Record<string, unknown>;

  return {
    component: mapComponent(updatedRow),
    transaction: {
      id: String(txRow.id),
      componentId: String(txRow.component_id),
      componentSummary: String(txRow.component_summary),
      binCode: String(txRow.bin_code),
      action: txRow.action as 'IN' | 'OUT' | 'ADJUST',
      delta: Number(txRow.delta),
      beforeQty: Number(txRow.before_qty),
      afterQty: Number(txRow.after_qty),
      reason: String(txRow.reason || ''),
      createdAt: Number(txRow.created_at),
    },
  };
}

export function batchImportComponents(
  items: {
    type: string;
    package: string;
    value: string;
    tolerance: string;
    binCode: string;
    partNumber: string;
    brand: string;
    quantity: number;
    minStock: number;
    photoUrl: string;
    notes: string;
  }[],
  reasonLabel: string
): number {
  const db = getDb();
  const now = Date.now();

  db.exec('BEGIN IMMEDIATE');
  try {
    const insertComp = db.prepare(
      `INSERT INTO components (
        id, type, package, value, tolerance, bin_code, part_number, brand,
        quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    );
    const insertTx = db.prepare(
      `INSERT INTO transactions (
        id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
      ) VALUES (?, ?, ?, ?, 'IN', ?, 0, ?, ?, ?)`
    );

    items.forEach((item, index) => {
      const id = crypto.randomUUID().replace(/-/g, '');
      const ts = now + index;
      insertComp.run(
        id,
        item.type,
        item.package,
        item.value,
        item.tolerance,
        item.binCode,
        item.partNumber,
        item.brand,
        item.quantity,
        item.minStock,
        item.photoUrl,
        item.notes,
        ts,
        ts
      );
      if (item.quantity > 0) {
        const txId = crypto.randomUUID().replace(/-/g, '');
        const summary = `${item.type} · ${item.package} · ${item.value} (${item.tolerance})`.slice(0, 160);
        insertTx.run(txId, id, summary, item.binCode, item.quantity, item.quantity, reasonLabel, ts);
      }
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return items.length;
}

export function listTransactions(): DbTransactionRow[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM transactions ORDER BY created_at DESC LIMIT 300')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    componentId: String(r.component_id),
    componentSummary: String(r.component_summary),
    binCode: String(r.bin_code),
    action: r.action as 'IN' | 'OUT' | 'ADJUST',
    delta: Number(r.delta),
    beforeQty: Number(r.before_qty),
    afterQty: Number(r.after_qty),
    reason: String(r.reason || ''),
    createdAt: Number(r.created_at),
  }));
}

export function getDictionaries(): DbDictionaries {
  const db = getDb();
  const row = db.prepare('SELECT * FROM dictionaries WHERE id = 1').get() as Record<string, unknown>;
  return {
    customTypes: JSON.parse(String(row.custom_types_json || '[]')) as string[],
    customPackages: JSON.parse(String(row.custom_packages_json || '[]')) as string[],
    customTolerances: JSON.parse(String(row.custom_tolerances_json || '[]')) as string[],
    updatedAt: Number(row.updated_at),
  };
}

export function saveDictionaries(input: {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
}): DbDictionaries {
  const db = getDb();
  const now = Date.now();
  const cleanTypes = input.customTypes.slice(0, 50);
  const cleanPackages = input.customPackages.slice(0, 80);
  const cleanTolerances = input.customTolerances.slice(0, 40);

  db.prepare(
    `UPDATE dictionaries SET
      custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    JSON.stringify(cleanTypes),
    JSON.stringify(cleanPackages),
    JSON.stringify(cleanTolerances),
    now
  );

  return {
    customTypes: cleanTypes,
    customPackages: cleanPackages,
    customTolerances: cleanTolerances,
    updatedAt: now,
  };
}

export function getEsp32Config(): DbEsp32Config {
  const db = getDb();
  const r = db.prepare('SELECT * FROM esp32_config WHERE id = 1').get() as Record<string, unknown>;
  return {
    endpointUrl: String(r.endpoint_url || ''),
    dispatchMode: (r.dispatch_mode === 'proxy' ? 'proxy' : 'direct') as 'direct' | 'proxy',
    method: (r.method === 'PUT' || r.method === 'GET' ? r.method : 'POST') as 'POST' | 'PUT' | 'GET',
    customHeadersJson: String(r.custom_headers_json || ''),
    defaultColorHex: String(r.default_color_hex || '#14B8A6'),
    durationSec: Number(r.duration_sec ?? 15),
    onPayloadTemplate: String(r.on_payload_template || DEFAULT_ON_TEMPLATE),
    offPayloadTemplate: String(r.off_payload_template || DEFAULT_OFF_TEMPLATE),
    updatedAt: Number(r.updated_at),
  };
}

export function saveEsp32Config(input: Omit<DbEsp32Config, 'updatedAt'>): DbEsp32Config {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    `UPDATE esp32_config SET
      endpoint_url = ?, dispatch_mode = ?, method = ?, custom_headers_json = ?,
      default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
      off_payload_template = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    input.endpointUrl,
    input.dispatchMode,
    input.method,
    input.customHeadersJson,
    input.defaultColorHex,
    input.durationSec,
    input.onPayloadTemplate,
    input.offPayloadTemplate,
    now
  );
  return { ...input, updatedAt: now };
}

export function listDispatchLogs(): DbDispatchLog[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM dispatch_logs ORDER BY created_at DESC LIMIT 50')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    componentId: String(r.component_id || ''),
    binCode: String(r.bin_code),
    actionMode: r.action_mode as 'on' | 'off' | 'test',
    dispatchMode: r.dispatch_mode as 'direct' | 'proxy',
    colorHex: String(r.color_hex),
    status: r.status as 'success' | 'error' | 'sent_opaque',
    httpStatus: Number(r.http_status || 0),
    latencyMs: Number(r.latency_ms || 0),
    message: String(r.message || ''),
    createdAt: Number(r.created_at),
  }));
}

export function addDispatchLog(entry: Omit<DbDispatchLog, 'id' | 'createdAt'>): DbDispatchLog {
  const db = getDb();
  const id = crypto.randomUUID().replace(/-/g, '');
  const now = Date.now();
  db.prepare(
    `INSERT INTO dispatch_logs (
      id, component_id, bin_code, action_mode, dispatch_mode, color_hex,
      status, http_status, latency_ms, message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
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
    now
  );
  return { id, ...entry, createdAt: now };
}

export function getNasConfig(): { config: DbNasConfig; secret: string } {
  const db = getDb();
  const r = db.prepare('SELECT * FROM nas_config WHERE id = 1').get() as Record<string, unknown>;
  const secret = String(r.secret || '');
  return {
    config: {
      syncProtocol: r.sync_protocol === 'api' ? 'api' : 'webdav',
      transportMode: r.transport_mode === 'direct' ? 'direct' : 'proxy',
      nasUrl: String(r.nas_url || ''),
      username: String(r.username || ''),
      hasSecret: secret.length > 0,
      remoteFilename: String(r.remote_filename || 'smd-inventory-sync.json'),
      lastSyncAt: r.last_sync_at != null ? Number(r.last_sync_at) : null,
      lastSyncStatus: (r.last_sync_status === 'success' || r.last_sync_status === 'error'
        ? r.last_sync_status
        : 'idle') as 'idle' | 'success' | 'error',
      lastSyncMessage: String(r.last_sync_message || ''),
      updatedAt: Number(r.updated_at),
    },
    secret,
  };
}

export function saveNasConfig(input: {
  syncProtocol: 'webdav' | 'api';
  transportMode: 'proxy' | 'direct';
  nasUrl: string;
  username: string;
  secret?: string;
  clearSecret?: boolean;
  remoteFilename: string;
}): DbNasConfig {
  const db = getDb();
  const current = getNasConfig();
  const nextSecret = input.clearSecret
    ? ''
    : typeof input.secret === 'string' && input.secret.length > 0
      ? input.secret
      : current.secret;

  const now = Date.now();
  db.prepare(
    `UPDATE nas_config SET
      sync_protocol = ?, transport_mode = ?, nas_url = ?, username = ?,
      secret = ?, remote_filename = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    input.syncProtocol,
    input.transportMode,
    input.nasUrl,
    input.username,
    nextSecret,
    input.remoteFilename || 'smd-inventory-sync.json',
    now
  );

  return getNasConfig().config;
}

export function recordNasSyncStatus(status: 'success' | 'error', message: string): DbNasConfig {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    `UPDATE nas_config SET
      last_sync_at = ?, last_sync_status = ?, last_sync_message = ?, updated_at = ?
     WHERE id = 1`
  ).run(now, status, message.slice(0, 300), now);
  return getNasConfig().config;
}

export function getAppPreferences(): DbAppPreferences {
  const db = getDb();
  const row = db
    .prepare('SELECT payload_json, updated_at FROM app_preferences WHERE id = 1')
    .get() as { payload_json?: string; updated_at?: number } | undefined;
  try {
    const parsed: Partial<DbAppPreferences> = row?.payload_json
      ? (JSON.parse(String(row.payload_json)) as Partial<DbAppPreferences>)
      : {};
    return {
      ...parsed,
      updatedAt: Number(row?.updated_at ?? parsed?.updatedAt ?? 0),
    };
  } catch {
    return { updatedAt: 0 };
  }
}

export function saveAppPreferences(input: Partial<DbAppPreferences>): DbAppPreferences {
  const db = getDb();
  const current = getAppPreferences();
  const nextUpdatedAt =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) && input.updatedAt > 0
      ? Math.round(input.updatedAt)
      : Date.now();
  const merged: DbAppPreferences = {
    ...current,
    ...input,
    updatedAt: nextUpdatedAt,
  };
  db.prepare(
    `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at)
     VALUES (1, ?, ?)`
  ).run(JSON.stringify(merged), nextUpdatedAt);
  return merged;
}

export function exportFullSnapshot(): SyncSnapshot {
  const db = getDb();
  const components = listComponents();
  const photoRows = db
    .prepare('SELECT component_id, image_data, updated_at FROM component_photos')
    .all() as { component_id: string; image_data: string; updated_at: number }[];
  const esp32 = getEsp32Config();
  const prefs = getAppPreferences();

  return {
    version: 1,
    exportedAt: Date.now(),
    components,
    photos: photoRows.map((p) => ({
      componentId: p.component_id,
      imageData: p.image_data,
      updatedAt: Number(p.updated_at),
    })),
    dictionaries: getDictionaries(),
    transactions: listTransactions(),
    appSettings: {
      esp32: {
        endpointUrl: esp32.endpointUrl,
        method: esp32.method,
        customHeadersJson: esp32.customHeadersJson,
        defaultColorHex: esp32.defaultColorHex,
        durationSec: esp32.durationSec,
        onPayloadTemplate: esp32.onPayloadTemplate,
        offPayloadTemplate: esp32.offPayloadTemplate,
        updatedAt: esp32.updatedAt,
      },
      preferences: prefs,
      updatedAt: Math.max(esp32.updatedAt || 0, prefs.updatedAt || 0),
    },
  };
}

export function applySyncSnapshot(
  remote: SyncSnapshot,
  strategy: 'merge' | 'replace'
): { componentsCount: number; photosCount: number; transactionsCount: number } {
  const db = getDb();
  const now = Date.now();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (strategy === 'replace') {
      db.exec('DELETE FROM component_photos; DELETE FROM components; DELETE FROM transactions;');

      const insertComp = db.prepare(
        `INSERT INTO components (
          id, type, package, value, tolerance, bin_code, part_number, brand,
          quantity, min_stock, has_photo, photo_url, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const c of remote.components) {
        insertComp.run(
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
          c.updatedAt || now
        );
      }

      const insertPhoto = db.prepare(
        `INSERT OR REPLACE INTO component_photos (component_id, image_data, updated_at) VALUES (?, ?, ?)`
      );
      for (const p of remote.photos || []) {
        insertPhoto.run(p.componentId, p.imageData, p.updatedAt || now);
      }

      const insertTx = db.prepare(
        `INSERT OR IGNORE INTO transactions (
          id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const t of remote.transactions || []) {
        insertTx.run(
          t.id,
          t.componentId,
          t.componentSummary,
          t.binCode,
          t.action,
          t.delta,
          t.beforeQty,
          t.afterQty,
          t.reason || '',
          t.createdAt || now
        );
      }

      if (remote.dictionaries) {
        db.prepare(
          `UPDATE dictionaries SET custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ? WHERE id = 1`
        ).run(
          JSON.stringify((remote.dictionaries.customTypes || []).slice(0, 50)),
          JSON.stringify((remote.dictionaries.customPackages || []).slice(0, 80)),
          JSON.stringify((remote.dictionaries.customTolerances || []).slice(0, 40)),
          remote.dictionaries.updatedAt || now
        );
      }

      if (remote.appSettings?.esp32) {
        const re = remote.appSettings.esp32;
        db.prepare(
          `UPDATE esp32_config SET
            endpoint_url = ?, method = ?, custom_headers_json = ?,
            default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
            off_payload_template = ?, updated_at = ?
           WHERE id = 1`
        ).run(
          re.endpointUrl || '',
          re.method === 'PUT' || re.method === 'GET' ? re.method : 'POST',
          re.customHeadersJson || '',
          re.defaultColorHex || '#14B8A6',
          Math.max(0, Math.round(Number(re.durationSec) || 0)),
          re.onPayloadTemplate || DEFAULT_ON_TEMPLATE,
          re.offPayloadTemplate || DEFAULT_OFF_TEMPLATE,
          re.updatedAt || now
        );
      }

      if (remote.appSettings?.preferences) {
        const rp = remote.appSettings.preferences;
        const ts = rp.updatedAt || now;
        db.prepare(
          `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at) VALUES (1, ?, ?)`
        ).run(JSON.stringify({ ...rp, updatedAt: ts }), ts);
      }
    } else {
      // Timestamp-based Last-Write-Wins Merge
      const upsertComp = db.prepare(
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
        WHERE excluded.updated_at > components.updated_at`
      );

      for (const c of remote.components) {
        upsertComp.run(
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
          c.updatedAt || now
        );
      }

      const upsertPhoto = db.prepare(
        `INSERT INTO component_photos (component_id, image_data, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(component_id) DO UPDATE SET
           image_data = excluded.image_data,
           updated_at = excluded.updated_at
         WHERE excluded.updated_at > component_photos.updated_at`
      );
      const existsCompStmt = db.prepare('SELECT 1 FROM components WHERE id = ?');
      for (const p of remote.photos || []) {
        if (existsCompStmt.get(p.componentId)) {
          upsertPhoto.run(p.componentId, p.imageData, p.updatedAt || now);
        }
      }

      const insertTx = db.prepare(
        `INSERT OR IGNORE INTO transactions (
          id, component_id, component_summary, bin_code, action, delta, before_qty, after_qty, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const t of remote.transactions || []) {
        insertTx.run(
          t.id,
          t.componentId,
          t.componentSummary,
          t.binCode,
          t.action,
          t.delta,
          t.beforeQty,
          t.afterQty,
          t.reason || '',
          t.createdAt || now
        );
      }

      if (remote.dictionaries) {
        const currentDict = getDictionaries();
        const mergedTypes = Array.from(
          new Set([...currentDict.customTypes, ...(remote.dictionaries.customTypes || [])])
        ).slice(0, 50);
        const mergedPkgs = Array.from(
          new Set([...currentDict.customPackages, ...(remote.dictionaries.customPackages || [])])
        ).slice(0, 80);
        const mergedTols = Array.from(
          new Set([...currentDict.customTolerances, ...(remote.dictionaries.customTolerances || [])])
        ).slice(0, 40);

        db.prepare(
          `UPDATE dictionaries SET custom_types_json = ?, custom_packages_json = ?, custom_tolerances_json = ?, updated_at = ? WHERE id = 1`
        ).run(
          JSON.stringify(mergedTypes),
          JSON.stringify(mergedPkgs),
          JSON.stringify(mergedTols),
          Math.max(currentDict.updatedAt, remote.dictionaries.updatedAt || now)
        );
      }

      if (remote.appSettings?.esp32) {
        const curEsp = getEsp32Config();
        const re = remote.appSettings.esp32;
        if ((re.updatedAt || 0) > (curEsp.updatedAt || 0)) {
          db.prepare(
            `UPDATE esp32_config SET
              endpoint_url = ?, method = ?, custom_headers_json = ?,
              default_color_hex = ?, duration_sec = ?, on_payload_template = ?,
              off_payload_template = ?, updated_at = ?
             WHERE id = 1`
          ).run(
            re.endpointUrl || '',
            re.method === 'PUT' || re.method === 'GET' ? re.method : 'POST',
            re.customHeadersJson || '',
            re.defaultColorHex || '#14B8A6',
            Math.max(0, Math.round(Number(re.durationSec) || 0)),
            re.onPayloadTemplate || DEFAULT_ON_TEMPLATE,
            re.offPayloadTemplate || DEFAULT_OFF_TEMPLATE,
            re.updatedAt || now
          );
        }
      }

      if (remote.appSettings?.preferences) {
        const curPrefs = getAppPreferences();
        const rp = remote.appSettings.preferences;
        if ((rp.updatedAt || 0) > (curPrefs.updatedAt || 0)) {
          const ts = rp.updatedAt || now;
          db.prepare(
            `INSERT OR REPLACE INTO app_preferences (id, payload_json, updated_at) VALUES (1, ?, ?)`
          ).run(JSON.stringify({ ...rp, updatedAt: ts }), ts);
        }
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const finalSnapshot = exportFullSnapshot();
  return {
    componentsCount: finalSnapshot.components.length,
    photosCount: finalSnapshot.photos.length,
    transactionsCount: finalSnapshot.transactions.length,
  };
}

export function exportSqliteBinaryBuffer(): Buffer {
  const db = getDb();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  return fs.readFileSync(DB_PATH);
}

export function importSqliteBinaryBuffer(buffer: Buffer): void {
  const header = buffer.subarray(0, 16).toString('utf8');
  if (!header.startsWith('SQLite format 3')) {
    throw new Error('无效的 SQLite 数据库文件（文件头校验失败）。');
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const tempPath = path.resolve(DATA_DIR, `import_${Date.now()}.db`);
  if (!tempPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('无效的临时文件路径');
  }

  fs.writeFileSync(tempPath, buffer);
  let testDb: DatabaseSync | null = null;
  try {
    testDb = new DatabaseSync(tempPath);
    const tables = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='components'")
      .all();
    if (tables.length === 0) {
      throw new Error('导入的 SQLite 文件中不包含 components 库存表。');
    }
    ensureSchema(testDb);
    testDb.close();
    testDb = null;

    if (dbInstance) {
      dbInstance.close();
      dbInstance = null;
    }

    const walPath = `${DB_PATH}-wal`;
    const shmPath = `${DB_PATH}-shm`;
    if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
    if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);

    fs.renameSync(tempPath, DB_PATH);
    getDb();
  } catch (err) {
    if (testDb) {
      try {
        testDb.close();
      } catch {
        // ignore
      }
    }
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
    throw err;
  }
}
