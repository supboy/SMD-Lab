import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { X, Plus, Upload, Trash2, Image as ImageIcon, Sparkles, Camera, Lightbulb, PackagePlus } from 'lucide-react';
import type { ComponentItem, Esp32Config } from '../types/inventory';
import type { OcrDraftForForm } from './CameraOcrModal';
import { PutAwayConfirmModal } from './PutAwayConfirmModal';
import { compressComponentImage } from '../utils/imageCompress';
import { FIELD_LIMITS, isValidHttpUrl } from '../utils/validation';
import {
  detectValueDomain,
  findMatchingInventoryItems,
  parseAndStandardizeValue,
  standardizeComponentValue,
} from '../utils/componentValue';
import {
  clearLastEntryDefaults,
  getLastEntryDefaults,
  saveLastEntryDefaults,
} from '../utils/lastEntryDefaults';
import { suggestNextBinCode } from '../utils/binCodeHelper';

export interface ComponentFormPayload {
  type: string;
  package: string;
  value: string;
  tolerance: string;
  binCode: string;
  partNumber: string;
  brand: string;
  quantity: number;
  minStock: number;
  photoUrl: string;
  notes: string;
  photoData: string | null; // non-null means new/existing base64 thumbnail; '' means cleared
  photoChanged: boolean;
}

interface ComponentFormModalProps {
  open: boolean;
  editingItem: ComponentItem | null;
  initialDraft?: OcrDraftForForm | null;
  initialPhotoData: string | null;
  existingItems: ComponentItem[];
  esp32Config: Esp32Config;
  allTypes: string[];
  allPackages: string[];
  allTolerances: string[];
  onClose: () => void;
  onOpenOcrScan?: () => void;
  onAddCustomType: (val: string) => Promise<void>;
  onAddCustomPackage: (val: string) => Promise<void>;
  onAddCustomTolerance: (val: string) => Promise<void>;
  onSubmit: (payload: ComponentFormPayload) => Promise<void>;
  onInboundExisting?: (
    item: ComponentItem,
    addQty: number,
    photoData: string | null,
    reason?: string
  ) => Promise<void>;
  onLocateExisting?: (item: ComponentItem) => Promise<void>;
}

