import type { ComponentItem } from '../types/inventory';

interface ParsedBinPattern {
  prefix: string;
  num: number;
  width: number;
}

function parseBinPattern(code: string): ParsedBinPattern | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (!match) return null;
  const prefix = match[1];
  const digits = match[2];
  const num = parseInt(digits, 10);
  if (!Number.isFinite(num)) return null;
  return {
    prefix,
    num,
    width: digits.length,
  };
}

export function formatBinPattern(prefix: string, num: number, width: number): string {
  const safeNum = Math.max(1, num);
  return `${prefix}${String(safeNum).padStart(width, '0')}`;
}

export function incrementBinCode(code: string): string {
  const parsed = parseBinPattern(code);
  if (!parsed) {
    const clean = code.trim();
    return clean ? `${clean}0001` : 'A0001';
  }
  return formatBinPattern(parsed.prefix, parsed.num + 1, parsed.width);
}

/**
 * 自动推荐下一个可用的货位号（默认按 A0001 -> A0002 -> ... 规则递进，跳过已占用货位）
 */
export function suggestNextBinCode(
  items: Pick<ComponentItem, 'binCode'>[],
  seedBinCode?: string
): string {
  const occupied = new Set(
    items.map((item) => item.binCode.trim().toUpperCase()).filter(Boolean)
  );

  // 1. 优先沿用上次录入的货位规则递增
  if (seedBinCode && seedBinCode.trim()) {
    const parsedSeed = parseBinPattern(seedBinCode);
    if (parsedSeed) {
      let candidateNum = parsedSeed.num + 1;
      for (let i = 0; i < 9999; i++) {
        const candidate = formatBinPattern(parsedSeed.prefix, candidateNum, parsedSeed.width);
        if (!occupied.has(candidate.toUpperCase())) {
          return candidate;
        }
        candidateNum += 1;
      }
    }
  }

  // 2. 扫描现有库存中符合 A0001（或同类前缀+数字）的最大编号
  const parsedExisting: ParsedBinPattern[] = [];
  for (const item of items) {
    const p = parseBinPattern(item.binCode);
    if (p) parsedExisting.push(p);
  }

  if (parsedExisting.length > 0) {
    // 优先挑选 A0001 风格（字母+纯数字无横杠），否则取最近一个带数字的编号
    const simpleAlphaNums = parsedExisting.filter((p) => /^[A-Za-z]+$/.test(p.prefix));
    let base: ParsedBinPattern;
    if (simpleAlphaNums.length > 0) {
      base = simpleAlphaNums.reduce((best, cur) => {
        if (cur.prefix.toUpperCase() === best.prefix.toUpperCase()) {
          return cur.num > best.num ? cur : best;
        }
        return best;
      });
    } else {
      base = parsedExisting[0];
    }

    let candidateNum = base.num + 1;
    for (let i = 0; i < 9999; i++) {
      const candidate = formatBinPattern(base.prefix, candidateNum, base.width);
      if (!occupied.has(candidate.toUpperCase())) {
        return candidate;
      }
      candidateNum += 1;
    }
  }

  // 3. 空白库存默认从 A0001 开始
  let fallbackNum = 1;
  while (occupied.has(formatBinPattern('A', fallbackNum, 4)) && fallbackNum < 9999) {
    fallbackNum += 1;
  }
  return formatBinPattern('A', fallbackNum, 4);
}
