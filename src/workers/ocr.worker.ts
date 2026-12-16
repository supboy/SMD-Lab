/// <reference lib="webworker" />
import Ocr, {
  FileUtilsBase,
  ImageRawBase,
  registerBackend,
  type ImageRawData,
  type LineImage,
  type SizeOption,
} from '@gutenye/ocr-common';
import { splitIntoLineImages } from '@gutenye/ocr-common/splitIntoLineImages';
import * as ort from 'onnxruntime-web';

class WorkerFileUtils extends FileUtilsBase {
  static async read(url: string) {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`加载词典文件失败: ${res.status}`);
    }
    return await res.text();
  }
}

class WorkerImageRaw extends ImageRawBase {
  declare data: Uint8ClampedArray;
  #canvas: OffscreenCanvas;
  #imageData: ImageData;

  static async open(url: string): Promise<WorkerImageRaw> {
    const res = await fetch(url);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return new WorkerImageRaw({
      data: imageData.data,
      width: imageData.width,
      height: imageData.height,
    });
  }

  constructor({ data, width, height }: ImageRawData) {
    const newData = Uint8ClampedArray.from(data);
    super({ data: newData, width, height });
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const imageData = new ImageData(newData, width, height);
    ctx.putImageData(imageData, 0, 0);
    this.#canvas = canvas;
    this.#imageData = imageData;
    this.data = newData;
  }

  async write(_path: string) {
    // No-op in Web Worker
  }

  async resize({ width, height }: SizeOption) {
    if (width === undefined && height === undefined) {
      throw new Error('both width and height are undefined');
    }
    const newWidth = width || Math.round((this.width / this.height) * height!);
    const newHeight = height || Math.round((this.height / this.width) * width!);
    const nextCanvas = new OffscreenCanvas(newWidth, newHeight);
    const nextCtx = nextCanvas.getContext('2d', { willReadFrequently: true })!;
    nextCtx.drawImage(this.#canvas, 0, 0, newWidth, newHeight);
    const nextImageData = nextCtx.getImageData(0, 0, newWidth, newHeight);
    this.#canvas = nextCanvas;
    this.#imageData = nextImageData;
    this.data = nextImageData.data;
    this.width = nextImageData.width;
    this.height = nextImageData.height;
    return this;
  }

  async drawBox(_lineImages: LineImage[]) {
    return this;
  }
}

registerBackend({
  FileUtils: WorkerFileUtils,
  ImageRaw: WorkerImageRaw,
  InferenceSession: ort.InferenceSession,
  splitIntoLineImages,
  defaultModels: {
    detectionPath: '/ocr-models/ch_PP-OCRv4_det_infer.onnx',
    recognitionPath: '/ocr-models/ch_PP-OCRv4_rec_infer.onnx',
    dictionaryPath: '/ocr-models/ppocr_keys_v1.txt',
  },
});

let ocrPromise: Promise<Ocr> | null = null;

async function ensureOcrInstance(): Promise<Ocr> {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      postMessage({
        type: 'progress',
        stage: 'loading-models',
        progress: 15,
        detail: '正在配置手机本地 ONNX WASM 推理环境...',
      });

      ort.env.wasm.wasmPaths = '/ort/';
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;

      postMessage({
        type: 'progress',
        stage: 'loading-models',
        progress: 45,
        detail: '正在加载本地 PaddleOCR PP-OCRv4 检测与识别模型（约 15MB，自动离线缓存）...',
      });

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

      postMessage({
        type: 'progress',
        stage: 'ready',
        progress: 100,
        detail: '本地 OCR 模型已就绪',
      });

      return instance;
    })().catch((err) => {
      ocrPromise = null;
      throw err;
    });
  }
  return ocrPromise;
}

type WorkerRequest =
  | { id: number; type: 'warmup' }
  | {
      id: number;
      type: 'recognize';
      width: number;
      height: number;
      buffer: ArrayBuffer;
    };

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'warmup') {
      await ensureOcrInstance();
      self.postMessage({ id: msg.id, type: 'warmup-done' });
      return;
    }

    if (msg.type === 'recognize') {
      const startedAt = performance.now();
      const ocr = await ensureOcrInstance();
      postMessage({
        type: 'progress',
        stage: 'inferring',
        progress: 80,
        detail: '正在本地识别元件及编带字符...',
      });
      const data = new Uint8ClampedArray(msg.buffer);
      const res = await ocr.detect({
        data,
        width: msg.width,
        height: msg.height,
      });
      const durationMs = Math.round(performance.now() - startedAt);
      const lines = (res.texts || [])
        .map((t) => ({
          text: (t.text || '').trim(),
          confidence: Number.isFinite(t.mean) ? Math.max(0, Math.min(1, t.mean)) : 0,
          box: t.box,
        }))
        .filter((l) => l.text.length > 0);

      self.postMessage({
        id: msg.id,
        type: 'recognize-done',
        lines,
        durationMs,
      });
    }
  } catch (err) {
    self.postMessage({
      id: msg.id,
      type: 'error',
      error: err instanceof Error ? err.message : '本地 OCR 推理失败',
    });
  }
};
