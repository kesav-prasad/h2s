export interface ImagePreprocessingOptions {
  maxDimension?: number;
  quality?: number;
  smallFileThresholdBytes?: number;
  signal?: AbortSignal;
}

export interface PreprocessedImageResult {
  processedFile: File;
  originalBytes: number;
  processedBytes: number;
  originalDimensions: { width: number; height: number } | null;
  processedDimensions: { width: number; height: number } | null;
  aspectRatio: number | null;
  wasRecompressed: boolean;
  preprocessingMs: number;
}

export const DEFAULT_MAX_IMAGE_DIMENSION = 1600;
export const DEFAULT_COMPRESSION_QUALITY = 0.84;
export const DEFAULT_SMALL_IMAGE_THRESHOLD_BYTES = 450 * 1024;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Computes proportional target dimensions fitting within maxDimension while preserving aspect ratio.
 */
export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension = DEFAULT_MAX_IMAGE_DIMENSION,
): { width: number; height: number; resized: boolean } {
  if (width <= 0 || height <= 0) {
    return { width, height, resized: false };
  }
  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxDimension) {
    return { width, height, resized: false };
  }
  const scale = maxDimension / longestEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

async function decodeImageDimensionsAndDraw(
  file: File,
): Promise<{
  width: number;
  height: number;
  drawToCanvas: (canvas: HTMLCanvasElement, targetW: number, targetH: number, opaque?: boolean) => void;
  cleanup: () => void;
} | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawToCanvas(canvas, targetW, targetH, opaque = false) {
          const ctx = canvas.getContext('2d', opaque ? { alpha: false } : undefined);
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, 0, 0, targetW, targetH);
          }
        },
        cleanup() {
          bitmap.close();
        },
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;

    const releaseImg = () => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };

    const finish = (value: Awaited<ReturnType<typeof decodeImageDimensionsAndDraw>>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      if (!value) {
        releaseImg();
        URL.revokeObjectURL(objectUrl);
      }
      resolve(value);
    };

    const timeoutId = window.setTimeout(() => {
      finish(null);
    }, 2000);

    img.onload = () => {
      finish({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawToCanvas(canvas, targetW, targetH, opaque = false) {
          const ctx = canvas.getContext('2d', opaque ? { alpha: false } : undefined);
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, targetW, targetH);
          }
        },
        cleanup() {
          releaseImg();
          URL.revokeObjectURL(objectUrl);
        },
      });
    };
    img.onerror = () => {
      finish(null);
    };
    img.src = objectUrl;
  });
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Resizes and compresses oversized disaster imagery client-side while preserving
 * aspect ratio, original file metadata, and avoiding recompression on already compact images.
 */
export async function preprocessDisasterImage(
  file: File,
  options: ImagePreprocessingOptions = {},
): Promise<PreprocessedImageResult> {
  const start = performance.now();
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_IMAGE_DIMENSION;
  const quality = options.quality ?? DEFAULT_COMPRESSION_QUALITY;
  const smallThreshold = options.smallFileThresholdBytes ?? DEFAULT_SMALL_IMAGE_THRESHOLD_BYTES;

  if (options.signal?.aborted) {
    throw new DOMException('Image preprocessing cancelled.', 'AbortError');
  }

  const decoded = await decodeImageDimensionsAndDraw(file);
  if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
    decoded?.cleanup();
    return {
      processedFile: file,
      originalBytes: file.size,
      processedBytes: file.size,
      originalDimensions: null,
      processedDimensions: null,
      aspectRatio: null,
      wasRecompressed: false,
      preprocessingMs: Math.round((performance.now() - start) * 100) / 100,
    };
  }

  try {
    if (options.signal?.aborted) {
      throw new DOMException('Image preprocessing cancelled.', 'AbortError');
    }

    const originalDimensions = { width: decoded.width, height: decoded.height };
    const aspectRatio = Math.round((decoded.width / decoded.height) * 1000) / 1000;
    const target = computeTargetDimensions(decoded.width, decoded.height, maxDimension);

    // Avoid unnecessary recompression if image is already compact and within maxDimension
    if (!target.resized && file.size <= smallThreshold) {
      return {
        processedFile: file,
        originalBytes: file.size,
        processedBytes: file.size,
        originalDimensions,
        processedDimensions: originalDimensions,
        aspectRatio,
        wasRecompressed: false,
        preprocessingMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }

    const outputMime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const canvas = document.createElement('canvas');
    let blob: Blob | null = null;
    try {
      canvas.width = target.width;
      canvas.height = target.height;
      decoded.drawToCanvas(canvas, target.width, target.height, outputMime === 'image/jpeg');
      blob = await canvasToBlobAsync(canvas, outputMime, quality);
    } finally {
      // Release canvas backing store immediately rather than waiting for GC
      canvas.width = 0;
      canvas.height = 0;
    }

    if (options.signal?.aborted) {
      throw new DOMException('Image preprocessing cancelled.', 'AbortError');
    }

    if (!blob || blob.size <= 0 || blob.size > MAX_UPLOAD_BYTES) {
      return {
        processedFile: file,
        originalBytes: file.size,
        processedBytes: file.size,
        originalDimensions,
        processedDimensions: originalDimensions,
        aspectRatio,
        wasRecompressed: false,
        preprocessingMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }

    // If recompression did not shrink a non-resized image, keep original bytes
    if (!target.resized && blob.size >= file.size) {
      return {
        processedFile: file,
        originalBytes: file.size,
        processedBytes: file.size,
        originalDimensions,
        processedDimensions: originalDimensions,
        aspectRatio,
        wasRecompressed: false,
        preprocessingMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }

    const ext = outputMime === 'image/webp' ? 'webp' : 'jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '');
    const processedFile = new File([blob], `${baseName}.${ext}`, {
      type: outputMime,
      lastModified: file.lastModified,
    });

    return {
      processedFile,
      originalBytes: file.size,
      processedBytes: processedFile.size,
      originalDimensions,
      processedDimensions: { width: target.width, height: target.height },
      aspectRatio,
      wasRecompressed: true,
      preprocessingMs: Math.round((performance.now() - start) * 100) / 100,
    };
  } finally {
    decoded.cleanup();
  }
}
