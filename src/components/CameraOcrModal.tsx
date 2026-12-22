import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  Camera,
  Check,
  Flashlight,
  ImagePlus,
  Lightbulb,
  Loader2,
  PackagePlus,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  X,
  ZoomIn,
} from 'lucide-react';
import type { ComponentItem, Esp32Config } from '../types/inventory';
import type {
  OcrEnhanceMode,
  OcrProgressEvent,
  OcrRoiMode,
  OcrScanOutput,
} from '../types/ocr';
import { PutAwayConfirmModal } from './PutAwayConfirmModal';
import { getLocalOcrProvider, resetLocalOcrProviderOnError } from '../services/localOcr';
import {
  applyImageEnhancement,
  captureCroppedFrame,
  getRoiRegion,
  imageDataToDataUrl,
  loadImageFileToElement,
  rotateImageData,
  toOcrImageInput,
} from '../utils/imagePreprocess';
import {
  parseOcrToComponentSuggestion,
} from '../utils/ocrComponentParser';
import {
  detectValueDomain,
  findMatchingInventoryItems,
  parseAndStandardizeValue,
  standardizeComponentValue,
} from '../utils/componentValue';
import { compressComponentImage } from '../utils/imageCompress';
import { FIELD_LIMITS } from '../utils/validation';
import { getLastEntryDefaults, saveLastEntryDefaults } from '../utils/lastEntryDefaults';
import { suggestNextBinCode } from '../utils/binCodeHelper';

export interface OcrDraftForForm {
  type: string;
  packageName: string;
  value: string;
  tolerance: string;
  brand: string;
  partNumber: string;
  quantity: number;
  notes: string;
  photoData: string | null;
}

interface CameraOcrModalProps {
  open: boolean;
  allTypes: string[];
  allPackages: string[];
  allTolerances: string[];
  existingItems: ComponentItem[];
  esp32Config: Esp32Config;
  onClose: () => void;
  onApplyToForm: (draft: OcrDraftForForm) => void;
  onQuickCreate: (draft: OcrDraftForForm & { binCode: string }) => Promise<void>;
  onIncrementExisting: (
    item: ComponentItem,
    addQty: number,
    photoData: string | null,
    reason?: string
  ) => Promise<void>;
  onLocateExisting?: (item: ComponentItem) => Promise<void>;
}

const ENHANCE_OPTIONS: { id: OcrEnhanceMode; label: string; hint: string }[] = [
  { id: 'auto', label: '自动增强', hint: '适合印刷标签与常规字迹' },
  { id: 'contrast', label: '微刻锐化', hint: '适合低对比度激光丝印' },
  { id: 'binarize', label: '手写二值化', hint: '适合记号笔手写编带' },
  { id: 'invert', label: '反色丝印', hint: '适合黑底白字芯片表面' },
];

const ROI_OPTIONS: { id: OcrRoiMode; label: string }[] = [
  { id: 'tape', label: '编带横条' },
  { id: 'macro', label: '元件微距' },
  { id: 'full', label: '全图识别' },
];

