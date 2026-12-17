import type { ComponentItem } from '../types/inventory';
import type { OcrTextLine } from '../types/ocr';
import {
  detectValueDomain,
  parseAndStandardizeValue,
  parseCapacitanceToPf,
  parseInductanceToNh,
  parseResistanceToOhms,
  standardizeComponentValue,
} from './componentValue';

export interface OcrParsedSuggestion {
  /** Normalized OCR text lines */
  normalizedLines: string[];
  /** Extracted candidate tokens user can tap to override value */
  candidateTokens: string[];
  type: string;
  packageName: string;
  /** Raw matched value before suffix/standardization (e.g. "104" or "0.1uF") */
  rawValueToken: string;
  /** Final standardized value including voltage/power suffix if present */
  value: string;
  tolerance: string;
  brand: string;
  partNumber: string;
  quantityHint: number | null;
  voltageOrPowerSuffix: string;
  notes: string;
  /** Explanation of how fields were inferred */
  inferenceSummary: string;
}

const KNOWN_SMD_PACKAGES = [
  '01005',
  '0201',
  '0402',
  '0603',
  '0805',
  '1206',
  '1210',
  '1812',
  '2010',
  '2512',
  '0204',
  'SOD-123',
  'SOD-323',
  'SOD-523',
  'SMA',
  'SMB',
  'SMC',
  'SOT-23',
  'SOT-23-3',
  'SOT-23-5',
  'SOT-23-6',
  'SOT-89',
  'SOT-223',
  'SOP-8',
  'SOP-16',
  'SOIC-8',
  'SOIC-16',
  'SSOP-16',
  'TSSOP-16',
  'TSSOP-20',
  'MSOP-8',
  'QFN-16',
  'QFN-24',
  'QFN-32',
  'LQFP-32',
  'LQFP-48',
  'LQFP-64',
  'TO-252',
  'TO-263',
];

const KNOWN_BRANDS: { pattern: RegExp; canonical: string }[] = [
  { pattern: /\bYAGEO\b|国巨/i, canonical: 'YAGEO' },
  { pattern: /\bSAMSUNG\b|三星/i, canonical: 'Samsung' },
  { pattern: /\bMURATA\b|村田/i, canonical: 'Murata' },
  { pattern: /\bTDK\b/i, canonical: 'TDK' },
  { pattern: /\bVISHAY\b|威世/i, canonical: 'Vishay' },
  { pattern: /\bAVX\b/i, canonical: 'AVX' },
  { pattern: /\bKEMET\b|基美/i, canonical: 'KEMET' },
  { pattern: /\bUNI-?ROYAL\b|厚声/i, canonical: 'UNI-ROYAL' },
  { pattern: /\bFENGHUA\b|风华高科|风华/i, canonical: '风华高科' },
  { pattern: /\bSUNLORD\b|顺络/i, canonical: '顺络 Sunlord' },
  { pattern: /\bDIODES\b/i, canonical: 'Diodes' },
  { pattern: /\bONSEMI\b|\bON\s*SEMI\b|安森美/i, canonical: 'onsemi' },
  { pattern: /\bTI\b|TEXAS\s*INSTRUMENTS/i, canonical: 'TI' },
  { pattern: /\bSTMICRO\b|\bST\b/i, canonical: 'STMicro' },
  { pattern: /\bLCSC\b|立创/i, canonical: '立创商城' },
  { pattern: /\bPANASONIC\b|松下/i, canonical: 'Panasonic' },
  { pattern: /\bROHM\b|罗姆/i, canonical: 'ROHM' },
];

/**
 * Clean OCR quirks common in printed labels and handwritten markers on SMD carrier tape.
 */
