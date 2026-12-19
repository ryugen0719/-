import { extractExifFromJpegBuffer } from './exifReader';

export interface CompressedImageResult {
  blob: Blob;
  previewUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  sizeKb: number;
  exifLocation?: { lat: number; lng: number; accuracyMeters?: number };
  exifCapturedAt?: string;
}

/**
 * Yields control back to the browser's event/paint loop so scrolling, taps,
 * and progress bars stay responsive during large multi-photo batches.
 */
export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('画像の圧縮に失敗しました。'));
      },
      'image/jpeg',
      quality,
    );
  });
}

async function decodeImageSource(
  file: File,
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement fallback
    }
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
      el.src = bitmapUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(bitmapUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(bitmapUrl);
    throw err;
  }
}

const IMAGE_FILE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const HEIC_EXT_RE = /\.(heic|heif)$/i;

export function isLikelyImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type || '').trim().toLowerCase();
  if (mime.startsWith('image/')) return true;
  if ((!mime || mime === 'application/octet-stream') && IMAGE_FILE_EXT_RE.test(file.name || '')) {
    return true;
  }
  return false;
}

export async function compressSurveyPhoto(
  file: File,
  maxDimension = 1200,
  quality = 0.76,
): Promise<CompressedImageResult> {
  if (!isLikelyImageFile(file)) {
    throw new Error('画像ファイル（JPEG / PNG / WebP）を選択してください。');
  }

  await yieldToMainThread();

  // Extract optional GPS & capture timestamp BEFORE Canvas drawing strips EXIF metadata
  let exifLocation: { lat: number; lng: number; accuracyMeters?: number } | undefined;
  let exifCapturedAt: string | undefined;
  const lowerName = (file.name || '').toLowerCase();
  const isJpegLike =
    file.type === 'image/jpeg' ||
    file.type === 'image/jpg' ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    !file.type ||
    file.type === 'application/octet-stream';
  if (isJpegLike) {
    try {
      // Read up to 512KB so modern iPhone/Android JPEGs with ICC/XMP/GainMap headers before APP1 still extract EXIF GPS
      const headerSlice = await file.slice(0, 524288).arrayBuffer();
      const exif = extractExifFromJpegBuffer(headerSlice);
      if (exif?.latitude !== undefined && exif?.longitude !== undefined) {
        exifLocation = {
          lat: exif.latitude,
          lng: exif.longitude,
          accuracyMeters: exif.accuracyMeters,
        };
      }
      if (exif?.capturedAtIso) {
        exifCapturedAt = exif.capturedAtIso;
      }
    } catch {
      // Ignore EXIF read failures cleanly
    }
  }

  let decoded: Awaited<ReturnType<typeof decodeImageSource>>;
  try {
    decoded = await decodeImageSource(file);
  } catch (err) {
    const isHeic =
      file.type.toLowerCase().includes('heic') ||
      file.type.toLowerCase().includes('heif') ||
      HEIC_EXT_RE.test(file.name || '');
    if (isHeic) {
      throw new Error(
        'HEIC形式の写真をこのブラウザで読み込めませんでした。カメラ撮影またはJPEG/PNG形式でお試しください。',
      );
    }
    throw err;
  }
  try {
    let { width, height } = decoded;
    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDimension) / width));
        width = maxDimension;
      } else {
        width = Math.max(1, Math.round((width * maxDimension) / height));
        height = maxDimension;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画像の圧縮処理に対応していないブラウザです。');

    ctx.drawImage(decoded.source, 0, 0, width, height);
    let blob = await canvasToJpegBlob(canvas, quality);
    if (blob.size > 2.4 * 1024 * 1024) {
      blob = await canvasToJpegBlob(canvas, 0.55);
    }

    // Build a tiny 160px thumbnail for the queue list so 50 photos stay under ~3MB GPU memory
    const thumbMax = 160;
    let thumbW = width;
    let thumbH = height;
    if (thumbW > thumbMax || thumbH > thumbMax) {
      if (thumbW >= thumbH) {
        thumbH = Math.max(1, Math.round((thumbH * thumbMax) / thumbW));
        thumbW = thumbMax;
      } else {
        thumbW = Math.max(1, Math.round((thumbW * thumbMax) / thumbH));
        thumbH = thumbMax;
      }
    }
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const thumbCtx = thumbCanvas.getContext('2d');
    let thumbnailUrl: string;
    if (thumbCtx) {
      thumbCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
      const thumbBlob = await canvasToJpegBlob(thumbCanvas, 0.7);
      thumbnailUrl = URL.createObjectURL(thumbBlob);
    } else {
      thumbnailUrl = URL.createObjectURL(blob);
    }

    // Release canvas backing buffers promptly
    canvas.width = 0;
    canvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    const previewUrl = URL.createObjectURL(blob);
    await yieldToMainThread();

    return {
      blob,
      previewUrl,
      thumbnailUrl,
      width,
      height,
      sizeKb: Math.max(1, Math.round(blob.size / 1024)),
      exifLocation,
      exifCapturedAt,
    };
  } finally {
    decoded.cleanup();
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('画像データの変換に失敗しました。'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('画像データの読み込みに失敗しました。'));
    reader.readAsDataURL(blob);
  });
}
