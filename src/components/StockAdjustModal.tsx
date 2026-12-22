import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X, ArrowDownToLine, ArrowUpFromLine, Sliders } from 'lucide-react';
import type { ComponentItem, Esp32Config, StockAction } from '../types/inventory';
import { PutAwayConfirmModal } from './PutAwayConfirmModal';
import { FIELD_LIMITS } from '../utils/validation';

interface StockAdjustModalProps {
  open: boolean;
  item: ComponentItem | null;
  initialAction?: StockAction;
  esp32Config: Esp32Config;
  onClose: () => void;
  onConfirm: (
    item: ComponentItem,
    action: StockAction,
    newQty: number,
    delta: number,
    reason: string
  ) => Promise<void>;
}

export function StockAdjustModal({
  open,
  item,
  initialAction = 'OUT',
  esp32Config,
  onClose,
  onConfirm,
}: StockAdjustModalProps) {
  const [action, setAction] = useState<StockAction>(initialAction);
  const [amount, setAmount] = useState('10');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingPutAway, setPendingPutAway] = useState<{
    newQty: number;
    delta: number;
    reason: string;
  } | null>(null);

  const lastInitKeyRef = useRef('');

  useEffect(() => {
    if (!open || !item) {
      lastInitKeyRef.current = '';
      return;
    }
    const initKey = `${item.id}:${initialAction}`;
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;
    setAction(initialAction);
    setAmount(initialAction === 'ADJUST' ? String(item.quantity) : '10');
    setReason('');
    setErrorMsg(null);
    setPendingPutAway(null);
  }, [open, item, initialAction]);

  if (!open || !item) return null;

  const parsedNum = Math.round(Number(amount));
  const validNum = Number.isFinite(parsedNum) && parsedNum >= 0;

  let afterQty = item.quantity;
  let delta = 0;

  if (validNum) {
    if (action === 'IN') {
      afterQty = Math.min(FIELD_LIMITS.maxQty, item.quantity + parsedNum);
      delta = afterQty - item.quantity;
    } else if (action === 'OUT') {
      afterQty = item.quantity - parsedNum;
      delta = -parsedNum;
    } else {
      afterQty = Math.min(FIELD_LIMITS.maxQty, parsedNum);
      delta = afterQty - item.quantity;
    }
  }

  const handleActionSwitch = (next: StockAction) => {
    setAction(next);
    setErrorMsg(null);
    if (next === 'ADJUST') {
      setAmount(String(item.quantity));
    } else {
      setAmount('10');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!validNum) {
      setErrorMsg('请输入有效的非负整数。');
      return;
    }
    if ((action === 'IN' || action === 'OUT') && parsedNum <= 0) {
      setErrorMsg('入库或出库数量必须大于 0。');
      return;
    }
    if (afterQty < 0) {
      setErrorMsg(`当前库存仅剩 ${item.quantity}，无法出库 ${parsedNum}。`);
      return;
    }
    if (action === 'ADJUST' && afterQty === item.quantity) {
      setErrorMsg('调整后的数量与当前库存一致，无需提交。');
      return;
    }

    const defaultReason =
      action === 'IN'
        ? '采购入库'
        : action === 'OUT'
          ? '实验焊接领料'
          : '盘点库存调整';
    const finalReason = (reason.trim() || defaultReason).slice(0, FIELD_LIMITS.reasonMax);

    if (action === 'IN') {
      setPendingPutAway({ newQty: afterQty, delta, reason: finalReason });
      return;
    }

    setSubmitting(true);
    try {
      await onConfirm(item, action, afterQty, delta, finalReason);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '库存更新失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPutAway = async () => {
    if (!pendingPutAway || !item) return;
    await onConfirm(item, 'IN', pendingPutAway.newQty, pendingPutAway.delta, pendingPutAway.reason);
    setPendingPutAway(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/50 dark:bg-black/70 backdrop-blur-[1px]">
      <div className="w-full max-w-md bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#233044]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
              库存作业 · {item.value}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {item.type} · {item.package} · 货位 {item.binCode}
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* 3-Mode Action Switch */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
            <button
              type="button"
              onClick={() => handleActionSwitch('IN')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                action === 'IN'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
              }`}
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>入库</span>
            </button>
            <button
              type="button"
              onClick={() => handleActionSwitch('OUT')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                action === 'OUT'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>出库</span>
            </button>
            <button
              type="button"
              onClick={() => handleActionSwitch('ADJUST')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                action === 'ADJUST'
                  ? 'bg-accent-soft text-accent border border-accent'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>库存调整</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
              {errorMsg}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {action === 'IN'
                ? '本次入库数量'
                : action === 'OUT'
                  ? '本次出库数量'
                  : '盘点后实际总数量'}
            </label>
            <input
              type="number"
              min={0}
              max={FIELD_LIMITS.maxQty}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-base font-mono-tabular text-slate-900 dark:text-slate-50 focus:outline-none focus:border-[var(--accent-bg)]"
            />
          </div>

          {/* Preview Box */}
          <div className="flex items-center justify-between px-4 py-3 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] text-xs">
            <span className="text-slate-500 dark:text-slate-400">库存变化预览</span>
            <div className="flex items-center gap-2 font-mono-tabular">
              <span className="text-slate-700 dark:text-slate-300">{item.quantity}</span>
              <span className="text-slate-400 dark:text-slate-500">→</span>
              <span
                className={
                  afterQty < 0
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : afterQty <= item.minStock
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-accent font-semibold'
                }
              >
                {validNum ? afterQty : '-'}
              </span>
              {validNum && delta !== 0 && (
                <span
                  className={
                    delta > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  ({delta > 0 ? `+${delta}` : delta})
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              操作备注 / 用途说明
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                action === 'IN'
                  ? '如：立创商城采购补货'
                  : action === 'OUT'
                    ? '如：ESP32 底板焊接消耗'
                    : '如：抽屉盘点实测修正'
              }
              maxLength={FIELD_LIMITS.reasonMax}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap shrink-0"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg btn-accent text-sm font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              {submitting ? '正在提交...' : '确认提交'}
            </button>
          </div>
        </form>
      </div>

      <PutAwayConfirmModal
        open={Boolean(pendingPutAway)}
        componentSummary={`${item.type} · ${item.package} · ${item.value}`}
        binCode={item.binCode}
        quantityText={pendingPutAway ? `+${pendingPutAway.delta} 件` : ''}
        esp32Config={esp32Config}
        componentMeta={{
          type: item.type,
          package: item.package,
          value: item.value,
          tolerance: item.tolerance,
          partNumber: item.partNumber,
          quantity: pendingPutAway?.newQty ?? item.quantity,
        }}
        onCancel={() => setPendingPutAway(null)}
        onConfirm={handleConfirmPutAway}
      />
    </div>
  );
}