export function normalizeOcrLine(raw: string): string {
  let s = raw
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[，、]/g, ' ')
    .replace(/％/g, '%')
    .replace(/μ/g, 'µ')
    .replace(/Ω/g, 'Ω')
    .replace(/士\s*(\d+(?:\.\d+)?\s*%)/g, '±$1')
    .replace(/\+\/-\s*(\d+(?:\.\d+)?\s*%)/g, '±$1')
    .replace(/\s+/g, ' ');

  // Fix common unit OCR mistakes: kQ -> kΩ, 100Q -> 100Ω, u f -> uF, n f -> nF
  s = s.replace(/(\d(?:\.\d+)?)\s*([kKmM])\s*[qQ]\b/g, '$1$2Ω');
  s = s.replace(/(\d(?:\.\d+)?)\s*[qQ]\b/g, '$1Ω');
  s = s.replace(/(\d(?:\.\d+)?)\s*[uUvµ]\s*[fF]\b/g, '$1µF');
  s = s.replace(/(\d(?:\.\d+)?)\s*[nN]\s*[fF]\b/g, '$1nF');
  s = s.replace(/(\d(?:\.\d+)?)\s*[pP]\s*[fF]\b/g, '$1pF');
  s = s.replace(/(\d(?:\.\d+)?)\s*[uUµ]\s*[hH]\b/g, '$1µH');
  s = s.replace(/(\d(?:\.\d+)?)\s*[nN]\s*[hH]\b/g, '$1nH');
  s = s.replace(/(\d(?:\.\d+)?)\s*[mM]\s*[hH]\b/g, '$1mH');

  // Fix O/o or I/l inside numeric component tokens (e.g. O.1uF -> 0.1uF, 1O4 -> 104, 10k -> 1Ok)
  s = s.replace(/\b[Oo](\.\d+\s*(?:[pnuµm]?[fFhH]|[kKmM]?Ω|欧))/g, '0$1');
  s = s.replace(/\b(\d)[Oo](\d)\b/g, '$10$2');
  s = s.replace(/\b(\d{2})[Oo]\b/g, '$10');
  s = s.replace(/\b[Il](\d{2})\b/g, '1$1');
  s = s.replace(/(\d)\.[Il]\s*([pnuµm]?[fFhH])/g, '$1.1$2');

  return s.trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractPackage(
  fullText: string,
  allPackages: string[]
): string {
  // Check longer package names first (e.g. SOT-23-5 before SOT-23, 01005 before 0100)
  const candidates = Array.from(new Set([...allPackages, ...KNOWN_SMD_PACKAGES])).sort(
    (a, b) => b.length - a.length
  );

  for (const pkg of candidates) {
    const clean = pkg.trim();
    if (!clean) continue;
    // Allow optional hyphen differences like SOT23 -> SOT-23, SOD123 -> SOD-123
    const flexPattern = escapeRegExp(clean).replace(/-/g, '[-\\s]?');
    const re = new RegExp(`(?:^|[^A-Za-z0-9])${flexPattern}(?:$|[^A-Za-z0-9])`, 'i');
    if (re.test(fullText)) {
      return allPackages.find((p) => p.toLowerCase() === clean.toLowerCase()) || clean;
    }
  }

  // Also detect embedded in part numbers like RC0603FR, CL10B (0603 Samsung), GRM188 (0603 Murata), 0603B104
  const embeddedMetric = fullText.match(/(?:RC|CC|AC|CR|WR|RM|RL)(0201|0402|0603|0805|1206|1210|2512)/i);
  if (embeddedMetric) {
    return embeddedMetric[1];
  }

  return '';
}

function extractTolerance(
  fullText: string,
  allTolerances: string[]
): string {
  // Dielectric codes for MLCC first
  const dielectricMatch = fullText.match(/\b(C0G|NP0|X7R|X5R|X6S|X7S|Y5V)\b/i);
  if (dielectricMatch) {
    const d = dielectricMatch[1].toUpperCase();
    const matched = allTolerances.find((t) => t.toUpperCase() === d);
    if (matched) return matched;
  }

  const pctMatch = fullText.match(/±?\s*(0\.1|0\.25|0\.5|1|2|5|10|20)\s*%/);
  if (pctMatch) {
    const val = `±${pctMatch[1]}%`;
    const matched = allTolerances.find((t) => t.replace(/\s+/g, '') === val);
    return matched || val;
  }

  if (dielectricMatch) {
    return dielectricMatch[1].toUpperCase();
  }

  // Letter tolerance codes common on SMD labels when standalone: F (1%), J (5%), K (10%)
  if (/\bTOL[:\s]*F\b|\b1%\b/i.test(fullText)) return '±1%';
  if (/\bTOL[:\s]*J\b|\b5%\b/i.test(fullText)) return '±5%';
  if (/\bTOL[:\s]*K\b|\b10%\b/i.test(fullText)) return '±10%';

  return '';
}

