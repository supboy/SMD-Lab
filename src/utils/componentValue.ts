export type ValueDomain = 'capacitance' | 'resistance' | 'inductance' | 'other';

export interface ParsedComponentValue {
  domain: ValueDomain;
  /** Canonical base number: pF for capacitance, Ω for resistance, nH for inductance */
  baseValue: number;
  /** Standardized display string for the primary value (e.g. "0.1µF", "10kΩ") */
  standardized: string;
  /** Full standardized string including trailing spec like "/ 50V" */
  fullStandardized: string;
  /** Helpful equivalent representations (e.g. ["104", "100nF", "100000pF"]) */
  aliases: string[];
  /** Preserved trailing spec such as "/ 50V" or "1/4W" */
  suffix: string;
}

export interface SearchInterpretation {
  domain: Exclude<ValueDomain, 'other'>;
  baseValue: number;
  label: string;
  standardized: string;
}

export function detectValueDomain(componentType: string): ValueDomain {
  const t = (componentType || '').trim().toLowerCase();
  if (!t) return 'other';
  if (t.includes('电容') || t.includes('cap') || t.includes('mlcc')) {
    return 'capacitance';
  }
  if (t.includes('电阻') || t.includes('res') || t.includes('排阻') || t.includes('热敏') || t.includes('压敏')) {
    return 'resistance';
  }
  if (t.includes('电感') || t.includes('磁珠') || t.includes('inductor') || t.includes('choke')) {
    return 'inductance';
  }
  return 'other';
}

function toAsciiNormalized(raw: string): string {
  return raw
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/／/g, '/')
    .replace(/μ/g, 'µ')
    .replace(/Ω/g, 'Ω')
    .replace(/ｕ/gi, 'u')
    .replace(/\s+/g, ' ');
}

function cleanNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  if (num === 0) return '0';
  const rounded = Number(num.toPrecision(6));
  if (Math.abs(rounded) >= 1e9 || (Math.abs(rounded) > 0 && Math.abs(rounded) < 1e-6)) {
    return String(rounded);
  }
  return String(rounded);
}

function nearlyEqual(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return Math.abs(a - b) <= scale * 1e-6;
}

/** Split leading value from trailing specs like "/ 50V", "50V", "25V", "1/4W", "0.25W" */
function splitValueAndSuffix(normalized: string): { core: string; suffix: string } {
  const slashIdx = normalized.indexOf('/');
  if (slashIdx > 0) {
    const left = normalized.slice(0, slashIdx).trim();
    const right = normalized.slice(slashIdx + 1).trim();
    if (left && right) {
      return { core: left, suffix: `/ ${right}` };
    }
  }

  const trailingMatch = normalized.match(
    /^(.+?)\s+((?:\d+(?:\.\d+)?\s*[vVwWaA])|(?:\d+\/\d+\s*[wW]))$/
  );
  if (trailingMatch) {
    return {
      core: trailingMatch[1].trim(),
      suffix: `/ ${trailingMatch[2].replace(/\s+/g, '')}`,
    };
  }

  return { core: normalized, suffix: '' };
}

// ============================================================================
// Formatting helpers
// ============================================================================

export function formatCapacitanceFromPf(pf: number): string {
  if (!Number.isFinite(pf) || pf < 0) return '';
  if (pf === 0) return '0pF';
  if (pf < 1000 - 1e-9) {
    return `${cleanNumber(pf)}pF`;
  }
  // 1nF to < 100nF -> nF; >= 100nF (0.1µF) -> µF (matches 104 -> 0.1µF)
  if (pf < 100000 - 1e-6) {
    return `${cleanNumber(pf / 1000)}nF`;
  }
  if (pf < 1e12 - 1e-3) {
    return `${cleanNumber(pf / 1e6)}µF`;
  }
  return `${cleanNumber(pf / 1e12)}F`;
}

export function formatResistanceFromOhms(ohms: number): string {
  if (!Number.isFinite(ohms) || ohms < 0) return '';
  if (ohms === 0) return '0Ω';
  if (ohms < 0.1 - 1e-12) {
    return `${cleanNumber(ohms * 1000)}mΩ`;
  }
  if (ohms < 1000 - 1e-9) {
    return `${cleanNumber(ohms)}Ω`;
  }
  if (ohms < 1e6 - 1e-6) {
    return `${cleanNumber(ohms / 1000)}kΩ`;
  }
  return `${cleanNumber(ohms / 1e6)}MΩ`;
}

