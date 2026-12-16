export type OcrEnhanceMode = 'auto' | 'contrast' | 'binarize' | 'invert';

export type OcrRoiMode = 'tape' | 'macro' | 'full';

export type OcrLoadStage = 'idle' | 'loading-models' | 'ready' | 'inferring' | 'error';

export interface OcrTextLine {
  text: string;
  confidence: number;
  box?: number[][];
}

export interface OcrProgressEvent {
  stage: OcrLoadStage;
  progress: number; // 0-100
  detail: string;
}

export interface OcrImageInput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface OcrScanOutput {
  lines: OcrTextLine[];
  rawText: string;
  durationMs: number;
  engineId: 'paddleocr-onnx-worker' | 'paddleocr-onnx-main' | 'native-android-ocr';
  rotatedDeg: 0 | 90 | 180 | 270;
}

/**
 * Pluggable Local OCR Engine interface.
 * Phase 1 uses Web/PWA PaddleOCR PP-OCRv4 ONNX locally in the browser;
 * Phase 2 Android APK (Capacitor) can swap in ML Kit / NCNN without touching UI code.
 */
export interface LocalOcrProvider {
  readonly id: OcrScanOutput['engineId'];
  readonly label: string;
  warmup(onProgress?: (evt: OcrProgressEvent) => void): Promise<void>;
  recognize(
    image: OcrImageInput,
    options?: {
      rotatedDeg?: 0 | 90 | 180 | 270;
      onProgress?: (evt: OcrProgressEvent) => void;
    }
  ): Promise<OcrScanOutput>;
  dispose(): void;
}