function extractVoltageOrPowerSuffix(fullText: string): string {
  const voltMatch = fullText.match(
    /\b(3\.3|5|6\.3|10|12|15|16|20|24|25|30|35|40|45|50|60|63|80|100|150|200|250|400|500|600|630|1000)\s*V(?:DC)?\b/i
  );
  if (voltMatch) {
    return `/ ${voltMatch[1]}V`;
  }
  const wattMatch = fullText.match(/\b(1\/20|1\/16|1\/10|1\/8|1\/4|1\/2|0\.1|0\.125|0\.25|0\.5|1|2)\s*W\b/i);
  if (wattMatch) {
    return `/ ${wattMatch[1]}W`;
  }
  return '';
}

function extractBrand(fullText: string): string {
  for (const item of KNOWN_BRANDS) {
    if (item.pattern.test(fullText)) {
      return item.canonical;
    }
  }
  return '';
}

function extractQuantityHint(fullText: string): number | null {
  const m =
    fullText.match(/(?:QTY|数量|PCS)[:\s=]*([1-9]\d{0,5})\b/i) ||
    fullText.match(/\b([1-9]\d{0,4})\s*(?:PCS|EA|只|个|颗)\b/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0 && n <= 100000) return n;
  }
  return null;
}

function extractPartNumber(tokens: string[], pkg: string, rawValue: string): string {
  for (const tok of tokens) {
    const clean = tok.replace(/^[,;:|()]+|[,;:|()]+$/g, '');
    if (clean.length < 5 || clean.length > 32) continue;
    if (clean.toUpperCase() === pkg.toUpperCase()) continue;
    if (clean.toUpperCase() === rawValue.toUpperCase()) continue;
    // LCSC code C12345 / C1525
    if (/^C\d{4,8}$/i.test(clean)) return clean.toUpperCase();
    // Standard MPN like CL10B104KB8NNNC, RC0603FR-0710KL, GRM188R71H104KA93D
    if (/^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9][A-Za-z0-9._-]{4,}$/.test(clean)) {
      // Skip pure value/spec tokens like 100nF, 50V, 10kΩ
      if (/^\d+(?:\.\d+)?(?:pf|nf|uf|µf|mf|nh|uh|µh|mh|v|w|a|hz|pcs|k|m|r|Ω|ω)$/i.test(clean)) {
        continue;
      }
      return clean;
    }
  }
  return '';
}

function findMatchingType(
  allTypes: string[],
  keywords: string[],
  fallback: string
): string {
  for (const kw of keywords) {
    const found = allTypes.find((t) => t.toLowerCase().includes(kw.toLowerCase()));
    if (found) return found;
  }
  return allTypes[0] || fallback;
}

const PACKAGE_LOOKALIKE_NUMS = new Set([
  '01005',
  '0201',
  '0402',
  '0603',
  '0805',
  '1206',
  '1210',
  '1812',
  '2010',
  '2512',
  '0204',
]);