export function formatInductanceFromNh(nh: number): string {
  if (!Number.isFinite(nh) || nh < 0) return '';
  if (nh === 0) return '0nH';
  if (nh < 1000 - 1e-9) {
    return `${cleanNumber(nh)}nH`;
  }
  if (nh < 1e6 - 1e-6) {
    return `${cleanNumber(nh / 1000)}µH`;
  }
  return `${cleanNumber(nh / 1e6)}mH`;
}

function buildCapacitanceAliases(pf: number): string[] {
  const list: string[] = [];
  if (pf >= 100000 && pf < 1e9) {
    const nf = pf / 1000;
    if (Number.isInteger(Number(nf.toFixed(6))) || nf >= 10) {
      list.push(`${cleanNumber(nf)}nF`);
    }
  } else if (pf >= 1000 && pf < 100000) {
    list.push(`${cleanNumber(pf / 1e6)}µF`);
  }
  if (pf >= 10 && pf < 1e9) {
    const rounded = Math.round(pf);
    if (nearlyEqual(pf, rounded) && rounded >= 10) {
      const s = String(rounded);
      const firstTwo = Number(s.slice(0, 2));
      const zeros = s.length - 2;
      if (zeros >= 0 && zeros <= 9 && Number(firstTwo * 10 ** zeros) === rounded) {
        list.push(`${s.slice(0, 2)}${zeros}`);
      }
    }
  }
  if (pf >= 1000 && pf <= 1000000) {
    list.push(`${cleanNumber(pf)}pF`);
  }
  const canonical = formatCapacitanceFromPf(pf);
  return Array.from(new Set(list)).filter((a) => a !== canonical);
}

function buildResistanceAliases(ohms: number): string[] {
  const list: string[] = [];
  if (ohms >= 1000 && ohms < 1e6) {
    list.push(`${cleanNumber(ohms)}Ω`);
  } else if (ohms >= 0.001 && ohms < 1) {
    list.push(`${cleanNumber(ohms * 1000)}mΩ`);
  }
  if (ohms >= 10 && ohms <= 9.9e9) {
    const rounded = Math.round(ohms);
    if (nearlyEqual(ohms, rounded)) {
      const s = String(rounded);
      if (s.length >= 2) {
        const twoDigits = Number(s.slice(0, 2));
        const zeros3 = s.length - 2;
        if (zeros3 >= 0 && zeros3 <= 9 && twoDigits * 10 ** zeros3 === rounded) {
          list.push(`${s.slice(0, 2)}${zeros3}`);
        }
      }
      if (s.length >= 3) {
        const threeDigits = Number(s.slice(0, 3));
        const zeros4 = s.length - 3;
        if (zeros4 >= 1 && zeros4 <= 9 && threeDigits * 10 ** zeros4 === rounded) {
          list.push(`${s.slice(0, 3)}${zeros4}`);
        }
      }
    }
  }
  const canonical = formatResistanceFromOhms(ohms);
  return Array.from(new Set(list)).filter((a) => a !== canonical);
}

function buildInductanceAliases(nh: number): string[] {
  const list: string[] = [];
  const uh = nh / 1000;
  if (uh >= 10 && Number.isInteger(Math.round(uh)) && nearlyEqual(uh, Math.round(uh))) {
    const s = String(Math.round(uh));
    if (s.length >= 2) {
      const two = Number(s.slice(0, 2));
      const z = s.length - 2;
      if (z >= 0 && z <= 9 && two * 10 ** z === Math.round(uh)) {
        list.push(`${s.slice(0, 2)}${z}`);
      }
    }
  }
  const canonical = formatInductanceFromNh(nh);
  return Array.from(new Set(list)).filter((a) => a !== canonical);
}

// ============================================================================
// Domain-specific parsers
// ============================================================================

