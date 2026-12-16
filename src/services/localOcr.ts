import type {
  LocalOcrProvider,
  OcrImageInput,
  OcrProgressEvent,
  OcrScanOutput,
  OcrTextLine,
} from '../types/ocr';

interface PendingTask {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
}

class PaddleOnnxWorkerProvider implements LocalOcrProvider {
  readonly id = 'paddleocr-onnx-worker' as const;
  readonly label = '手机本地 PaddleOCR (ONNX Worker)';

  #worker: Worker | null = null;
  #nextId = 1;
  #pending = new Map<number, PendingTask>();
  #progressListeners = new Set<(evt: OcrProgressEvent) => void>();

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (ev: MessageEvent<any>) => {
      const msg = ev.data;
      if (msg?.type === 'progress') {
        const evt: OcrProgressEvent = {
          stage: msg.stage,
          progress: msg.progress,
          detail: msg.detail,
        };
        this.#progressListeners.forEach((cb) => cb(evt));
        return;
      }
      const task = this.#pending.get(msg?.id);
      if (!task) return;
      this.#pending.delete(msg.id);
      if (msg.type === 'error') {
        task.reject(new Error(msg.error || '本地 OCR 推理失败'));
      } else {
        task.resolve(msg);
      }
    };
    worker.onerror = (err) => {
      const error = new Error(err.message || '本地 OCR Worker 运行异常');
      for (const task of this.#pending.values()) {
        task.reject(error);
      }
      this.#pending.clear();
      this.#worker = null;
    };
    this.#worker = worker;
    return worker;
  }

  async warmup(onProgress?: (evt: OcrProgressEvent) => void): Promise<void> {
    if (onProgress) this.#progressListeners.add(onProgress);
    try {
      const worker = this.#ensureWorker();
      const id = this.#nextId++;
      await new Promise<void>((resolve, reject) => {
        this.#pending.set(id, { resolve, reject });
        worker.postMessage({ id, type: 'warmup' });
      });
    } finally {
      if (onProgress) this.#progressListeners.delete(onProgress);
    }
  }

  async recognize(
    image: OcrImageInput,
    options?: {
      rotatedDeg?: 0 | 90 | 180 | 270;
      onProgress?: (evt: OcrProgressEvent) => void;
    }
  ): Promise<OcrScanOutput> {
    if (options?.onProgress) this.#progressListeners.add(options.onProgress);
    try {
      const worker = this.#ensureWorker();
      const id = this.#nextId++;
      const copy = new Uint8ClampedArray(image.data);
      const res = await new Promise<{ lines: OcrTextLine[]; durationMs: number }>(
        (resolve, reject) => {
          this.#pending.set(id, { resolve, reject });
          worker.postMessage(
            {
              id,
              type: 'recognize',
              width: image.width,
              height: image.height,
              buffer: copy.buffer,
            },
            [copy.buffer]
          );
        }
      );

      return {
        lines: res.lines,
        rawText: res.lines.map((l) => l.text).join('\n'),
        durationMs: res.durationMs,
        engineId: this.id,
        rotatedDeg: options?.rotatedDeg ?? 0,
      };
    } finally {
      if (options?.onProgress) this.#progressListeners.delete(options.onProgress);
    }
  }

  dispose(): void {
    if (this.#worker) {
      this.#worker.terminate();
      this.#worker = null;
    }
    for (const task of this.#pending.values()) {
      task.reject(new Error('OCR 引擎已关闭'));
    }
    this.#pending.clear();
  }
}

class PaddleOnnxMainThreadProvider implements LocalOcrProvider {
  readonly id = 'paddleocr-onnx-main' as const;
  readonly label = '手机本地 PaddleOCR (ONNX)';
  #ocrPromise: Promise<any> | null = null;

  async #getOcr(onProgress?: (evt: OcrProgressEvent) => void) {
    if (!this.#ocrPromise) {
      this.#ocrPromise = (async () => {
        onProgress?.({
          stage: 'loading-models',
          progress: 25,
          detail: '正在加载本地 PaddleOCR PP-OCRv4 模型...',
        });
        const [ort, ocrMod] = await Promise.all([
          import('onnxruntime-web'),
          import('@gutenye/ocr-browser'),
        ]);
        ort.env.wasm.wasmPaths = '/ort/';
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;

        const Ocr = ocrMod.default;
        const instance = await Ocr.create({
          models: {
            detectionPath: '/ocr-models/ch_PP-OCRv4_det_infer.onnx',
            recognitionPath: '/ocr-models/ch_PP-OCRv4_rec_infer.onnx',
            dictionaryPath: '/ocr-models/ppocr_keys_v1.txt',
          },
          onnxOptions: {
            executionProviders: ['wasm'],
          },
        });
        onProgress?.({
          stage: 'ready',
          progress: 100,
          detail: '本地 OCR 模型已就绪',
        });
        return instance;
      })().catch((err) => {
        this.#ocrPromise = null;
        throw err;
      });
    }
    return this.#ocrPromise;
  }

  async warmup(onProgress?: (evt: OcrProgressEvent) => void): Promise<void> {
    await this.#getOcr(onProgress);
  }

  async recognize(
    image: OcrImageInput,
    options?: {
      rotatedDeg?: 0 | 90 | 180 | 270;
      onProgress?: (evt: OcrProgressEvent) => void;
    }
  ): Promise<OcrScanOutput> {
    const startedAt = performance.now();
    const ocr = await this.#getOcr(options?.onProgress);
    options?.onProgress?.({
      stage: 'inferring',
      progress: 80,
      detail: '正在本地识别元件及编带字符...',
    });
    const res = await ocr.detect({
      data: new Uint8ClampedArray(image.data),
      width: image.width,
      height: image.height,
    });
    const lines: OcrTextLine[] = (res.texts || [])
      .map((t: any) => ({
        text: String(t.text || '').trim(),
        confidence: Number.isFinite(t.mean) ? Math.max(0, Math.min(1, t.mean)) : 0,
        box: t.box,
      }))
      .filter((l: OcrTextLine) => l.text.length > 0);

    return {
      lines,
      rawText: lines.map((l) => l.text).join('\n'),
      durationMs: Math.round(performance.now() - startedAt),
      engineId: this.id,
      rotatedDeg: options?.rotatedDeg ?? 0,
    };
  }

  dispose(): void {
    // Keep loaded instance cached across scans
  }
}

function supportsWorkerOffscreen(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

let sharedProvider: LocalOcrProvider | null = null;

/**
 * Returns the active local OCR provider.
 * Uses Web Worker + OffscreenCanvas by default, falling back to main-thread ONNX on older WebViews.
 */
export function getLocalOcrProvider(): LocalOcrProvider {
  if (!sharedProvider) {
    sharedProvider = supportsWorkerOffscreen()
      ? new PaddleOnnxWorkerProvider()
      : new PaddleOnnxMainThreadProvider();
  }
  return sharedProvider;
}

export function resetLocalOcrProviderOnError(): void {
  if (sharedProvider) {
    sharedProvider.dispose();
    sharedProvider = null;
  }
}
