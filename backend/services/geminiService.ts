import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  ApiError,
  GoogleGenAI,
  MediaResolution,
  ThinkingLevel,
  Type,
  createPartFromBase64,
  type GenerateContentConfig,
  type Schema,
  type ThinkingConfig,
} from '@google/genai';
import {
  geminiMultimodalResponseSchema,
  redactSensitiveText,
  type AllowedImageMimeType,
  type AnalyzeImageryBody,
  type PlanNbvBody,
  type UploadImageMetadata,
  type ValidatedGeminiMultimodalPayload,
} from '../validators/requestValidators.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const DEFAULT_GEMINI_TIMEOUT_MS = 55_000;
const MIN_GEMINI_TIMEOUT_MS = 2_000;
const MAX_GEMINI_TIMEOUT_MS = 120_000;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 28_000;
const MIN_ATTEMPT_BUDGET_MS = 1_000;
const MIN_FALLBACK_BUDGET_MS = 2_000;

const MAX_OUTPUT_TOKENS = 2048;
const MAX_SERVER_CACHE_ENTRIES = 50;
const SERVER_CACHE_TTL_MS = 30 * 60 * 1000;

const DEFAULT_RETRY_POLICY: GeminiRetryPolicy = {
  maxTransientRetries: 2,
  baseDelayMs: 250,
  maxDelayMs: 2_000,
};

export interface GeminiRetryPolicy {
  maxTransientRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface GeminiConfigStatus {
  configured: boolean;
  model: string;
  fallbackModels: string[];
}

const UNSUPPORTED_MODEL_PATTERN =
  /(?:^|\/)(?:text-embedding|gemini-embedding|embedding|imagen|veo|lyria|chirp|aqa)|(?:-tts|-image-generation|-native-audio|^gemini-1\.0-pro$)/i;

const SUPPORTED_GEMINI_MODEL_PATTERN = /^(?:models\/)?gemini-[a-z0-9._-]+$/i;

export function isSupportedGeminiModel(
  modelName: string,
  options: { requiresMultimodal?: boolean } = {},
): boolean {
  const trimmed = modelName.trim();
  if (!trimmed || trimmed.length > 128 || /\s/.test(trimmed)) {
    return false;
  }
  const normalized = trimmed.replace(/^models\//i, '');
  if (!SUPPORTED_GEMINI_MODEL_PATTERN.test(trimmed)) {
    return false;
  }
  if (UNSUPPORTED_MODEL_PATTERN.test(normalized)) {
    return false;
  }
  if (options.requiresMultimodal && /^gemini-1\.0-pro$/i.test(normalized)) {
    return false;
  }
  return true;
}

export function parseConfiguredFallbackModels(
  rawFallback = process.env.GEMINI_FALLBACK_MODELS ?? process.env.GEMINI_FALLBACK_MODEL ?? '',
  primaryModel?: string,
  requiresMultimodal = true,
): string[] {
  if (!rawFallback.trim()) {
    return [];
  }
  const seen = new Set<string>();
  const primaryNormalized = primaryModel?.trim().toLowerCase();
  const result: string[] = [];

  for (const token of rawFallback.split(',')) {
    const candidate = token.trim();
    if (!candidate) continue;
    const candidateKey = candidate.toLowerCase();
    if (primaryNormalized && candidateKey === primaryNormalized) continue;
    if (seen.has(candidateKey)) continue;
    if (!isSupportedGeminiModel(candidate, { requiresMultimodal })) continue;
    seen.add(candidateKey);
    result.push(candidate);
  }

  return result;
}

function resolveConfiguredTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return Math.round(overrideMs);
  }
  const envRaw = process.env.GEMINI_TIMEOUT_MS?.trim();
  if (envRaw) {
    const parsed = Number(envRaw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(MAX_GEMINI_TIMEOUT_MS, Math.max(MIN_GEMINI_TIMEOUT_MS, Math.round(parsed)));
    }
  }
  return DEFAULT_GEMINI_TIMEOUT_MS;
}

export function getGeminiConfigStatus(): GeminiConfigStatus {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const fallbackModels = parseConfiguredFallbackModels(undefined, model, true);
  return {
    configured: apiKey.length > 0,
    model,
    fallbackModels,
  };
}

let cachedClientEntry: { apiKey: string; client: GoogleGenAI } | null = null;

function createGeminiClient(): { client: GoogleGenAI; model: string; fallbackModels: string[] } {
  const status = getGeminiConfigStatus();
  if (!status.configured) {
    throw new GeminiNotConfiguredError(
      'GEMINI_API_KEY is not configured on the backend server. Set GEMINI_API_KEY in .env to enable live Gemini multimodal analysis.',
    );
  }
  const apiKey = process.env.GEMINI_API_KEY!.trim();
  if (!cachedClientEntry || cachedClientEntry.apiKey !== apiKey) {
    cachedClientEntry = {
      apiKey,
      client: new GoogleGenAI({ apiKey }),
    };
  }
  return {
    client: cachedClientEntry.client,
    model: status.model,
    fallbackModels: status.fallbackModels,
  };
}

export class GeminiNotConfiguredError extends Error {
  readonly statusCode = 503;
  readonly code = 'GEMINI_NOT_CONFIGURED';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiNotConfiguredError';
  }
}

export class GeminiInvalidResponseError extends Error {
  readonly statusCode = 502;
  readonly code = 'GEMINI_INVALID_RESPONSE';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiInvalidResponseError';
  }
}

export class GeminiRateLimitError extends Error {
  readonly statusCode = 429;
  readonly code = 'GEMINI_RATE_LIMITED';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiRateLimitError';
  }
}

export class GeminiTimeoutError extends Error {
  readonly statusCode = 504;
  readonly code = 'GEMINI_TIMEOUT';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiTimeoutError';
  }
}

export class GeminiCancelledError extends Error {
  readonly statusCode = 499;
  readonly code = 'REQUEST_CANCELLED';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiCancelledError';
  }
}

export class GeminiApiError extends Error {
  readonly statusCode: number;
  readonly code = 'GEMINI_API_ERROR';
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'GeminiApiError';
    this.statusCode = statusCode;
  }
}