/** Parse a core string as capacitance in pF, or null if not recognized */
export function parseCapacitanceToPf(
  rawCore: string,
  allowBareCode: boolean
): number | null {
  const s = toAsciiNormalized(rawCore).replace(/\s+/g, '');
  if (!s) return null;

  // Embedded decimal shorthand: 4p7, 4n7, 2u2, 0u1, u1, n47
  const embedded = s.match(/^(\d*)([pnuµ])(\d+)$/i);
  if (embedded) {
    const intPart = embedded[1] || '0';
    const unit = embedded[2].toLowerCase();
    const fracPart = embedded[3];
    const num = Number(`${intPart}.${fracPart}`);
    if (!Number.isFinite(num)) return null;
    if (unit === 'p') return num;
    if (unit === 'n') return num * 1000;
    if (unit === 'u' || unit === 'µ') return num * 1e6;
  }

  // Explicit unit: pF, nF, uF, µF, mF, F, 法, 微法, 纳法, 皮法, or shorthand p/n/u
  const explicit = s.match(
    /^(\d+(?:\.\d+)?)(pf|nf|uf|µf|mf|f|p|n|u|µ|皮法|纳法|微法|法拉|法)$/i
  );
  if (explicit) {
    const num = Number(explicit[1]);
    const unit = explicit[2].toLowerCase();
    if (!Number.isFinite(num)) return null;
    if (unit === 'pf' || unit === 'p' || unit === '皮法') return num;
    if (unit === 'nf' || unit === 'n' || unit === '纳法') return num * 1000;
    if (unit === 'uf' || unit === 'µf' || unit === 'u' || unit === 'µ' || unit === '微法') {
      return num * 1e6;
    }
    if (unit === 'mf') return num * 1e9;
    if (unit === 'f' || unit === '法' || unit === '法拉') return num * 1e12;
  }

  if (!allowBareCode) return null;

  // 3-digit EIA capacitor code in pF: e.g., 104 -> 10 * 10^4 pF = 100,000 pF (0.1µF)
  if (/^\d{3}$/.test(s)) {
    const sig = Number(s.slice(0, 2));
    const exp = Number(s[2]);
    return sig * 10 ** exp;
  }

  // Bare number >= 1 without unit -> treat as pF (e.g. "22" -> 22pF)
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  return null;
}

/** Parse a core string as resistance in Ω, or null if not recognized */
export function parseResistanceToOhms(
  rawCore: string,
  allowBareCode: boolean
): number | null {
  const s = toAsciiNormalized(rawCore).replace(/\s+/g, '');
  if (!s) return null;

  // Zero ohm jumpers
  if (/^(?:0+|0+[rR]|0+(?:Ω|ohm|ohms|欧姆|欧))$/i.test(s)) {
    return 0;
  }

  // Embedded decimal shorthand: R47, 4R7, 4k7, 1M5, 10m5
  const embedded = s.match(/^(\d*)([rRkKmM])(\d+)$/);
  if (embedded) {
    const intPart = embedded[1] || '0';
    const unit = embedded[2];
    const fracPart = embedded[3];
    const num = Number(`${intPart}.${fracPart}`);
    if (!Number.isFinite(num)) return null;
    if (unit === 'r' || unit === 'R') return num;
    if (unit === 'k' || unit === 'K') return num * 1000;
    if (unit === 'M') return num * 1e6;
    if (unit === 'm') return num * 1e-3;
  }

  // Explicit resistance unit (case-sensitive for m vs M!)
  const explicit = s.match(
    /^(\d+(?:\.\d+)?)(mΩ|m欧姆|m欧|mohm|mohms|m|kΩ|KΩ|k欧姆|k欧|K欧姆|K欧|kohm|kohms|k|K|MΩ|M欧姆|M欧|Meg|MEG|meg|Mohm|Mohms|M|Ω|ohm|ohms|OHM|OHMS|欧姆|欧|r|R)$/
  );
  if (explicit) {
    const num = Number(explicit[1]);
    const unit = explicit[2];
    if (!Number.isFinite(num)) return null;
    if (unit === 'm' || unit.startsWith('mΩ') || unit.startsWith('m欧') || unit.toLowerCase() === 'mohm' || unit.toLowerCase() === 'mohms') {
      return num * 1e-3;
    }
    if (unit === 'k' || unit === 'K' || unit.toLowerCase().startsWith('k')) {
      return num * 1000;
    }
    if (unit === 'M' || unit.startsWith('M') || unit.toLowerCase() === 'meg') {
      return num * 1e6;
    }
    return num;
  }

  if (!allowBareCode) return null;

  // 3-digit EIA resistor code: e.g. 103 -> 10kΩ, 102 -> 1kΩ, 472 -> 4.7kΩ, 100 -> 10Ω
  if (/^\d{3}$/.test(s)) {
    const sig = Number(s.slice(0, 2));
    const exp = Number(s[2]);
    return sig * 10 ** exp;
  }

  // 4-digit EIA 1% resistor code when not ending in 000 (e.g. 1002 -> 10kΩ, 4701 -> 4.7kΩ, 4700 -> 470Ω)
  // Note: 1000 / 2000 / 5000 typed bare by hobbyists usually means 1000Ω / 2000Ω
  if (/^\d{4}$/.test(s) && !s.endsWith('000')) {
    const sig = Number(s.slice(0, 3));
    const exp = Number(s[3]);
    return sig * 10 ** exp;
  }

  // Bare number: direct Ohms (e.g. 10000 -> 10000Ω = 10kΩ, 1000 -> 1000Ω = 1kΩ, 4.7 -> 4.7Ω)
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  return null;
}

