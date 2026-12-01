import type {
  AnalysisStage,
  GeminiMultimodalAnalysisResult,
  LifecyclePerformanceReport,
  SensorModality,
} from '@/types/disaster';
import {
  DEFAULT_MAX_IMAGE_DIMENSION,
  preprocessDisasterImage,
  type PreprocessedImageResult,
} from '@/utils/imagePreprocessing';
import { imageryAnalysisRequestSchema } from '@/utils/validation';

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || '/api').replace(/\/$/, '');

export const CLIENT_ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const CLIENT_MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const CLIENT_REQUEST_TIMEOUT_MS = 65_000;
const MAX_CLIENT_CACHE_ENTRIES = 25;

export interface GeminiBackendStatus {
  reachable: boolean;
  configured: boolean;
  model: string | null;
  mode: 'gemini_live_ready' | 'sample_demonstration_only' | 'backend_offline';
}

export interface GeminiAnalysisResponse {
  ok: true;
  observationId: string;
  sectorCode: string;
  model: string;
  assessmentText: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
}

export interface GeminiImageUploadAnalysisResponse {
  ok: true;
  result: GeminiMultimodalAnalysisResult;
  performanceReport: LifecyclePerformanceReport;
}

export interface GeminiErrorResponse {
  ok: false;
  code:
    | 'VALIDATION_ERROR'
    | 'INVALID_IMAGE_TYPE'
    | 'FILE_TOO_LARGE'
    | 'GEMINI_NOT_CONFIGURED'
    | 'GEMINI_INVALID_RESPONSE'
    | 'GEMINI_RATE_LIMITED'
    | 'GEMINI_TIMEOUT'
    | 'REQUEST_CANCELLED'
    | 'GEMINI_API_ERROR'
    | 'BACKEND_UNREACHABLE'
    | 'API_ERROR';
  message: string;
}

interface ClientCacheRecord {
  result: GeminiMultimodalAnalysisResult;
  preprocessed: Pick<
    PreprocessedImageResult,
    'originalBytes' | 'processedBytes' | 'originalDimensions' | 'processedDimensions' | 'wasRecompressed'
  >;
}

const clientAnalysisCache = new Map<string, ClientCacheRecord>();
const inFlightClientRequests = new Map<
  string,
  Promise<GeminiImageUploadAnalysisResponse | GeminiErrorResponse>
>();
let inFlightStatusRequest: Promise<GeminiBackendStatus> | null = null;
const inFlightImageryRequests = new Map<
  string,
  Promise<GeminiAnalysisResponse | GeminiErrorResponse>
>();