export function parseOcrToComponentSuggestion(
  lines: OcrTextLine[],
  options: {
    allTypes: string[];
    allPackages: string[];
    allTolerances: string[];
    preferredType?: string;
    preferredPackage?: string;
    preferredTolerance?: string;
    preferredBrand?: string;
    preferredQuantity?: number;
    preferredNotes?: string;
  }
): OcrParsedSuggestion {
  const normalizedLines = lines
    .map((l) => normalizeOcrLine(l.text))
    .filter((t) => t.length > 0);
  const fullText = normalizedLines.join(' ');
  const tokens = fullText.split(/\s+/).filter(Boolean);

  const pkg = extractPackage(fullText, options.allPackages);
  const tolerance = extractTolerance(fullText, options.allTolerances);
  const voltageOrPowerSuffix = extractVoltageOrPowerSuffix(fullText);
  const brand = extractBrand(fullText);
  const quantityHint = extractQuantityHint(fullText);

  // 1. Collect value candidates & explicit unit signals
  let explicitCapToken = '';
  let explicitResToken = '';
  let explicitIndToken = '';
  let diodeOrIcToken = '';
  let eiaCodeToken = '';
  const candidateTokens: string[] = [];

  for (const rawTok of tokens) {
    const tok = rawTok.replace(/^[,;:|()\[\]]+|[,;:|()\[\]]+$/g, '');
    if (!tok) continue;

    // Skip package token / voltage / tolerance / qty
    if (pkg && tok.toLowerCase() === pkg.toLowerCase()) continue;
    if (/^\d+(?:\.\d+)?v(?:dc)?$/i.test(tok)) continue;
    if (/^±?\d+(?:\.\d+)?%$/.test(tok)) continue;
    if (/^(?:qty|pcs|\d+pcs)$/i.test(tok)) continue;

    if (!candidateTokens.includes(tok) && tok.length <= 24) {
      candidateTokens.push(tok);
    }

    if (!explicitCapToken && parseCapacitanceToPf(tok, false) !== null) {
      explicitCapToken = tok;
      continue;
    }
    if (!explicitIndToken && parseInductanceToNh(tok, false) !== null) {
      explicitIndToken = tok;
      continue;
    }
    if (!explicitResToken && parseResistanceToOhms(tok, false) !== null) {
      // Guard against 4R7 if inductance context exists handled below
      explicitResToken = tok;
      continue;
    }

    // Known diode / regulator / transistor / IC patterns
    if (
      !diodeOrIcToken &&
      /^(?:1N\d{3,5}[A-Z0-9-]*|LL4148|BAV\d+|BAT\d+|BAS\d+|SS\d{2,3}[A-Z]?|SK\d{2,3}|B5819W?|RS\d[A-Z]|US\d[A-Z]|M[1-7]|AMS1117(?:-[\d.]+)?|LM\d{3,4}[A-Z0-9-]*|AO\d{4}[A-Z]?|2N\d{4}|S8050|S8550|MMBT\d+|TL431|NE555|CH340[A-Z]?|ESP32[A-Z0-9-]*)$/i.test(
        tok
      )
    ) {
      diodeOrIcToken = tok;
      continue;
    }

    // Bare 3-digit or 4-digit EIA SMD code (excluding package codes & years)
    if (
      !eiaCodeToken &&
      (/^\d{3}$/.test(tok) || /^\d{4}$/.test(tok)) &&
      !PACKAGE_LOOKALIKE_NUMS.has(tok) &&
      !/^(?:19\d{2}|20[23]\d)$/.test(tok)
    ) {
      eiaCodeToken = tok;
    }
  }

  // Also check space-joined pairs like "0.1 uF" or "10 kΩ" or "1000 欧"
  if (!explicitCapToken) {
    const capPair = fullText.match(/(\d+(?:\.\d+)?)\s*(pf|nf|uf|µf|mf|皮法|纳法|微法)/i);
    if (capPair) explicitCapToken = `${capPair[1]}${capPair[2]}`;
  }
  if (!explicitResToken) {
    const resPair = fullText.match(/(\d+(?:\.\d+)?)\s*(mΩ|kΩ|MΩ|Ω|mohm|kohm|ohm|欧姆|欧)/i);
    if (resPair) explicitResToken = `${resPair[1]}${resPair[2]}`;
  }
  if (!explicitIndToken) {
    const indPair = fullText.match(/(\d+(?:\.\d+)?)\s*(nh|uh|µh|mh)/i);
    if (indPair) explicitIndToken = `${indPair[1]}${indPair[2]}`;
  }

  // 2. Infer Component Type
  let inferredType = options.preferredType || options.allTypes[0] || '贴片电容';
  const reasonParts: string[] = [];

  const hasCapKeyword = /电容|MLCC|\bCAP\b|X7R|X5R|C0G|NP0/i.test(fullText);
  const hasResKeyword = /电阻|\bRES\b|厚膜|薄膜|排阻/i.test(fullText);
  const hasIndKeyword = /电感|磁珠|\bIND\b|\bCHOKE\b/i.test(fullText);
  const hasDiodeKeyword = /二极管|肖特基|稳压管|\bDIODE\b|\bZENER\b|SOD-/i.test(fullText);
  const hasMosKeyword = /三极管|\bMOS\b|MOSFET|SOT-23/i.test(fullText);
  const hasIcKeyword = /芯片|\bIC\b|\bLDO\b|\bMCU\b|SOP-|SOIC-|QFN|LQFP|TSSOP/i.test(fullText);

  if (hasCapKeyword || explicitCapToken) {
    inferredType = findMatchingType(options.allTypes, ['电容', 'cap'], '贴片电容');
    reasonParts.push(explicitCapToken ? `检测到容值 ${explicitCapToken}` : '检测到电容标识');
  } else if (hasIndKeyword || explicitIndToken) {
    inferredType = findMatchingType(options.allTypes, ['电感', 'ind'], '贴片电感');
    reasonParts.push(explicitIndToken ? `检测到感值 ${explicitIndToken}` : '检测到电感标识');
  } else if (hasResKeyword || explicitResToken) {
    inferredType = findMatchingType(options.allTypes, ['电阻', 'res'], '贴片电阻');
    reasonParts.push(explicitResToken ? `检测到阻值 ${explicitResToken}` : '检测到电阻标识');
  } else if (hasDiodeKeyword || (diodeOrIcToken && /^(?:1N|LL4|BAV|BAT|BAS|SS|SK|B58|RS|US|M\d)/i.test(diodeOrIcToken))) {
    inferredType = findMatchingType(options.allTypes, ['二极管', 'diode'], '贴片二极管');
    reasonParts.push('检测到二极管型号/封装');
  } else if (hasIcKeyword || (diodeOrIcToken && /^(?:AMS|LM|TL|NE|CH340|ESP32)/i.test(diodeOrIcToken))) {
    inferredType = findMatchingType(options.allTypes, ['IC', '芯片', '三极管'], '贴片IC/芯片');
    reasonParts.push('检测到 IC/芯片型号');
  } else if (hasMosKeyword || (diodeOrIcToken && /^(?:AO|2N|S80|S85|MMBT)/i.test(diodeOrIcToken))) {
    inferredType = findMatchingType(options.allTypes, ['三极管', 'MOS'], '贴片三极管/MOS');
    reasonParts.push('检测到晶体管/MOS 标识');
  } else if (eiaCodeToken) {
    // Heuristic for bare 3-digit SMD markings when no unit/keyword is visible:
    // 104 / 224 / 474 / 105 / 225 / 475 / 106 are classic MLCC capacitor codes;
    // 102 / 103 / 222 / 472 / 473 / 4-digit codes are classic resistor codes.
    const capLikelyCodes = new Set(['104', '224', '334', '474', '105', '225', '475', '106', '226']);
    if (/^\d{3}$/.test(eiaCodeToken) && capLikelyCodes.has(eiaCodeToken)) {
      inferredType = findMatchingType(options.allTypes, ['电容'], '贴片电容');
      reasonParts.push(`三位码 ${eiaCodeToken} 默认按贴片电容解析`);
    } else {
      inferredType = findMatchingType(options.allTypes, ['电阻'], '贴片电阻');
      reasonParts.push(`丝印码 ${eiaCodeToken} 默认按贴片电阻解析`);
    }
  }

  // 3. Pick Raw Value Token & Standardize
  const domain = detectValueDomain(inferredType);
  let rawValueToken = '';
  if (domain === 'capacitance' && explicitCapToken) {
    rawValueToken = explicitCapToken;
  } else if (domain === 'resistance' && explicitResToken) {
    rawValueToken = explicitResToken;
  } else if (domain === 'inductance' && explicitIndToken) {
    rawValueToken = explicitIndToken;
  } else if (diodeOrIcToken) {
    rawValueToken = diodeOrIcToken;
  } else if (eiaCodeToken) {
    rawValueToken = eiaCodeToken;
  } else {
    rawValueToken = explicitCapToken || explicitResToken || explicitIndToken || normalizedLines[0] || '';
  }

  const combinedRaw =
    rawValueToken &&
    voltageOrPowerSuffix &&
    !rawValueToken.includes('/') &&
    !/[vVwW]$/.test(rawValueToken)
      ? `${rawValueToken} ${voltageOrPowerSuffix}`
      : rawValueToken;

  const standardizedValue = combinedRaw
    ? standardizeComponentValue(combinedRaw, inferredType)
    : '';

  const partNumber = extractPartNumber(tokens, pkg, rawValueToken);

  if (pkg) reasonParts.push(`封装 ${pkg}`);
  if (tolerance) reasonParts.push(`精度 ${tolerance}`);
  if (standardizedValue && standardizedValue !== rawValueToken) {
    reasonParts.push(`已标准化 ${rawValueToken} → ${standardizedValue}`);
  }

  const fallbackPkg =
    options.preferredPackage?.trim() ||
    (options.allPackages.includes('0603') ? '0603' : options.allPackages[0] || '0603');
  const fallbackTol =
    options.preferredTolerance?.trim() ||
    (domain === 'capacitance'
      ? options.allTolerances.find((t) => t === 'X7R') || '±10%'
      : domain === 'resistance'
        ? options.allTolerances.find((t) => t === '±1%') || '±1%'
        : options.allTolerances[0] || '通用');

  const resolvedNotes = options.preferredNotes?.trim()
    ? options.preferredNotes.trim()
    : normalizedLines.length > 0
      ? `OCR 识别原文：${normalizedLines.join(' | ')}`
      : '';

  return {
    normalizedLines,
    candidateTokens: candidateTokens.slice(0, 10),
    type: inferredType,
    packageName: pkg || fallbackPkg,
    rawValueToken,
    value: standardizedValue,
    tolerance: tolerance || fallbackTol,
    brand: brand || options.preferredBrand?.trim() || '',
    partNumber,
    quantityHint: quantityHint ?? options.preferredQuantity ?? null,
    voltageOrPowerSuffix,
    notes: resolvedNotes,
    inferenceSummary:
      reasonParts.length > 0
        ? reasonParts.join(' · ')
        : normalizedLines.length > 0
          ? '已提取文本候选，请核对元件参数'
          : '未检测到清晰字符，请调整滤镜、放大或补光重试',
  };
}