/** Parse a core string as inductance in nH, or null if not recognized */
export function parseInductanceToNh(
  rawCore: string,
  allowBareCode: boolean
): number | null {
  const s = toAsciiNormalized(rawCore).replace(/\s+/g, '');
  if (!s) return null;

  // Embedded decimal shorthand in µH: 4R7 -> 4.7µH, R47 -> 0.47µH = 470nH
  const embedded = s.match(/^(\d*)[rR](\d+)$/);
  if (embedded) {
    const intPart = embedded[1] || '0';
    const fracPart = embedded[2];
    const uh = Number(`${intPart}.${fracPart}`);
    return Number.isFinite(uh) ? uh * 1000 : null;
  }

  const explicit = s.match(/^(\d+(?:\.\d+)?)(nh|uh|µh|mh|h)$/i);
  if (explicit) {
    const num = Number(explicit[1]);
    const unit = explicit[2].toLowerCase();
    if (!Number.isFinite(num)) return null;
    if (unit === 'nh') return num;
    if (unit === 'uh' || unit === 'µh') return num * 1000;
    if (unit === 'mh') return num * 1e6;
    if (unit === 'h') return num * 1e9;
  }

  if (!allowBareCode) return null;

  // 3-digit EIA inductor code (in µH): 100 -> 10µH, 101 -> 100µH, 102 -> 1mH
  if (/^\d{3}$/.test(s)) {
    const sig = Number(s.slice(0, 2));
    const exp = Number(s[2]);
    return sig * 10 ** exp * 1000;
  }

  return null;
}

// ============================================================================
// Public Standardization API (for Entry & CSV Import)
// ============================================================================

export function parseAndStandardizeValue(
  rawValue: string,
  componentType: string
): ParsedComponentValue | null {
  const normalized = toAsciiNormalized(rawValue);
  if (!normalized) return null;

  const domain = detectValueDomain(componentType);
  if (domain === 'other') return null;

  const { core, suffix } = splitValueAndSuffix(normalized);

  if (domain === 'capacitance') {
    const pf = parseCapacitanceToPf(core, true);
    if (pf === null) return null;
    const standardized = formatCapacitanceFromPf(pf);
    return {
      domain,
      baseValue: pf,
      standardized,
      fullStandardized: suffix ? `${standardized} ${suffix}` : standardized,
      aliases: buildCapacitanceAliases(pf),
      suffix,
    };
  }

  if (domain === 'resistance') {
    const ohms = parseResistanceToOhms(core, true);
    if (ohms === null) return null;
    const standardized = formatResistanceFromOhms(ohms);
    return {
      domain,
      baseValue: ohms,
      standardized,
      fullStandardized: suffix ? `${standardized} ${suffix}` : standardized,
      aliases: buildResistanceAliases(ohms),
      suffix,
    };
  }

  if (domain === 'inductance') {
    const nh = parseInductanceToNh(core, true);
    if (nh === null) return null;
    const standardized = formatInductanceFromNh(nh);
    return {
      domain,
      baseValue: nh,
      standardized,
      fullStandardized: suffix ? `${standardized} ${suffix}` : standardized,
      aliases: buildInductanceAliases(nh),
      suffix,
    };
  }

  return null;
}

export function standardizeComponentValue(rawValue: string, componentType: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  const parsed = parseAndStandardizeValue(trimmed, componentType);
  return parsed ? parsed.fullStandardized : trimmed;
}

// ============================================================================
// Smart Unit-Conversion Search API
// ============================================================================

/**
 * Given a single search token (like "104", "0.1uf", "103", "10k", "1000欧"),
 * returns all valid physical interpretations across passive domains.
 */