export function sanitizeGeminiErrorMessage(rawMessage: string): string {
  const redacted = redactSensitiveText(rawMessage, [process.env.GEMINI_API_KEY]);
  return redacted.replace(/(x-goog-api-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED_KEY]');
}

const DISASTER_ANALYSIS_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    scene_summary: {
      type: Type.STRING,
      description: 'Concise 1-2 sentence summary strictly grounded in visible image pixels.',
    },
    disaster_type: { type: Type.STRING },
    observations: {
      type: Type.ARRAY,
      maxItems: '12',
      items: {
        type: Type.OBJECT,
        properties: {
          object_class: { type: Type.STRING },
          description: {
            type: Type.STRING,
            description: 'Concise factual visual description (<=18 words).',
          },
          confidence: { type: Type.NUMBER, minimum: 0, maximum: 1 },
          severity: {
            type: Type.STRING,
            enum: ['low', 'moderate', 'high', 'critical'],
          },
          bounding_box: {
            type: Type.OBJECT,
            properties: {
              x: { type: Type.NUMBER, minimum: 0, maximum: 1000 },
              y: { type: Type.NUMBER, minimum: 0, maximum: 1000 },
              width: { type: Type.NUMBER, minimum: 1, maximum: 1000 },
              height: { type: Type.NUMBER, minimum: 1, maximum: 1000 },
            },
            required: ['x', 'y', 'width', 'height'],
          },
          uncertainty_reasons: {
            type: Type.ARRAY,
            maxItems: '3',
            items: { type: Type.STRING },
          },
          requires_verification: { type: Type.BOOLEAN },
        },
        required: [
          'object_class',
          'description',
          'confidence',
          'severity',
          'bounding_box',
          'uncertainty_reasons',
          'requires_verification',
        ],
      },
    },
    critical_zones: {
      type: Type.ARRAY,
      maxItems: '5',
      items: { type: Type.STRING },
    },
    recommended_investigations: {
      type: Type.ARRAY,
      maxItems: '5',
      items: { type: Type.STRING },
    },
    limitations: {
      type: Type.ARRAY,
      maxItems: '5',
      items: { type: Type.STRING },
    },
  },
  required: [
    'scene_summary',
    'disaster_type',
    'observations',
    'critical_zones',
    'recommended_investigations',
    'limitations',
  ],
};

export interface AnalyzeUploadedImageInput {
  buffer: Buffer;
  mimeType: AllowedImageMimeType;
  fileName: string;
  sizeBytes: number;
  metadata: UploadImageMetadata;
  validationMs?: number;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  bypassCache?: boolean;
  fallbackModels?: string[];
  retryPolicy?: Partial<GeminiRetryPolicy>;
}

export interface BackendAnalysisTimings {
  validationMs: number;
  cacheLookupMs: number;
  geminiApiMs: number;
  jsonParseValidationMs: number;
  totalBackendMs: number;
  cacheHit: boolean;
}

export interface GeminiMultimodalAnalysisOutput {
  analysisId: string;
  sectorCode: string;
  modality: UploadImageMetadata['modality'];
  fileName: string;
  mimeType: AllowedImageMimeType;
  fileSizeBytes: number;
  model: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
  cacheHit: boolean;
  timings: BackendAnalysisTimings;
  analysis: ValidatedGeminiMultimodalPayload;
}

export type MultimodalModelExecutor = (params: {
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: AllowedImageMimeType;
  abortSignal?: AbortSignal;
}) => Promise<string>;

export type TextModelExecutor = (params: {
  model: string;
  prompt: string;
  maxOutputTokens: number;
  temperature: number;
  abortSignal?: AbortSignal;
}) => Promise<string>;

interface CachedAnalysisEntry {
  expiresAt: number;
  output: Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'>;
}

interface FlightCompletion {
  output: Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'>;
  geminiApiMs: number;
  jsonParseValidationMs: number;
}

interface InFlightRecord<T> {
  promise: Promise<T>;
  controller: AbortController;
  waiterCount: number;
  settled: boolean;
}

const serverAnalysisCache = new Map<string, CachedAnalysisEntry>();
const serverImageryAssessmentCache = new Map<string, { expiresAt: number; output: GeminiImageryAssessment }>();
const serverNbvPlanCache = new Map<string, { expiresAt: number; output: GeminiNbvPlanBrief }>();
const modelsUnsupportedThinking = new Set<string>();
const modelsUnsupportedMediaResolution = new Set<string>();
const inFlightServerAnalyses = new Map<string, InFlightRecord<FlightCompletion>>();
const inFlightImageryAssessments = new Map<string, InFlightRecord<GeminiImageryAssessment>>();
const inFlightNbvPlans = new Map<string, InFlightRecord<GeminiNbvPlanBrief>>();

export function clearServerAnalysisCache(): void {
  serverAnalysisCache.clear();
  serverImageryAssessmentCache.clear();
  serverNbvPlanCache.clear();
  modelsUnsupportedThinking.clear();
  modelsUnsupportedMediaResolution.clear();
  for (const flight of inFlightServerAnalyses.values()) {
    flight.controller.abort(new GeminiCancelledError('Server analysis cache cleared.'));
  }
  inFlightServerAnalyses.clear();
  for (const flight of inFlightImageryAssessments.values()) {
    flight.controller.abort(new GeminiCancelledError('Server analysis cache cleared.'));
  }
  inFlightImageryAssessments.clear();
  for (const flight of inFlightNbvPlans.values()) {
    flight.controller.abort(new GeminiCancelledError('Server analysis cache cleared.'));
  }
  inFlightNbvPlans.clear();
}

function getTtlCachedValue<T>(
  cache: Map<string, { expiresAt: number; output: T }>,
  key: string,
): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.output;
}

function setTtlCachedValue<T>(
  cache: Map<string, { expiresAt: number; output: T }>,
  key: string,
  output: T,
): void {
  const now = Date.now();
  for (const [k, v] of cache.entries()) {
    if (v.expiresAt <= now) {
      cache.delete(k);
    }
  }
  if (cache.size >= MAX_SERVER_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, {
    expiresAt: now + SERVER_CACHE_TTL_MS,
    output,
  });
}

