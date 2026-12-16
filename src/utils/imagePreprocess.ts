import type { OcrEnhanceMode, OcrImageInput, OcrRoiMode } from '../types/ocr';

export interface NormalizedRegion {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export function getRoiRegion(mode: OcrRoiMode): NormalizedRegion {
  if (mode === 'tape') {
    // Wide horizontal strip centered in viewfinder for SMD carrier tapes & labels
    return { x: 0.06, y: 0.30, w: 0.88, h: 0.40 };
  }
  if (mode === 'macro') {
    // Macro square ROI centered for tiny SMD bodies & short handwritten codes
    return { x: 0.18, y: 0.22, w: 0.64, h: 0.56 };
  }
  return { x: 0, y: 0, w: 1, h: 1 };
}

export interface CroppedFrameResult {
  imageData: ImageData;
  originalDataUrl: string;
}

/**
 * Capture & crop from video or image source with optional digital zoom (1..4x) and rotation.
 */
export function captureCroppedFrame(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  options: {
    roiMode: OcrRoiMode;
    digitalZoom?: number;
    rotationDeg?: 0 | 90 | 180 | 270;
    maxSide?: number;
  }
): CroppedFrameResult {
  const srcWidth =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcHeight =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  if (!srcWidth || !srcHeight) {
    throw new Error('相机或图像尚未准备就绪，请稍候重试。');
  }

  const roi = getRoiRegion(options.roiMode);
  const zoom = Math.max(1, Math.min(4, options.digitalZoom ?? 1));
  const rotation = options.rotationDeg ?? 0;
  const maxSide = options.maxSide ?? 1024;

  // Apply digital zoom centered inside the video frame before applying ROI
  const zoomedW = srcWidth / zoom;
  const zoomedH = srcHeight / zoom;
  const zoomedX = (srcWidth - zoomedW) / 2;
  const zoomedY = (srcHeight - zoomedH) / 2;

  const cropX = Math.max(0, Math.round(zoomedX + zoomedW * roi.x));
  const cropY = Math.max(0, Math.round(zoomedY + zoomedH * roi.y));
  const cropW = Math.max(32, Math.min(srcWidth - cropX, Math.round(zoomedW * roi.w)));
  const cropH = Math.max(32, Math.min(srcHeight - cropY, Math.round(zoomedH * roi.h)));

  // Scale so largest side <= maxSide, and ensure tiny macro crops are upscaled to >= 240px for PaddleOCR DBNet
  const minTarget = 260;
  let scale = 1;
  const longest = Math.max(cropW, cropH);
  if (longest > maxSide) {
    scale = maxSide / longest;
  } else if (longest < minTarget) {
    scale = Math.min(3, minTarget / longest);
  }

  const scaledW = Math.max(64, Math.round(cropW * scale));
  const scaledH = Math.max(64, Math.round(cropH * scale));

  const outW = rotation === 90 || rotation === 270 ? scaledH : scaledW;
  const outH = rotation === 90 || rotation === 270 ? scaledW : scaledH;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('浏览器 Canvas 初始化失败。');
  }

  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    cropX,
    cropY,
    cropW,
    cropH,
    -scaledW / 2,
    -scaledH / 2,
    scaledW,
    scaledH
  );
  ctx.restore();

  const imageData = ctx.getImageData(0, 0, outW, outH);
  const originalDataUrl = canvas.toDataURL('image/jpeg', 0.9);
  return { imageData, originalDataUrl };
}

/** Rotate an existing ImageData clockwise by 90/180/270 degrees */
export function rotateImageData(
  src: ImageData,
  rotationDeg: 0 | 90 | 180 | 270
): ImageData {
  if (rotationDeg === 0) {
    return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  }
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = src.width;
  srcCanvas.height = src.height;
  srcCanvas.getContext('2d')!.putImageData(src, 0, 0);

  const outW = rotationDeg === 90 || rotationDeg === 270 ? src.height : src.width;
  const outH = rotationDeg === 90 || rotationDeg === 270 ? src.width : src.height;
  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = outW;
  dstCanvas.height = outH;
  const ctx = dstCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(srcCanvas, -src.width / 2, -src.height / 2);
  return ctx.getImageData(0, 0, outW, outH);
}