export function getSearchInterpretations(rawQuery: string): SearchInterpretation[] {
  const normalized = toAsciiNormalized(rawQuery).replace(/\s+/g, '');
  if (!normalized) return [];

  const results: SearchInterpretation[] = [];

  // 1. Explicit unit interpretations (unambiguous domain)
  const capExplicit = parseCapacitanceToPf(normalized, false);
  if (capExplicit !== null) {
    const std = formatCapacitanceFromPf(capExplicit);
    results.push({
      domain: 'capacitance',
      baseValue: capExplicit,
      standardized: std,
      label: `电容 ${std}`,
    });
  }

  const resExplicit = parseResistanceToOhms(normalized, false);
  if (resExplicit !== null) {
    const std = formatResistanceFromOhms(resExplicit);
    results.push({
      domain: 'resistance',
      baseValue: resExplicit,
      standardized: std,
      label: `电阻 ${std}`,
    });
  }

  const indExplicit = parseInductanceToNh(normalized, false);
  if (indExplicit !== null) {
    const std = formatInductanceFromNh(indExplicit);
    results.push({
      domain: 'inductance',
      baseValue: indExplicit,
      standardized: std,
      label: `电感 ${std}`,
    });
  }

  // If an explicit unit already matched, return directly
  if (results.length > 0) {
    return results;
  }

  // 2. Bare numeric / SMD code interpretations (e.g. "104", "103", "1002", "1000")
  if (/^\d{3}$/.test(normalized)) {
    const capPf = parseCapacitanceToPf(normalized, true);
    if (capPf !== null) {
      const std = formatCapacitanceFromPf(capPf);
      results.push({
        domain: 'capacitance',
        baseValue: capPf,
        standardized: std,
        label: `电容 ${std}`,
      });
    }
    const resOhms = parseResistanceToOhms(normalized, true);
    if (resOhms !== null) {
      const std = formatResistanceFromOhms(resOhms);
      results.push({
        domain: 'resistance',
        baseValue: resOhms,
        standardized: std,
        label: `电阻 ${std}`,
      });
    }
    const indNh = parseInductanceToNh(normalized, true);
    if (indNh !== null) {
      const std = formatInductanceFromNh(indNh);
      results.push({
        domain: 'inductance',
        baseValue: indNh,
        standardized: std,
        label: `电感 ${std}`,
      });
    }
    return results;
  }

  if (/^\d{4}$/.test(normalized)) {
    // Support both 4-digit EIA resistor code (e.g. 1002 -> 10kΩ) and raw ohms (e.g. 1000 -> 1kΩ)
    const sig = Number(normalized.slice(0, 3));
    const exp = Number(normalized[3]);
    const eiaOhms = sig * 10 ** exp;
    const rawOhms = Number(normalized);

    const stdEia = formatResistanceFromOhms(eiaOhms);
    results.push({
      domain: 'resistance',
      baseValue: eiaOhms,
      standardized: stdEia,
      label: `电阻 ${stdEia}`,
    });

    if (rawOhms !== eiaOhms) {
      const stdRaw = formatResistanceFromOhms(rawOhms);
      results.push({
        domain: 'resistance',
        baseValue: rawOhms,
        standardized: stdRaw,
        label: `电阻 ${stdRaw}`,
      });
    }
    return results;
  }

  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    const num = Number(normalized);
    if (Number.isFinite(num) && num >= 0) {
      const stdRes = formatResistanceFromOhms(num);
      results.push({
        domain: 'resistance',
        baseValue: num,
        standardized: stdRes,
        label: `电阻 ${stdRes}`,
      });
      if (num > 0) {
        const stdCap = formatCapacitanceFromPf(num);
        results.push({
          domain: 'capacitance',
          baseValue: num,
          standardized: stdCap,
          label: `电容 ${stdCap}`,
        });
      }
    }
  }

  return results;
}