export function buildServerAnalysisCacheKey(input: {
  buffer: Buffer | Uint8Array;
  model: string;
  sectorCode: string;
  modality: string;
  operatorNotes?: string;
  fallbackModels?: string[];
}): string {
  const normalizedBuffer = Buffer.isBuffer(input.buffer)
    ? input.buffer
    : Buffer.from(input.buffer);
  const imageHash = crypto.createHash('sha256').update(normalizedBuffer).digest('hex');
  const notes = (input.operatorNotes ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const fallbackSuffix =
    input.fallbackModels && input.fallbackModels.length > 0
      ? `:${input.fallbackModels.join(',')}`
      : '';
  return `${imageHash}:${input.model}:${input.sectorCode.trim().toUpperCase()}:${input.modality}:${notes}${fallbackSuffix}`;
}

export function buildThinkingConfigForModel(model: string): ThinkingConfig | undefined {
  const normalized = model.trim().toLowerCase().replace(/^models\//, '');
  const envOverride = process.env.GEMINI_THINKING_LEVEL?.trim().toUpperCase();

  if (envOverride === 'OFF' || envOverride === 'NONE' || envOverride === '0') {
    if (/^gemini-2\.5/.test(normalized) && !normalized.includes('pro')) {
      return { thinkingBudget: 0 };
    }
    if (/^gemini-3/.test(normalized)) {
      return {
        thinkingLevel: normalized.includes('pro') ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
      };
    }
    return undefined;
  }

  if (envOverride && envOverride in ThinkingLevel && /^gemini-3/.test(normalized)) {
    return { thinkingLevel: ThinkingLevel[envOverride as keyof typeof ThinkingLevel] };
  }

  // Gemini 3.5+ uses thinkingLevel (thinkingBudget triggers an API error).
  if (/^gemini-3/.test(normalized)) {
    return {
      thinkingLevel: normalized.includes('pro') ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
    };
  }

  // Gemini 2.5 Flash/Lite supports disabling thinking for low-latency structured extraction.
  if (/^gemini-2\.5/.test(normalized) && !normalized.includes('pro')) {
    return { thinkingBudget: 0 };
  }

  return undefined;
}

function resolveConfiguredMediaResolution(): MediaResolution | undefined {
  const raw = process.env.GEMINI_MEDIA_RESOLUTION?.trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') {
    return MediaResolution.MEDIA_RESOLUTION_MEDIUM;
  }
  if (raw === 'low') return MediaResolution.MEDIA_RESOLUTION_LOW;
  if (raw === 'medium') return MediaResolution.MEDIA_RESOLUTION_MEDIUM;
  if (raw === 'high') return MediaResolution.MEDIA_RESOLUTION_HIGH;
  if (raw === 'off' || raw === 'unspecified') return undefined;
  return MediaResolution.MEDIA_RESOLUTION_MEDIUM;
}

function isUnsupportedFeatureArgumentError(err: unknown, featurePattern: RegExp): boolean {
  const status = extractHttpStatus(err);
  if (status !== 400) return false;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return featurePattern.test(msg);
}

async function executeDefaultMultimodalCall(params: {
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: AllowedImageMimeType;
  abortSignal?: AbortSignal;
  attemptTimeoutMs?: number;
}): Promise<string> {
  if (!params.imageBase64 || params.imageBase64.length === 0) {
    throw new GeminiApiError(
      'Uploaded image bytes were empty before calling Gemini multimodal API.',
      400,
    );
  }

  const { client } = createGeminiClient();
  const imagePart = createPartFromBase64(params.imageBase64, params.mimeType);
  const modelKey = params.model.trim().toLowerCase();

  let thinkingConfig = modelsUnsupportedThinking.has(modelKey)
    ? undefined
    : buildThinkingConfigForModel(params.model);
  let mediaResolution = modelsUnsupportedMediaResolution.has(modelKey)
    ? undefined
    : resolveConfiguredMediaResolution();

  const runRequest = async () => {
    const config: GenerateContentConfig = {
      responseMimeType: 'application/json',
      responseSchema: DISASTER_ANALYSIS_RESPONSE_SCHEMA,
      temperature: 0.15,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: params.abortSignal,
    };

    if (thinkingConfig) {
      config.thinkingConfig = thinkingConfig;
    }
    if (mediaResolution) {
      config.mediaResolution = mediaResolution;
    }
    if (params.attemptTimeoutMs && params.attemptTimeoutMs > 0) {
      config.httpOptions = { timeout: params.attemptTimeoutMs };
    }

    const response = await client.models.generateContent({
      model: params.model,
      contents: [
        {
          role: 'user',
          parts: [imagePart, { text: params.prompt }],
        },
      ],
      config,
    });

    return response.text?.trim() ?? '';
  };

  try {
    return await runRequest();
  } catch (err) {
    let adjusted = false;
    if (
      thinkingConfig &&
      isUnsupportedFeatureArgumentError(
        err,
        /thinking[_ ]?config|thinking[_ ]?level|thinking[_ ]?budget/i,
      )
    ) {
      modelsUnsupportedThinking.add(modelKey);
      thinkingConfig = undefined;
      adjusted = true;
    }
    if (
      mediaResolution &&
      isUnsupportedFeatureArgumentError(err, /media[_ ]?resolution/i)
    ) {
      modelsUnsupportedMediaResolution.add(modelKey);
      mediaResolution = undefined;
      adjusted = true;
    }
    if (adjusted && !params.abortSignal?.aborted) {
      return await runRequest();
    }
    throw err;
  }
}

async function defaultMultimodalExecutor(params: {
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: AllowedImageMimeType;
  abortSignal?: AbortSignal;
}): Promise<string> {
  return executeDefaultMultimodalCall(params);
}

async function executeDefaultTextCall(params: {
  model: string;
  prompt: string;
  maxOutputTokens: number;
  temperature: number;
  abortSignal?: AbortSignal;
  attemptTimeoutMs?: number;
}): Promise<string> {
  const { client } = createGeminiClient();
  const modelKey = params.model.trim().toLowerCase();
  let thinkingConfig = modelsUnsupportedThinking.has(modelKey)
    ? undefined
    : buildThinkingConfigForModel(params.model);

  const runRequest = async () => {
    const config: GenerateContentConfig = {
      maxOutputTokens: params.maxOutputTokens,
      temperature: params.temperature,
      abortSignal: params.abortSignal,
    };
    if (thinkingConfig) {
      config.thinkingConfig = thinkingConfig;
    }
    if (params.attemptTimeoutMs && params.attemptTimeoutMs > 0) {
      config.httpOptions = { timeout: params.attemptTimeoutMs };
    }

    const response = await client.models.generateContent({
      model: params.model,
      contents: params.prompt,
      config,
    });

    return response.text?.trim() ?? '';
  };

  try {
    return await runRequest();
  } catch (err) {
    if (
      thinkingConfig &&
      isUnsupportedFeatureArgumentError(
        err,
        /thinking[_ ]?config|thinking[_ ]?level|thinking[_ ]?budget/i,
      ) &&
      !params.abortSignal?.aborted
    ) {
      modelsUnsupportedThinking.add(modelKey);
      thinkingConfig = undefined;
      return await runRequest();
    }
    throw err;
  }
}

function stripOuterJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return fenceMatch?.[1] ? fenceMatch[1].trim() : trimmed;
}

