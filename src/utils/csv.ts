import type { ComponentItem } from '../types/inventory';

const CSV_HEADERS = [
  '元件类型',
  '元件封装',
  '元件值',
  '元件精度',
  '货位号',
  '当前库存',
  '安全库存阈值',
  '物料编码',
  '品牌',
  '备注',
  '图片链接',
];

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportComponentsToCsv(items: ComponentItem[], filename = 'smd-inventory.csv'): void {
  const rows = [
    CSV_HEADERS.join(','),
    ...items.map((item) =>
      [
        item.type,
        item.package,
        item.value,
        item.tolerance,
        item.binCode,
        item.quantity,
        item.minStock,
        item.partNumber,
        item.brand,
        item.notes,
        item.photoUrl,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  const bom = '\uFEFF';
  const blob = new Blob([bom + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadCsvTemplate(): void {
  const sampleRows = [
    CSV_HEADERS.join(','),
    ['贴片电容', '0603', '100nF / 50V', 'X7R ±10%', 'A-01-01', '200', '50', 'CL10B104KB8NNNC', 'Samsung', '电源去耦常用', '']
      .map(escapeCsvCell)
      .join(','),
    ['贴片电阻', '0805', '10kΩ', '±1%', 'A-01-02', '150', '30', 'RC0805FR-0710KL', 'YAGEO', '上拉电阻', '']
      .map(escapeCsvCell)
      .join(','),
    ['贴片二极管', 'SOD-123', '1N4148W', '标准', 'B-02-04', '80', '20', '1N4148W-7-F', 'Diodes', '高速开关二极管', '']
      .map(escapeCsvCell)
      .join(','),
  ];
  const blob = new Blob(['\uFEFF' + sampleRows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'smd-inventory-template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface ParsedCsvRow {
  rowIndex: number;
  type: string;
  package: string;
  value: string;
  tolerance: string;
  binCode: string;
  quantity: number;
  minStock: number;
  partNumber: string;
  brand: string;
  notes: string;
  photoUrl: string;
  error?: string;
}

function splitCsvLines(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c !== '')) {
    rows.push(currentRow);
  }
  return rows;
}

const HEADER_ALIASES: Record<string, keyof ParsedCsvRow> = {
  元件类型: 'type',
  类型: 'type',
  type: 'type',
  元件封装: 'package',
  封装: 'package',
  package: 'package',
  footprint: 'package',
  元件值: 'value',
  参数值: 'value',
  值: 'value',
  value: 'value',
  元件精度: 'tolerance',
  精度: 'tolerance',
  容差: 'tolerance',
  tolerance: 'tolerance',
  货位号: 'binCode',
  货位: 'binCode',
  库位: 'binCode',
  bincode: 'binCode',
  bin: 'binCode',
  当前库存: 'quantity',
  库存: 'quantity',
  数量: 'quantity',
  quantity: 'quantity',
  qty: 'quantity',
  安全库存阈值: 'minStock',
  低库存阈值: 'minStock',
  预警阈值: 'minStock',
  minstock: 'minStock',
  物料编码: 'partNumber',
  编码: 'partNumber',
  型号: 'partNumber',
  partnumber: 'partNumber',
  mpn: 'partNumber',
  品牌: 'brand',
  厂商: 'brand',
  brand: 'brand',
  备注: 'notes',
  说明: 'notes',
  notes: 'notes',
  图片链接: 'photoUrl',
  图片url: 'photoUrl',
  photourl: 'photoUrl',
};

export function parseComponentsCsv(csvText: string): ParsedCsvRow[] {
  const matrix = splitCsvLines(csvText);
  if (matrix.length < 2) {
    throw new Error('CSV 文件至少需要包含表头行和一行数据。');
  }

  const headerRow = matrix[0];
  const colMap = new Map<number, keyof ParsedCsvRow>();

  headerRow.forEach((rawCol, idx) => {
    const normalized = rawCol.toLowerCase().replace(/\s+/g, '');
    const mapped = HEADER_ALIASES[normalized] || HEADER_ALIASES[rawCol];
    if (mapped) {
      colMap.set(idx, mapped);
    }
  });

  if (colMap.size === 0) {
    throw new Error('未识别到标准列名，请下载标准模板或使用「元件类型,元件封装,元件值,元件精度,货位号」表头。');
  }

  return matrix.slice(1).map((cells, idx) => {
    const record: ParsedCsvRow = {
      rowIndex: idx + 2,
      type: '',
      package: '',
      value: '',
      tolerance: '通用',
      binCode: '',
      quantity: 0,
      minStock: 10,
      partNumber: '',
      brand: '',
      notes: '',
      photoUrl: '',
    };

    colMap.forEach((field, colIdx) => {
      const val = (cells[colIdx] ?? '').trim();
      if (field === 'quantity' || field === 'minStock') {
        const parsed = Number(val);
        record[field] = Number.isFinite(parsed) && parsed >= 0 ? Math.min(10000000, Math.round(parsed)) : 0;
      } else if (field !== 'rowIndex' && field !== 'error') {
        record[field] = val;
      }
    });

    if (!record.tolerance) {
      record.tolerance = '通用';
    }

    const errors: string[] = [];
    if (!record.type || record.type.length > 60) errors.push('元件类型缺失或超长');
    if (!record.package || record.package.length > 40) errors.push('元件封装缺失或超长');
    if (!record.value || record.value.length > 80) errors.push('元件值缺失或超长');
    if (!record.binCode || record.binCode.length > 60) errors.push('货位号缺失或超长');
    if (record.photoUrl && !/^https?:\/\//i.test(record.photoUrl)) {
      errors.push('图片链接需以 http:// 或 https:// 开头');
    }

    if (errors.length > 0) {
      record.error = errors.join('；');
    }
    return record;
  });
}
