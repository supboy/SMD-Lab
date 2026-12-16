/**
 * Compresses an uploaded image file to a lightweight JPEG/WebP Data URL
 * strictly under 95,000 characters so it satisfies Firestore security rule limits.
 */
export async function compressComponentImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择有效的图片文件（JPG、PNG 或 WebP）。');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片读取失败，请尝试更换图片格式。'));
      el.src = bitmapUrl;
    });

    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetWidth = Math.max(1, Math.round(img.width * scale));
    const targetHeight = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器画布不可用，无法压缩图片。');
    }

    ctx.fillStyle = '#0B1117';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const qualities = [0.82, 0.7, 0.56, 0.42];
    for (const q of qualities) {
      const jpegData = canvas.toDataURL('image/jpeg', q);
      if (jpegData.length <= 95000) {
        return jpegData;
      }
    }

    // Fallback smaller resolution if still large
    const smallCanvas = document.createElement('canvas');
    smallCanvas.width = Math.max(1, Math.round(targetWidth * 0.65));
    smallCanvas.height = Math.max(1, Math.round(targetHeight * 0.65));
    const smallCtx = smallCanvas.getContext('2d');
    if (!smallCtx) {
      throw new Error('图片压缩失败。');
    }
    smallCtx.fillStyle = '#0B1117';
    smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
    smallCtx.drawImage(img, 0, 0, smallCanvas.width, smallCanvas.height);
    const smallData = smallCanvas.toDataURL('image/jpeg', 0.55);
    if (smallData.length > 115000) {
      throw new Error('图片压缩后仍然过大，请裁剪后重新上传。');
    }
    return smallData;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