export function parseAndValidateGeminiJson(rawText: string): ValidatedGeminiMultimodalPayload {
  if (!rawText || !rawText.trim()) {
    throw new GeminiInvalidResponseError('Gemini API returned an empty multimodal response.');
  }

  const candidateJson = stripOuterJsonCodeFence(rawText);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(candidateJson);
  } catch {
    throw new GeminiInvalidResponseError(
      'Gemini API returned non-JSON output that could not be parsed.',
    );
  }

  const validated = geminiMultimodalResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    throw new GeminiInvalidResponseError(
      `Gemini JSON failed schema validation: ${firstIssue?.path.join('.') || 'root'} - ${firstIssue?.message ?? 'invalid structure'}.`,
    );
  }

  return validated.data;
}

function buildConciseMultimodalPrompt(input: AnalyzeUploadedImageInput): string {
  return [
    'Analyze this aerial disaster image for emergency response. Rely strictly on visible pixels.',
    `Sector: ${input.metadata.sectorCode} | Modality: ${input.metadata.modality}`,
    input.metadata.operatorNotes ? `Cue: ${input.metadata.operatorNotes}` : '',
    'Return up to 10 highest-priority observations across: potentially visible people (never claim confirmed victims; set requires_verification=true), damaged buildings, flooded roads, waterlogged areas, vehicles, inaccessible infrastructure, and occluded/ambiguous targets.',
    'Rules: bounding_box uses 0..1000 normalized ints (width>0, height>0); confidence 0..1; severity in [low, moderate, high, critical]; descriptions <=18 words; <=2 uncertainty_reasons per observation; <=3 items per summary list; state visibility limitations honestly; never invent GPS coordinates.',
  ]
    .filter(Boolean)
    .join('\n');
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof GeminiCancelledError) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'APIUserAbortError') return true;
    if (/aborted|cancelled|canceled/i.test(err.message) && !/timeout/i.test(err.message)) {
      return true;
    }
  }
  return false;
}

function extractHttpStatus(err: unknown): number | undefined {
  if (err instanceof ApiError && typeof err.status === 'number') {
    return err.status;
  }
  if (err && typeof err === 'object') {
    const candidate = err as { status?: unknown; statusCode?: unknown; code?: unknown };
    if (typeof candidate.status === 'number') return candidate.status;
    if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  }
  const msg = err instanceof Error ? err.message : '';
  if (/\b429\b|rate limit|resource_exhausted|quota exceeded|too many requests/i.test(msg)) {
    return 429;
  }
  if (/\b503\b|service unavailable|model is overloaded|overloaded|temporarily unavailable/i.test(msg)) {
    return 503;
  }
  if (/\b404\b|not found|is not supported for generatecontent/i.test(msg)) {
    return 404;
  }
  if (/\b401\b|unauthorized|api key not valid|invalid api key/i.test(msg)) {
    return 401;
  }
  if (/\b403\b|permission_denied|forbidden/i.test(msg)) {
    return 403;
  }
  if (/\b400\b|invalid_argument|bad request/i.test(msg)) {
    return 400;
  }
  return undefined;
}

function extractRetryAfterMs(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'headers' in err) {
    const headers = (err as { headers?: Record<string, string> }).headers;
    const rawHeader = headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (rawHeader) {
      const seconds = Number(rawHeader);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.round(seconds * 1000);
      }
    }
  }
  const msg = err instanceof Error ? err.message : '';
  const match = /retry(?: after| in)\s+(\d+(?:\.\d+)?)\s*s\b/i.exec(msg);
  if (match?.[1]) {
    const seconds = Number(match[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.round(seconds * 1000);
    }
  }
  return undefined;
}

function isTransientRetryableStatus(status: number | undefined): status is 429 | 503 {
  return status === 429 || status === 503;
}

function shouldFallbackOnError(err: unknown, status: number | undefined): boolean {
  if (
    err instanceof GeminiCancelledError ||
    err instanceof GeminiNotConfiguredError ||
    err instanceof GeminiInvalidResponseError
  ) {
    return false;
  }
  if (err instanceof GeminiTimeoutError) {
    return true;
  }
  return status === 429 || status === 503 || status === 404;
}

function mapFailureToPublicError(
  err: unknown,
  model: string,
  attempts: number,
  timeoutMs: number,
): Error {
  if (
    err instanceof GeminiNotConfiguredError ||
    err instanceof GeminiInvalidResponseError ||
    err instanceof GeminiCancelledError ||
    err instanceof GeminiTimeoutError ||
    err instanceof GeminiRateLimitError
  ) {
    return err;
  }

  const rawMsg = err instanceof Error ? err.message : 'Unknown Gemini API error';
  const sanitizedMsg = sanitizeGeminiErrorMessage(rawMsg);
  const status = extractHttpStatus(err);

  if (status === 429) {
    return new GeminiRateLimitError(
      `Gemini API rate limit reached on ${model}${attempts > 1 ? ` after ${attempts} attempts` : ''}: ${sanitizedMsg}. Wait briefly and retry.`,
    );
  }

  if (status === 503) {
    return new GeminiApiError(
      `Gemini service is temporarily unavailable (503) on ${model}${attempts > 1 ? ` after ${attempts} attempts` : ''}: ${sanitizedMsg}. Retry shortly.`,
      503,
    );
  }

  if (status === 401 || status === 403) {
    return new GeminiApiError(
      `Gemini API authentication/permission error (${status}): verify GEMINI_API_KEY permissions and project access. (${sanitizedMsg})`,
      502,
    );
  }

  if (status === 404) {
    return new GeminiApiError(
      `Configured Gemini model "${model}" was not found or is unsupported for this operation. Check GEMINI_MODEL. (${sanitizedMsg})`,
      502,
    );
  }

  if (status === 400) {
    return new GeminiApiError(
      `Gemini rejected the multimodal request payload (400): ${sanitizedMsg}`,
      502,
    );
  }

  if (err instanceof GeminiApiError) {
    return new GeminiApiError(sanitizeGeminiErrorMessage(err.message), err.statusCode);
  }

  if (/timed? ?out/i.test(sanitizedMsg)) {
    return new GeminiTimeoutError(
      `Gemini request exceeded ${Math.round(timeoutMs / 1000)}s timeout.`,
    );
  }

  return new GeminiApiError(`Gemini multimodal request failed: ${sanitizedMsg}`, 502);
}