export function CameraOcrModal({
  open,
  allTypes,
  allPackages,
  allTolerances,
  existingItems,
  esp32Config,
  onClose,
  onApplyToForm,
  onQuickCreate,
  onIncrementExisting,
  onLocateExisting,
}: CameraOcrModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const baseImageDataRef = useRef<ImageData | null>(null);

  const [step, setStep] = useState<'capture' | 'review'>('capture');
  const [roiMode, setRoiMode] = useState<OcrRoiMode>('tape');
  const [enhanceMode, setEnhanceMode] = useState<OcrEnhanceMode>('auto');
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const [showEnhancedPreview, setShowEnhancedPreview] = useState(false);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [hwZoomRange, setHwZoomRange] = useState<{ min: number; max: number; step: number } | null>(
    null
  );
  const [zoomValue, setZoomValue] = useState(1);

  const [progressEvt, setProgressEvt] = useState<OcrProgressEvent>({
    stage: 'idle',
    progress: 0,
    detail: '',
  });
  const [recognizing, setRecognizing] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [originalPreviewUrl, setOriginalPreviewUrl] = useState<string | null>(null);
  const [enhancedPreviewUrl, setEnhancedPreviewUrl] = useState<string | null>(null);
  const [compressedPhotoData, setCompressedPhotoData] = useState<string | null>(null);
  const [attachPhoto, setAttachPhoto] = useState(true);
  const [ocrOutput, setOcrOutput] = useState<OcrScanOutput | null>(null);

  // Editable review form state
  const [type, setType] = useState(allTypes[0] || '贴片电容');
  const [pkg, setPkg] = useState(allPackages.includes('0603') ? '0603' : allPackages[0] || '0603');
  const [rawCandidateValue, setRawCandidateValue] = useState('');
  const [value, setValue] = useState('');
  const [tolerance, setTolerance] = useState('±1%');
  const [binCode, setBinCode] = useState('');
  const [brand, setBrand] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const [quantity, setQuantity] = useState('50');
  const [notes, setNotes] = useState('');
  const [inferenceSummary, setInferenceSummary] = useState('');
  const [candidateTokens, setCandidateTokens] = useState<string[]>([]);
  const [voltageSuffix, setVoltageSuffix] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [forceCreateNew, setForceCreateNew] = useState(false);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [pendingPutAway, setPendingPutAway] = useState<
    | { mode: 'create'; draft: OcrDraftForForm; binCode: string }
    | { mode: 'increment'; existing: ComponentItem; addQty: number; photoData: string | null }
    | null
  >(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      stopCamera();
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('当前浏览器不支持直接调用实时摄像头，您可直接点击下方按钮拍照或从相册选图。');
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = deviceIdOverride
          ? {
              deviceId: { exact: deviceIdOverride },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {});
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            zoom?: { min: number; max: number; step?: number };
          };
          setTorchSupported(Boolean(caps.torch));
          if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            setHwZoomRange({
              min: caps.zoom.min,
              max: Math.min(5, caps.zoom.max),
              step: caps.zoom.step || 0.1,
            });
            setZoomValue(Math.max(caps.zoom.min, 1));
          } else {
            setHwZoomRange(null);
            setZoomValue(1);
          }
        }

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
        }
        setCameraReady(true);
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? '未授予摄像头权限，您可在浏览器地址栏开启权限，或使用下方「系统相机 / 相册选图」。'
            : '无法打开实时摄像头（可能是无可用镜头或非安全环境），请点击下方「系统相机 / 相册选图」。';
        setCameraError(msg);
      }
    },
    [stopCamera]
  );

  const wasOpenRef = useRef(false);
  const existingItemsRef = useRef(existingItems);
  existingItemsRef.current = existingItems;
  const allTypesRef = useRef(allTypes);
  allTypesRef.current = allTypes;
  const allPackagesRef = useRef(allPackages);
  allPackagesRef.current = allPackages;
  const allTolerancesRef = useRef(allTolerances);
  allTolerancesRef.current = allTolerances;

  // Open/close lifecycle & model warmup
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      stopCamera();
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setStep('capture');
      setScanError(null);
      setActionMsg(null);
      setOcrOutput(null);
      setRotationDeg(0);
      setEnhanceMode('auto');
      setShowEnhancedPreview(false);
      setCompressedPhotoData(null);
      setPendingPutAway(null);
      baseImageDataRef.current = null;

      const saved = getLastEntryDefaults();
      const typesSnapshot = allTypesRef.current;
      const packagesSnapshot = allPackagesRef.current;
      const tolerancesSnapshot = allTolerancesRef.current;
      setBinCode(suggestNextBinCode(existingItemsRef.current, saved?.lastBinCode));
      setType(saved?.type || typesSnapshot[0] || '贴片电容');
      setPkg(saved?.packageName || (packagesSnapshot.includes('0603') ? '0603' : packagesSnapshot[0] || '0603'));
      setTolerance(saved?.tolerance || (tolerancesSnapshot.includes('±1%') ? '±1%' : tolerancesSnapshot[0] || '±1%'));
      setBrand(saved?.brand || '');
      setQuantity(String(saved?.quantity ?? 50));
      setNotes(saved?.notes || '');
      setValue('');
      setPartNumber('');
      setRawCandidateValue('');
      setCandidateTokens([]);
      setInferenceSummary('');

      // Warm up local PaddleOCR model in background while user aims camera
      const provider = getLocalOcrProvider();
      void provider
        .warmup((evt) => setProgressEvt(evt))
        .catch(() => {
          // Error surfaced during actual recognize if warmup fails
        });
    }

    void startCamera(selectedDeviceId || undefined);

    return () => {
      stopCamera();
    };
  }, [open, selectedDeviceId, startCamera, stopCamera]);

  // Apply hardware zoom or torch changes
  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setCameraError('当前设备不支持网页端控制闪光灯补光。');
    }
  };

  const handleZoomChange = async (nextZoom: number) => {
    setZoomValue(nextZoom);
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && hwZoomRange) {
      try {
        await track.applyConstraints({
          advanced: [{ zoom: nextZoom } as MediaTrackConstraintSet],
        });
      } catch {
        // Fallback to digital zoom during capture
      }
    }
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const curIdx = videoDevices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextIdx = curIdx >= 0 ? (curIdx + 1) % videoDevices.length : 0;
    setSelectedDeviceId(videoDevices[nextIdx].deviceId);
  };

  const applyParsedSuggestion = useCallback(
    (output: OcrScanOutput) => {
      const saved = getLastEntryDefaults();
      const parsed = parseOcrToComponentSuggestion(output.lines, {
        allTypes,
        allPackages,
        allTolerances,
        preferredType: saved?.type || undefined,
        preferredPackage: saved?.packageName || undefined,
        preferredTolerance: saved?.tolerance || undefined,
        preferredBrand: saved?.brand || undefined,
        preferredQuantity: saved ? saved.quantity : undefined,
        preferredNotes: saved?.notes || undefined,
      });
      setType(parsed.type);
      setPkg(parsed.packageName);
      setRawCandidateValue(parsed.rawValueToken);
      setValue(parsed.value);
      setTolerance(parsed.tolerance);
      setBrand(parsed.brand);
      setPartNumber(parsed.partNumber);
      setQuantity(String(parsed.quantityHint ?? saved?.quantity ?? 50));
      setNotes(parsed.notes);
      setInferenceSummary(parsed.inferenceSummary);
      setCandidateTokens(parsed.candidateTokens);
      setVoltageSuffix(parsed.voltageOrPowerSuffix);
    },
    [allTypes, allPackages, allTolerances]
  );

  const runOcrPipeline = useCallback(
    async (
      baseData: ImageData,
      mode: OcrEnhanceMode,
      rot: 0 | 90 | 180 | 270
    ) => {
      setRecognizing(true);
      setScanError(null);
      setActionMsg(null);
      try {
        const rotated = rotateImageData(baseData, rot);
        const origUrl = imageDataToDataUrl(rotated);
        setOriginalPreviewUrl(origUrl);

        const enhanced = applyImageEnhancement(rotated, mode);
        setEnhancedPreviewUrl(imageDataToDataUrl(enhanced));

        const provider = getLocalOcrProvider();
        const res = await provider.recognize(toOcrImageInput(enhanced), {
          rotatedDeg: rot,
          onProgress: (evt) => setProgressEvt(evt),
        });

        setOcrOutput(res);
        applyParsedSuggestion(res);
      } catch (err) {
        resetLocalOcrProviderOnError();
        setScanError(err instanceof Error ? err.message : '本地 OCR 识别失败，请重试。');
      } finally {
        setRecognizing(false);
      }
    },
    [applyParsedSuggestion]
  );

  const prepareCompressedPhoto = useCallback(async (dataUrl: string) => {
    try {
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      const file = new File([blob], 'ocr-capture.jpg', { type: 'image/jpeg' });
      const compressed = await compressComponentImage(file);
      setCompressedPhotoData(compressed);
    } catch {
      setCompressedPhotoData(null);
    }
  }, []);

  const handleCaptureFromCamera = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || !cameraReady) return;
    setScanError(null);

    try {
      // If hardware zoom already zoomed the stream, avoid double digital zoom
      const digitalZoom = hwZoomRange ? 1 : zoomValue;
      const { imageData, originalDataUrl } = captureCroppedFrame(videoEl, {
        roiMode,
        digitalZoom,
        rotationDeg: 0,
      });
      baseImageDataRef.current = imageData;
      setRotationDeg(0);
      setStep('review');
      stopCamera();
      void prepareCompressedPhoto(originalDataUrl);
      await runOcrPipeline(imageData, enhanceMode, 0);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : '拍照截取失败');
    }
  };

  const handlePickImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanError(null);
    try {
      const imgEl = await loadImageFileToElement(file);
      const { imageData, originalDataUrl } = captureCroppedFrame(imgEl, {
        roiMode: 'full',
        digitalZoom: 1,
        rotationDeg: 0,
      });
      baseImageDataRef.current = imageData;
      setRotationDeg(0);
      setStep('review');
      stopCamera();
      void prepareCompressedPhoto(originalDataUrl);
      await runOcrPipeline(imageData, enhanceMode, 0);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : '图片加载失败');
    }
  };

  const handleChangeFilter = async (nextMode: OcrEnhanceMode) => {
    setEnhanceMode(nextMode);
    if (baseImageDataRef.current) {
      await runOcrPipeline(baseImageDataRef.current, nextMode, rotationDeg);
    }
  };

  const handleRotate90 = async () => {
    const nextRot = (((rotationDeg + 90) % 360) as 0 | 90 | 180 | 270);
    setRotationDeg(nextRot);
    if (baseImageDataRef.current) {
      await runOcrPipeline(baseImageDataRef.current, enhanceMode, nextRot);
    }
  };

  const handleTypeChange = (nextType: string) => {
    setType(nextType);
    // Re-standardize if we have a raw token (e.g., 104 switching from capacitor 0.1µF to resistor 100kΩ)
    const sourceToken = rawCandidateValue || value;
    if (sourceToken) {
      const combined =
        voltageSuffix && !sourceToken.includes('/') && !/[vVwW]$/.test(sourceToken)
          ? `${sourceToken} ${voltageSuffix}`
          : sourceToken;
      setValue(standardizeComponentValue(combined, nextType));
    }
  };

  const handlePickCandidateToken = (token: string) => {
    setRawCandidateValue(token);
    const combined =
      voltageSuffix && !token.includes('/') && !/[vVwW]$/.test(token)
        ? `${token} ${voltageSuffix}`
        : token;
    setValue(standardizeComponentValue(combined, type));
  };

  const valuePreview = useMemo(() => parseAndStandardizeValue(value, type), [value, type]);
  const valueDomain = useMemo(() => detectValueDomain(type), [type]);

  const matchResults = useMemo(
    () =>
      findMatchingInventoryItems(existingItems, {
        type,
        packageName: pkg,
        value,
        tolerance,
      }),
    [existingItems, type, pkg, value, tolerance]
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

  const isMergeMode = Boolean(activeMatch && !forceCreateNew);

  useEffect(() => {
    setForceCreateNew(false);
    setSelectedMatchId(null);
  }, [type, pkg, value, open]);

  const buildDraft = (): OcrDraftForForm => {
    const finalValue =
      valueDomain !== 'other' ? standardizeComponentValue(value, type) : value.trim();
    return {
      type: type.trim() || '贴片电容',
      packageName: pkg.trim() || '0603',
      value: finalValue,
      tolerance: tolerance.trim() || '通用',
      brand: brand.trim(),
      partNumber: partNumber.trim(),
      quantity: Math.max(0, Math.round(Number(quantity) || 0)),
      notes: notes.trim(),
      photoData: attachPhoto ? compressedPhotoData : null,
    };
  };

  const handleConfirmQuickCreate = () => {
    setActionMsg(null);
    if (isMergeMode && activeMatch) {
      handleIncrement(activeMatch.item);
      return;
    }
    const draft = buildDraft();
    const cleanBin = binCode.trim();
    if (!draft.type || !draft.packageName || !draft.value) {
      setActionMsg('请先确认元件类型、封装与元件值。');
      return;
    }
    if (!cleanBin) {
      setActionMsg('请填写货位号（或点击下方「填入完整表单」后再填写）。');
      return;
    }
    setPendingPutAway({ mode: 'create', draft, binCode: cleanBin });
  };

  const handleIncrement = (existing: ComponentItem) => {
    const addQty = Math.max(1, Math.round(Number(quantity) || 1));
    setActionMsg(null);
    setPendingPutAway({
      mode: 'increment',
      existing,
      addQty,
      photoData: attachPhoto && !existing.hasPhoto ? compressedPhotoData : null,
    });
  };

  const handleConfirmPutAway = async () => {
    if (!pendingPutAway) return;
    setSubmitting(true);
    try {
      if (pendingPutAway.mode === 'create') {
        const { draft, binCode: cleanBin } = pendingPutAway;
        saveLastEntryDefaults({
          type: draft.type,
          packageName: draft.packageName,
          tolerance: draft.tolerance,
          brand: draft.brand,
          quantity: draft.quantity,
          notes: draft.notes,
          lastBinCode: cleanBin,
        });
        await onQuickCreate({ ...draft, binCode: cleanBin });
      } else {
        const draft = buildDraft();
        // Preserve existing lastBinCode so the next brand-new component keeps auto-incrementing
        saveLastEntryDefaults({
          type: draft.type,
          packageName: draft.packageName,
          tolerance: draft.tolerance,
          brand: draft.brand,
          quantity: pendingPutAway.addQty,
          notes: draft.notes,
        });
        await onIncrementExisting(
          pendingPutAway.existing,
          pendingPutAway.addQty,
          pendingPutAway.photoData,
          '拍照识别入库累加（合并至已有货位）'
        );
      }
      setPendingPutAway(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const roi = getRoiRegion(roiMode);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center pt-[var(--safe-top)] pb-[var(--safe-bottom)] sm:p-4 bg-black/70 backdrop-blur-[2px]">
      <div className="w-full sm:max-w-2xl max-h-[calc(95vh-var(--safe-top)-var(--safe-bottom))] sm:max-h-[92vh] flex flex-col bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-[#233044] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
              拍照本地识别入库
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              手机本地 PaddleOCR 模型识别元件丝印与编带手写/打印字符，离线可用
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭扫描"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Model Loading / Progress Bar */}
        {(progressEvt.stage === 'loading-models' || progressEvt.stage === 'inferring' || recognizing) && (
          <div className="px-5 py-2.5 bg-slate-50 dark:bg-[#0B1117] border-b border-slate-200 dark:border-[#233044] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
                <span>{progressEvt.detail || '正在本地识别...'}</span>
              </span>
              <span className="font-mono-tabular text-slate-500">{progressEvt.progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1E2A3B] overflow-hidden">
              <div
                className="h-full transition-all duration-200"
                style={{
                  width: `${Math.max(8, progressEvt.progress)}%`,
                  backgroundColor: 'var(--accent-bg)',
                }}
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {scanError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs leading-relaxed">
              {scanError}
            </div>
          )}

          {step === 'capture' ? (
            <div className="space-y-4">
              {/* ROI Mode Switch */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
                  {ROI_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRoiMode(opt.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        roiMode === opt.id
                          ? 'bg-white dark:bg-[#1E2A3B] text-slate-900 dark:text-slate-50 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {progressEvt.stage === 'ready'
                    ? '本地模型已缓存就绪'
                    : progressEvt.stage === 'loading-models'
                      ? '模型预热中...'
                      : '本地 ONNX 推理'}
                </span>
              </div>

              {/* Camera Viewport */}
              <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-300 dark:border-[#233044] flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-cover transition-transform duration-150"
                  style={
                    !hwZoomRange && zoomValue > 1
                      ? { transform: `scale(${zoomValue})` }
                      : undefined
                  }
                />

                {/* ROI Overlay Frame */}
                {cameraReady && roiMode !== 'full' && (
                  <div className="absolute inset-0 pointer-events-none">
                    <div
                      className="absolute border-2 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                      style={{
                        left: `${roi.x * 100}%`,
                        top: `${roi.y * 100}%`,
                        width: `${roi.w * 100}%`,
                        height: `${roi.h * 100}%`,
                        borderColor: 'var(--accent-bg)',
                      }}
                    >
                      <span
                        className="absolute -top-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded text-[11px] font-medium text-white whitespace-nowrap"
                        style={{ backgroundColor: 'rgba(15, 23, 42, 0.8)' }}
                      >
                        {roiMode === 'tape'
                          ? '请将编带字符或标签对准框内'
                          : '请将贴片元件或手写数字居中放大'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Top Floating Camera Hardware Controls */}
                {cameraReady && (
                  <div className="absolute top-3 right-3 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={handleToggleTorch}
                        title={torchOn ? '关闭补光灯' : '开启闪光灯补光'}
                        className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl backdrop-blur-md border text-xs cursor-pointer ${
                          torchOn
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-black/55 text-white border-white/20 hover:bg-black/75'
                        }`}
                      >
                        <Flashlight className="w-4 h-4" />
                      </button>
                    )}
                    {videoDevices.length > 1 && (
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        title="切换摄像头"
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-black/55 backdrop-blur-md border border-white/20 text-white hover:bg-black/75 cursor-pointer"
                      >
                        <SwitchCamera className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}

                {/* Fallback overlay when live stream unavailable */}
                {!cameraReady && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900/90 text-slate-200 space-y-3">
                    <Camera className="w-9 h-9 text-accent" />
                    <p className="text-xs sm:text-sm max-w-sm leading-relaxed text-slate-300">
                      {cameraError || '正在请求后置摄像头权限...'}
                    </p>
                    <label className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap">
                      <ImagePlus className="w-4 h-4" />
                      <span>调用系统相机 / 从相册选图</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handlePickImageFile}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Zoom Slider */}
              {cameraReady && (
                <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044]">
                  <ZoomIn className="w-4 h-4 text-accent shrink-0" />
                  <span className="text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    微距放大
                  </span>
                  <input
                    type="range"
                    min={hwZoomRange ? hwZoomRange.min : 1}
                    max={hwZoomRange ? hwZoomRange.max : 3.5}
                    step={hwZoomRange ? hwZoomRange.step : 0.25}
                    value={zoomValue}
                    onChange={(e) => void handleZoomChange(Number(e.target.value))}
                    className="flex-1 accent-[var(--accent-bg)]"
                  />
                  <span className="text-xs font-mono-tabular text-slate-700 dark:text-slate-200 w-10 text-right">
                    {zoomValue.toFixed(1)}x
                  </span>
                </div>
              )}
            </div>
          ) : (
            /* Stage 2: Review & Confirm */
            <div className="space-y-4">
              {/* Preview + Enhancement Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                <div className="sm:col-span-5 space-y-2">
                  <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-100 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] flex items-center justify-center">
                    {(showEnhancedPreview ? enhancedPreviewUrl : originalPreviewUrl) ? (
                      <img
                        src={(showEnhancedPreview ? enhancedPreviewUrl : originalPreviewUrl)!}
                        alt="识别截取图像"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Camera className="w-6 h-6 text-slate-400" />
                    )}
                    <button
                      type="button"
                      onClick={() => setShowEnhancedPreview((v) => !v)}
                      className="absolute bottom-2 right-2 px-2.5 py-1 rounded-md bg-black/65 text-white text-[11px] hover:bg-black/80 cursor-pointer"
                    >
                      {showEnhancedPreview ? '查看原图' : '查看增强图'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={recognizing}
                      onClick={() => void handleRotate90()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1E2A3B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-accent" />
                      <span>旋转 90° ({rotationDeg}°)</span>
                    </button>

                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={attachPhoto}
                        onChange={(e) => setAttachPhoto(e.target.checked)}
                        className="rounded border-slate-300 dark:border-[#2B3B52] accent-[var(--accent-bg)]"
                      />
                      <span>存为实物图</span>
                    </label>
                  </div>
                </div>

                {/* Filter Selector + Raw OCR Lines */}
                <div className="sm:col-span-7 space-y-2.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
                        <span>图像增强模式（切换立即重识别）</span>
                      </span>
                      {ocrOutput && (
                        <span className="font-mono-tabular">耗时 {ocrOutput.durationMs}ms</span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {ENHANCE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={recognizing}
                          onClick={() => void handleChangeFilter(opt.id)}
                          title={opt.hint}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            enhanceMode === opt.id
                              ? 'border-[var(--accent-bg)] bg-accent/10 text-slate-900 dark:text-slate-50'
                              : 'border-slate-200 dark:border-[#233044] bg-slate-50 dark:bg-[#0B1117] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#192434]'
                          }`}
                        >
                          <div className="text-xs font-medium">{opt.label}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {opt.hint}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Clickable OCR Tokens */}
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1117] border border-slate-200 dark:border-[#233044] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>识别到的字符（点选可直接设为元件值）</span>
                      <button
                        type="button"
                        disabled={recognizing}
                        onClick={() =>
                          baseImageDataRef.current &&
                          void runOcrPipeline(baseImageDataRef.current, enhanceMode, rotationDeg)
                        }
                        className="inline-flex items-center gap-1 text-accent hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>重识别</span>
                      </button>
                    </div>
                    {candidateTokens.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {candidateTokens.map((tok) => (
                          <button
                            key={tok}
                            type="button"
                            onClick={() => handlePickCandidateToken(tok)}
                            className={`px-2 py-1 rounded-md border text-xs font-mono-tabular cursor-pointer transition-colors ${
                              rawCandidateValue === tok
                                ? 'border-[var(--accent-bg)] bg-accent/15 text-accent font-semibold'
                                : 'border-slate-300 dark:border-[#2B3B52] bg-white dark:bg-[#141D29] text-slate-700 dark:text-slate-200 hover:border-[var(--accent-bg)]'
                            }`}
                          >
                            {tok}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {recognizing
                          ? '正在识别字符...'
                          : '暂未识别出清晰字符，可尝试切换「手写二值化 / 反色丝印」或旋转角度。'}
                      </p>
                    )}
                    {inferenceSummary && (
                      <div className="flex items-center gap-1.5 pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                        <Sparkles className="w-3 h-3 text-accent shrink-0" />
                        <span className="truncate">{inferenceSummary}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Duplicate Check Card */}
              {activeMatch && (
                <div
                  className={`p-3.5 rounded-xl border space-y-2.5 ${
                    isMergeMode
                      ? 'bg-amber-500/10 border-amber-500/35'
                      : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                      {isMergeMode
                        ? `库存已存在 ${compatibleMatches.length} 条等效规格元件，默认合并入库至货位 ${activeMatch.item.binCode}`
                        : `已切换为新货位建档（库内已有等效货位 ${activeMatch.item.binCode}）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setForceCreateNew((v) => !v)}
                      className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                    >
                      {forceCreateNew ? '切换回合并入库' : '仍按新货位建档'}
                    </button>
                  </div>
                  {isMergeMode && (
                    <div className="space-y-2">
                      {compatibleMatches.slice(0, 3).map((m) => {
                        const dup = m.item;
                        const isSelected = activeMatch.item.id === dup.id;
                        return (
                          <div
                            key={dup.id}
                            onClick={() => setSelectedMatchId(dup.id)}
                            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-white dark:bg-[#0B1117] border-[var(--accent-bg)]'
                                : 'bg-white/80 dark:bg-[#0B1117]/70 border-amber-500/25'
                            }`}
                          >
                            <div className="text-xs space-y-0.5 min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 font-mono-tabular">
                                {dup.type} · {dup.package} · {dup.value}
                                {dup.tolerance && dup.tolerance !== '通用' ? ` · ${dup.tolerance}` : ''}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                                货位 {dup.binCode} · 当前库存 {dup.quantity} 件 → 入库后 {dup.quantity + Math.max(1, Math.round(Number(quantity) || 1))} 件
                              </div>
                              {m.conversionLabel && (
                                <div className="text-[11px] text-accent font-mono-tabular">
                                  换算等效：{m.conversionLabel}
                                </div>
                              )}
                              {m.toleranceMismatch && (
                                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                                  精度不同（当前 {tolerance} vs 库内 {dup.tolerance}）
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                              {onLocateExisting && (
                                <button
                                  type="button"
                                  onClick={() => void onLocateExisting(dup)}
                                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                                >
                                  <Lightbulb className="w-3.5 h-3.5 text-accent" />
                                  <span>亮灯核对</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleIncrement(dup)}
                                className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg btn-accent text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                <PackagePlus className="w-3.5 h-3.5" />
                                <span>+{Math.max(1, Math.round(Number(quantity) || 1))} 入库至此</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {!activeMatch && suffixConflicts.length > 0 && (
                <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-800 dark:text-sky-200 text-xs">
                  检测到同数值但耐压/规格后缀不同的库存（货位 {suffixConflicts[0].item.binCode}：{suffixConflicts[0].item.value}），将按独立货位建档。
                </div>
              )}

              {actionMsg && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                  {actionMsg}
                </div>
              )}

              {/* Quick Edit Fields */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-[#233044]">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    元件类型 *
                  </label>
                  <select
                    value={type}
                    onChange={(e) => handleTypeChange(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100"
                  >
                    {Array.from(new Set([type, ...allTypes])).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    封装 *
                  </label>
                  <select
                    value={pkg}
                    onChange={(e) => setPkg(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  >
                    {Array.from(new Set([pkg, ...allPackages])).map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 col-span-2 sm:col-span-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    元件值（自动标准化） *
                  </label>
                  <input
                    type="text"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onBlur={() => {
                      if (
                        valuePreview &&
                        valuePreview.fullStandardized !== value.trim()
                      ) {
                        setValue(valuePreview.fullStandardized);
                      }
                    }}
                    maxLength={FIELD_LIMITS.valueMax}
                    placeholder="如：0.1µF / 10kΩ"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    精度
                  </label>
                  <select
                    value={tolerance}
                    onChange={(e) => setTolerance(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  >
                    {Array.from(new Set([tolerance, ...allTolerances])).map((tol) => (
                      <option key={tol} value={tol}>
                        {tol}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {isMergeMode ? '目标货位（自动匹配已有货位）' : '货位号（A0001 自动递进）'}
                    </label>
                    {!isMergeMode && (
                      <button
                        type="button"
                        onClick={() =>
                          setBinCode(suggestNextBinCode(existingItems, binCode || undefined))
                        }
                        className="text-[11px] text-accent hover:underline cursor-pointer whitespace-nowrap"
                      >
                        下一空位
                      </button>
                    )}
                  </div>
                  {isMergeMode && activeMatch ? (
                    <div className="w-full px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/40 text-xs font-mono-tabular font-semibold text-amber-800 dark:text-amber-200 truncate">
                      {activeMatch.item.binCode}（合并入库）
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={binCode}
                      onChange={(e) => setBinCode(e.target.value)}
                      maxLength={FIELD_LIMITS.binCodeMax}
                      placeholder="如：A0001"
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-accent"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    入库数量
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.maxQty}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    品牌 / 厂商
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    maxLength={FIELD_LIMITS.brandMax}
                    placeholder="默认沿用上次品牌"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1 col-span-2">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    备注信息
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={FIELD_LIMITS.notesMax}
                    placeholder="默认沿用上次备注"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Thumb Action Bar */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-[#233044] bg-slate-50/95 dark:bg-[#0E1520] shrink-0">
          {step === 'capture' ? (
            <div className="flex items-center gap-2.5">
              <label className="min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap shrink-0">
                <ImagePlus className="w-4 h-4 text-accent" />
                <span>选图/系统相机</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePickImageFile}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                disabled={!cameraReady || recognizing}
                onClick={() => void handleCaptureFromCamera()}
                className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl btn-accent text-sm font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>{recognizing ? '本地识别中...' : '拍照并本地识别'}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStep('capture');
                  setActionMsg(null);
                  void startCamera(selectedDeviceId || undefined);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>重拍</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const draft = buildDraft();
                  saveLastEntryDefaults({
                    type: draft.type,
                    packageName: draft.packageName,
                    tolerance: draft.tolerance,
                    brand: draft.brand,
                    quantity: draft.quantity,
                    notes: draft.notes,
                  });
                  onApplyToForm(draft);
                  onClose();
                }}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#141D29] border border-slate-300 dark:border-[#2B3B52] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1E2A3B] cursor-pointer whitespace-nowrap"
              >
                <span>填入完整新增表单</span>
              </button>

              <button
                type="button"
                disabled={submitting || recognizing}
                onClick={() => void handleConfirmQuickCreate()}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl btn-accent text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                <span>
                  {submitting
                    ? '入库中...'
                    : isMergeMode && activeMatch
                      ? `合并入库 ${activeMatch.item.binCode} (+${Math.max(1, Math.round(Number(quantity) || 1))})`
                      : '直接确认入库'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      <PutAwayConfirmModal
        open={Boolean(pendingPutAway)}
        titleText={pendingPutAway?.mode === 'increment' ? '合并入库放料确认' : undefined}
        instructionText={
          pendingPutAway?.mode === 'increment'
            ? `库存已存在同规格元件，请将「${pendingPutAway.existing.type} · ${pendingPutAway.existing.package} · ${pendingPutAway.existing.value}」（+${pendingPutAway.addQty} 件，库存 ${pendingPutAway.existing.quantity} → ${pendingPutAway.existing.quantity + pendingPutAway.addQty}）补充放入以下已有库位中：`
            : undefined
        }
        confirmButtonText={
          pendingPutAway?.mode === 'increment' ? '已放入，确认累加库存' : undefined
        }
        componentSummary={
          pendingPutAway
            ? pendingPutAway.mode === 'create'
              ? `${pendingPutAway.draft.type} · ${pendingPutAway.draft.packageName} · ${pendingPutAway.draft.value}`
              : `${pendingPutAway.existing.type} · ${pendingPutAway.existing.package} · ${pendingPutAway.existing.value}`
            : ''
        }
        binCode={
          pendingPutAway
            ? pendingPutAway.mode === 'create'
              ? pendingPutAway.binCode
              : pendingPutAway.existing.binCode
            : ''
        }
        quantityText={
          pendingPutAway
            ? pendingPutAway.mode === 'create'
              ? `${pendingPutAway.draft.quantity} 件`
              : `+${pendingPutAway.addQty} 件`
            : ''
        }
        esp32Config={esp32Config}
        componentMeta={
          pendingPutAway
            ? pendingPutAway.mode === 'create'
              ? {
                  type: pendingPutAway.draft.type,
                  package: pendingPutAway.draft.packageName,
                  value: pendingPutAway.draft.value,
                  tolerance: pendingPutAway.draft.tolerance,
                  partNumber: pendingPutAway.draft.partNumber,
                  quantity: pendingPutAway.draft.quantity,
                }
              : {
                  type: pendingPutAway.existing.type,
                  package: pendingPutAway.existing.package,
                  value: pendingPutAway.existing.value,
                  tolerance: pendingPutAway.existing.tolerance,
                  partNumber: pendingPutAway.existing.partNumber,
                  quantity: pendingPutAway.existing.quantity + pendingPutAway.addQty,
                }
            : undefined
        }
        onCancel={() => setPendingPutAway(null)}
        onConfirm={handleConfirmPutAway}
      />
    </div>
  );
}