/**
 * Enhance image contrast / lighting / threshold for SMD laser markings & handwritten carrier tapes.
 */
export function applyImageEnhancement(
  src: ImageData,
  mode: OcrEnhanceMode
): ImageData {
  const { width, height, data } = src;
  const total = width * height;
  const out = new Uint8ClampedArray(data.length);

  if (mode === 'auto') {
    // Mild percentile contrast stretch + mild sharpen while preserving color for PP-OCRv4
    const { low, high } = computeLuminancePercentiles(data, total, 0.015, 0.985);
    const span = Math.max(24, high - low);
    const gain = 255 / span;

    const stretched = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) {
      stretched[i] = clampByte((data[i] - low) * gain);
      stretched[i + 1] = clampByte((data[i + 1] - low) * gain);
      stretched[i + 2] = clampByte((data[i + 2] - low) * gain);
      stretched[i + 3] = 255;
    }
    sharpenRgb(stretched, out, width, height, 0.45);
    return new ImageData(out, width, height);
  }

  if (mode === 'contrast') {
    // Local 4x4 grid contrast stretching (CLAHE-like) + strong sharpen for low-contrast laser markings
    const gray = toGrayscale(data, total);
    const localStretch = localGridContrastStretch(gray, width, height, 4, 4);
    const sharpened = new Uint8ClampedArray(total);
    sharpenGray(localStretch, sharpened, width, height, 0.75);
    for (let p = 0; p < total; p++) {
      const v = sharpened[p];
      const i = p * 4;
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
    return new ImageData(out, width, height);
  }

  if (mode === 'binarize') {
    // Integral-image adaptive thresholding (Bradley-Roth): ideal for Sharpie handwriting on textured tape
    const gray = toGrayscale(data, total);
    const radius = Math.max(8, Math.round(Math.min(width, height) / 18));
    const bin = adaptiveThreshold(gray, width, height, radius, 0.11);
    for (let p = 0; p < total; p++) {
      const v = bin[p];
      const i = p * 4;
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
    return new ImageData(out, width, height);
  }

  // 'invert': invert luminance + local stretch (for white laser text on dark IC packages)
  const invGray = new Uint8ClampedArray(total);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    invGray[p] = 255 - Math.round(lum);
  }
  const stretched = localGridContrastStretch(invGray, width, height, 4, 4);
  const sharpened = new Uint8ClampedArray(total);
  sharpenGray(stretched, sharpened, width, height, 0.65);
  for (let p = 0; p < total; p++) {
    const v = sharpened[p];
    const i = p * 4;
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return new ImageData(out, width, height);
}

export function imageDataToDataUrl(imageData: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  canvas.getContext('2d')!.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export function toOcrImageInput(imageData: ImageData): OcrImageInput {
  return {
    data: new Uint8ClampedArray(imageData.data),
    width: imageData.width,
    height: imageData.height,
  };
}

export function loadImageFileToElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取所选图片文件。'));
    };
    img.src = url;
  });
}

// ============================================================================
// Pixel DSP helpers
// ============================================================================

function clampByte(n: number): number {
  if (n <= 0) return 0;
  if (n >= 255) return 255;
  return n | 0;
}

function toGrayscale(rgba: Uint8ClampedArray, total: number): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(total);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    gray[p] = clampByte(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  }
  return gray;
}

