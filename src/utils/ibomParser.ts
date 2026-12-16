import type { ComponentItem } from '../types/inventory';
import {
  detectValueDomain,
  getSearchInterpretations,
  parseAndStandardizeValue,
} from './componentValue';

export interface IbomMetadata {
  title: string;
  revision: string;
  company: string;
  date: string;
}

export interface IbomBomRow {
  key: string;
  refs: string[];
  quantity: number;
  value: string;
  footprint: string;
  extractedPackage: string;
  inferredType: string;
  partNumber: string;
  layer: 'F' | 'B' | 'Both';
}

export interface ParsedIbomDocument {
  fileName: string;
  metadata: IbomMetadata;
  rows: IbomBomRow[];
  totalPlacements: number;
}

export interface BomMatchCandidate {
  item: ComponentItem;
  score: number;
  reason: string;
}

export interface BomInventoryMatch {
  bestMatch: ComponentItem | null;
  candidates: BomMatchCandidate[];
  matchStatus: 'exact' | 'partial' | 'unmatched';
  matchReason: string;
}

// ============================================================================
// Pure TypeScript LZString.decompressFromBase64 (compatible with iBOM v2.5+)
// ============================================================================

const LZ_KEY_STR_BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
const baseReverseDic = new Map<string, number>();
for (let i = 0; i < LZ_KEY_STR_BASE64.length; i++) {
  baseReverseDic.set(LZ_KEY_STR_BASE64.charAt(i), i);
}

export function decompressLzStringBase64(input: string): string | null {
  if (!input) return '';
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned) return '';

  const length = cleaned.length;
  const getNextValue = (index: number) => baseReverseDic.get(cleaned.charAt(index)) ?? 0;

  const dictionary: (string | number)[] = [0, 1, 2];
  let enlargeIn = 4;
  let dictSize = 4;
  let numBits = 3;
  let entry = '';
  const result: string[] = [];
  let w: string;
  let c: string;

  const data = { val: getNextValue(0), position: 32, index: 1 };

  const readBits = (nBits: number): number => {
    let bits = 0;
    const maxpower = 2 ** nBits;
    let power = 1;
    while (power !== maxpower) {
      const resb = data.val & data.position;
      data.position >>= 1;
      if (data.position === 0) {
        data.position = 32;
        data.val = data.index < length ? getNextValue(data.index++) : 0;
      }
      bits |= (resb > 0 ? 1 : 0) * power;
      power <<= 1;
    }
    return bits;
  };

  const next = readBits(2);
  switch (next) {
    case 0:
      c = String.fromCharCode(readBits(8));
      break;
    case 1:
      c = String.fromCharCode(readBits(16));
      break;
    case 2:
      return '';
    default:
      return null;
  }

  dictionary[3] = c;
  w = c;
  result.push(c);

  while (true) {
    if (data.index > length) return '';

    const cc = readBits(numBits);
    let nextCode = cc;
    if (cc === 0) {
      dictionary[dictSize++] = String.fromCharCode(readBits(8));
      nextCode = dictSize - 1;
      enlargeIn--;
    } else if (cc === 1) {
      dictionary[dictSize++] = String.fromCharCode(readBits(16));
      nextCode = dictSize - 1;
      enlargeIn--;
    } else if (cc === 2) {
      return result.join('');
    }

    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits++;
    }

    if (dictionary[nextCode] !== undefined) {
      entry = String(dictionary[nextCode]);
    } else if (nextCode === dictSize) {
      entry = w + w.charAt(0);
    } else {
      return null;
    }

    result.push(entry);
    dictionary[dictSize++] = w + entry.charAt(0);
    enlargeIn--;
    w = entry;

    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits++;
    }
  }
}

// ============================================================================
// pcbdata Extraction from InteractiveHtmlBom HTML
// ============================================================================

function unescapeJsStringLiteral(raw: string, quote: '"' | "'"): string {
  try {
    if (quote === '"') {
      return JSON.parse(`"${raw}"`) as string;
    }
    const escaped = raw
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\\'/g, "'");
    return JSON.parse(`"${escaped}"`) as string;
  } catch {
    return raw.replace(/\\(.)/g, '$1');
  }
}

function extractBalancedObject(source: string, startBraceIndex: number): string | null {
  let depth = 0;
  let inString: '"' | "'" | null = null;
  let escaped = false;

  for (let i = startBraceIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(startBraceIndex, i + 1);
      }
    }
  }
  return null;
}

interface RawPcbData {
  metadata?: {
    title?: string;
    revision?: string;
    company?: string;
    date?: string;
  };
  footprints?: Array<{
    ref?: string;
    val?: string;
    footprint?: string;
    layer?: string;
    extra_fields?: Record<string, string>;
  }>;
  modules?: Array<{
    ref?: string;
    val?: string;
    footprint?: string;
    layer?: string;
    extra_fields?: Record<string, string>;
  }>;
  bom?: {
    fields?: string[];
    both?: Array<unknown[]>;
    F?: Array<unknown[]>;
    B?: Array<unknown[]>;
    skipped?: Array<unknown[]>;
  };
}

