import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Lightbulb,
  Loader2,
  MapPin,
  PackageCheck,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ComponentItem, Esp32Config } from '../types/inventory';
import {
  blinkEsp32Locator,
  dispatchEsp32Locator,
  type TemplateContext,
} from '../utils/esp32Dispatch';
import { addSystemLog } from '../utils/systemLogger';

interface PutAwayConfirmModalProps {
  open: boolean;
  componentSummary: string;
  binCode: string;
  quantityText: string;
  esp32Config: Esp32Config;
  componentMeta?: Partial<
    Pick<ComponentItem, 'type' | 'package' | 'value' | 'tolerance' | 'partNumber' | 'quantity'>
  >;
  titleText?: string;
  instructionText?: string;
  confirmButtonText?: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function PutAwayConfirmModal({
  open,
  componentSummary,
  binCode,
  quantityText,
  esp32Config,
  componentMeta,
  titleText,
  instructionText,
  confirmButtonText,
  onCancel,
  onConfirm,
}: PutAwayConfirmModalProps) {
  const [lightPhase, setLightPhase] = useState<'idle' | 'blinking' | 'lit' | 'unconfigured' | 'error'>('idle');
  const [lightMsg, setLightMsg] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const triggeredLightRef = useRef(false);

  const buildCtx = useCallback(
    (): Omit<TemplateContext, 'mode'> => ({
      binCode: binCode.trim(),
      colorHex: esp32Config.defaultColorHex || '#14B8A6',
      duration: esp32Config.durationSec || 15,
      type: componentMeta?.type || '贴片元件',
      packageName: componentMeta?.package || '0603',
      value: componentMeta?.value || componentSummary,
      tolerance: componentMeta?.tolerance || '通用',
      partNumber: componentMeta?.partNumber || '',
      quantity: componentMeta?.quantity ?? 0,
    }),
    [binCode, componentMeta, componentSummary, esp32Config.defaultColorHex, esp32Config.durationSec]
  );

  const triggerBlink = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    if (!esp32Config.endpointUrl.trim()) {
      setLightPhase('unconfigured');
      setLightMsg('未配置 ESP32 灯光控制器，请对照货位号手动放入');
      triggeredLightRef.current = false;
      return;
    }

    setLightPhase('blinking');
    setLightMsg(`正在闪烁库位 ${binCode} 指示灯...`);
    triggeredLightRef.current = true;

    const res = await blinkEsp32Locator(esp32Config, buildCtx(), {
      signal: ctrl.signal,
      flashes: 2,
    });

    if (ctrl.signal.aborted) return;

    if (res.status === 'error') {
      setLightPhase('error');
      setLightMsg(`灯光提示未达：${res.message}（可手动确认放入）`);
      addSystemLog('warn', 'esp32', `入库库位 ${binCode} 闪灯失败`, res.message);
    } else {
      setLightPhase('lit');
      setLightMsg(`库位 ${binCode} 指示灯已闪烁并点亮定位`);
      addSystemLog('info', 'esp32', `入库引导闪烁库位 ${binCode}`, `${componentSummary} · ${res.latencyMs}ms`);
    }
  }, [binCode, buildCtx, componentSummary, esp32Config]);

  const triggerBlinkRef = useRef(triggerBlink);
  triggerBlinkRef.current = triggerBlink;

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setSubmitError(null);
    setConfirming(false);
    void triggerBlinkRef.current();
    return () => {
      abortRef.current?.abort();
    };
  }, [open, binCode]);

  const turnOffLightSilently = useCallback(() => {
    if (!triggeredLightRef.current || !esp32Config.endpointUrl.trim()) return;
    triggeredLightRef.current = false;
    void dispatchEsp32Locator(esp32Config, { ...buildCtx(), mode: 'off' }).catch(() => {});
  }, [buildCtx, esp32Config]);

  if (!open) return null;

  const handleCancelClick = () => {
    abortRef.current?.abort();
    turnOffLightSilently();
    onCancel();
  };

  const handleConfirmClick = async () => {
    abortRef.current?.abort();
    setSubmitError(null);
    setConfirming(true);
    try {
      await onConfirm();
      turnOffLightSilently();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '正式入库失败，请重试');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/65 backdrop-blur-[2px]">
      <div className="w-full max-w-md bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#233044]">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-accent" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {titleText || '放料入库确认'}
            </h3>
          </div>
          <button
            type="button"
            disabled={confirming}
            onClick={handleCancelClick}
            aria-label="取消入库"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-4 rounded-xl bg-accent-soft border border-accent/40 space-y-2">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-50 leading-relaxed">
              {instructionText ? (
                instructionText
              ) : (
                <>
                  请将 <strong className="text-accent">{componentSummary}</strong>（{quantityText}）放入以下库位中，放好后点击确定正式入库：
                </>
              )}
            </p>
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-[#0B1117] border border-accent/40">
                <MapPin className="w-4 h-4 text-accent shrink-0" />
                <span className="text-xl font-bold font-mono-tabular tracking-wider text-accent">
                  {binCode}
                </span>
              </div>

              {esp32Config.endpointUrl.trim() && (
                <button
                  type="button"
                  disabled={lightPhase === 'blinking' || confirming}
                  onClick={() => void triggerBlink()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#0B1117] border border-slate-200 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2535] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-accent ${lightPhase === 'blinking' ? 'animate-spin' : ''}`} />
                  <span>再次闪灯</span>
                </button>
              )}
            </div>
          </div>

          <div
            className={`flex items-center gap-2.5 p-3 rounded-xl border text-xs ${
              lightPhase === 'lit' || lightPhase === 'blinking'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : lightPhase === 'error'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-300'
            }`}
          >
            {lightPhase === 'blinking' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : lightPhase === 'lit' ? (
              <Lightbulb className="w-4 h-4 shrink-0" />
            ) : lightPhase === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Lightbulb className="w-4 h-4 shrink-0 text-slate-400" />
            )}
            <span className="leading-relaxed">{lightMsg}</span>
          </div>

          {submitError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-[#233044]">
            <button
              type="button"
              disabled={confirming}
              onClick={handleCancelClick}
              className="min-h-[42px] px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
            >
              返回修改
            </button>
            <button
              type="button"
              disabled={confirming}
              onClick={() => void handleConfirmClick()}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 rounded-lg btn-accent text-sm font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {confirming ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{confirming ? '正在入库...' : confirmButtonText || '已放入，确认正式入库'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