function computeLuminancePercentiles(
  rgba: Uint8ClampedArray,
  total: number,
  lowRatio: number,
  highRatio: number
): { low: number; high: number } {
  const hist = new Uint32Array(256);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const lum = clampByte(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    hist[lum]++;
  }
  const lowTarget = Math.floor(total * lowRatio);
  const highTarget = Math.floor(total * highRatio);
  let acc = 0;
  let low = 0;
  let high = 255;
  let foundLow = false;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLow && acc >= lowTarget) {
      low = v;
      foundLow = true;
    }
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  return { low, high };
}

function localGridContrastStretch(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  cols: number,
  rows: number
): Uint8ClampedArray {
  const tileW = Math.max(1, Math.ceil(width / cols));
  const tileH = Math.max(1, Math.ceil(height / rows));

  const lows = new Float32Array(cols * rows);
  const highs = new Float32Array(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x0 = gx * tileW;
      const y0 = gy * tileH;
      const x1 = Math.min(width, x0 + tileW);
      const y1 = Math.min(height, y0 + tileH);
      const hist = new Uint32Array(256);
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x++) {
          hist[gray[rowOffset + x]]++;
          count++;
        }
      }
      const lowTarget = Math.floor(count * 0.02);
      const highTarget = Math.floor(count * 0.98);
      let acc = 0;
      let lo = 0;
      let hi = 255;
      let gotLo = false;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (!gotLo && acc >= lowTarget) {
          lo = v;
          gotLo = true;
        }
        if (acc >= highTarget) {
          hi = v;
          break;
        }
      }
      const idx = gy * cols + gx;
      lows[idx] = lo;
      highs[idx] = Math.max(lo + 32, hi);
    }
  }

  const out = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(rows - 1.0001, Math.max(0, (y + 0.5) / tileH - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const wy = fy - y0;

    for (let x = 0; x < width; x++) {
      const fx = Math.min(cols - 1.0001, Math.max(0, (x + 0.5) / tileW - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const wx = fx - x0;

      const i00 = y0 * cols + x0;
      const i10 = y0 * cols + x1;
      const i01 = y1 * cols + x0;
      const i11 = y1 * cols + x1;

      const lo =
        (lows[i00] * (1 - wx) + lows[i10] * wx) * (1 - wy) +
        (lows[i01] * (1 - wx) + lows[i11] * wx) * wy;
      const hi =
        (highs[i00] * (1 - wx) + highs[i10] * wx) * (1 - wy) +
        (highs[i01] * (1 - wx) + highs[i11] * wx) * wy;

      const pos = y * width + x;
      out[pos] = clampByte(((gray[pos] - lo) * 255) / Math.max(32, hi - lo));
    }
  }
  return out;
}

function adaptiveThreshold(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  thresholdRatio: number
): Uint8ClampedArray {
  const integral = new Uint32Array((width + 1) * (height + 1));
  const stride = width + 1;

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const gRow = y * width;
    const iRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += gray[gRow + x];
      integral[iRow + x + 1] = integral[prevRow + x + 1] + rowSum;
    }
  }

  const out = new Uint8ClampedArray(width * height);
  const factor = 1 - thresholdRatio;
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const pos = y * width + x;
      out[pos] = gray[pos] * count < sum * factor ? 0 : 255;
    }
  }
  return out;
}

function sharpenRgb(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number
) {
  dst.set(src);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      const top = idx - width * 4;
      const bot = idx + width * 4;
      const left = idx - 4;
      const right = idx + 4;
      for (let c = 0; c < 3; c++) {
        const lap =
          src[idx + c] * 4 -
          src[top + c] -
          src[bot + c] -
          src[left + c] -
          src[right + c];
        dst[idx + c] = clampByte(src[idx + c] + lap * amount);
      }
      dst[idx + 3] = 255;
    }
  }
}

function sharpenGray(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number
) {
  dst.set(src);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const pos = row + x;
      const lap =
        src[pos] * 4 -
        src[pos - width] -
        src[pos + width] -
        src[pos - 1] -
        src[pos + 1];
      dst[pos] = clampByte(src[pos] + lap * amount);
    }
  }
}