export function clearClientAnalysisCache(): void {
  clientAnalysisCache.clear();
  inFlightClientRequests.clear();
  inFlightStatusRequest = null;
  inFlightImageryRequests.clear();
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash only when WebCrypto subtle is unavailable (e.g., insecure context)
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b) >>> 0;
  }
  return `${bytes.length.toString(16)}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function buildClientAnalysisCacheKey(input: {
  file: Blob;
  sectorCode: string;
  modality: SensorModality;
  operatorNotes?: string;
}): Promise<string> {
  const fileHash = await computeBlobSha256Hex(input.file);
  const notes = (input.operatorNotes ?? '').trim().toLowerCase();
  return `${fileHash}:${input.sectorCode.trim().toUpperCase()}:${input.modality}:${notes}`;
}

export async function fetchGeminiBackendStatus(): Promise<GeminiBackendStatus> {
  if (inFlightStatusRequest) {
    return inFlightStatusRequest;
  }

  inFlightStatusRequest = (async (): Promise<GeminiBackendStatus> => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch(`${API_BASE}/gemini/status`, {
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          reachable: false,
          configured: false,
          model: null,
          mode: 'backend_offline',
        };
      }

      const data = (await response.json()) as {
        configured: boolean;
        model: string;
        mode: 'gemini_live_ready' | 'sample_demonstration_only';
      };

      return {
        reachable: true,
        configured: Boolean(data.configured),
        model: data.model ?? null,
        mode: data.mode ?? 'sample_demonstration_only',
      };
    } catch {
      return {
        reachable: false,
        configured: false,
        model: null,
        mode: 'backend_offline',
      };
    } finally {
      window.clearTimeout(timeout);
      inFlightStatusRequest = null;
    }
  })();

  return inFlightStatusRequest;
}

export function validateClientImageFile(file: File): GeminiErrorResponse | null {
  if (!CLIENT_ALLOWED_IMAGE_TYPES.includes(file.type as (typeof CLIENT_ALLOWED_IMAGE_TYPES)[number])) {
    return {
      ok: false,
      code: 'INVALID_IMAGE_TYPE',
      message: `Unsupported file type "${file.type || 'unknown'}". Upload a JPEG, PNG, or WebP aerial image.`,
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Selected image file is empty (0 bytes).',
    };
  }
  if (file.size > CLIENT_MAX_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: `File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 10 MB upload limit.`,
    };
  }
  return null;
}

export async function analyzeUploadedDisasterImage(input: {
  file: File;
  sectorCode: string;
  modality: SensorModality;
  operatorNotes?: string;
  maxDimension?: number;
  imageSelectionMs?: number;
  signal?: AbortSignal;
  onStageChange?: (stage: AnalysisStage) => void;
}): Promise<GeminiImageUploadAnalysisResponse | GeminiErrorResponse> {
  const totalStart = performance.now();
  const selectionMs = Math.round((input.imageSelectionMs ?? 0) * 100) / 100;

  const clientCheck = validateClientImageFile(input.file);
  if (clientCheck) return clientCheck;

  if (input.signal?.aborted) {
    return {
      ok: false,
      code: 'REQUEST_CANCELLED',
      message: 'Image analysis cancelled by operator.',
    };
  }

  // Stage 1: Preparing image
  input.onStageChange?.('preparing');

  // Check client cache against original file hash first so repeat runs skip even preprocessing
  const originalCacheKey = await buildClientAnalysisCacheKey({
    file: input.file,
    sectorCode: input.sectorCode,
    modality: input.modality,
    operatorNotes: input.operatorNotes,
  });

  const cachedFromOriginal = clientAnalysisCache.get(originalCacheKey);
  if (cachedFromOriginal) {
    input.onStageChange?.('building_report');
    const totalMs = Math.round((performance.now() - totalStart) * 100) / 100;
    return {
      ok: true,
      result: { ...cachedFromOriginal.result, cacheHit: true },
      performanceReport: {
        imageSelectionMs: selectionMs,
        preprocessingMs: 0,
        uploadAndNetworkMs: 0,
        validationMs: 0,
        geminiApiMs: 0,
        jsonParseValidationMs: 0,
        frontendRenderMs: 0,
        totalEndToEndMs: totalMs,
        cacheHit: true,
        cacheLayer: 'client',
        originalBytes: cachedFromOriginal.preprocessed.originalBytes,
        processedBytes: cachedFromOriginal.preprocessed.processedBytes,
        originalDimensions: cachedFromOriginal.preprocessed.originalDimensions,
        processedDimensions: cachedFromOriginal.preprocessed.processedDimensions,
        wasRecompressed: cachedFromOriginal.preprocessed.wasRecompressed,
      },
    };
  }

  // Deduplicate identical concurrent in-flight requests BEFORE preprocessing so concurrent
  // callers don't redundantly decode, resize, and recompress the same image.
  const existingInFlight = inFlightClientRequests.get(originalCacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const executionPromise = (async (): Promise<
    GeminiImageUploadAnalysisResponse | GeminiErrorResponse
  > => {
    let preprocessed: PreprocessedImageResult;
    try {
      preprocessed = await preprocessDisasterImage(input.file, {
        maxDimension: input.maxDimension ?? DEFAULT_MAX_IMAGE_DIMENSION,
        signal: input.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          ok: false,
          code: 'REQUEST_CANCELLED',
          message: 'Image preparation cancelled by operator.',
        };
      }
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: err instanceof Error ? err.message : 'Failed to preprocess image.',
      };
    }

    const processedCheck = validateClientImageFile(preprocessed.processedFile);
    if (processedCheck) return processedCheck;

    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort(input.signal?.reason);
    input.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timeoutHandle = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_REQUEST_TIMEOUT_MS);

    try {
      // Stage 2: Uploading image
      input.onStageChange?.('uploading');

      const formData = new FormData();
      formData.append('image', preprocessed.processedFile, preprocessed.processedFile.name);
      formData.append('sectorCode', input.sectorCode);
      formData.append('modality', input.modality);
      if (input.operatorNotes?.trim()) {
        formData.append('operatorNotes', input.operatorNotes.trim());
      }

      const fetchStart = performance.now();
      // Transition to analyzing once multipart upload begins streaming
      const analyzingTimer = window.setTimeout(() => {
        if (!controller.signal.aborted) {
          input.onStageChange?.('analyzing');
        }
      }, 60);

      const response = await fetch(`${API_BASE}/gemini/analyze-image`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      window.clearTimeout(analyzingTimer);

      input.onStageChange?.('validating');
      let body: Record<string, unknown> = {};
      try {
        body = (await response.json()) as Record<string, unknown>;
      } catch {
        if (response.status === 404) {
          return {
            ok: false,
            code: 'API_ERROR',
            message:
              `Backend endpoint not found (HTTP 404 at ${API_BASE}/gemini/analyze-image). ` +
              `Ensure the LIFELINE backend is running/restarted ("npm run dev:api") and VITE_API_BASE_URL is configured.`,
          };
        }
        return {
          ok: false,
          code: 'API_ERROR',
          message: `Backend returned non-JSON HTTP ${response.status} response.`,
        };
      }
      const roundTripMs = Math.round((performance.now() - fetchStart) * 100) / 100;

      if (!response.ok) {
        const code =
          body.error === 'GEMINI_NOT_CONFIGURED' ||
          body.error === 'GEMINI_INVALID_RESPONSE' ||
          body.error === 'GEMINI_RATE_LIMITED' ||
          body.error === 'GEMINI_TIMEOUT' ||
          body.error === 'REQUEST_CANCELLED' ||
          body.error === 'GEMINI_API_ERROR' ||
          body.error === 'INVALID_IMAGE_TYPE' ||
          body.error === 'FILE_TOO_LARGE' ||
          body.error === 'VALIDATION_ERROR'
            ? body.error
            : 'API_ERROR';

        return {
          ok: false,
          code,
          message:
            typeof body.message === 'string'
              ? body.message
              : `Image analysis failed (HTTP ${response.status}).`,
        };
      }

      input.onStageChange?.('building_report');
      const result = body as unknown as GeminiMultimodalAnalysisResult;
      const backendTimings = result.timings;
      const serverTotal = backendTimings?.totalBackendMs ?? 0;
      const uploadAndNetworkMs = Math.max(0, Math.round((roundTripMs - serverTotal) * 100) / 100);
      const totalEndToEndMs = Math.round((performance.now() - totalStart) * 100) / 100;

      if (clientAnalysisCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
        const oldestKey = clientAnalysisCache.keys().next().value;
        if (oldestKey) clientAnalysisCache.delete(oldestKey);
      }
      clientAnalysisCache.set(originalCacheKey, {
        result,
        preprocessed: {
          originalBytes: preprocessed.originalBytes,
          processedBytes: preprocessed.processedBytes,
          originalDimensions: preprocessed.originalDimensions,
          processedDimensions: preprocessed.processedDimensions,
          wasRecompressed: preprocessed.wasRecompressed,
        },
      });

      const performanceReport: LifecyclePerformanceReport = {
        imageSelectionMs: selectionMs,
        preprocessingMs: preprocessed.preprocessingMs,
        uploadAndNetworkMs,
        validationMs: backendTimings?.validationMs ?? 0,
        geminiApiMs: backendTimings?.geminiApiMs ?? 0,
        jsonParseValidationMs: backendTimings?.jsonParseValidationMs ?? 0,
        frontendRenderMs: 0,
        totalEndToEndMs,
        cacheHit: Boolean(result.cacheHit),
        cacheLayer: result.cacheHit ? 'server' : 'none',
        originalBytes: preprocessed.originalBytes,
        processedBytes: preprocessed.processedBytes,
        originalDimensions: preprocessed.originalDimensions,
        processedDimensions: preprocessed.processedDimensions,
        wasRecompressed: preprocessed.wasRecompressed,
      };

      return {
        ok: true,
        result,
        performanceReport,
      };
    } catch (err) {
      if (timedOut) {
        return {
          ok: false,
          code: 'GEMINI_TIMEOUT',
          message: `Analysis timed out after ${CLIENT_REQUEST_TIMEOUT_MS / 1000}s. Retry or test with a clearer frame.`,
        };
      }
      if (
        input.signal?.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return {
          ok: false,
          code: 'REQUEST_CANCELLED',
          message: 'Image analysis cancelled by operator.',
        };
      }
      return {
        ok: false,
        code: 'BACKEND_UNREACHABLE',
        message:
          'Backend API (/api/gemini/analyze-image) is unreachable. Start the backend (`npm run dev:api`) with GEMINI_API_KEY configured in .env.',
      };
    } finally {
      window.clearTimeout(timeoutHandle);
      input.signal?.removeEventListener('abort', onExternalAbort);
      inFlightClientRequests.delete(originalCacheKey);
    }
  })();

  inFlightClientRequests.set(originalCacheKey, executionPromise);
  return executionPromise;
}

export async function requestImageryAnalysis(input: {
  observationId: string;
  sectorCode: string;
  modality: SensorModality;
  uncertaintyFocus: string;
  operatorNotes?: string;
}): Promise<GeminiAnalysisResponse | GeminiErrorResponse> {
  const parsed = imageryAnalysisRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Invalid analysis request parameters.',
    };
  }

  const dedupeKey = [
    parsed.data.observationId.trim(),
    parsed.data.sectorCode.trim().toUpperCase(),
    parsed.data.modality,
    parsed.data.uncertaintyFocus.trim().toLowerCase(),
    (parsed.data.operatorNotes ?? '').trim().toLowerCase(),
  ].join(':');

  const existing = inFlightImageryRequests.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const requestPromise = (async (): Promise<GeminiAnalysisResponse | GeminiErrorResponse> => {
    try {
      const response = await fetch(`${API_BASE}/gemini/analyze-imagery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });

      const body = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        const errorCode =
          body.error === 'GEMINI_NOT_CONFIGURED'
            ? 'GEMINI_NOT_CONFIGURED'
            : body.error === 'VALIDATION_ERROR'
              ? 'VALIDATION_ERROR'
              : 'API_ERROR';
        return {
          ok: false,
          code: errorCode,
          message:
            typeof body.message === 'string'
              ? body.message
              : 'Backend rejected Gemini imagery analysis request.',
        };
      }

      return {
        ok: true,
        observationId: String(body.observationId),
        sectorCode: String(body.sectorCode),
        model: String(body.model),
        assessmentText: String(body.assessmentText),
        generatedAtIso: String(body.generatedAtIso),
        provenance: 'gemini_live',
      };
    } catch {
      return {
        ok: false,
        code: 'BACKEND_UNREACHABLE',
        message:
          'Backend proxy (/api/gemini/analyze-imagery) is not running. Start backend with `npm run dev:api` and set GEMINI_API_KEY in .env for live inference.',
      };
    } finally {
      inFlightImageryRequests.delete(dedupeKey);
    }
  })();

  inFlightImageryRequests.set(dedupeKey, requestPromise);
  return requestPromise;
}
