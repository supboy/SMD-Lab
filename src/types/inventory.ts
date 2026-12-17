export type NavTab = 'inventory' | 'bom' | 'transactions';

export type SettingsTab = 'general' | 'esp32' | 'nas' | 'dictionaries' | 'logs';

export type NasLiveStatus =
  | 'unconfigured'
  | 'checking'
  | 'online'
  | 'syncing'
  | 'offline'
  | 'error';

export type Esp32LiveStatus = 'unconfigured' | 'checking' | 'online' | 'offline';

export type StockAction = 'IN' | 'OUT' | 'ADJUST';

export type DispatchMode = 'direct' | 'proxy';

export type HttpMethod = 'POST' | 'PUT' | 'GET';

export type SyncProtocol = 'webdav' | 'api';

export type NasTransportMode = 'proxy' | 'direct';

export interface ComponentItem {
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

export interface UserDictionaries {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
  updatedAt: number;
}

export interface StockTransaction {
  id: string;
  componentId: string;
  componentSummary: string;
  binCode: string;
  action: StockAction;
  delta: number;
  beforeQty: number;
  afterQty: number;
  reason: string;
  createdAt: number;
}

export interface Esp32Config {
  endpointUrl: string;
  dispatchMode: DispatchMode;
  method: HttpMethod;
  customHeadersJson: string;
  defaultColorHex: string;
  durationSec: number;
  onPayloadTemplate: string;
  offPayloadTemplate: string;
  updatedAt?: number;
}

export interface DispatchLog {
  id: string;
  componentId: string;
  binCode: string;
  actionMode: 'on' | 'off' | 'test';
  dispatchMode: DispatchMode;
  colorHex: string;
  status: 'success' | 'error' | 'sent_opaque';
  httpStatus: number;
  latencyMs: number;
  message: string;
  createdAt: number;
}

export interface NasConfig {
  syncProtocol: SyncProtocol;
  transportMode: NasTransportMode;
  nasUrl: string;
  username: string;
  hasSecret: boolean;
  remoteFilename: string;
  lastSyncAt: number | null;
  lastSyncStatus: 'idle' | 'success' | 'error';
  lastSyncMessage: string;
  updatedAt: number;
}

export interface SyncedEsp32Settings {
  endpointUrl: string;
  method: HttpMethod;
  customHeadersJson: string;
  defaultColorHex: string;
  durationSec: number;
  onPayloadTemplate: string;
  offPayloadTemplate: string;
  updatedAt: number;
}

export interface AppPreferencesSnapshot {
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

export interface SyncedAppSettings {
  esp32?: SyncedEsp32Settings;
  preferences?: AppPreferencesSnapshot;
  updatedAt: number;
}

export interface SyncSnapshot {
  version: number;
  exportedAt: number;
  components: ComponentItem[];
  photos: { componentId: string; imageData: string; updatedAt: number }[];
  dictionaries: UserDictionaries;
  transactions: StockTransaction[];
  appSettings?: SyncedAppSettings;
}

export const BUILTIN_TYPES: string[] = [
  '贴片电容',
  '贴片电阻',
  '贴片二极管',
  '贴片电感',
  '贴片三极管',
  '贴片MOS管',
  '贴片IC',
  '贴片LED',
  '贴片晶振',
  '磁珠/保险丝',
];

export const BUILTIN_PACKAGES: string[] = [
  '0201',
  '0402',
  '0603',
  '0805',
  '1206',
  '1210',
  '0204',
  'SOD-123',
  'SOD-323',
  'SMA/SMB',
  'SOT-23',
  'SOT-223',
  'SOP-8',
  'TSSOP',
  'QFN',
  'LQFP',
];

export const BUILTIN_TOLERANCES: string[] = [
  '±0.1%',
  '±0.5%',
  '±1%',
  '±2%',
  '±5%',
  '±10%',
  '±20%',
  'C0G/NP0',
  'X7R',
  'X5R',
  'Y5V',
  '通用',
];

export const DEFAULT_ON_TEMPLATE = `{
  "bin": "{{binCode}}",
  "mode": "{{mode}}",
  "r": {{r}},
  "g": {{g}},
  "b": {{b}},
  "color": "{{colorHex}}",
  "duration": {{duration}},
  "component": "{{type}} {{package}} {{value}}"
}`;

export const DEFAULT_OFF_TEMPLATE = `{
  "bin": "{{binCode}}",
  "mode": "off",
  "r": 0,
  "g": 0,
  "b": 0,
  "duration": 0
}`;

export const ESP32_RGB_PRESETS = [
  { label: '实验室青', hex: '#14B8A6' },
  { label: '定位高亮绿', hex: '#22C55E' },
  { label: '警报琥珀', hex: '#F59E0B' },
  { label: '电容冰蓝', hex: '#38BDF8' },
  { label: '二极管红', hex: '#EF4444' },
  { label: '纯白照明', hex: '#FFFFFF' },
];
