import { extractSingleOfficeOrPlainText } from './geminiWebBridge';

const IMAGE_MIME_SET = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const PRE_EXTRACTABLE_OFFICE_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'text/plain',
  'text/markdown',
]);

export const AI_IMAGE_OPTIMIZE_MIN_BYTES = 240 * 1024; // 240 KB threshold
export const AI_IMAGE_MAX_DIMENSION = 1600; // Sharp readable document text without bloating upload or latency

export function shouldOptimizeImageForAi(params: {
  mimeType: string;
  sizeBytes: number;
}): boolean {
  const mime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_MIME_SET.has(mime)) return false;
  return Number.isFinite(params.sizeBytes) && params.sizeBytes >= AI_IMAGE_OPTIMIZE_MIN_BYTES;
}

export function computeScaledImageDimensions(
  width: number,
  height: number,
  maxDimension = AI_IMAGE_MAX_DIMENSION
): { width: number; height: number; resized: boolean } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { width: 0, height: 0, resized: false };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height), resized: false };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

export function estimateBytesFromBase64(base64Data: string): number {
  const clean = base64Data.replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

function readFileAsBase64Raw(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function loadBitmapFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không thể giải mã ảnh.'));
    };
    img.src = objectUrl;
  });
}

export interface PreparedClientAiFile {
  name: string;
  mimeType: string;
  base64Data: string;
  originalBytes: number;
  preparedBytes: number;
  optimized: boolean;
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isPreExtractableOfficeOrText(file: File, resolvedMimeType: string): boolean {
  const cleanMime = (resolvedMimeType || '').split(';')[0].trim().toLowerCase();
  if (PRE_EXTRACTABLE_OFFICE_MIMES.has(cleanMime)) return true;
  const ext = (file.name || '').trim().toLowerCase().split('.').pop() || '';
  return ext === 'docx' || ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'txt' || ext === 'md';
}

/**
 * Prepares a client file for AI extraction:
 * 1) Word (.docx), Excel (.xlsx/.xls), CSV, and plain text files are pre-extracted in-browser
 *    to compact UTF-8 text so multi-MB Office documents upload in milliseconds.
 * 2) Large PNG/JPG/WEBP document photos are downscaled and re-encoded on-device to cut
 *    upload latency and Gemini image tokens while preserving readable text.
 */
export async function prepareFilePayloadForAi(
  file: File,
  resolvedMimeType: string
): Promise<PreparedClientAiFile> {
  if (isPreExtractableOfficeOrText(file, resolvedMimeType)) {
    try {
      const outcome = await extractSingleOfficeOrPlainText(file);
      if (outcome.kind === 'text' && outcome.text && outcome.text.trim()) {
        const textBase64 = encodeUtf8ToBase64(outcome.text);
        const textBytes = estimateBytesFromBase64(textBase64);
        if (textBase64 && textBytes > 0) {
          return {
            name: file.name,
            mimeType: 'text/plain',
            base64Data: textBase64,
            originalBytes: file.size,
            preparedBytes: textBytes,
            optimized: textBytes < file.size,
          };
        }
      }
    } catch {
      // Fall back to reading raw file bytes for server-side parsing
    }
  }

  const rawBase64 = await readFileAsBase64Raw(file);

  if (
    typeof document === 'undefined' ||
    !shouldOptimizeImageForAi({ mimeType: resolvedMimeType, sizeBytes: file.size })
  ) {
    return {
      name: file.name,
      mimeType: resolvedMimeType,
      base64Data: rawBase64,
      originalBytes: file.size,
      preparedBytes: file.size,
      optimized: false,
    };
  }

  try {
    const img = await loadBitmapFromFile(file);
    const dims = computeScaledImageDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      AI_IMAGE_MAX_DIMENSION
    );
    if (!dims.width || !dims.height) {
      return {
        name: file.name,
        mimeType: resolvedMimeType,
        base64Data: rawBase64,
        originalBytes: file.size,
        preparedBytes: file.size,
        optimized: false,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        name: file.name,
        mimeType: resolvedMimeType,
        base64Data: rawBase64,
        originalBytes: file.size,
        preparedBytes: file.size,
        optimized: false,
      };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dims.width, dims.height);
    ctx.drawImage(img, 0, 0, dims.width, dims.height);

    let targetMime = 'image/webp';
    let dataUrl = canvas.toDataURL(targetMime, 0.85);
    if (!dataUrl.startsWith('data:image/webp')) {
      targetMime = 'image/jpeg';
      dataUrl = canvas.toDataURL(targetMime, 0.86);
    }

    const commaIdx = dataUrl.indexOf(',');
    const optimizedBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    const optimizedBytes = estimateBytesFromBase64(optimizedBase64);

    if (
      optimizedBase64 &&
      optimizedBytes > 0 &&
      optimizedBytes < file.size * 0.9
    ) {
      return {
        name: file.name,
        mimeType: targetMime,
        base64Data: optimizedBase64,
        originalBytes: file.size,
        preparedBytes: optimizedBytes,
        optimized: true,
      };
    }
  } catch {
    // Fall back safely to original file bytes if canvas encoding fails
  }

  return {
    name: file.name,
    mimeType: resolvedMimeType,
    base64Data: rawBase64,
    originalBytes: file.size,
    preparedBytes: file.size,
    optimized: false,
  };
}