function extractPcbDataFromHtml(html: string): RawPcbData | null {
  // 1. LZString.decompressFromBase64("...")
  const lzMatch = html.match(
    /(?:var|let|const|window\.)?\s*pcbdata\s*=\s*JSON\.parse\(\s*LZString\.decompressFromBase64\(\s*(["'])([\s\S]*?)\1\s*\)\s*\)/
  );
  if (lzMatch) {
    const quote = lzMatch[1] as '"' | "'";
    const b64 = unescapeJsStringLiteral(lzMatch[2], quote);
    const jsonText = decompressLzStringBase64(b64);
    if (jsonText) {
      try {
        return JSON.parse(jsonText) as RawPcbData;
      } catch {
        // continue fallback
      }
    }
  }

  // 2. JSON.parse("...")
  const jsonParseMatch = html.match(
    /(?:var|let|const|window\.)?\s*pcbdata\s*=\s*JSON\.parse\(\s*(["'])([\s\S]*?)\1\s*\)/
  );
  if (jsonParseMatch) {
    const quote = jsonParseMatch[1] as '"' | "'";
    const jsonText = unescapeJsStringLiteral(jsonParseMatch[2], quote);
    try {
      return JSON.parse(jsonText) as RawPcbData;
    } catch {
      // continue fallback
    }
  }

  // 3. Direct object literal: var pcbdata = { ... }
  const assignMatch = html.match(/(?:var|let|const|window\.)?\s*pcbdata\s*=\s*\{/);
  if (assignMatch && assignMatch.index !== undefined) {
    const braceStart = html.indexOf('{', assignMatch.index);
    if (braceStart >= 0) {
      const objText = extractBalancedObject(html, braceStart);
      if (objText) {
        try {
          return JSON.parse(objText) as RawPcbData;
        } catch {
          // continue fallback
        }
      }
    }
  }

  return null;
}

// ============================================================================
// Component Classification & Footprint Normalization
// ============================================================================

export function extractPackageFromFootprint(rawFootprint: string): string {
  const fp = (rawFootprint || '').trim();
  if (!fp) return '';

  // Strip KiCad library prefix like "Capacitor_SMD:C_0603_1608Metric"
  const afterColon = fp.includes(':') ? fp.split(':').slice(1).join(':') : fp;
  const upper = afterColon.toUpperCase();

  // Common 4-digit imperial SMD codes
  const smdSizeMatch = upper.match(/(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|1812|2010|2512|0204)(?:[^0-9]|$)/);
  if (smdSizeMatch) {
    return smdSizeMatch[1];
  }

  // Standard semiconductor packages
  const pkgPatterns: [RegExp, (m: RegExpMatchArray) => string][] = [
    [/SOD[-_]?123/i, () => 'SOD-123'],
    [/SOD[-_]?323/i, () => 'SOD-323'],
    [/SOD[-_]?523/i, () => 'SOD-523'],
    [/SOT[-_]?223/i, () => 'SOT-223'],
    [/SOT[-_]?23(?:[-_]?\d+)?/i, () => 'SOT-23'],
    [/SOT[-_]?89/i, () => 'SOT-89'],
    [/(?:SOIC|SOP)[-_]?(\d+)/i, (m) => `SOP-${m[1]}`],
    [/TSSOP[-_]?(\d+)/i, (m) => `TSSOP-${m[1]}`],
    [/TSSOP/i, () => 'TSSOP'],
    [/LQFP[-_]?(\d+)/i, (m) => `LQFP-${m[1]}`],
    [/LQFP/i, () => 'LQFP'],
    [/QFN[-_]?(\d+)/i, (m) => `QFN-${m[1]}`],
    [/QFN/i, () => 'QFN'],
    [/DFN[-_]?(\d+)/i, (m) => `DFN-${m[1]}`],
    [/SMA|SMB|SMC/i, (m) => m[0].toUpperCase()],
  ];

  for (const [re, fmt] of pkgPatterns) {
    const m = afterColon.match(re);
    if (m) return fmt(m);
  }

  return afterColon.replace(/_/g, ' ').slice(0, 40);
}

export function inferComponentTypeFromBom(
  refs: string[],
  value: string,
  footprint: string
): string {
  const firstRef = (refs[0] || '').toUpperCase();
  const combined = `${value} ${footprint}`.toUpperCase();

  if (firstRef.startsWith('C')) return '贴片电容';
  if (firstRef.startsWith('R')) return '贴片电阻';
  if (firstRef.startsWith('L')) return '贴片电感';
  if (firstRef.startsWith('FB') || firstRef.startsWith('F')) return '磁珠/保险丝';
  if (firstRef.startsWith('LED') || (firstRef.startsWith('D') && combined.includes('LED'))) {
    return '贴片LED';
  }
  if (firstRef.startsWith('D')) return '贴片二极管';
  if (firstRef.startsWith('Q')) {
    if (/(MOS|FET|2N700|AO34|SI23|IRF|IRL|DMG|BSS138)/i.test(combined)) {
      return '贴片MOS管';
    }
    return '贴片三极管';
  }
  if (firstRef.startsWith('Y') || firstRef.startsWith('X')) return '贴片晶振';
  if (firstRef.startsWith('U') || firstRef.startsWith('IC')) return '贴片IC';

  const domain = detectValueDomain(combined);
  if (domain === 'capacitance') return '贴片电容';
  if (domain === 'resistance') return '贴片电阻';
  if (domain === 'inductance') return '贴片电感';
  return '贴片IC';
}

function findMpnFromFields(fields: string[] | undefined, extra: unknown): string {
  if (!extra) return '';
  if (Array.isArray(extra) && Array.isArray(fields)) {
    for (let i = 0; i < fields.length; i++) {
      const col = String(fields[i] || '').toLowerCase();
      if (
        col.includes('mpn') ||
        col.includes('lcsc') ||
        col.includes('part') ||
        col.includes('料号') ||
        col.includes('型号')
      ) {
        const v = String(extra[i] || '').trim();
        if (v) return v;
      }
    }
  } else if (typeof extra === 'object' && !Array.isArray(extra)) {
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
      const col = k.toLowerCase();
      if (
        col.includes('mpn') ||
        col.includes('lcsc') ||
        col.includes('part') ||
        col.includes('料号') ||
        col.includes('型号')
      ) {
        const s = String(v || '').trim();
        if (s) return s;
      }
    }
  }
  return '';
}

function parseBomFromDomFallback(html: string): ParsedIbomDocument | null {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = doc.title?.trim() || 'InteractiveHtmlBom';
  const tables = Array.from(doc.querySelectorAll('table'));

  for (const table of tables) {
    const trs = Array.from(table.querySelectorAll('tr'));
    if (trs.length < 2) continue;
    const headers = Array.from(trs[0].querySelectorAll('th,td')).map((el) =>
      (el.textContent || '').trim().toLowerCase()
    );
    const refIdx = headers.findIndex((h) => h.includes('ref') || h.includes('位号'));
    const valIdx = headers.findIndex((h) => h.includes('val') || h.includes('值') || h.includes('comment'));
    const fpIdx = headers.findIndex((h) => h.includes('foot') || h.includes('pkg') || h.includes('封装'));
    if (refIdx < 0 || valIdx < 0) continue;

    const rows: IbomBomRow[] = [];
    for (let i = 1; i < trs.length; i++) {
      const cells = Array.from(trs[i].querySelectorAll('td')).map((c) => (c.textContent || '').trim());
      if (cells.length === 0) continue;
      const refs = (cells[refIdx] || '')
        .split(/[\s,;]+/)
        .map((r) => r.trim())
        .filter(Boolean);
      const value = cells[valIdx] || '';
      const footprint = fpIdx >= 0 ? cells[fpIdx] || '' : '';
      if (!value && refs.length === 0) continue;
      rows.push({
        key: `${i}-${value}-${footprint}`,
        refs,
        quantity: Math.max(1, refs.length),
        value,
        footprint,
        extractedPackage: extractPackageFromFootprint(footprint),
        inferredType: inferComponentTypeFromBom(refs, value, footprint),
        partNumber: '',
        layer: 'Both',
      });
    }
    if (rows.length > 0) {
      return {
        fileName: title,
        metadata: { title, revision: '', company: '', date: '' },
        rows,
        totalPlacements: rows.reduce((sum, r) => sum + r.quantity, 0),
      };
    }
  }
  return null;
}

export function parseInteractiveHtmlBom(
  html: string,
  fileName: string
): ParsedIbomDocument {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const htmlTitle = titleMatch ? titleMatch[1].trim() : '';

  const pcbdata = extractPcbDataFromHtml(html);
  if (!pcbdata) {
    const domParsed = parseBomFromDomFallback(html);
    if (domParsed) {
      return { ...domParsed, fileName };
    }
    throw new Error(
      '未能从该 HTML 文件中解析出 InteractiveHtmlBom 数据，请确认上传的是 KiCad / EasyEDA 导出的 ibom.html 文件。'
    );
  }

  const metadata: IbomMetadata = {
    title: pcbdata.metadata?.title || htmlTitle || fileName.replace(/\.html?$/i, ''),
    revision: pcbdata.metadata?.revision || '',
    company: pcbdata.metadata?.company || '',
    date: pcbdata.metadata?.date || '',
  };

  const footprints = pcbdata.footprints || pcbdata.modules || [];
  const fRefs = new Set<string>();
  const bRefs = new Set<string>();

  for (const fp of footprints) {
    if (!fp?.ref) continue;
    if (fp.layer === 'F') fRefs.add(fp.ref);
    if (fp.layer === 'B') bRefs.add(fp.ref);
  }

  const rows: IbomBomRow[] = [];
  const bomLists =
    (pcbdata.bom?.both && pcbdata.bom.both.length > 0
      ? pcbdata.bom.both
      : [...(pcbdata.bom?.F || []), ...(pcbdata.bom?.B || [])]) || [];

  if (bomLists.length > 0) {
    bomLists.forEach((rawRow, idx) => {
      if (!Array.isArray(rawRow) || rawRow.length < 4) return;
      const qtyNum = Number(rawRow[0]) || 0;
      const value = String(rawRow[1] ?? '').trim();
      const footprint = String(rawRow[2] ?? '').trim();
      const refsRaw = Array.isArray(rawRow[3]) ? rawRow[3] : [];
      const refs: string[] = [];

      for (const entry of refsRaw) {
        if (Array.isArray(entry) && entry[0]) {
          refs.push(String(entry[0]).trim());
        } else if (typeof entry === 'string' && entry.trim()) {
          refs.push(entry.trim());
        }
      }

      if (refs.length === 0 && !value) return;

      const hasF = refs.some((r) => fRefs.has(r));
      const hasB = refs.some((r) => bRefs.has(r));
      const layer: IbomBomRow['layer'] = hasF && !hasB ? 'F' : !hasF && hasB ? 'B' : 'Both';
      const partNumber = findMpnFromFields(pcbdata.bom?.fields, rawRow[4]);

      rows.push({
        key: `${idx}-${value}-${footprint}`,
        refs,
        quantity: Math.max(qtyNum, refs.length, 1),
        value,
        footprint,
        extractedPackage: extractPackageFromFootprint(footprint),
        inferredType: inferComponentTypeFromBom(refs, value, footprint),
        partNumber,
        layer,
      });
    });
  } else if (footprints.length > 0) {
    // Group footprints directly when bom section is absent
    const groups = new Map<
      string,
      { refs: string[]; value: string; footprint: string; partNumber: string; layers: Set<string> }
    >();
    for (const fp of footprints) {
      const value = String(fp.val || '').trim();
      const footprint = String(fp.footprint || '').trim();
      const ref = String(fp.ref || '').trim();
      if (!ref && !value) continue;
      const key = `${value}|||${footprint}`;
      let g = groups.get(key);
      if (!g) {
        g = {
          refs: [],
          value,
          footprint,
          partNumber: findMpnFromFields(undefined, fp.extra_fields),
          layers: new Set(),
        };
        groups.set(key, g);
      }
      if (ref) g.refs.push(ref);
      if (fp.layer) g.layers.add(fp.layer);
    }

    let idx = 0;
    for (const g of groups.values()) {
      const layer: IbomBomRow['layer'] =
        g.layers.size === 1 && g.layers.has('F')
          ? 'F'
          : g.layers.size === 1 && g.layers.has('B')
            ? 'B'
            : 'Both';
      rows.push({
        key: `${idx++}-${g.value}-${g.footprint}`,
        refs: g.refs,
        quantity: Math.max(1, g.refs.length),
        value: g.value,
        footprint: g.footprint,
        extractedPackage: extractPackageFromFootprint(g.footprint),
        inferredType: inferComponentTypeFromBom(g.refs, g.value, g.footprint),
        partNumber: g.partNumber,
        layer,
      });
    }
  }

  return {
    fileName,
    metadata,
    rows,
    totalPlacements: rows.reduce((sum, r) => sum + r.quantity, 0),
  };
}

// ============================================================================
// Smart BOM -> SQLite Inventory Matcher
// ============================================================================

function nearlyEqual(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return Math.abs(a - b) <= scale * 1e-5;
}

function normalizePkgAlias(pkg: string): string {
  const upper = (pkg || '').trim().toUpperCase().replace(/\s+/g, '');
  if (upper.startsWith('SOIC-8') || upper === 'SOP8') return 'SOP-8';
  if (upper === 'SMA' || upper === 'SMB') return 'SMA/SMB';
  return upper;
}

function isFourDigitSmdPkg(pkg: string): boolean {
  return /^(0201|0402|0603|0805|1206|1210|1812|2010|2512|0204)$/.test(pkg);
}

export function matchBomRowToInventory(
  row: IbomBomRow,
  inventory: ComponentItem[]
): BomInventoryMatch {
  const bomValLower = row.value.trim().toLowerCase();
  const bomPartLower = row.partNumber.trim().toLowerCase();
  const bomPkgNorm = normalizePkgAlias(row.extractedPackage);
  const parsedBom = parseAndStandardizeValue(row.value, row.inferredType);
  const bomInterps = getSearchInterpretations(row.value);

  const candidates: BomMatchCandidate[] = [];

  for (const item of inventory) {
    let score = 0;
    const reasons: string[] = [];

    const itemValLower = item.value.trim().toLowerCase();
    const itemPartLower = item.partNumber.trim().toLowerCase();
    const itemPkgNorm = normalizePkgAlias(item.package);

    // 1. Part Number Match
    if (
      (bomPartLower && itemPartLower && (itemPartLower === bomPartLower || itemPartLower.includes(bomPartLower))) ||
      (bomValLower.length >= 4 && itemPartLower && (itemPartLower === bomValLower || itemPartLower.includes(bomValLower)))
    ) {
      score += 100;
      reasons.push('料号精确匹配');
    }

    // 2. Physical Value Equivalence Match
    const parsedItem = parseAndStandardizeValue(item.value, item.type);
    let valueMatched = false;

    if (parsedBom && parsedItem && parsedBom.domain === parsedItem.domain) {
      if (nearlyEqual(parsedBom.baseValue, parsedItem.baseValue)) {
        score += 75;
        valueMatched = true;
        reasons.push(
          parsedBom.standardized === parsedItem.standardized
            ? `参数一致 (${parsedItem.standardized})`
            : `自动换算匹配 (${row.value} = ${parsedItem.standardized})`
        );
      }
    } else if (parsedItem && bomInterps.length > 0) {
      const hit = bomInterps.find(
        (interp) =>
          interp.domain === parsedItem.domain && nearlyEqual(interp.baseValue, parsedItem.baseValue)
      );
      if (hit) {
        score += 72;
        valueMatched = true;
        reasons.push(`自动换算匹配 (${row.value} = ${parsedItem.standardized})`);
      }
    }

    if (!valueMatched && bomValLower && itemValLower) {
      if (itemValLower === bomValLower) {
        score += 75;
        valueMatched = true;
        reasons.push('型号/元件值一致');
      } else if (
        bomValLower.length >= 4 &&
        (itemValLower.includes(bomValLower) || bomValLower.includes(itemValLower))
      ) {
        score += 55;
        valueMatched = true;
        reasons.push('型号名称相近');
      }
    }

    if (score === 0) continue;

    // 3. Package Match
    if (bomPkgNorm && itemPkgNorm) {
      if (
        bomPkgNorm === itemPkgNorm ||
        itemPkgNorm.includes(bomPkgNorm) ||
        bomPkgNorm.includes(itemPkgNorm)
      ) {
        score += 30;
        reasons.push(`封装 ${item.package}`);
      } else if (isFourDigitSmdPkg(bomPkgNorm) && isFourDigitSmdPkg(itemPkgNorm)) {
        score -= 25;
        reasons.push(`封装差异: 库存 ${item.package}`);
      }
    }

    // 4. Component Type Bonus
    if (row.inferredType && item.type === row.inferredType) {
      score += 15;
    }

    if (score >= 45) {
      candidates.push({
        item,
        score,
        reason: reasons.join(' · '),
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.item.quantity - a.item.quantity;
  });

  const top = candidates[0];
  if (!top) {
    return {
      bestMatch: null,
      candidates: [],
      matchStatus: 'unmatched',
      matchReason: '库存中暂无匹配元件',
    };
  }

  if (top.score >= 85) {
    return {
      bestMatch: top.item,
      candidates: candidates.slice(0, 6),
      matchStatus: 'exact',
      matchReason: top.reason,
    };
  }

  return {
    bestMatch: top.item,
    candidates: candidates.slice(0, 6),
    matchStatus: 'partial',
    matchReason: top.reason,
  };
}

// ============================================================================
// InteractiveHtmlBom Bidirectional Selection Bridge (postMessage)
// ============================================================================

const IBOM_BRIDGE_SCRIPT = `<script>
(function() {
  if (window.__smdIbomBridgeInstalled) return;
  window.__smdIbomBridgeInstalled = true;

  var suppressOutboundUntil = 0;
  var lastSentSig = '';
  var lastSentAt = 0;

  function findRefColumnIndex(table) {
    if (!table) return -1;
    var headers = table.querySelectorAll('thead th, tr:first-child th');
    for (var i = 0; i < headers.length; i++) {
      var label = (headers[i].textContent || '').trim().toLowerCase();
      if (
        label === 'ref' ||
        label === 'refs' ||
        label === 'reference' ||
        label === 'references' ||
        label === 'designator' ||
        label === 'designators' ||
        label === '位号' ||
        label.indexOf('reference') !== -1 ||
        label.indexOf('designator') !== -1 ||
        label.indexOf('位号') !== -1
      ) {
        return i;
      }
    }
    return -1;
  }

  function tokenizeRefs(text) {
    if (!text) return [];
    return String(text)
      .split(/[\\s,;]+/)
      .map(function(t) { return t.trim(); })
      .filter(function(t) { return t && t !== '-' && t !== 'N/A'; });
  }

  function looksLikePackageCell(text) {
    return /\\b(0201|0402|0603|0805|1206|1210|2010|2512|LQFP|QFP|TQFP|QFN|DFN|SOIC|SSOP|TSSOP|MSOP|SOT|SOD|SMA|SMB|SMC|BGA|FBGA|DIP|SIP|SC70|TO-?\\d+)\\b/i.test(text);
  }

  function extractRefsFromRow(tr) {
    if (!tr) return [];
    var dataRefs = tr.getAttribute('data-refs');
    if (dataRefs) {
      var parsedData = tokenizeRefs(dataRefs);
      if (parsedData.length > 0) return parsedData;
    }

    var explicitCell = tr.querySelector('td.references, td[data-col="references"]');
    if (explicitCell) {
      var explicitRefs = tokenizeRefs(explicitCell.textContent || '');
      if (explicitRefs.length > 0) return explicitRefs;
    }

    var table = tr.closest('table');
    var refColIdx = findRefColumnIndex(table);
    var cells = tr.querySelectorAll('td');
    if (refColIdx >= 0 && cells[refColIdx]) {
      var colRefs = tokenizeRefs(cells[refColIdx].textContent || '');
      if (colRefs.length > 0) return colRefs;
    }

    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      if (cell.querySelector('input[type="checkbox"]')) continue;
      var raw = (cell.textContent || '').trim();
      if (!raw || /^\\d+$/.test(raw) || looksLikePackageCell(raw)) continue;
      var tokens = tokenizeRefs(raw);
      if (
        tokens.length > 0 &&
        tokens.every(function(tok) { return /^[A-Za-z]{1,6}\\d+[A-Za-z0-9_]*$/.test(tok); })
      ) {
        return tokens;
      }
    }
    return [];
  }

  function findMatchingBomRow(refs, value, footprint) {
    var targetSet = new Set(
      (refs || [])
        .map(function(r) { return String(r || '').trim().toUpperCase(); })
        .filter(Boolean)
    );
    var rows = document.querySelectorAll('#bombody tr, #bom-body tr, #bomtable tbody tr, table tbody tr');
    var bestRow = null;
    var bestScore = 0;

    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      var rowRefs = extractRefsFromRow(tr);
      var tokens = rowRefs.length > 0 ? rowRefs : tokenizeRefs(tr.textContent || '');
      var hits = 0;
      for (var j = 0; j < tokens.length; j++) {
        if (targetSet.has(tokens[j].toUpperCase())) {
          hits++;
        }
      }
      if (hits > 0) {
        var score = hits * 100 - Math.max(0, tokens.length - hits);
        if (score > bestScore) {
          bestScore = score;
          bestRow = tr;
        }
      }
    }

    if (bestRow) return bestRow;

    if (value) {
      var valLower = String(value).trim().toLowerCase();
      var fpLower = String(footprint || '').trim().toLowerCase();
      for (var k = 0; k < rows.length; k++) {
        var textLower = (rows[k].textContent || '').toLowerCase();
        if (textLower.indexOf(valLower) !== -1 && (!fpLower || textLower.indexOf(fpLower.split(':').pop()) !== -1)) {
          return rows[k];
        }
      }
    }
    return null;
  }

  function isRowHighlighted(tr) {
    if (!tr || !tr.classList) return false;
    return (
      tr.classList.contains('highlighted') ||
      tr.classList.contains('selected') ||
      tr.classList.contains('active')
    );
  }

  function emitSelectedRefs(refs) {
    if (Date.now() < suppressOutboundUntil) return;
    var clean = [];
    var seen = new Set();
    for (var i = 0; i < (refs || []).length; i++) {
      var r = String(refs[i] || '').trim();
      if (r && !seen.has(r)) {
        seen.add(r);
        clean.push(r);
      }
    }
    if (clean.length === 0) return;

    var sig = clean.join('|');
    var now = Date.now();
    if (sig === lastSentSig && now - lastSentAt < 120) return;
    lastSentSig = sig;
    lastSentAt = now;

    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'smd-ibom-selected', refs: clean }, '*');
    }
  }

  function scanHighlightedRowsAndEmit() {
    var highlighted = document.querySelectorAll(
      '#bombody tr.highlighted, #bombody tr.selected, #bom-body tr.selected, #bomtable tbody tr.highlighted, #bomtable tbody tr.selected, table tbody tr.highlighted, table tbody tr.selected'
    );
    if (!highlighted || highlighted.length === 0) return false;
    var collected = [];
    for (var i = 0; i < highlighted.length; i++) {
      var refs = extractRefsFromRow(highlighted[i]);
      for (var j = 0; j < refs.length; j++) {
        collected.push(refs[j]);
      }
    }
    if (collected.length > 0) {
      emitSelectedRefs(collected);
      return true;
    }
    return false;
  }

  window.addEventListener('message', function(event) {
    var data = event && event.data;
    if (!data || typeof data !== 'object' || data.type !== 'smd-ibom-highlight') return;
    var refs = Array.isArray(data.refs) ? data.refs : [];

    if (typeof window.__smdSelectRefs === 'function') {
      window.__smdSelectRefs(refs, data.value, data.footprint);
      return;
    }

    var row = findMatchingBomRow(refs, data.value, data.footprint);
    if (!row) return;

    suppressOutboundUntil = Date.now() + 450;
    if (!isRowHighlighted(row)) {
      var clickTarget = row.querySelector('td:not(.bom-checkbox)') || row;
      clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  function installObservers() {
    if (window.__smdNativeBridgeHandled) return;

    if (typeof MutationObserver !== 'undefined' && document.body) {
      var observer = new MutationObserver(function(mutations) {
        if (Date.now() < suppressOutboundUntil) return;
        for (var i = 0; i < mutations.length; i++) {
          var target = mutations[i].target;
          if (!target || target.nodeType !== 1) continue;
          var tr = target.tagName === 'TR' ? target : (target.closest ? target.closest('tr') : null);
          if (!tr || !tr.closest('table')) continue;
          if (isRowHighlighted(tr)) {
            var refs = extractRefsFromRow(tr);
            if (refs.length > 0) {
              emitSelectedRefs(refs);
              return;
            }
          }
        }
      });
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    }

    document.addEventListener('click', function(ev) {
      if (window.__smdNativeBridgeHandled || Date.now() < suppressOutboundUntil) return;
      var el = ev.target;
      if (!el || el.nodeType !== 1) return;

      var clickedTr = el.closest ? el.closest('#bombody tr, #bom-body tr, #bomtable tbody tr, table tbody tr') : null;
      if (clickedTr) {
        setTimeout(function() {
          if (!scanHighlightedRowsAndEmit()) {
            var refs = extractRefsFromRow(clickedTr);
            if (refs.length > 0) emitSelectedRefs(refs);
          }
        }, 30);
        return;
      }

      if (el.tagName === 'CANVAS' || (el.closest && el.closest('svg'))) {
        setTimeout(scanHighlightedRowsAndEmit, 40);
        setTimeout(scanHighlightedRowsAndEmit, 150);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installObservers);
  } else {
    installObservers();
  }
})();
</script>`;

export function injectIbomInteractionBridge(rawHtml: string): string {
  if (!rawHtml) return '';
  const bodyCloseIdx = rawHtml.toLowerCase().lastIndexOf('</body>');
  if (bodyCloseIdx !== -1) {
    return `${rawHtml.slice(0, bodyCloseIdx)}\n${IBOM_BRIDGE_SCRIPT}\n${rawHtml.slice(bodyCloseIdx)}`;
  }
  const htmlCloseIdx = rawHtml.toLowerCase().lastIndexOf('</html>');
  if (htmlCloseIdx !== -1) {
    return `${rawHtml.slice(0, htmlCloseIdx)}\n${IBOM_BRIDGE_SCRIPT}\n${rawHtml.slice(htmlCloseIdx)}`;
  }
  return `${rawHtml}\n${IBOM_BRIDGE_SCRIPT}`;
}

// ============================================================================
// Sample Self-Contained InteractiveHtmlBom Generator (for instant testing)
// ============================================================================

export function buildSampleInteractiveHtmlBom(): string {
  const samplePcbData = {
    metadata: {
      title: 'ESP32-SMD-Controller',
      revision: 'v1.2',
      company: 'SMD Lab Demo',
      date: '2026-12-15',
    },
    bom: {
      fields: ['MPN'],
      both: [
        [4, '100nF', 'Capacitor_SMD:C_0603_1608Metric', [['C1', 0], ['C2', 1], ['C3', 2], ['C4', 3]], ['CL10B104KB8NNNC']],
        [3, '10k', 'Resistor_SMD:R_0603_1608Metric', [['R1', 4], ['R2', 5], ['R3', 6]], ['RC0603FR-0710KL']],
        [2, '1000', 'Resistor_SMD:R_0805_2012Metric', [['R4', 7], ['R5', 8]], ['RC0805FR-071KL']],
        [1, '1N4148W', 'Diode_SMD:D_SOD-123', [['D1', 9]], ['1N4148W-7-F']],
        [1, 'LL4148', 'Diode_SMD:D_MiniMELF_0204', [['D2', 10]], ['LL4148']],
        [1, 'STM32F103C8T6', 'Package_QFP:LQFP-48_7x7mm_P0.5mm', [['U1', 11]], ['STM32F103C8T6']],
      ],
    },
    footprints: [
      { ref: 'C1', val: '100nF', footprint: 'Capacitor_SMD:C_0603_1608Metric', layer: 'F', x: 75, y: 55, w: 12, h: 7 },
      { ref: 'C2', val: '100nF', footprint: 'Capacitor_SMD:C_0603_1608Metric', layer: 'F', x: 105, y: 55, w: 12, h: 7 },
      { ref: 'C3', val: '100nF', footprint: 'Capacitor_SMD:C_0603_1608Metric', layer: 'F', x: 175, y: 120, w: 12, h: 7 },
      { ref: 'C4', val: '100nF', footprint: 'Capacitor_SMD:C_0603_1608Metric', layer: 'B', x: 140, y: 150, w: 12, h: 7 },
      { ref: 'R1', val: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', layer: 'F', x: 75, y: 80, w: 12, h: 7 },
      { ref: 'R2', val: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', layer: 'F', x: 75, y: 98, w: 12, h: 7 },
      { ref: 'R3', val: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', layer: 'F', x: 215, y: 80, w: 12, h: 7 },
      { ref: 'R4', val: '1000', footprint: 'Resistor_SMD:R_0805_2012Metric', layer: 'F', x: 215, y: 105, w: 15, h: 9 },
      { ref: 'R5', val: '1000', footprint: 'Resistor_SMD:R_0805_2012Metric', layer: 'F', x: 215, y: 124, w: 15, h: 9 },
      { ref: 'D1', val: '1N4148W', footprint: 'Diode_SMD:D_SOD-123', layer: 'F', x: 110, y: 150, w: 18, h: 9 },
      { ref: 'D2', val: 'LL4148', footprint: 'Diode_SMD:D_MiniMELF_0204', layer: 'F', x: 175, y: 150, w: 18, h: 9 },
      { ref: 'U1', val: 'STM32F103C8T6', footprint: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', layer: 'F', x: 142, y: 95, w: 40, h: 40 },
    ],
  };

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>ESP32-SMD-Controller · InteractiveHtmlBom</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0d141d; color: #e2e8f0; height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
    header { padding: 10px 14px; background: #131c28; border-bottom: 1px solid #243247; display: flex; align-items: center; justify-content: space-between; font-size: 12px; gap: 12px; }
    .meta { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .title { font-weight: 700; color: #38bdf8; }
    .layers { display: flex; gap: 6px; }
    .layers button { padding: 4px 10px; border-radius: 6px; border: 1px solid #2d3e57; background: #0d141d; color: #cbd5e1; cursor: pointer; font-size: 11px; }
    .layers button.active { background: #0f766e; border-color: #14b8a6; color: #fff; }
    .workspace { flex: 1; display: grid; grid-template-columns: 1fr 1.2fr; min-height: 0; }
    @media (max-width: 720px) { .workspace { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; } }
    .bom-pane { border-right: 1px solid #243247; overflow: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { position: sticky; top: 0; background: #131c28; text-align: left; padding: 8px 10px; border-bottom: 1px solid #243247; color: #94a3b8; font-weight: 600; }
    td { padding: 8px 10px; border-bottom: 1px solid #1c2838; cursor: pointer; }
    tr:hover td, tr.selected td { background: rgba(20, 184, 166, 0.18); }
    .pcb-pane { position: relative; background: #090e14; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 16px; }
    svg { width: 100%; height: 100%; max-width: 440px; max-height: 320px; }
    .hint { position: absolute; bottom: 10px; left: 14px; font-size: 11px; color: #94a3b8; }
  </style>
</head>
<body>
  <header>
    <div class="meta">
      <span class="title">ESP32-SMD-Controller</span>
      <span>Rev v1.2</span>
      <span>2026-12-15</span>
    </div>
    <div class="layers">
      <button type="button" class="active" data-layer="all">F + B</button>
      <button type="button" data-layer="F">正面 (F)</button>
      <button type="button" data-layer="B">背面 (B)</button>
    </div>
  </header>
  <div class="workspace">
    <div class="bom-pane">
      <table>
        <thead><tr><th>位号</th><th>元件值</th><th>封装</th><th>数量</th></tr></thead>
        <tbody id="bom-body"></tbody>
      </table>
    </div>
    <div class="pcb-pane">
      <svg id="pcb-svg" viewBox="0 0 280 200">
        <rect x="16" y="16" width="248" height="168" rx="10" fill="#0d261c" stroke="#16a34a" stroke-width="2" />
        <g id="pads-layer"></g>
      </svg>
      <div class="hint" id="sel-hint">点击左侧库存行或右侧焊盘可双向联动高亮</div>
    </div>
  </div>
  <script>
    window.__smdNativeBridgeHandled = true;
    var pcbdata = ${JSON.stringify(samplePcbData)};
    var activeRefs = new Set();
    var activeLayer = 'all';
    var bomBody = document.getElementById('bom-body');
    var padsLayer = document.getElementById('pads-layer');
    var selHint = document.getElementById('sel-hint');

    function notifyParentSelection() {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'smd-ibom-selected', refs: Array.from(activeRefs) }, '*');
      }
    }

    window.__smdSelectRefs = function(refs, value) {
      activeRefs = new Set((refs || []).map(function(r){ return String(r).trim(); }).filter(Boolean));
      var label = Array.from(activeRefs).join(', ');
      selHint.textContent = label
        ? ('联动选中：' + label + (value ? ' (' + value + ')' : ''))
        : '点击左侧库存行或右侧焊盘可双向联动高亮';
      render();
      var selectedTr = bomBody.querySelector('tr.selected');
      if (selectedTr && typeof selectedTr.scrollIntoView === 'function') {
        selectedTr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    };

    function render() {
      bomBody.innerHTML = '';
      pcbdata.bom.both.forEach(function(row) {
        var refs = row[3].map(function(r){ return r[0]; });
        var tr = document.createElement('tr');
        var isSel = refs.some(function(r){ return activeRefs.has(r); });
        if (isSel) tr.className = 'selected';
        tr.innerHTML = '<td>' + refs.join(', ') + '</td><td>' + row[1] + '</td><td>' + row[2].split(':').pop() + '</td><td>' + row[0] + '</td>';
        tr.onclick = function() {
          activeRefs = new Set(refs);
          selHint.textContent = '当前选中：' + refs.join(', ') + ' (' + row[1] + ')';
          render();
          notifyParentSelection();
        };
        bomBody.appendChild(tr);
      });

      padsLayer.innerHTML = '';
      pcbdata.footprints.forEach(function(fp) {
        if (activeLayer !== 'all' && fp.layer !== activeLayer) return;
        var hit = activeRefs.has(fp.ref);
        var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.style.cursor = 'pointer';
        var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', fp.x - fp.w / 2);
        rect.setAttribute('y', fp.y - fp.h / 2);
        rect.setAttribute('width', fp.w);
        rect.setAttribute('height', fp.h);
        rect.setAttribute('rx', '2');
        rect.setAttribute('fill', hit ? '#14b8a6' : (fp.layer === 'B' ? '#1e3a5f' : '#263547'));
        rect.setAttribute('stroke', hit ? '#5eead4' : '#94a3b8');
        rect.setAttribute('stroke-width', hit ? '2.2' : '1');
        var text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', fp.x);
        text.setAttribute('y', fp.y + 3);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', '7');
        text.setAttribute('fill', hit ? '#042f2e' : '#e2e8f0');
        text.textContent = fp.ref;
        g.appendChild(rect);
        g.appendChild(text);
        g.onclick = function() {
          activeRefs = new Set([fp.ref]);
          selHint.textContent = '选中位号 ' + fp.ref + '：' + fp.val + ' (' + fp.layer + '面)';
          render();
          notifyParentSelection();
        };
        padsLayer.appendChild(g);
      });
    }

    document.querySelectorAll('.layers button').forEach(function(btn) {
      btn.onclick = function() {
        document.querySelectorAll('.layers button').forEach(function(b){ b.classList.remove('active'); });
        btn.classList.add('active');
        activeLayer = btn.getAttribute('data-layer');
        render();
      };
    });
    render();
  </script>
</body>
</html>`;
}
