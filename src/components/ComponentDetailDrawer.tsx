import { useEffect, useState } from 'react';
import {
  X,
  Lightbulb,
  PowerOff,
  Pencil,
  Trash2,
  ArrowRightLeft,
  Image as ImageIcon,
  AlertTriangle,
} from 'lucide-react';
import {
  ESP32_RGB_PRESETS,
  type ComponentItem,
  type StockAction,
} from '../types/inventory';
import { isValidHttpUrl } from '../utils/validation';
import { parseAndStandardizeValue } from '../utils/componentValue';

interface ComponentDetailDrawerProps {
  item: ComponentItem | null;
  photoData: string | null;
  photoLoading: boolean;
  defaultColorHex: string;
  dispatchingId: string | null;
  onClose: () => void;
  onLocateOn: (item: ComponentItem, colorHex: string) => Promise<void>;
  onLocateOff: (item: ComponentItem) => Promise<void>;
  onOpenStock: (item: ComponentItem, action: StockAction) => void;
  onEdit: (item: ComponentItem) => void;
  onDelete: (item: ComponentItem) => Promise<void>;
}

export function ComponentDetailDrawer({
  item,
  photoData,
  photoLoading,
  defaultColorHex,
  dispatchingId,
  onClose,
  onLocateOn,
  onLocateOff,
  onOpenStock,
  onEdit,
  onDelete,
}: ComponentDetailDrawerProps) {
  const [selectedColor, setSelectedColor] = useState(defaultColorHex);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setSelectedColor(defaultColorHex);
    setConfirmDelete(false);
    setDeleting(false);
  }, [item?.id, defaultColorHex]);

  if (!item) return null;

  const isLowStock = item.quantity <= item.minStock;
  const isOutOfStock = item.quantity === 0;
  const isLocating = dispatchingId === item.id;
  const parsedValue = parseAndStandardizeValue(item.value, item.type);

  const displayPhoto =
    photoData || (item.photoUrl && isValidHttpUrl(item.photoUrl) ? item.photoUrl : null);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(item);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 dark:bg-black/65 backdrop-blur-[1px]">
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="w-full max-w-md h-full pt-[var(--safe-top)] pb-[var(--safe-bottom)] overflow-y-auto bg-white dark:bg-[#141D29] border-l border-slate-200 dark:border-[#233044] flex flex-col shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#233044] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {item.type} · {item.package}
            </p>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50 font-mono-tabular truncate">
              {item.value}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 p-6 space-y-6">
          {/* 实物照片预览区 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>元件实物照片</span>
              {item.hasPhoto && !photoLoading && photoData && (
                <span>已本地保存</span>
              )}
            </div>
            <div className="w-full h-52 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] flex items-center justify-center overflow-hidden">
              {photoLoading ? (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  正在加载实物图片...
                </span>
              ) : displayPhoto ? (
                <img
                  src={displayPhoto}
                  alt={`${item.type} ${item.value} 实物照片`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-400 dark:text-slate-500">
                  <ImageIcon className="w-7 h-7" />
                  <span className="text-xs">暂未上传实物图片</span>
                </div>
              )}
            </div>
          </div>

          {/* ESP32 RGB 亮灯定位控制区 */}
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                ESP32 RGB 货位指示灯
              </span>
              <span className="font-mono-tabular text-sm font-semibold text-accent">
                货位 {item.binCode}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">指示灯颜色</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {ESP32_RGB_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    onClick={() => setSelectedColor(preset.hex)}
                    style={{ backgroundColor: preset.hex }}
                    className={`w-5 h-5 rounded-full border cursor-pointer transition-transform ${
                      selectedColor.toLowerCase() === preset.hex.toLowerCase()
                        ? 'border-slate-900 dark:border-white scale-110'
                        : 'border-slate-300 dark:border-slate-700 opacity-80 hover:opacity-100'
                    }`}
                  />
                ))}
                <input
                  type="color"
                  aria-label="自定义 RGB 颜色"
                  value={selectedColor}
                  onChange={(e) => setSelectedColor(e.target.value)}
                  className="w-6 h-6 rounded bg-transparent border border-slate-300 dark:border-[#2B3B52] cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={isLocating}
                onClick={() => onLocateOn(item, selectedColor)}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>{isLocating ? '正在发送...' : '亮灯定位'}</span>
              </button>
              <button
                type="button"
                disabled={isLocating}
                onClick={() => onLocateOff(item)}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <PowerOff className="w-3.5 h-3.5" />
                <span>熄灭指示灯</span>
              </button>
            </div>
          </div>

          {/* 规格明细 */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400">
              核心参数与库存信息
            </h3>
            <dl className="divide-y divide-slate-200 dark:divide-[#233044] border border-slate-200 dark:border-[#233044] rounded-lg bg-slate-50/70 dark:bg-[#0B1117]/60 text-sm">
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">元件类型</dt>
                <dd className="text-slate-900 dark:text-slate-100">{item.type}</dd>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">元件封装</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-mono-tabular">{item.package}</dd>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">元件值</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-mono-tabular">{item.value}</dd>
              </div>
              {parsedValue && parsedValue.aliases.length > 0 && (
                <div className="flex justify-between px-4 py-2.5 gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">等效换算</dt>
                  <dd className="text-accent font-mono-tabular text-xs text-right">
                    {parsedValue.aliases.join(' · ')}
                  </dd>
                </div>
              )}
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">元件精度</dt>
                <dd className="text-slate-900 dark:text-slate-100 font-mono-tabular">{item.tolerance}</dd>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">货位号</dt>
                <dd className="text-accent font-mono-tabular font-semibold">{item.binCode}</dd>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">当前库存 / 阈值</dt>
                <dd className="font-mono-tabular flex items-center gap-2">
                  <span
                    className={
                      isOutOfStock
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : isLowStock
                          ? 'text-amber-600 dark:text-amber-400 font-semibold'
                          : 'text-slate-900 dark:text-slate-100 font-semibold'
                    }
                  >
                    {item.quantity}
                  </span>
                  <span className="text-slate-500">/ {item.minStock}</span>
                  {isOutOfStock ? (
                    <span className="text-xs text-rose-600 dark:text-rose-400">缺货</span>
                  ) : isLowStock ? (
                    <span className="text-xs text-amber-600 dark:text-amber-400">低库存</span>
                  ) : null}
                </dd>
              </div>
              {item.partNumber && (
                <div className="flex justify-between px-4 py-2.5 gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">物料编码</dt>
                  <dd className="text-slate-800 dark:text-slate-200 font-mono-tabular text-right break-all">
                    {item.partNumber}
                  </dd>
                </div>
              )}
              {item.brand && (
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-500 dark:text-slate-400">品牌</dt>
                  <dd className="text-slate-800 dark:text-slate-200">{item.brand}</dd>
                </div>
              )}
              {item.notes && (
                <div className="px-4 py-2.5 space-y-1">
                  <dt className="text-slate-500 dark:text-slate-400 text-xs">备注</dt>
                  <dd className="text-slate-800 dark:text-slate-200 text-xs leading-relaxed">
                    {item.notes}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>

        {/* 底部操作区 */}
        <div className="p-4 border-t border-slate-200 dark:border-[#233044] bg-slate-50 dark:bg-[#101722] space-y-3">
          {confirmDelete ? (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>确认删除「{item.value}」及关联实物照片？此操作不可撤销。</span>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 cursor-pointer"
                >
                  {deleting ? '删除中...' : '确认删除'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenStock(item, 'OUT')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-accent" />
                <span>出入库 / 调整</span>
              </button>
              <button
                type="button"
                onClick={() => onEdit(item)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#233247] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>编辑</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="删除元件"
                className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
