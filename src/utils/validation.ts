export const FIELD_LIMITS = {
  typeMax: 60,
  packageMax: 40,
  valueMax: 80,
  toleranceMax: 40,
  binCodeMax: 60,
  partNumberMax: 80,
  brandMax: 60,
  photoUrlMax: 500,
  notesMax: 500,
  reasonMax: 200,
  endpointUrlMax: 500,
  headersJsonMax: 1000,
  payloadTemplateMax: 1500,
  maxQty: 10000000,
} as const;

export function isValidHttpUrl(url: string): boolean {
  if (!url) return true;
  if (url.length > FIELD_LIMITS.photoUrlMax) return false;
  return /^https?:\/\/.+/i.test(url.trim());
}

export function clampNonNegativeInt(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(FIELD_LIMITS.maxQty, Math.round(n));
}

export function buildComponentSummary(
  type: string,
  pkg: string,
  value: string,
  tolerance: string
): string {
  const full = `${type} · ${pkg} · ${value} (${tolerance})`;
  return full.slice(0, 160);
}