async function sleepWithAbort(ms: number, signal: AbortSignal, isTimedOut: () => boolean, timeoutMs: number): Promise<void> {
  if (ms <= 0) return;
  if (signal.aborted) {
    if (isTimedOut()) {
      throw new GeminiTimeoutError(
        `Gemini request exceeded ${Math.round(timeoutMs / 1000)}s timeout.`,
      );
    }
    throw new GeminiCancelledError('Analysis request was cancelled during retry backoff.');
  }

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      if (isTimedOut()) {
        reject(
          new GeminiTimeoutError(
            `Gemini request exceeded ${Math.round(timeoutMs / 1000)}s timeout.`,
          ),
        );
      } else {
        reject(new GeminiCancelledError('Analysis request was cancelled during retry backoff.'));
      }
    };

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function computeRetryDelayMs(
  retryIndex: number,
  policy: GeminiRetryPolicy,
  err: unknown,
): number {
  const exp = policy.baseDelayMs * Math.pow(2, retryIndex);
  const jitter = Math.round(Math.random() * Math.min(150, policy.baseDelayMs * 0.5));
  const backoff = Math.min(policy.maxDelayMs, exp + jitter);
  const retryAfter = extractRetryAfterMs(err);
  if (retryAfter !== undefined) {
    return Math.min(policy.maxDelayMs, Math.max(backoff, retryAfter));
  }
  return backoff;
}

async function runWithTimeoutAndAbort<T>(
  fn: (signal: AbortSignal, remainingMs: () => number) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  if (externalSignal?.aborted) {
    throw new GeminiCancelledError('Analysis request was cancelled before execution.');
  }

  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_GEMINI_TIMEOUT_MS;
  const deadline = performance.now() + effectiveTimeoutMs;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Gemini request timeout'));
  }, effectiveTimeoutMs);

  const getRemainingMs = () => Math.max(0, deadline - performance.now());

  const abortPromise = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        if (timedOut) {
          reject(
            new GeminiTimeoutError(
              `Gemini multimodal request exceeded ${Math.round(effectiveTimeoutMs / 1000)}s timeout.`,
            ),
          );
        } else {
          reject(new GeminiCancelledError('Analysis request was cancelled by caller.'));
        }
      },
      { once: true },
    );
  });

  const executionPromise = fn(controller.signal, getRemainingMs);
  // Prevent unhandled rejection warnings if abortPromise wins the race
  executionPromise.catch(() => {});

  try {
    return await Promise.race([executionPromise, abortPromise]);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function executeWithRetryAndFallback<T>(params: {
  primaryModel: string;
  fallbackModels: string[];
  timeoutMs: number;
  abortSignal?: AbortSignal;
  retryPolicy?: Partial<GeminiRetryPolicy>;
  invokeModel: (ctx: {
    model: string;
    attemptSignal: AbortSignal;
    attemptTimeoutMs: number;
  }) => Promise<T>;
}): Promise<{ result: T; modelUsed: string; attempts: number; fallbackUsed: boolean }> {
  const policy: GeminiRetryPolicy = {
    maxTransientRetries:
      params.retryPolicy?.maxTransientRetries ?? DEFAULT_RETRY_POLICY.maxTransientRetries,
    baseDelayMs: params.retryPolicy?.baseDelayMs ?? DEFAULT_RETRY_POLICY.baseDelayMs,
    maxDelayMs: params.retryPolicy?.maxDelayMs ?? DEFAULT_RETRY_POLICY.maxDelayMs,
  };

  const modelsToTry = [params.primaryModel, ...params.fallbackModels];
  const effectiveTimeoutMs =
    Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
      ? params.timeoutMs
      : DEFAULT_GEMINI_TIMEOUT_MS;

  return runWithTimeoutAndAbort(
    async (overallSignal, getRemainingMs) => {
      let totalAttempts = 0;
      let lastError: unknown;
      let lastModel = params.primaryModel;

      for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex += 1) {
        const model = modelsToTry[modelIndex]!;
        const hasMoreFallbacks = modelIndex < modelsToTry.length - 1;
        lastModel = model;

        for (let retryIdx = 0; retryIdx <= policy.maxTransientRetries; retryIdx += 1) {
          if (overallSignal.aborted) {
            throw new GeminiCancelledError('Analysis request was cancelled.');
          }

          const remainingMs = getRemainingMs();
          if (remainingMs < Math.min(250, effectiveTimeoutMs * 0.25)) {
            throw (
              lastError ??
              new GeminiTimeoutError(
                `Gemini multimodal request exceeded ${Math.round(effectiveTimeoutMs / 1000)}s timeout.`,
              )
            );
          }

          const hasRetriesOrFallbacksLeft =
            retryIdx < policy.maxTransientRetries || hasMoreFallbacks;
          const attemptTimeoutMs = hasRetriesOrFallbacksLeft
            ? Math.min(remainingMs, DEFAULT_ATTEMPT_TIMEOUT_MS)
            : remainingMs;

          const attemptController = new AbortController();
          let attemptTimedOut = false;
          const onOverallAbort = () => attemptController.abort(overallSignal.reason);
          overallSignal.addEventListener('abort', onOverallAbort, { once: true });

          const attemptTimer = setTimeout(() => {
            attemptTimedOut = true;
            attemptController.abort(new Error('Gemini attempt timeout'));
          }, attemptTimeoutMs);

          totalAttempts += 1;

          try {
            const attemptPromise = params.invokeModel({
              model,
              attemptSignal: attemptController.signal,
              attemptTimeoutMs,
            });
            attemptPromise.catch(() => {});

            const attemptAbortPromise = new Promise<never>((_resolve, reject) => {
              attemptController.signal.addEventListener(
                'abort',
                () => {
                  if (overallSignal.aborted) {
                    reject(new GeminiCancelledError('Analysis request was cancelled.'));
                  } else if (attemptTimedOut) {
                    reject(
                      new GeminiTimeoutError(
                        `Gemini attempt on ${model} timed out after ${Math.round(attemptTimeoutMs / 1000)}s.`,
                      ),
                    );
                  } else {
                    reject(new GeminiCancelledError('Gemini attempt was cancelled.'));
                  }
                },
                { once: true },
              );
            });

            const result = await Promise.race([attemptPromise, attemptAbortPromise]);
            return {
              result,
              modelUsed: model,
              attempts: totalAttempts,
              fallbackUsed: modelIndex > 0,
            };
          } catch (err) {
            if (overallSignal.aborted || err instanceof GeminiCancelledError) {
              throw err instanceof GeminiCancelledError
                ? err
                : new GeminiCancelledError('Analysis request was cancelled.');
            }
            if (attemptTimedOut && !(err instanceof GeminiTimeoutError)) {
              err = new GeminiTimeoutError(
                `Gemini attempt on ${model} timed out after ${Math.round(attemptTimeoutMs / 1000)}s.`,
              );
            }
            lastError = err;

            if (isAbortLikeError(err) && !attemptTimedOut) {
              throw new GeminiCancelledError('Analysis request was cancelled.');
            }
            if (
              err instanceof GeminiNotConfiguredError ||
              err instanceof GeminiInvalidResponseError
            ) {
              throw err;
            }

            const status = extractHttpStatus(err);

            if (isTransientRetryableStatus(status) && retryIdx < policy.maxTransientRetries) {
              const delayMs = computeRetryDelayMs(retryIdx, policy, err);
              const budgetAfterSleep = getRemainingMs() - delayMs;
              if (budgetAfterSleep >= Math.min(MIN_ATTEMPT_BUDGET_MS, effectiveTimeoutMs * 0.25)) {
                await sleepWithAbort(
                  delayMs,
                  overallSignal,
                  () => getRemainingMs() <= 0,
                  effectiveTimeoutMs,
                );
                continue;
              }
            }

            const remainingAfterAttempt = getRemainingMs();
            if (
              hasMoreFallbacks &&
              shouldFallbackOnError(err, status) &&
              remainingAfterAttempt >= Math.min(MIN_FALLBACK_BUDGET_MS, effectiveTimeoutMs * 0.35)
            ) {
              break; // Move to next configured & supported fallback model
            }

            throw mapFailureToPublicError(err, model, totalAttempts, effectiveTimeoutMs);
          } finally {
            clearTimeout(attemptTimer);
            overallSignal.removeEventListener('abort', onOverallAbort);
          }
        }
      }

      throw mapFailureToPublicError(lastError, lastModel, totalAttempts, effectiveTimeoutMs);
    },
    effectiveTimeoutMs,
    params.abortSignal,
  );
}