export function ComponentFormModal({
  open,
  editingItem,
  initialDraft,
  initialPhotoData,
  existingItems,
  esp32Config,
  allTypes,
  allPackages,
  allTolerances,
  onClose,
  onOpenOcrScan,
  onAddCustomType,
  onAddCustomPackage,
  onAddCustomTolerance,
  onSubmit,
  onInboundExisting,
  onLocateExisting,
}: ComponentFormModalProps) {
  const [type, setType] = useState(allTypes[0] || '贴片电容');
  const [pkg, setPkg] = useState(allPackages[2] || '0603');
  const [value, setValue] = useState('');
  const [tolerance, setTolerance] = useState(allTolerances[2] || '±1%');
  const [binCode, setBinCode] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const [brand, setBrand] = useState('');
  const [quantity, setQuantity] = useState('100');
  const [minStock, setMinStock] = useState('20');
  const [photoUrl, setPhotoUrl] = useState('');
  const [notes, setNotes] = useState('');

  const [photoData, setPhotoData] = useState<string | null>(null);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [compressing, setCompressing] = useState(false);

  const [addingType, setAddingType] = useState(false);
  const [newTypeText, setNewTypeText] = useState('');
  const [addingPkg, setAddingPkg] = useState(false);
  const [newPkgText, setNewPkgText] = useState('');
  const [addingTol, setAddingTol] = useState(false);
  const [newTolText, setNewTolText] = useState('');

  const [autoStandardize, setAutoStandardize] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasBatchMemory, setHasBatchMemory] = useState(false);
  const [forceCreateNew, setForceCreateNew] = useState(false);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [pendingPutAway, setPendingPutAway] = useState<
    | {
        mode: 'create';
        payload: ComponentFormPayload;
        continueNext: boolean;
      }
    | {
        mode: 'merge';
        existing: ComponentItem;
        addQty: number;
        photoData: string | null;
        formSnapshot: {
          type: string;
          packageName: string;
          tolerance: string;
          brand: string;
          quantity: number;
          minStock: number;
          notes: string;
        };
        continueNext: boolean;
      }
    | null
  >(null);

  const wasOpenRef = useRef(false);
  const lastEditIdRef = useRef<string | null>(null);
  const lastDraftRef = useRef<OcrDraftForForm | null | undefined>(null);
  const existingItemsRef = useRef(existingItems);
  existingItemsRef.current = existingItems;
  const allTypesRef = useRef(allTypes);
  allTypesRef.current = allTypes;
  const allPackagesRef = useRef(allPackages);
  allPackagesRef.current = allPackages;
  const allTolerancesRef = useRef(allTolerances);
  allTolerancesRef.current = allTolerances;
  const initialPhotoDataRef = useRef(initialPhotoData);
  initialPhotoDataRef.current = initialPhotoData;

  const valueDomain = useMemo(() => detectValueDomain(type), [type]);
  const parsedValuePreview = useMemo(
    () => parseAndStandardizeValue(value, type),
    [value, type]
  );

  const matchResults = useMemo(
    () =>
      editingItem
        ? []
        : findMatchingInventoryItems(existingItems, {
            type,
            packageName: pkg,
            value,
            tolerance,
          }),
    [editingItem, existingItems, type, pkg, value, tolerance]
  );

  const compatibleMatches = useMemo(
    () => matchResults.filter((m) => m.canAutoMerge),
    [matchResults]
  );
  const suffixConflicts = useMemo(
    () => matchResults.filter((m) => m.matchKind === 'suffix-mismatch'),
    [matchResults]
  );
  const activeMatch = useMemo(() => {
    if (compatibleMatches.length === 0) return null;
    if (selectedMatchId) {
      const found = compatibleMatches.find((m) => m.item.id === selectedMatchId);
      if (found) return found;
    }
    return compatibleMatches[0];
  }, [compatibleMatches, selectedMatchId]);

  const isMergeMode = Boolean(
    !editingItem && activeMatch && !forceCreateNew && onInboundExisting
  );

  useEffect(() => {
    setForceCreateNew(false);
    setSelectedMatchId(null);
  }, [type, pkg, value]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastEditIdRef.current = null;
      lastDraftRef.current = null;
      return;
    }

    const editId = editingItem?.id ?? null;
    const isOpening = !wasOpenRef.current;
    const editTargetChanged = editId !== lastEditIdRef.current;
    const draftChanged = Boolean(initialDraft && initialDraft !== lastDraftRef.current);

    if (!isOpening && !editTargetChanged && !draftChanged) {
      return;
    }

    wasOpenRef.current = true;
    lastEditIdRef.current = editId;
    lastDraftRef.current = initialDraft ?? null;

    const itemsSnapshot = existingItemsRef.current;
    const typesSnapshot = allTypesRef.current;
    const packagesSnapshot = allPackagesRef.current;
    const tolerancesSnapshot = allTolerancesRef.current;
    const saved = getLastEntryDefaults();
    setHasBatchMemory(Boolean(saved));

    if (editingItem) {
      setType(editingItem.type);
      setPkg(editingItem.package);
      setValue(editingItem.value);
      setTolerance(editingItem.tolerance || '通用');
      setBinCode(editingItem.binCode);
      setPartNumber(editingItem.partNumber);
      setBrand(editingItem.brand);
      setQuantity(String(editingItem.quantity));
      setMinStock(String(editingItem.minStock));
      setPhotoUrl(editingItem.photoUrl || '');
      setNotes(editingItem.notes);
      setPhotoData(initialPhotoDataRef.current);
      setPhotoChanged(false);
    } else if (initialDraft) {
      setType(initialDraft.type || saved?.type || typesSnapshot[0] || '贴片电容');
      setPkg(initialDraft.packageName || saved?.packageName || '0603');
      setValue(initialDraft.value || '');
      setTolerance(initialDraft.tolerance || saved?.tolerance || '±1%');
      setBinCode(suggestNextBinCode(itemsSnapshot, saved?.lastBinCode));
      setPartNumber(initialDraft.partNumber || '');
      setBrand(initialDraft.brand || saved?.brand || '');
      setQuantity(String(initialDraft.quantity ?? saved?.quantity ?? 50));
      setMinStock(String(saved?.minStock ?? 10));
      setPhotoUrl('');
      setNotes(initialDraft.notes || saved?.notes || '');
      setPhotoData(initialDraft.photoData);
      setPhotoChanged(Boolean(initialDraft.photoData));
    } else {
      setType(saved?.type || typesSnapshot[0] || '贴片电容');
      setPkg(
        saved?.packageName ||
          (packagesSnapshot.includes('0603') ? '0603' : packagesSnapshot[0] || '0603')
      );
      setValue('');
      setTolerance(
        saved?.tolerance ||
          (tolerancesSnapshot.includes('±1%') ? '±1%' : tolerancesSnapshot[0] || '±1%')
      );
      setBinCode(suggestNextBinCode(itemsSnapshot, saved?.lastBinCode));
      setPartNumber('');
      setBrand(saved?.brand || '');
      setQuantity(String(saved?.quantity ?? 50));
      setMinStock(String(saved?.minStock ?? 10));
      setPhotoUrl('');
      setNotes(saved?.notes || '');
      setPhotoData(null);
      setPhotoChanged(false);
    }
    setForceCreateNew(false);
    setSelectedMatchId(null);
    setErrorMsg(null);
    setPendingPutAway(null);
    setAddingType(false);
    setAddingPkg(false);
    setAddingTol(false);
  }, [open, editingItem, initialDraft]);

  if (!open) return null;

  const handlePhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressing(true);
    setErrorMsg(null);
    try {
      const compressed = await compressComponentImage(file);
      setPhotoData(compressed);
      setPhotoChanged(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '图片处理失败');
    } finally {
      setCompressing(false);
      e.target.value = '';
    }
  };

  const handleConfirmNewType = async () => {
    const trimmed = newTypeText.trim();
    if (!trimmed) return;
    if (trimmed.length > FIELD_LIMITS.typeMax) {
      setErrorMsg(`类型名称不能超过 ${FIELD_LIMITS.typeMax} 个字符`);
      return;
    }
    await onAddCustomType(trimmed);
    setType(trimmed);
    setNewTypeText('');
    setAddingType(false);
  };

  const handleConfirmNewPkg = async () => {
    const trimmed = newPkgText.trim();
    if (!trimmed) return;
    if (trimmed.length > FIELD_LIMITS.packageMax) {
      setErrorMsg(`封装名称不能超过 ${FIELD_LIMITS.packageMax} 个字符`);
      return;
    }
    await onAddCustomPackage(trimmed);
    setPkg(trimmed);
    setNewPkgText('');
    setAddingPkg(false);
  };

  const handleConfirmNewTol = async () => {
    const trimmed = newTolText.trim();
    if (!trimmed) return;
    if (trimmed.length > FIELD_LIMITS.toleranceMax) {
      setErrorMsg(`精度标识不能超过 ${FIELD_LIMITS.toleranceMax} 个字符`);
      return;
    }
    await onAddCustomTolerance(trimmed);
    setTolerance(trimmed);
    setNewTolText('');
    setAddingTol(false);
  };

  const submitComponent = async (continueNext: boolean) => {
    setErrorMsg(null);

    const cleanType = type.trim();
    const cleanPkg = pkg.trim();
    const cleanValue = value.trim();
    const cleanTolerance = tolerance.trim() || '通用';
    const cleanBin = binCode.trim();
    const cleanPhotoUrl = photoUrl.trim();
    const parsedQty = Math.round(Number(quantity));
    const parsedMin = Math.round(Number(minStock));

    if (isMergeMode && activeMatch) {
      if (!cleanType || !cleanPkg || !cleanValue) {
        setErrorMsg('请填写元件类型、封装和元件值。');
        return;
      }
      if (!Number.isFinite(parsedQty) || parsedQty < 1 || parsedQty > FIELD_LIMITS.maxQty) {
        setErrorMsg('合并入库到已有货位时，入库数量需为 1 到 10,000,000 之间的整数。');
        return;
      }
      setPendingPutAway({
        mode: 'merge',
        existing: activeMatch.item,
        addQty: parsedQty,
        photoData: !activeMatch.item.hasPhoto ? photoData : null,
        formSnapshot: {
          type: cleanType.slice(0, FIELD_LIMITS.typeMax),
          packageName: cleanPkg.slice(0, FIELD_LIMITS.packageMax),
          tolerance: cleanTolerance.slice(0, FIELD_LIMITS.toleranceMax),
          brand: brand.trim().slice(0, FIELD_LIMITS.brandMax),
          quantity: parsedQty,
          minStock: Number.isFinite(parsedMin) && parsedMin >= 0 ? parsedMin : 10,
          notes: notes.trim().slice(0, FIELD_LIMITS.notesMax),
        },
        continueNext,
      });
      return;
    }

    if (!cleanType || !cleanPkg || !cleanValue || !cleanBin) {
      setErrorMsg('请填写元件类型、封装、元件值和货位号。');
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty < 0 || parsedQty > FIELD_LIMITS.maxQty) {
      setErrorMsg('当前库存必须是 0 到 10,000,000 之间的整数。');
      return;
    }
    if (!Number.isFinite(parsedMin) || parsedMin < 0 || parsedMin > FIELD_LIMITS.maxQty) {
      setErrorMsg('低库存预警阈值必须是 0 到 10,000,000 之间的整数。');
      return;
    }
    if (!isValidHttpUrl(cleanPhotoUrl)) {
      setErrorMsg('外部图片链接需以 http:// 或 https:// 开头。');
      return;
    }

    const finalValue = autoStandardize
      ? standardizeComponentValue(cleanValue, cleanType)
      : cleanValue;

    const payload: ComponentFormPayload = {
      type: cleanType.slice(0, FIELD_LIMITS.typeMax),
      package: cleanPkg.slice(0, FIELD_LIMITS.packageMax),
      value: finalValue.slice(0, FIELD_LIMITS.valueMax),
      tolerance: cleanTolerance.slice(0, FIELD_LIMITS.toleranceMax),
      binCode: cleanBin.slice(0, FIELD_LIMITS.binCodeMax),
      partNumber: partNumber.trim().slice(0, FIELD_LIMITS.partNumberMax),
      brand: brand.trim().slice(0, FIELD_LIMITS.brandMax),
      quantity: parsedQty,
      minStock: parsedMin,
      photoUrl: cleanPhotoUrl,
      notes: notes.trim().slice(0, FIELD_LIMITS.notesMax),
      photoData,
      photoChanged,
    };

    if (!editingItem) {
      setPendingPutAway({ mode: 'create', payload, continueNext });
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存元件失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPutAway = async () => {
    if (!pendingPutAway) return;
    if (pendingPutAway.mode === 'merge' && onInboundExisting) {
      const { existing, addQty, photoData: mergePhoto, formSnapshot, continueNext } = pendingPutAway;
      await onInboundExisting(existing, addQty, mergePhoto, '手动入库累加（合并至已有货位）');
      // Intentionally preserve existing lastBinCode so the next brand-new component keeps auto-incrementing
      saveLastEntryDefaults({
        type: formSnapshot.type,
        packageName: formSnapshot.packageName,
        tolerance: formSnapshot.tolerance,
        brand: formSnapshot.brand,
        quantity: formSnapshot.quantity,
        minStock: formSnapshot.minStock,
        notes: formSnapshot.notes,
      });
      setHasBatchMemory(true);
      setPendingPutAway(null);

      if (continueNext) {
        const saved = getLastEntryDefaults();
        setValue('');
        setBinCode(suggestNextBinCode(existingItemsRef.current, saved?.lastBinCode));
        setPartNumber('');
        setPhotoUrl('');
        setPhotoData(null);
        setPhotoChanged(false);
        setForceCreateNew(false);
        setSelectedMatchId(null);
      } else {
        onClose();
      }
      return;
    }

    if (pendingPutAway.mode !== 'create') return;
    const { payload, continueNext } = pendingPutAway;
    await onSubmit(payload);
    saveLastEntryDefaults({
      type: payload.type,
      packageName: payload.package,
      tolerance: payload.tolerance,
      brand: payload.brand,
      quantity: payload.quantity,
      minStock: payload.minStock,
      notes: payload.notes,
      lastBinCode: payload.binCode,
    });
    setHasBatchMemory(true);
    setPendingPutAway(null);

    if (continueNext) {
      setValue('');
      setBinCode(
        suggestNextBinCode([...existingItemsRef.current, { binCode: payload.binCode }], payload.binCode)
      );
      setPartNumber('');
      setPhotoUrl('');
      setPhotoData(null);
      setPhotoChanged(false);
      setForceCreateNew(false);
      setSelectedMatchId(null);
    } else {
      onClose();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitComponent(false);
  };

  const handleClearBatchDefaults = () => {
    clearLastEntryDefaults();
    setHasBatchMemory(false);
    setType(allTypes[0] || '贴片电容');
    setPkg(allPackages.includes('0603') ? '0603' : allPackages[0] || '0603');
    setTolerance(allTolerances.includes('±1%') ? '±1%' : allTolerances[0] || '±1%');
    setBrand('');
    setQuantity('50');
    setMinStock('10');
    setNotes('');
  };

  const previewSrc = photoData || (isValidHttpUrl(photoUrl) && photoUrl.trim() ? photoUrl.trim() : null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] px-4 bg-black/50 dark:bg-black/70 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl max-h-[calc(92vh-var(--safe-top)-var(--safe-bottom))] overflow-y-auto bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl shadow-2xl">
        <div className="flex items-center justify-between gap-2 px-6 py-4 border-b border-slate-200 dark:border-[#233044]">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
            {editingItem ? '编辑贴片元件信息' : '新增贴片元件'}
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            {!editingItem && onOpenOcrScan && (
              <button
                type="button"
                onClick={onOpenOcrScan}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 text-accent" />
                <span>拍照识别填充</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm">
              {errorMsg}
            </div>
          )}

          {!editingItem && activeMatch && onInboundExisting && (
            <div
              className={`p-3.5 rounded-xl border space-y-2.5 ${
                isMergeMode
                  ? 'bg-amber-500/10 border-amber-500/35'
                  : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    <PackagePlus className="w-4 h-4 shrink-0" />
                    <span>
                      {isMergeMode
                        ? `库存已存在同规格元件，将直接入库至货位 ${activeMatch.item.binCode}`
                        : `已切换为新货位建档（库内已有等效货位 ${activeMatch.item.binCode}）`}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono-tabular">
                    {activeMatch.item.type} · {activeMatch.item.package} · {activeMatch.item.value}
                    {activeMatch.item.tolerance && ` · ${activeMatch.item.tolerance}`}
                    {` · 当前库存 ${activeMatch.item.quantity} 件`}
                    {isMergeMode && Number(quantity) > 0
                      ? ` → 入库后 ${activeMatch.item.quantity + Math.round(Number(quantity))} 件`
                      : ''}
                  </div>
                  {activeMatch.conversionLabel && (
                    <div className="text-[11px] text-accent font-mono-tabular">
                      换算等效匹配：{activeMatch.conversionLabel}
                    </div>
                  )}
                  {activeMatch.toleranceMismatch && (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300">
                      提示：当前精度（{tolerance}）与库内记录（{activeMatch.item.tolerance}）不同，如需区分存放可点击右侧「仍按新货位建档」。
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onLocateExisting && isMergeMode && (
                    <button
                      type="button"
                      onClick={() => void onLocateExisting(activeMatch.item)}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-accent" />
                      <span>亮灯核对</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setForceCreateNew((v) => !v)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
                  >
                    {forceCreateNew ? '切换回合并入库' : '仍按新货位建档'}
                  </button>
                </div>
              </div>
              {isMergeMode && compatibleMatches.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-amber-500/20">
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">选择目标货位：</span>
                  {compatibleMatches.map((m) => (
                    <button
                      key={m.item.id}
                      type="button"
                      onClick={() => setSelectedMatchId(m.item.id)}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-mono-tabular cursor-pointer ${
                        activeMatch.item.id === m.item.id
                          ? 'border-[var(--accent-bg)] bg-accent/15 text-accent font-semibold'
                          : 'border-slate-300 dark:border-[#2B3B52] bg-white dark:bg-[#141D29] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {m.item.binCode}（{m.item.quantity}件{m.item.tolerance && m.item.tolerance !== '通用' ? ` · ${m.item.tolerance}` : ''}）
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {!editingItem && !activeMatch && suffixConflicts.length > 0 && (
            <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-800 dark:text-sky-200 text-xs">
              检测到同数值但耐压/规格后缀不同的库存（货位 {suffixConflicts[0].item.binCode}：{suffixConflicts[0].item.value}），将按独立货位建档，避免混放。
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 元件类型 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  元件类型 *
                </label>
                <button
                  type="button"
                  onClick={() => setAddingType((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新增自定义类型</span>
                </button>
              </div>
              {addingType ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTypeText}
                    onChange={(e) => setNewTypeText(e.target.value)}
                    placeholder="如：贴片钽电容"
                    maxLength={FIELD_LIMITS.typeMax}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                  <button
                    type="button"
                    onClick={handleConfirmNewType}
                    className="px-3 py-2 rounded-lg btn-accent text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    确定
                  </button>
                </div>
              ) : (
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                >
                  {Array.from(new Set([type, ...allTypes])).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 元件封装 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  元件封装 *
                </label>
                <button
                  type="button"
                  onClick={() => setAddingPkg((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新增自定义封装</span>
                </button>
              </div>
              {addingPkg ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newPkgText}
                    onChange={(e) => setNewPkgText(e.target.value)}
                    placeholder="如：QFN-32"
                    maxLength={FIELD_LIMITS.packageMax}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                  <button
                    type="button"
                    onClick={handleConfirmNewPkg}
                    className="px-3 py-2 rounded-lg btn-accent text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    确定
                  </button>
                </div>
              ) : (
                <select
                  value={pkg}
                  onChange={(e) => setPkg(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                >
                  {Array.from(new Set([pkg, ...allPackages])).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 元件值 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  元件值 *
                </label>
                {valueDomain !== 'other' && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoStandardize}
                      onChange={(e) => setAutoStandardize(e.target.checked)}
                      className="rounded border-slate-300 dark:border-[#2B3B52] accent-[var(--accent-bg)]"
                    />
                    <span>自动标准化单位</span>
                  </label>
                )}
              </div>
              <input
                type="text"
                required
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onBlur={() => {
                  if (
                    autoStandardize &&
                    parsedValuePreview &&
                    parsedValuePreview.fullStandardized !== value.trim()
                  ) {
                    setValue(parsedValuePreview.fullStandardized);
                  }
                }}
                placeholder={
                  valueDomain === 'capacitance'
                    ? '如：104、0.1uF、100nF / 50V'
                    : valueDomain === 'resistance'
                      ? '如：103、10k、1000欧、4R7'
                      : valueDomain === 'inductance'
                        ? '如：4R7、100、22uH'
                        : '如：1N4148W、AMS1117-3.3'
                }
                maxLength={FIELD_LIMITS.valueMax}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
              {valueDomain !== 'other' && parsedValuePreview && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  <Sparkles className="w-3 h-3 text-accent shrink-0" />
                  {parsedValuePreview.fullStandardized !== value.trim() ? (
                    <span>
                      标准单位：<strong className="text-accent">{parsedValuePreview.fullStandardized}</strong>
                      {parsedValuePreview.aliases.length > 0 &&
                        `（等效：${parsedValuePreview.aliases.slice(0, 3).join(' / ')}）`}
                    </span>
                  ) : parsedValuePreview.aliases.length > 0 ? (
                    <span>
                      等效换算：{parsedValuePreview.aliases.slice(0, 3).join(' · ')}
                    </span>
                  ) : (
                    <span>已符合标准单位格式</span>
                  )}
                </div>
              )}
            </div>

            {/* 元件精度 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  元件精度 *
                </label>
                <button
                  type="button"
                  onClick={() => setAddingTol((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新增精度选项</span>
                </button>
              </div>
              {addingTol ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTolText}
                    onChange={(e) => setNewTolText(e.target.value)}
                    placeholder="如：±0.25% 或 X7S"
                    maxLength={FIELD_LIMITS.toleranceMax}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                  />
                  <button
                    type="button"
                    onClick={handleConfirmNewTol}
                    className="px-3 py-2 rounded-lg btn-accent text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    确定
                  </button>
                </div>
              ) : (
                <select
                  value={tolerance}
                  onChange={(e) => setTolerance(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                >
                  {Array.from(new Set([tolerance, ...allTolerances])).map((tol) => (
                    <option key={tol} value={tol}>
                      {tol}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 货位号 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isMergeMode
                    ? '目标货位号（自动匹配已有货位）'
                    : '货位号（默认按 A0001 自动递增） *'}
                </label>
                {!editingItem && !isMergeMode && (
                  <button
                    type="button"
                    onClick={() =>
                      setBinCode(suggestNextBinCode(existingItems, binCode || undefined))
                    }
                    className="text-xs text-accent hover:underline cursor-pointer whitespace-nowrap"
                  >
                    下一空位
                  </button>
                )}
              </div>
              {isMergeMode && activeMatch ? (
                <div className="w-full px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/40 text-sm font-mono-tabular font-semibold text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
                  <span>{activeMatch.item.binCode}</span>
                  <span className="text-[11px] font-normal">合并入库（不占用新货位）</span>
                </div>
              ) : (
                <input
                  type="text"
                  required
                  value={binCode}
                  onChange={(e) => setBinCode(e.target.value)}
                  placeholder="如：A0001 或 A-01-03"
                  maxLength={FIELD_LIMITS.binCodeMax}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-accent placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                />
              )}
            </div>

            {/* 物料编码 */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                物料编码 / 型号
              </label>
              <input
                type="text"
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value)}
                placeholder="如：CL10B104KB8NNNC"
                maxLength={FIELD_LIMITS.partNumberMax}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            {/* 品牌 */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                品牌 / 厂商
              </label>
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="如：YAGEO、Murata、风华高科"
                maxLength={FIELD_LIMITS.brandMax}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            {/* 库存与预警 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {editingItem
                    ? '当前库存'
                    : isMergeMode
                      ? '本次入库数量（累加）'
                      : '初始库存数量'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={FIELD_LIMITS.maxQty}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  低库存预警阈值
                </label>
                <input
                  type="number"
                  min={0}
                  max={FIELD_LIMITS.maxQty}
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
                />
              </div>
            </div>
          </div>

          {/* 实物图片字段 */}
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#233044]">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
              元件实物图片（拍照上传或填入外部图片链接）
            </label>
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              <div className="w-28 h-24 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] flex items-center justify-center overflow-hidden shrink-0">
                {previewSrc ? (
                  <img
                    src={previewSrc}
                    alt="元件实物预览"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-400 dark:text-slate-600" />
                )}
              </div>

              <div className="flex-1 w-full space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#223044] cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5 text-accent" />
                    <span>{compressing ? '正在压缩图片...' : '上传 / 拍摄实物照片'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoFile}
                      className="hidden"
                    />
                  </label>
                  {(photoData || photoUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoData(null);
                        setPhotoUrl('');
                        setPhotoChanged(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>移除图片</span>
                    </button>
                  )}
                </div>

                <input
                  type="url"
                  value={photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                  placeholder="或粘贴图片 URL（https://...）"
                  maxLength={FIELD_LIMITS.photoUrlMax}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
                />
                <p className="text-[11px] text-slate-500">
                  本地上传的实物照片将自动压缩并随本地数据库与 NAS 同步，便于核对丝印与封装外观。
                </p>
              </div>
            </div>
          </div>

          {/* 备注 */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              备注信息
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="如：耐压 50V、编带散装、购自立创商城..."
              maxLength={FIELD_LIMITS.notesMax}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)] resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-[#233044]">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {!editingItem && hasBatchMemory && (
                <span className="inline-flex items-center gap-2">
                  <span>已沿用上次批次默认参数</span>
                  <button
                    type="button"
                    onClick={handleClearBatchDefaults}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    重置默认
                  </button>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap shrink-0"
              >
                取消
              </button>
              {!editingItem && (
                <button
                  type="button"
                  disabled={submitting || compressing}
                  onClick={() => void submitComponent(true)}
                  className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-[#223044] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  {isMergeMode ? '入库并继续录入' : '保存并继续新增'}
                </button>
              )}
              <button
                type="submit"
                disabled={submitting || compressing}
                className="px-5 py-2 rounded-lg btn-accent text-sm font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                {submitting
                  ? '正在保存...'
                  : editingItem
                    ? '保存修改'
                    : isMergeMode && activeMatch
                      ? `入库到已有货位 (+${Math.max(0, Math.round(Number(quantity) || 0))})`
                      : '保存到库存'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <PutAwayConfirmModal
        open={Boolean(pendingPutAway)}
        titleText={pendingPutAway?.mode === 'merge' ? '合并入库放料确认' : undefined}
        instructionText={
          pendingPutAway?.mode === 'merge'
            ? `库存已存在同规格元件，请将「${pendingPutAway.existing.type} · ${pendingPutAway.existing.package} · ${pendingPutAway.existing.value}」（+${pendingPutAway.addQty} 件，库存 ${pendingPutAway.existing.quantity} → ${pendingPutAway.existing.quantity + pendingPutAway.addQty}）补充放入以下已有库位中：`
            : undefined
        }
        confirmButtonText={
          pendingPutAway?.mode === 'merge' ? '已放入，确认累加库存' : undefined
        }
        componentSummary={
          pendingPutAway
            ? pendingPutAway.mode === 'merge'
              ? `${pendingPutAway.existing.type} · ${pendingPutAway.existing.package} · ${pendingPutAway.existing.value}`
              : `${pendingPutAway.payload.type} · ${pendingPutAway.payload.package} · ${pendingPutAway.payload.value}`
            : ''
        }
        binCode={
          pendingPutAway
            ? pendingPutAway.mode === 'merge'
              ? pendingPutAway.existing.binCode
              : pendingPutAway.payload.binCode
            : ''
        }
        quantityText={
          pendingPutAway
            ? pendingPutAway.mode === 'merge'
              ? `+${pendingPutAway.addQty} 件`
              : `${pendingPutAway.payload.quantity} 件`
            : ''
        }
        esp32Config={esp32Config}
        componentMeta={
          pendingPutAway
            ? pendingPutAway.mode === 'merge'
              ? {
                  type: pendingPutAway.existing.type,
                  package: pendingPutAway.existing.package,
                  value: pendingPutAway.existing.value,
                  tolerance: pendingPutAway.existing.tolerance,
                  partNumber: pendingPutAway.existing.partNumber,
                  quantity: pendingPutAway.existing.quantity + pendingPutAway.addQty,
                }
              : {
                  type: pendingPutAway.payload.type,
                  package: pendingPutAway.payload.package,
                  value: pendingPutAway.payload.value,
                  tolerance: pendingPutAway.payload.tolerance,
                  partNumber: pendingPutAway.payload.partNumber,
                  quantity: pendingPutAway.payload.quantity,
                }
            : undefined
        }
        onCancel={() => setPendingPutAway(null)}
        onConfirm={handleConfirmPutAway}
      />
    </div>
  );
}
