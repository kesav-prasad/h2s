import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI, Type, createPartFromBase64, type Schema } from '@google/genai';
import {
  geminiMultimodalResponseSchema,
  type AllowedImageMimeType,
  type AnalyzeImageryBody,
  type PlanNbvBody,
  type UploadImageMetadata,
  type ValidatedGeminiMultimodalPayload,
} from '../validators/requestValidators.js';

export interface GeminiConfigStatus {
  configured: boolean;
  model: string;
}

export function getGeminiConfigStatus(): GeminiConfigStatus {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash';
  return {
    configured: apiKey.length > 0,
    model: GEMINI_MODEL,
  };
}

function createGeminiClient(): { client: GoogleGenAI; model: string } {
  const status = getGeminiConfigStatus();
  if (!status.configured) {
    throw new GeminiNotConfiguredError(
      'GEMINI_API_KEY is not configured on the backend server. Set GEMINI_API_KEY in .env to enable live Gemini multimodal analysis.',
    );
  }
  const apiKey = process.env.GEMINI_API_KEY!.trim();
  return {
    client: new GoogleGenAI({ apiKey }),
    model: status.model,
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
  readonly statusCode = 502;
  readonly code = 'GEMINI_API_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiApiError';
  }
}

const DISASTER_ANALYSIS_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    scene_summary: { type: Type.STRING },
    disaster_type: { type: Type.STRING },
    observations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          object_class: { type: Type.STRING },
          description: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
          severity: {
            type: Type.STRING,
            enum: ['low', 'moderate', 'high', 'critical'],
          },
          bounding_box: {
            type: Type.OBJECT,
            properties: {
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              width: { type: Type.NUMBER },
              height: { type: Type.NUMBER },
            },
            required: ['x', 'y', 'width', 'height'],
          },
          uncertainty_reasons: {
            type: Type.ARRAY,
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
      items: { type: Type.STRING },
    },
    recommended_investigations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    limitations: {
      type: Type.ARRAY,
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

const DEFAULT_GEMINI_TIMEOUT_MS = 40_000;
const MAX_OUTPUT_TOKENS = 2048;
const MAX_SERVER_CACHE_ENTRIES = 50;
const SERVER_CACHE_TTL_MS = 30 * 60 * 1000;

interface CachedAnalysisEntry {
  expiresAt: number;
  output: Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'>;
}

const serverAnalysisCache = new Map<string, CachedAnalysisEntry>();
const inFlightServerAnalyses = new Map<
  string,
  Promise<Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'> & { geminiApiMs: number; jsonParseValidationMs: number }>
>();

export function clearServerAnalysisCache(): void {
  serverAnalysisCache.clear();
  inFlightServerAnalyses.clear();
}

export function buildServerAnalysisCacheKey(input: {
  buffer: Buffer;
  model: string;
  sectorCode: string;
  modality: string;
  operatorNotes?: string;
}): string {
  const imageHash = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const notes = (input.operatorNotes ?? '').trim().toLowerCase();
  return `${imageHash}:${input.model}:${input.sectorCode.trim().toUpperCase()}:${input.modality}:${notes}`;
}

async function defaultMultimodalExecutor(params: {
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: AllowedImageMimeType;
  abortSignal?: AbortSignal;
}): Promise<string> {
  const { client } = createGeminiClient();
  const imagePart = createPartFromBase64(params.imageBase64, params.mimeType);

  const response = await client.models.generateContent({
    model: params.model,
    contents: [
      {
        role: 'user',
        parts: [imagePart, { text: params.prompt }],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: DISASTER_ANALYSIS_RESPONSE_SCHEMA,
      temperature: 0.15,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: params.abortSignal,
    },
  });

  return response.text?.trim() ?? '';
}

export function parseAndValidateGeminiJson(rawText: string): ValidatedGeminiMultimodalPayload {
  if (!rawText || !rawText.trim()) {
    throw new GeminiInvalidResponseError('Gemini API returned an empty multimodal response.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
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
    'Analyze this aerial disaster image for emergency response. Rely only on visible pixels.',
    `Sector: ${input.metadata.sectorCode} | Modality: ${input.metadata.modality}`,
    input.metadata.operatorNotes ? `Cue: ${input.metadata.operatorNotes}` : '',
    'Detect only relevant observations across: potentially visible people (never claim confirmed victims; set requires_verification=true), damaged buildings, flooded roads, waterlogged areas, vehicles, inaccessible infrastructure, and occluded/ambiguous targets.',
    'Rules: bounding_box uses 0..1000 normalized ints (width>0, height>0); confidence 0..1; severity in [low, moderate, high, critical]; keep descriptions concise (<=20 words); list uncertainty_reasons & visibility limitations honestly; never invent GPS coordinates.',
  ]
    .filter(Boolean)
    .join('\n');
}

async function runWithTimeoutAndAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  if (externalSignal?.aborted) {
    throw new GeminiCancelledError('Analysis request was cancelled before execution.');
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Gemini request timeout'));
  }, timeoutMs);

  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => {
            if (timedOut) {
              reject(
                new GeminiTimeoutError(
                  `Gemini multimodal request exceeded ${Math.round(timeoutMs / 1000)}s timeout.`,
                ),
              );
            } else {
              reject(new GeminiCancelledError('Analysis request was cancelled by caller.'));
            }
          },
          { once: true },
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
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

  const cacheStart = performance.now();
  const cacheKey = buildServerAnalysisCacheKey({
    buffer: input.buffer,
    model: status.model,
    sectorCode: input.metadata.sectorCode,
    modality: input.metadata.modality,
    operatorNotes: input.metadata.operatorNotes,
  });

  if (!input.bypassCache) {
    const cached = serverAnalysisCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      // Refresh LRU position
      serverAnalysisCache.delete(cacheKey);
      serverAnalysisCache.set(cacheKey, cached);
      const cacheLookupMs = Math.round((performance.now() - cacheStart) * 100) / 100;
      const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;

      return {
        ...cached.output,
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

  // Deduplicate identical concurrent in-flight requests when using default/shared execution
  const existingFlight = !input.bypassCache ? inFlightServerAnalyses.get(cacheKey) : undefined;
  if (existingFlight) {
    const sharedResult = await runWithTimeoutAndAbort(
      () => existingFlight,
      input.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS,
      input.abortSignal,
    );
    const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;
    return {
      analysisId: sharedResult.analysisId,
      sectorCode: sharedResult.sectorCode,
      modality: sharedResult.modality,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSizeBytes: input.sizeBytes,
      model: sharedResult.model,
      generatedAtIso: sharedResult.generatedAtIso,
      provenance: sharedResult.provenance,
      analysis: sharedResult.analysis,
      cacheHit: true,
      timings: {
        validationMs,
        cacheLookupMs,
        geminiApiMs: sharedResult.geminiApiMs,
        jsonParseValidationMs: sharedResult.jsonParseValidationMs,
        totalBackendMs,
        cacheHit: true,
      },
    };
  }

  const prompt = buildConciseMultimodalPrompt(input);
  const timeoutMs = input.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  const flightPromise = (async () => {
    const geminiStart = performance.now();
    let rawResponseText: string;
    try {
      rawResponseText = await runWithTimeoutAndAbort(
        (signal) =>
          executor({
            model: status.model,
            prompt,
            imageBase64: input.buffer.toString('base64'),
            mimeType: input.mimeType,
            abortSignal: signal,
          }),
        timeoutMs,
        input.abortSignal,
      );
    } catch (err) {
      if (
        err instanceof GeminiNotConfiguredError ||
        err instanceof GeminiInvalidResponseError ||
        err instanceof GeminiTimeoutError ||
        err instanceof GeminiCancelledError ||
        err instanceof GeminiRateLimitError
      ) {
        throw err;
      }
      const rawMsg = err instanceof Error ? err.message : 'Unknown Gemini API error';
      const sanitizedMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
      if (/429|rate limit|resource_exhausted|quota/i.test(sanitizedMsg)) {
        throw new GeminiRateLimitError(
          `Gemini API rate limit reached: ${sanitizedMsg}. Wait briefly and retry.`,
        );
      }
      throw new GeminiApiError(`Gemini multimodal request failed: ${sanitizedMsg}`);
    }
    const geminiApiMs = Math.round((performance.now() - geminiStart) * 100) / 100;

    const parseStart = performance.now();
    const analysis = parseAndValidateGeminiJson(rawResponseText);
    const jsonParseValidationMs = Math.round((performance.now() - parseStart) * 100) / 100;

    const baseOutput: Omit<GeminiMultimodalAnalysisOutput, 'timings' | 'cacheHit'> = {
      analysisId: `GEM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      sectorCode: input.metadata.sectorCode,
      modality: input.metadata.modality,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSizeBytes: input.sizeBytes,
      model: status.model,
      generatedAtIso: new Date().toISOString(),
      provenance: 'gemini_live',
      analysis,
    };

    if (!input.bypassCache) {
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
      ...baseOutput,
      geminiApiMs,
      jsonParseValidationMs,
    };
  })();

  if (!input.bypassCache) {
    inFlightServerAnalyses.set(cacheKey, flightPromise);
  }

  try {
    const completed = await flightPromise;
    const totalBackendMs = Math.round((performance.now() - totalStart) * 100) / 100;

    return {
      analysisId: completed.analysisId,
      sectorCode: completed.sectorCode,
      modality: completed.modality,
      fileName: completed.fileName,
      mimeType: completed.mimeType,
      fileSizeBytes: completed.fileSizeBytes,
      model: completed.model,
      generatedAtIso: completed.generatedAtIso,
      provenance: completed.provenance,
      analysis: completed.analysis,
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
  } finally {
    inFlightServerAnalyses.delete(cacheKey);
  }
}

export interface GeminiImageryAssessment {
  observationId: string;
  sectorCode: string;
  model: string;
  assessmentText: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
}

export async function analyzeImageryWithGemini(
  payload: AnalyzeImageryBody,
): Promise<GeminiImageryAssessment> {
  const { client, model } = createGeminiClient();

  const prompt = [
    'You are LIFELINE Aerial Reconnaissance Analyst.',
    `Observation ID: ${payload.observationId} | Sector: ${payload.sectorCode} | Modality: ${payload.modality}`,
    `Uncertainty Focus: ${payload.uncertaintyFocus}`,
    payload.operatorNotes ? `Notes: ${payload.operatorNotes}` : '',
    'Provide 3 concise bullets: (1) observable limits, (2) uncertainty cause, (3) recommended follow-up angle/sensor.',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await client.models.generateContent({
    model,
    contents: prompt,
    config: {
      maxOutputTokens: 512,
      temperature: 0.2,
    },
  });

  const text = response.text?.trim() ?? '';
  if (!text) {
    throw new GeminiInvalidResponseError('Gemini API returned an empty assessment payload.');
  }

  return {
    observationId: payload.observationId,
    sectorCode: payload.sectorCode,
    model,
    assessmentText: text,
    generatedAtIso: new Date().toISOString(),
    provenance: 'gemini_live',
  };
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
): Promise<GeminiNbvPlanBrief> {
  const { client, model } = createGeminiClient();

  const prompt = [
    'You are LIFELINE Next-Best-View Mission Planner.',
    `Sector: ${payload.sectorCode} | Uncertainty: ${(payload.currentUncertainty * 100).toFixed(0)}% | Driver: ${payload.dominantDriver} | Affected: ${payload.affectedPeopleAtStake}`,
    `Available Modalities: ${payload.availableModalities.join(', ')}`,
    'Recommend the single highest-value next aerial capture (sensor, angle, altitude, ambiguity resolved) in 3 concise sentences.',
  ].join('\n');

  const response = await client.models.generateContent({
    model,
    contents: prompt,
    config: {
      maxOutputTokens: 384,
      temperature: 0.2,
    },
  });

  const text = response.text?.trim() ?? '';
  if (!text) {
    throw new GeminiInvalidResponseError(
      'Gemini API returned an empty Next-Best-View recommendation.',
    );
  }

  return {
    sectorCode: payload.sectorCode,
    model,
    recommendationText: text,
    generatedAtIso: new Date().toISOString(),
    provenance: 'gemini_live',
  };
}