async function joinInFlightRecord<T>(
  map: Map<string, InFlightRecord<T>>,
  key: string,
  record: InFlightRecord<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  if (externalSignal?.aborted) {
    throw new GeminiCancelledError('Analysis request was cancelled before execution.');
  }

  record.waiterCount += 1;
  let released = false;
  const releaseWaiter = (cancelledByThisCaller: boolean) => {
    if (released) return;
    released = true;
    record.waiterCount = Math.max(0, record.waiterCount - 1);
    if (cancelledByThisCaller && record.waiterCount === 0 && !record.settled) {
      record.controller.abort(new GeminiCancelledError('All callers cancelled request.'));
      if (map.get(key) === record) {
        map.delete(key);
      }
    }
  };

  try {
    return await runWithTimeoutAndAbort(
      () => record.promise,
      timeoutMs,
      externalSignal,
    );
  } catch (err) {
    const cancelledByThisCaller = err instanceof GeminiCancelledError || Boolean(externalSignal?.aborted);
    releaseWaiter(cancelledByThisCaller);
    throw err;
  } finally {
    releaseWaiter(false);
  }
}

function pruneExpiredCacheEntries(): void {
  const now = Date.now();
  for (const [key, entry] of serverAnalysisCache.entries()) {
    if (entry.expiresAt <= now) {
      serverAnalysisCache.delete(key);
    }
  }
}