/** Merge space-separated number + unit tokens like ["0.1", "uf"] -> ["0.1uf"] */
function tokenizeSearchQuery(query: string): string[] {
  const rawTokens = toAsciiNormalized(query).split(' ').filter(Boolean);
  const merged: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const cur = rawTokens[i];
    const next = rawTokens[i + 1];
    if (
      next &&
      /^\d+(?:\.\d+)?$/.test(cur) &&
      /^(pf|nf|uf|µf|mf|f|nh|uh|µh|mh|h|mΩ|kΩ|MΩ|Ω|ohm|ohms|欧姆|欧|k|m|r)$/i.test(next)
    ) {
      merged.push(`${cur}${next}`);
      i++;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export interface ItemSearchMatchResult {
  matched: boolean;
  /** Non-null when matched via unit conversion rather than literal substring */
  convertedMatchLabel: string | null;
}

export function matchComponentWithConversion(
  item: {
    type: string;
    package: string;
    value: string;
    tolerance: string;
    binCode: string;
    partNumber: string;
    brand: string;
    notes: string;
  },
  query: string
): ItemSearchMatchResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { matched: true, convertedMatchLabel: null };
  }

  const lowerQ = trimmed.toLowerCase();
  const literalFields = [
    item.value,
    item.binCode,
    item.tolerance,
    item.package,
    item.type,
    item.partNumber,
    item.brand,
    item.notes,
  ];
  const directLiteral = literalFields.some((f) => f.toLowerCase().includes(lowerQ));

  const parsedItem = parseAndStandardizeValue(item.value, item.type);

  // Try whole-query unit conversion first (e.g. "0.1 uf", "104", "103", "1000欧")
  const wholeInterps = getSearchInterpretations(trimmed);
  if (parsedItem) {
    const matchedWhole = wholeInterps.find(
      (interp) =>
        interp.domain === parsedItem.domain && nearlyEqual(interp.baseValue, parsedItem.baseValue)
    );
    if (matchedWhole) {
      return {
        matched: true,
        convertedMatchLabel: directLiteral ? null : matchedWhole.standardized,
      };
    }
  }

  if (directLiteral) {
    return { matched: true, convertedMatchLabel: null };
  }

  // Multi-token AND search (e.g. "104 0603" or "0.1uf 电容" or "10k 0805")
  const tokens = tokenizeSearchQuery(trimmed);
  if (tokens.length === 0) {
    return { matched: false, convertedMatchLabel: null };
  }

  let convertedLabel: string | null = null;
  for (const token of tokens) {
    const tokenLower = token.toLowerCase();
    const tokenLiteralHit = literalFields.some((f) => f.toLowerCase().includes(tokenLower));
    if (tokenLiteralHit) continue;

    if (parsedItem) {
      const tokenInterps = getSearchInterpretations(token);
      const hit = tokenInterps.find(
        (interp) =>
          interp.domain === parsedItem.domain && nearlyEqual(interp.baseValue, parsedItem.baseValue)
      );
      if (hit) {
        convertedLabel = hit.standardized;
        continue;
      }
    }

    return { matched: false, convertedMatchLabel: null };
  }

  return { matched: true, convertedMatchLabel: convertedLabel };
}

export interface InventoryMatchCandidate {
  type: string;
  packageName: string;
  value: string;
  tolerance?: string;
}

export interface InventoryMatchItem {
  id: string;
  type: string;
  package: string;
  value: string;
  tolerance: string;
  binCode: string;
  quantity: number;
}

export interface InventoryMatchResult<T extends InventoryMatchItem = InventoryMatchItem> {
  item: T;
  matchKind: 'exact' | 'converted' | 'suffix-mismatch';
  conversionLabel: string | null;
  toleranceMismatch: boolean;
  candidateSuffix: string;
  itemSuffix: string;
  canAutoMerge: boolean;
}

function normalizeSpecToken(raw: string): string {
  return toAsciiNormalized(raw).replace(/\s+/g, '').toLowerCase();
}

function normalizeSuffix(raw: string): string {
  return toAsciiNormalized(raw).replace(/^\/+/, '').replace(/\s+/g, '').toLowerCase();
}

function isGenericTolerance(raw: string): boolean {
  const norm = normalizeSpecToken(raw);
  return !norm || norm === '通用' || norm === 'default' || norm === 'none';
}

/**
 * Find existing inventory entries matching (type, package, converted value).
 * - Converts capacitance / resistance / inductance codes & units (e.g. 104 == 0.1µF == 100nF, 103 == 10kΩ).
 * - Flags conflicting trailing specs (e.g. / 50V vs / 25V) as 'suffix-mismatch' (never auto-merged).
 * - Surfaces tolerance/dielectric differences so users can verify before merging.
 */