/**
 * Find existing inventory components that match (type + package + equivalent standardized value).
 */
export function findDuplicateComponents(
  existingItems: ComponentItem[],
  candidate: { type: string; packageName: string; value: string }
): ComponentItem[] {
  const cleanType = candidate.type.trim().toLowerCase();
  const cleanPkg = candidate.packageName.trim().toLowerCase();
  const cleanVal = candidate.value.trim();
  if (!cleanType || !cleanPkg || !cleanVal) return [];

  const parsedCandidate = parseAndStandardizeValue(cleanVal, candidate.type);

  return existingItems.filter((item) => {
    if (item.type.trim().toLowerCase() !== cleanType) return false;
    if (item.package.trim().toLowerCase() !== cleanPkg) return false;

    if (item.value.trim().toLowerCase() === cleanVal.toLowerCase()) {
      return true;
    }

    if (parsedCandidate) {
      const parsedItem = parseAndStandardizeValue(item.value, item.type);
      if (parsedItem && parsedItem.domain === parsedCandidate.domain) {
        const scale = Math.max(Math.abs(parsedItem.baseValue), Math.abs(parsedCandidate.baseValue), 1e-12);
        return Math.abs(parsedItem.baseValue - parsedCandidate.baseValue) <= scale * 1e-6;
      }
    }
    return false;
  });
}
