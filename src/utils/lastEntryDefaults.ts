export interface LastEntryDefaults {
  type: string;
  packageName: string;
  tolerance: string;
  brand: string;
  quantity: number;
  minStock: number;
  notes: string;
  lastBinCode?: string;
  updatedAt: number;
}

const STORAGE_KEY = 'smd_lab_last_entry_defaults_v1';

export function getLastEntryDefaults(): LastEntryDefaults | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastEntryDefaults>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      type: typeof parsed.type === 'string' ? parsed.type : '',
      packageName: typeof parsed.packageName === 'string' ? parsed.packageName : '',
      tolerance: typeof parsed.tolerance === 'string' ? parsed.tolerance : '',
      brand: typeof parsed.brand === 'string' ? parsed.brand : '',
      quantity:
        typeof parsed.quantity === 'number' && Number.isFinite(parsed.quantity) && parsed.quantity >= 0
          ? Math.round(parsed.quantity)
          : 50,
      minStock:
        typeof parsed.minStock === 'number' && Number.isFinite(parsed.minStock) && parsed.minStock >= 0
          ? Math.round(parsed.minStock)
          : 10,
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      lastBinCode: typeof parsed.lastBinCode === 'string' ? parsed.lastBinCode : undefined,
      updatedAt: Number(parsed.updatedAt || 0),
    };
  } catch {
    return null;
  }
}

export function saveLastEntryDefaults(input: {
  type: string;
  packageName: string;
  tolerance: string;
  brand: string;
  quantity: number;
  minStock?: number;
  notes: string;
  lastBinCode?: string;
}): void {
  const existing = getLastEntryDefaults();
  const payload: LastEntryDefaults = {
    type: input.type.trim(),
    packageName: input.packageName.trim(),
    tolerance: input.tolerance.trim(),
    brand: input.brand.trim(),
    quantity: Math.max(0, Math.round(Number(input.quantity) || 0)),
    minStock:
      input.minStock !== undefined
        ? Math.max(0, Math.round(Number(input.minStock) || 0))
        : existing?.minStock ?? 10,
    notes: input.notes.trim(),
    lastBinCode:
      input.lastBinCode !== undefined
        ? input.lastBinCode.trim()
        : existing?.lastBinCode,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function importLastEntryDefaultsIfNewer(incoming: LastEntryDefaults | null | undefined): boolean {
  if (!incoming || typeof incoming !== 'object') return false;
  const existing = getLastEntryDefaults();
  if (existing && (existing.updatedAt || 0) >= (incoming.updatedAt || 0)) {
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(incoming));
    return true;
  } catch {
    return false;
  }
}

export function clearLastEntryDefaults(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