export function findMatchingInventoryItems<T extends InventoryMatchItem>(
  existingItems: T[],
  candidate: InventoryMatchCandidate
): InventoryMatchResult<T>[] {
  const cleanType = normalizeSpecToken(candidate.type);
  const cleanPkg = normalizeSpecToken(candidate.packageName);
  const cleanValRaw = candidate.value.trim();
  const cleanVal = normalizeSpecToken(cleanValRaw);
  if (!cleanType || !cleanPkg || !cleanVal) return [];

  const parsedCandidate = parseAndStandardizeValue(cleanValRaw, candidate.type);
  const candidateTol = candidate.tolerance?.trim() || '';
  const candidateTolNorm = normalizeSpecToken(candidateTol);
  const candidateHasSpecificTol = !isGenericTolerance(candidateTol);
  const candidateSuffixRaw = parsedCandidate?.suffix.replace(/^\/\s*/, '').trim() || '';
  const candidateSuffixNorm = normalizeSuffix(candidateSuffixRaw);

  const matches: Array<InventoryMatchResult<T> & { suffixScore: number }> = [];

  for (const item of existingItems) {
    if (normalizeSpecToken(item.type) !== cleanType) continue;
    if (normalizeSpecToken(item.package) !== cleanPkg) continue;

    const itemValRaw = item.value.trim();
    const itemValNorm = normalizeSpecToken(itemValRaw);
    const parsedItem = parseAndStandardizeValue(itemValRaw, item.type);
    const itemSuffixRaw = parsedItem?.suffix.replace(/^\/\s*/, '').trim() || '';
    const itemSuffixNorm = normalizeSuffix(itemSuffixRaw);

    let matchKind: InventoryMatchResult<T>['matchKind'] | null = null;
    let conversionLabel: string | null = null;
    let suffixScore = 0;

    if (
      parsedCandidate &&
      parsedItem &&
      parsedCandidate.domain === parsedItem.domain &&
      nearlyEqual(parsedCandidate.baseValue, parsedItem.baseValue)
    ) {
      if (candidateSuffixNorm && itemSuffixNorm && candidateSuffixNorm !== itemSuffixNorm) {
        matchKind = 'suffix-mismatch';
        suffixScore = 0;
      } else {
        suffixScore =
          candidateSuffixNorm && itemSuffixNorm && candidateSuffixNorm === itemSuffixNorm
            ? 2
            : !candidateSuffixNorm && !itemSuffixNorm
              ? 1
              : 0;
        if (itemValNorm === cleanVal) {
          matchKind = 'exact';
        } else {
          matchKind = 'converted';
          const candDisplay = parsedCandidate.standardized || cleanValRaw;
          const itemDisplay = parsedItem.standardized || itemValRaw;
          conversionLabel =
            normalizeSpecToken(candDisplay) === normalizeSpecToken(itemDisplay)
              ? `${cleanValRaw} → ${itemValRaw}`
              : `${cleanValRaw} = ${itemValRaw}`;
        }
      }
    } else if (itemValNorm === cleanVal) {
      matchKind = 'exact';
      suffixScore = 1;
    }

    if (!matchKind) continue;

    const itemTol = item.tolerance?.trim() || '';
    const itemTolNorm = normalizeSpecToken(itemTol);
    const toleranceMismatch =
      candidateHasSpecificTol &&
      !isGenericTolerance(itemTol) &&
      candidateTolNorm !== itemTolNorm;

    matches.push({
      item,
      matchKind,
      conversionLabel,
      toleranceMismatch,
      candidateSuffix: candidateSuffixRaw,
      itemSuffix: itemSuffixRaw,
      canAutoMerge: matchKind !== 'suffix-mismatch',
      suffixScore,
    });
  }

  matches.sort((a, b) => {
    if (a.canAutoMerge !== b.canAutoMerge) return a.canAutoMerge ? -1 : 1;
    if (a.toleranceMismatch !== b.toleranceMismatch) return a.toleranceMismatch ? 1 : -1;
    if (a.suffixScore !== b.suffixScore) return b.suffixScore - a.suffixScore;
    if (a.matchKind !== b.matchKind) {
      const rank = { exact: 0, converted: 1, 'suffix-mismatch': 2 };
      return rank[a.matchKind] - rank[b.matchKind];
    }
    return b.item.quantity - a.item.quantity;
  });

  return matches.map(({ suffixScore: _unused, ...rest }) => rest);
}

