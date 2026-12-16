import { useState, type ChangeEvent } from 'react';
import { X, Upload, Download, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  downloadCsvTemplate,
  parseComponentsCsv,
  type ParsedCsvRow,
} from '../utils/csv';
import { standardizeComponentValue } from '../utils/componentValue';

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportRows: (rows: ParsedCsvRow[]) => Promise<void>;
}

export function CsvImportModal({ open, onClose, onImportRows }: CsvImportModalProps) {
  const [rows, setRows] = useState<ParsedCsvRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [autoStandardize, setAutoStandardize] = useState(true);

  if (!open) return null;

  const validRows = rows.filter((r) => !r.error);
  const invalidRows = rows.filter((r) => Boolean(r.error));

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      const parsed = parseComponentsCsv(text);
      setRows(parsed);
    } catch (err) {
      setRows([]);
      setParseError(err instanceof Error ? err.message : '解析 CSV 失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleImport = async () => {
    if (validRows.length === 0) return;
    setImporting(true);
    try {
      const normalizedRows = autoStandardize
        ? validRows.map((r) => ({
            ...r,
            value: standardizeComponentValue(r.value, r.type) || r.value,
          }))
        : validRows;
      await onImportRows(normalizedRows);
      setRows([]);
      setFileName('');
      onClose();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : '批量导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/50 dark:bg-black/70 backdrop-blur-[1px]">
      <div className="w-full max-w-3xl max-h-[calc(88vh-var(--safe-top)-var(--safe-bottom))] flex flex-col bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-[#233044]">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              Excel / CSV 批量导入元件
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              支持导入含有类型、封装、元件值、精度、货位号及库存数量的表格
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>选择 CSV 文件</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              {fileName && (
                <span className="text-xs text-slate-700 dark:text-slate-300 font-mono-tabular truncate max-w-[200px]">
                  {fileName}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={downloadCsvTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-accent" />
              <span>下载标准 CSV 模板</span>
            </button>
          </div>

          {parseError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>校验通过 {validRows.length} 条</span>
                  </span>
                  {invalidRows.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                      <AlertCircle className="w-4 h-4" />
                      <span>存在异常将跳过 {invalidRows.length} 条</span>
                    </span>
                  )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoStandardize}
                    onChange={(e) => setAutoStandardize(e.target.checked)}
                    className="rounded border-slate-300 dark:border-[#2B3B52] accent-[var(--accent-bg)]"
                  />
                  <span>导入时自动标准化单位（如 104→0.1µF、103→10kΩ）</span>
                </label>
              </div>

              <div className="border border-slate-200 dark:border-[#233044] rounded-lg overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 dark:bg-[#0B1117] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#233044]">
                    <tr>
                      <th className="px-3 py-2 font-medium">行</th>
                      <th className="px-3 py-2 font-medium">类型</th>
                      <th className="px-3 py-2 font-medium">封装</th>
                      <th className="px-3 py-2 font-medium">元件值</th>
                      <th className="px-3 py-2 font-medium">精度</th>
                      <th className="px-3 py-2 font-medium">货位号</th>
                      <th className="px-3 py-2 font-medium text-right">库存</th>
                      <th className="px-3 py-2 font-medium">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#233044]">
                    {rows.slice(0, 50).map((r) => {
                      const stdValue = autoStandardize
                        ? standardizeComponentValue(r.value, r.type)
                        : r.value;
                      const changed = Boolean(stdValue && stdValue !== r.value);
                      return (
                        <tr key={r.rowIndex} className="hover:bg-slate-50 dark:hover:bg-[#1A2535]/60">
                          <td className="px-3 py-2 font-mono-tabular text-slate-500">
                            {r.rowIndex}
                          </td>
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-200">
                            {r.type || '-'}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular text-slate-700 dark:text-slate-200">
                            {r.package || '-'}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular text-slate-900 dark:text-slate-100">
                            {changed ? (
                              <span>
                                <span className="text-slate-400 line-through mr-1">{r.value}</span>
                                <span className="text-accent font-medium">{stdValue}</span>
                              </span>
                            ) : (
                              r.value || '-'
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular text-slate-600 dark:text-slate-300">
                            {r.tolerance}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular text-accent">
                            {r.binCode || '-'}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular text-right text-slate-800 dark:text-slate-200">
                            {r.quantity}
                          </td>
                          <td className="px-3 py-2">
                            {r.error ? (
                              <span className="text-rose-600 dark:text-rose-400">{r.error}</span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400">可导入</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {rows.length > 50 && (
                <p className="text-xs text-slate-500">
                  仅预览前 50 行，提交时将导入全部 {validRows.length} 条有效记录。
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-[#233044]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap shrink-0"
          >
            取消
          </button>
          <button
            type="button"
            disabled={validRows.length === 0 || importing}
            onClick={handleImport}
            className="px-5 py-2 rounded-lg btn-accent text-sm font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            {importing ? '正在写入库存...' : `导入 ${validRows.length} 条元件`}
          </button>
        </div>
      </div>
    </div>
  );
}