export async function analyzeUploadedImageWithGemini(
  input: AnalyzeUploadedImageInput,
  executor: MultimodalModelExecutor = defaultMultimodalExecutor,
): Promise<GeminiMultimodalAnalysisOutput> {
  const totalStart = performance.now();
  const validationMs = Math.round((input.validationMs ?? 0) * 100) / 100;
  const status = getGeminiConfigStatus();

  if (!status.configured && executor === defaultMultimodalExecutor) {
    throw new GeminiNotConfiguredError(
      'GEMINI_API_KEY is not configured on the backend server. Set GEMINI_API_KEY in .env to enable live Gemini multimodal analysis.',
    );
  }

  const normalizedBuffer = Buffer.isBuffer(input.buffer)
    ? input.buffer
    : Buffer.from(input.buffer);

  if (normalizedBuffer.length === 0) {
    throw new GeminiApiError(
      'Uploaded image buffer is empty (0 bytes); cannot perform Gemini multimodal analysis.',
      400,
    );
  }

  const configuredFallbacks =
    input.fallbackModels !== undefined
      ? parseConfiguredFallbackModels(input.fallbackModels.join(','), status.model, true)
      : status.fallbackModels;

  const timeoutMs = resolveConfiguredTimeoutMs(input.timeoutMs);

  const cacheStart = performance.now();
  const cacheKey = buildServerAnalysisCacheKey({
    buffer: normalizedBuffer,
    model: status.model,
    sectorCode: input.metadata.sectorCode,
    modality: input.metadata.modality,
    operatorNotes: input.metadata.operatorNotes,
    fallbackModels: configuredFallbacks,
  });

  if (!input.bypassCache) {
    const cached = serverAnalysisCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      serverAnalysisCache.delete(cacheKey);
      serverAnalysisCache.set(cacheKey, cached);
      const cacheLookupMs = Math.round((performance.now() - cacheStart) * 100) / 100;
      const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;

      return {
        ...cached.output,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: input.sizeBytes,
        cacheHit: true,
        timings: {
          validationMs,
          cacheLookupMs,
          geminiApiMs: 0,
          jsonParseValidationMs: 0,
          totalBackendMs,
          cacheHit: true,
        },
      };
    }
    if (cached) {
      serverAnalysisCache.delete(cacheKey);
    }
  }
  const cacheLookupMs = Math.round((performance.now() - cacheStart) * 100) / 100;

  if (input.abortSignal?.aborted) {
    throw new GeminiCancelledError('Analysis request was cancelled before execution.');
  }

  // Deduplicate identical concurrent in-flight requests safely across independent callers
  const existingRecord = !input.bypassCache ? inFlightServerAnalyses.get(cacheKey) : undefined;
  if (existingRecord) {
    const shared = await joinInFlightRecord(
      inFlightServerAnalyses,
      cacheKey,
      existingRecord,
      timeoutMs,
      input.abortSignal,
    );
    const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;
    return {
      analysisId: shared.output.analysisId,
      sectorCode: shared.output.sectorCode,
      modality: shared.output.modality,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSizeBytes: input.sizeBytes,
      model: shared.output.model,
      generatedAtIso: shared.output.generatedAtIso,
      provenance: shared.output.provenance,
      analysis: shared.output.analysis,
      cacheHit: true,
      timings: {
        validationMs,
        cacheLookupMs,
        geminiApiMs: shared.geminiApiMs,
        jsonParseValidationMs: shared.jsonParseValidationMs,
        totalBackendMs,
        cacheHit: true,
      },
    };
  }

  const prompt = buildConciseMultimodalPrompt(input);
  const flightController = new AbortController();

  const flightPromise = (async (): Promise<FlightCompletion> => {
    const imageBase64 = normalizedBuffer.toString('base64');
    const geminiStart = performance.now();

    const executed = await executeWithRetryAndFallback({
      primaryModel: status.model,
      fallbackModels: configuredFallbacks,
      timeoutMs,
      abortSignal: flightController.signal,
      retryPolicy: input.retryPolicy,
      invokeModel: ({ model, attemptSignal, attemptTimeoutMs }) => {
        if (executor === defaultMultimodalExecutor) {
          return executeDefaultMultimodalCall({
            model,
            prompt,
            imageBase64,
            mimeType: input.mimeType,
            abortSignal: attemptSignal,
            attemptTimeoutMs,
          });
        }
        return executor({
          model,
          prompt,
          imageBase64,
          mimeType: input.mimeType,
          abortSignal: attemptSignal,
        });
      },
    });

    const geminiApiMs = Math.round((performance.now() - geminiStart) * 100) / 100;

    const parseStart = performance.now();
    const analysis = parseAndValidateGeminiJson(executed.result);
    const jsonParseValidationMs = Math.round((performance.now() - parseStart) * 100) / 100;

    const baseOutput: Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'> = {
      analysisId: `GEM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      sectorCode: input.metadata.sectorCode,
      modality: input.metadata.modality,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSizeBytes: input.sizeBytes,
      model: executed.modelUsed,
      generatedAtIso: new Date().toISOString(),
      provenance: 'gemini_live',
      analysis,
    };

    if (!input.bypassCache) {
      pruneExpiredCacheEntries();
      if (serverAnalysisCache.size >= MAX_SERVER_CACHE_ENTRIES) {
        const oldestKey = serverAnalysisCache.keys().next().value;
        if (oldestKey) serverAnalysisCache.delete(oldestKey);
      }
      serverAnalysisCache.set(cacheKey, {
        expiresAt: Date.now() + SERVER_CACHE_TTL_MS,
        output: baseOutput,
      });
    }

    return {
      output: baseOutput,
      geminiApiMs,
      jsonParseValidationMs,
    };
  })();

  const record: InFlightRecord<FlightCompletion> = {
    promise: flightPromise,
    controller: flightController,
    waiterCount: 0,
    settled: false,
  };

  flightPromise
    .finally(() => {
      record.settled = true;
      if (inFlightServerAnalyses.get(cacheKey) === record) {
        inFlightServerAnalyses.delete(cacheKey);
      }
    })
    .catch(() => {});

  if (!input.bypassCache) {
    inFlightServerAnalyses.set(cacheKey, record);
  }

  const completed = await joinInFlightRecord(
    inFlightServerAnalyses,
    cacheKey,
    record,
    timeoutMs,
    input.abortSignal,
  );
  const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;

  return {
    analysisId: completed.output.analysisId,
    sectorCode: completed.output.sectorCode,
    modality: completed.output.modality,
    fileName: input.fileName,
    mimeType: input.mimeType,
    fileSizeBytes: input.sizeBytes,
    model: completed.output.model,
    generatedAtIso: completed.output.generatedAtIso,
    provenance: completed.output.provenance,
    analysis: completed.output.analysis,
    cacheHit: false,
    timings: {
      validationMs,
      cacheLookupMs,
      geminiApiMs: completed.geminiApiMs,
      jsonParseValidationMs: completed.jsonParseValidationMs,
      totalBackendMs,
      cacheHit: false,
    },
  };
}

export interface GeminiImageryAssessment {
  observationId: string;
  sectorCode: string;
  model: string;
  assessmentText: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
}

export interface GeminiTextExecutionOptions {
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  fallbackModels?: string[];
  retryPolicy?: Partial<GeminiRetryPolicy>;
  textExecutor?: TextModelExecutor;
}

export async function analyzeImageryWithGemini(
  payload: AnalyzeImageryBody,
  options: GeminiTextExecutionOptions = {},
): Promise<GeminiImageryAssessment> {
  const status = getGeminiConfigStatus();
  if (!status.configured && !options.textExecutor) {
    throw new GeminiNotConfiguredError(
      'GEMINI_API_KEY is not configured on the backend server. Set GEMINI_API_KEY in .env to enable live Gemini multimodal analysis.',
    );
  }

  const configuredFallbacks =
    options.fallbackModels !== undefined
      ? parseConfiguredFallbackModels(options.fallbackModels.join(','), status.model, false)
      : parseConfiguredFallbackModels(undefined, status.model, false);
  const timeoutMs = resolveConfiguredTimeoutMs(options.timeoutMs);

  const dedupeKey = [
    'imagery',
    status.model,
    payload.observationId.trim(),
    payload.sectorCode.trim().toUpperCase(),
    payload.modality,
    payload.uncertaintyFocus.trim().toLowerCase(),
    (payload.operatorNotes ?? '').trim().toLowerCase(),
  ].join(':');

  const cachedAssessment = getTtlCachedValue(serverImageryAssessmentCache, dedupeKey);
  if (cachedAssessment) {
    return cachedAssessment;
  }

  const existing = inFlightImageryAssessments.get(dedupeKey);
  if (existing) {
    return joinInFlightRecord(
      inFlightImageryAssessments,
      dedupeKey,
      existing,
      timeoutMs,
      options.abortSignal,
    );
  }

  const prompt = [
    'You are LIFELINE Aerial Reconnaissance Analyst.',
    `Observation ID: ${payload.observationId} | Sector: ${payload.sectorCode} | Modality: ${payload.modality}`,
    `Uncertainty Focus: ${payload.uncertaintyFocus}`,
    payload.operatorNotes ? `Notes: ${payload.operatorNotes}` : '',
    'Provide 3 concise bullets: (1) observable limits, (2) uncertainty cause, (3) recommended follow-up angle/sensor.',
  ]
    .filter(Boolean)
    .join('\n');

  const flightController = new AbortController();
  const flightPromise = (async (): Promise<GeminiImageryAssessment> => {
    const executed = await executeWithRetryAndFallback({
      primaryModel: status.model,
      fallbackModels: configuredFallbacks,
      timeoutMs,
      abortSignal: flightController.signal,
      retryPolicy: options.retryPolicy,
      invokeModel: ({ model, attemptSignal, attemptTimeoutMs }) => {
        if (options.textExecutor) {
          return options.textExecutor({
            model,
            prompt,
            maxOutputTokens: 512,
            temperature: 0.2,
            abortSignal: attemptSignal,
          });
        }
        return executeDefaultTextCall({
          model,
          prompt,
          maxOutputTokens: 512,
          temperature: 0.2,
          abortSignal: attemptSignal,
          attemptTimeoutMs,
        });
      },
    });

    const text = executed.result.trim();
    if (!text) {
      throw new GeminiInvalidResponseError('Gemini API returned an empty assessment payload.');
    }

    const assessment: GeminiImageryAssessment = {
      observationId: payload.observationId,
      sectorCode: payload.sectorCode,
      model: executed.modelUsed,
      assessmentText: text,
      generatedAtIso: new Date().toISOString(),
      provenance: 'gemini_live',
    };
    setTtlCachedValue(serverImageryAssessmentCache, dedupeKey, assessment);
    return assessment;
  })();

  const record: InFlightRecord<GeminiImageryAssessment> = {
    promise: flightPromise,
    controller: flightController,
    waiterCount: 0,
    settled: false,
  };

  flightPromise
    .finally(() => {
      record.settled = true;
      if (inFlightImageryAssessments.get(dedupeKey) === record) {
        inFlightImageryAssessments.delete(dedupeKey);
      }
    })
    .catch(() => {});

  inFlightImageryAssessments.set(dedupeKey, record);

  return joinInFlightRecord(
    inFlightImageryAssessments,
    dedupeKey,
    record,
    timeoutMs,
    options.abortSignal,
  );
}

export interface GeminiNbvPlanBrief {
  sectorCode: string;
  model: string;
  recommendationText: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
}

export async function generateNbvPlanWithGemini(
  payload: PlanNbvBody,
  options: GeminiTextExecutionOptions = {},
): Promise<GeminiNbvPlanBrief> {
  const status = getGeminiConfigStatus();
  if (!status.configured && !options.textExecutor) {
    throw new GeminiNotConfiguredError(
      'GEMINI_API_KEY is not configured on the backend server. Set GEMINI_API_KEY in .env to enable live Gemini multimodal analysis.',
    );
  }

  const configuredFallbacks =
    options.fallbackModels !== undefined
      ? parseConfiguredFallbackModels(options.fallbackModels.join(','), status.model, false)
      : parseConfiguredFallbackModels(undefined, status.model, false);
  const timeoutMs = resolveConfiguredTimeoutMs(options.timeoutMs);

  const dedupeKey = [
    'nbv',
    status.model,
    payload.sectorCode.trim().toUpperCase(),
    payload.currentUncertainty.toFixed(4),
    payload.dominantDriver.trim().toLowerCase(),
    String(payload.affectedPeopleAtStake),
    [...payload.availableModalities].sort().join(','),
  ].join(':');

  const cachedPlan = getTtlCachedValue(serverNbvPlanCache, dedupeKey);
  if (cachedPlan) {
    return cachedPlan;
  }

  const existing = inFlightNbvPlans.get(dedupeKey);
  if (existing) {
    return joinInFlightRecord(
      inFlightNbvPlans,
      dedupeKey,
      existing,
      timeoutMs,
      options.abortSignal,
    );
  }

  const prompt = [
    'You are LIFELINE Next-Best-View Mission Planner.',
    `Sector: ${payload.sectorCode} | Uncertainty: ${(payload.currentUncertainty * 100).toFixed(0)}% | Driver: ${payload.dominantDriver} | Affected: ${payload.affectedPeopleAtStake}`,
    `Available Modalities: ${payload.availableModalities.join(', ')}`,
    'Recommend the single highest-value next aerial capture (sensor, angle, altitude, ambiguity resolved) in 3 concise sentences.',
  ].join('\n');

  const flightController = new AbortController();
  const flightPromise = (async (): Promise<GeminiNbvPlanBrief> => {
    const executed = await executeWithRetryAndFallback({
      primaryModel: status.model,
      fallbackModels: configuredFallbacks,
      timeoutMs,
      abortSignal: flightController.signal,
      retryPolicy: options.retryPolicy,
      invokeModel: ({ model, attemptSignal, attemptTimeoutMs }) => {
        if (options.textExecutor) {
          return options.textExecutor({
            model,
            prompt,
            maxOutputTokens: 384,
            temperature: 0.2,
            abortSignal: attemptSignal,
          });
        }
        return executeDefaultTextCall({
          model,
          prompt,
          maxOutputTokens: 384,
          temperature: 0.2,
          abortSignal: attemptSignal,
          attemptTimeoutMs,
        });
      },
    });

    const text = executed.result.trim();
    if (!text) {
      throw new GeminiInvalidResponseError(
        'Gemini API returned an empty Next-Best-View recommendation.',
      );
    }

    const plan: GeminiNbvPlanBrief = {
      sectorCode: payload.sectorCode,
      model: executed.modelUsed,
      recommendationText: text,
      generatedAtIso: new Date().toISOString(),
      provenance: 'gemini_live',
    };
    setTtlCachedValue(serverNbvPlanCache, dedupeKey, plan);
    return plan;
  })();

  const record: InFlightRecord<GeminiNbvPlanBrief> = {
    promise: flightPromise,
    controller: flightController,
    waiterCount: 0,
    settled: false,
  };

  flightPromise
    .finally(() => {
      record.settled = true;
      if (inFlightNbvPlans.get(dedupeKey) === record) {
        inFlightNbvPlans.delete(dedupeKey);
      }
    })
    .catch(() => {});

  inFlightNbvPlans.set(dedupeKey, record);

  return joinInFlightRecord(
    inFlightNbvPlans,
    dedupeKey,
    record,
    timeoutMs,
    options.abortSignal,
  );
}
