// @vitest-environment node
import { ApiError, ThinkingLevel } from '@google/genai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GeminiApiError,
  GeminiCancelledError,
  GeminiInvalidResponseError,
  GeminiNotConfiguredError,
  GeminiRateLimitError,
  GeminiTimeoutError,
  analyzeImageryWithGemini,
  analyzeUploadedImageWithGemini,
  buildThinkingConfigForModel,
  clearServerAnalysisCache,
  generateNbvPlanWithGemini,
  getGeminiConfigStatus,
  isSupportedGeminiModel,
  parseAndValidateGeminiJson,
  parseConfiguredFallbackModels,
  type MultimodalModelExecutor,
  type TextModelExecutor,
} from './geminiService.js';

const VALID_JPEG_BUFFER = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  Buffer.alloc(64, 0x11),
]);

const VALID_PNG_BUFFER = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
  Buffer.alloc(64, 0x22),
]);

const VALID_STRUCTURED_JSON = JSON.stringify({
  scene_summary: 'Flooded arterial bridge with partial roof collapse.',
  disaster_type: 'Urban Flood & Structural Collapse',
  observations: [
    {
      object_class: 'flooded_road',
      description: 'Standing water blocking two-lane bridge approach.',
      confidence: 0.88,
      severity: 'high',
      bounding_box: { x: 100, y: 300, width: 500, height: 220 },
      uncertainty_reasons: ['Glare obscures water depth'],
      requires_verification: true,
    },
  ],
  critical_zones: ['Bridge south abutment'],
  recommended_investigations: ['Low-altitude oblique UAV sweep'],
  limitations: ['Cloud shadow across eastern span'],
});

const FAST_RETRY = {
  maxTransientRetries: 2,
  baseDelayMs: 5,
  maxDelayMs: 20,
};

describe('geminiService multimodal reliability, efficiency, retry, fallback, and security', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearServerAnalysisCache();
    process.env.GEMINI_API_KEY = 'test-key-placeholder-123456';
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
    delete process.env.GEMINI_FALLBACK_MODEL;
    delete process.env.GEMINI_THINKING_LEVEL;
  });

  afterEach(() => {
    clearServerAnalysisCache();
    process.env = { ...originalEnv };
  });

  describe('Model support, thinking config, and JSON validation', () => {
    it('selects model-appropriate thinkingConfig to avoid latency and 3.5+ thinkingBudget errors', () => {
      expect(buildThinkingConfigForModel('gemini-3.8-flash')).toEqual({
        thinkingLevel: ThinkingLevel.MINIMAL,
      });
      expect(buildThinkingConfigForModel('gemini-3.8-pro')).toEqual({
        thinkingLevel: ThinkingLevel.LOW,
      });
      expect(buildThinkingConfigForModel('gemini-2.5-flash')).toEqual({
        thinkingBudget: 0,
      });
      expect(buildThinkingConfigForModel('gemini-2.0-flash')).toBeUndefined();
    });

    it('filters fallback models to only configured AND supported Gemini generative models', () => {
      expect(parseConfiguredFallbackModels('', 'gemini-3.8-flash')).toEqual([]);

      const parsed = parseConfiguredFallbackModels(
        'gemini-3.8-flash, text-embedding-004, imagen-3.0-generate-002, gemini-2.5-flash, invalid model, gemini-2.5-flash, gemini-2.0-flash',
        'gemini-3.8-flash',
        true,
      );
      expect(parsed).toEqual(['gemini-2.5-flash', 'gemini-2.0-flash']);
      expect(isSupportedGeminiModel('gemini-1.0-pro', { requiresMultimodal: true })).toBe(false);
      expect(isSupportedGeminiModel('gemini-2.5-flash', { requiresMultimodal: true })).toBe(true);
    });

    it('strips optional outer markdown fences without fabricating missing schema fields', () => {
      const fenced = `\`\`\`json\n${VALID_STRUCTURED_JSON}\n\`\`\``;
      const parsed = parseAndValidateGeminiJson(fenced);
      expect(parsed.disaster_type).toBe('Urban Flood & Structural Collapse');
      expect(parsed.observations).toHaveLength(1);

      expect(() => parseAndValidateGeminiJson('')).toThrow(GeminiInvalidResponseError);
      expect(() => parseAndValidateGeminiJson('{"scene_summary":"only one field"}')).toThrow(
        GeminiInvalidResponseError,
      );
    });
  });

  describe('Transient 429 and 503 retry handling', () => {
    it('retries temporary 429 and 503 errors with backoff and succeeds when upstream recovers', async () => {
      let calls = 0;
      const executor: MultimodalModelExecutor = vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw new ApiError({ message: '429 RESOURCE_EXHAUSTED: rate limit', status: 429 });
        }
        if (calls === 2) {
          throw new ApiError({ message: '503 UNAVAILABLE: model overloaded', status: 503 });
        }
        return VALID_STRUCTURED_JSON;
      });

      const result = await analyzeUploadedImageWithGemini(
        {
          buffer: VALID_JPEG_BUFFER,
          mimeType: 'image/jpeg',
          fileName: 'bridge.jpg',
          sizeBytes: VALID_JPEG_BUFFER.length,
          metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
          retryPolicy: FAST_RETRY,
        },
        executor,
      );

      expect(calls).toBe(3);
      expect(result.model).toBe('gemini-3.8-flash');
      expect(result.analysis.observations).toHaveLength(1);
    });

    it('returns 503 GeminiApiError after exhausting 503 retries and redacts secrets', async () => {
      const executor: MultimodalModelExecutor = vi.fn(async () => {
        throw new ApiError({
          message:
            '503 Service Unavailable x-goog-api-key: secret-val-999 AIzaSyDummySecretPattern1234567890',
          status: 503,
        });
      });

      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            retryPolicy: FAST_RETRY,
          },
          executor,
        ),
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(GeminiApiError);
        const apiErr = err as GeminiApiError;
        expect(apiErr.statusCode).toBe(503);
        expect(apiErr.message).not.toContain('AIzaSyDummySecretPattern1234567890');
        expect(apiErr.message).not.toContain('secret-val-999');
        expect(apiErr.message).toContain('[REDACTED_KEY]');
        return true;
      });

      expect(executor).toHaveBeenCalledTimes(3);
    });

    it('does not retry non-transient 400/401/403 errors', async () => {
      const executor: MultimodalModelExecutor = vi.fn(async () => {
        throw new ApiError({ message: '403 Forbidden: API key permission denied', status: 403 });
      });

      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            fallbackModels: ['gemini-2.5-flash'],
            retryPolicy: FAST_RETRY,
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiApiError);

      // Must fail immediately without retrying or falling back on auth failure
      expect(executor).toHaveBeenCalledTimes(1);
    });
  });

  describe('Model fallback only when supported and configured', () => {
    it('does not fall back when no fallback models are configured', async () => {
      const invokedModels: string[] = [];
      const executor: MultimodalModelExecutor = vi.fn(async ({ model }) => {
        invokedModels.push(model);
        throw new ApiError({ message: '429 rate limited', status: 429 });
      });

      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            retryPolicy: FAST_RETRY,
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiRateLimitError);

      expect(invokedModels).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.8-flash']);
    });

    it('falls back to a configured & supported model after primary 429/503 exhaustion and reports actual model used', async () => {
      process.env.GEMINI_FALLBACK_MODELS = 'text-embedding-004, gemini-2.5-flash';
      expect(getGeminiConfigStatus().fallbackModels).toEqual(['gemini-2.5-flash']);

      const invokedModels: string[] = [];
      const executor: MultimodalModelExecutor = vi.fn(async ({ model }) => {
        invokedModels.push(model);
        if (model === 'gemini-3.8-flash') {
          throw new ApiError({ message: '503 Service Unavailable', status: 503 });
        }
        return VALID_STRUCTURED_JSON;
      });

      const result = await analyzeUploadedImageWithGemini(
        {
          buffer: VALID_PNG_BUFFER,
          mimeType: 'image/png',
          fileName: 'harbor.png',
          sizeBytes: VALID_PNG_BUFFER.length,
          metadata: { sectorCode: 'SEC-B2', modality: 'EO_OPTICAL' },
          retryPolicy: FAST_RETRY,
        },
        executor,
      );

      expect(invokedModels).toEqual([
        'gemini-3.8-flash',
        'gemini-3.8-flash',
        'gemini-3.8-flash',
        'gemini-2.5-flash',
      ]);
      expect(result.model).toBe('gemini-2.5-flash');
      expect(result.analysis.observations).toHaveLength(1);
    });
  });

  describe('Timeout, cancellation, deduplication, and byte integrity', () => {
    it('rejects immediately on pre-aborted signal without calling Gemini', async () => {
      const ac = new AbortController();
      ac.abort();
      const executor = vi.fn<MultimodalModelExecutor>(async () => VALID_STRUCTURED_JSON);

      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            abortSignal: ac.signal,
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiCancelledError);

      expect(executor).not.toHaveBeenCalled();
    });

    it('cancels cleanly during retry backoff sleep without waiting for backoff timer', async () => {
      const ac = new AbortController();
      const executor: MultimodalModelExecutor = vi.fn(async () => {
        setTimeout(() => ac.abort(), 15);
        throw new ApiError({ message: '429 rate limited', status: 429 });
      });

      const start = Date.now();
      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            abortSignal: ac.signal,
            retryPolicy: { maxTransientRetries: 2, baseDelayMs: 5_000, maxDelayMs: 10_000 },
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiCancelledError);

      expect(Date.now() - start).toBeLessThan(1_000);
    });

    it('enforces timeoutMs with GeminiTimeoutError (504) and aborts executor signal', async () => {
      let observedAborted = false;
      const executor: MultimodalModelExecutor = vi.fn(
        ({ abortSignal }) =>
          new Promise<string>((_resolve, reject) => {
            abortSignal?.addEventListener('abort', () => {
              observedAborted = true;
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }),
      );

      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: VALID_JPEG_BUFFER,
            mimeType: 'image/jpeg',
            fileName: 'bridge.jpg',
            sizeBytes: VALID_JPEG_BUFFER.length,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
            timeoutMs: 60,
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiTimeoutError);

      expect(observedAborted).toBe(true);
    });

    it('deduplicates concurrent identical requests and isolates caller cancellation', async () => {
      let resolveModel!: (value: string) => void;
      let upstreamAborted = false;
      const executor: MultimodalModelExecutor = vi.fn(
        ({ abortSignal, imageBase64 }) => {
          expect(imageBase64).toBe(VALID_JPEG_BUFFER.toString('base64'));
          abortSignal?.addEventListener('abort', () => {
            upstreamAborted = true;
          });
          return new Promise<string>((resolve) => {
            resolveModel = resolve;
          });
        },
      );

      const ac1 = new AbortController();
      const ac2 = new AbortController();

      const p1 = analyzeUploadedImageWithGemini(
        {
          buffer: VALID_JPEG_BUFFER,
          mimeType: 'image/jpeg',
          fileName: 'bridge1.jpg',
          sizeBytes: VALID_JPEG_BUFFER.length,
          metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
          abortSignal: ac1.signal,
        },
        executor,
      );

      const p2 = analyzeUploadedImageWithGemini(
        {
          buffer: VALID_JPEG_BUFFER,
          mimeType: 'image/jpeg',
          fileName: 'bridge2.jpg',
          sizeBytes: VALID_JPEG_BUFFER.length,
          metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
          abortSignal: ac2.signal,
        },
        executor,
      );

      expect(executor).toHaveBeenCalledTimes(1);

      // Caller 1 cancels, Caller 2 is still waiting -> upstream must NOT abort
      ac1.abort();
      await expect(p1).rejects.toBeInstanceOf(GeminiCancelledError);
      expect(upstreamAborted).toBe(false);

      resolveModel(VALID_STRUCTURED_JSON);
      const res2 = await p2;
      expect(res2.cacheHit).toBe(true);
      expect(res2.fileName).toBe('bridge2.jpg');
      expect(res2.analysis.observations).toHaveLength(1);
    });

    it('rejects empty 0-byte image buffers without calling Gemini', async () => {
      const executor = vi.fn<MultimodalModelExecutor>(async () => VALID_STRUCTURED_JSON);
      await expect(
        analyzeUploadedImageWithGemini(
          {
            buffer: Buffer.alloc(0),
            mimeType: 'image/jpeg',
            fileName: 'empty.jpg',
            sizeBytes: 0,
            metadata: { sectorCode: 'SEC-A1', modality: 'OBLIQUE_UAV' },
          },
          executor,
        ),
      ).rejects.toBeInstanceOf(GeminiApiError);
      expect(executor).not.toHaveBeenCalled();
    });
  });

  describe('Text endpoints (analyzeImageryWithGemini & generateNbvPlanWithGemini)', () => {
    it('deduplicates, retries 429/503, and requires GEMINI_API_KEY', async () => {
      delete process.env.GEMINI_API_KEY;
      await expect(
        analyzeImageryWithGemini({
          observationId: 'OBS-100',
          sectorCode: 'SEC-A1',
          modality: 'SAR_RADAR',
          uncertaintyFocus: 'Shadowed roof',
        }),
      ).rejects.toBeInstanceOf(GeminiNotConfiguredError);

      process.env.GEMINI_API_KEY = 'test-key-placeholder-123456';
      let calls = 0;
      const textExecutor: TextModelExecutor = vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw new ApiError({ message: '503 overloaded', status: 503 });
        }
        return '- Limit 1\n- Cause 2\n- Angle 3';
      });

      const [r1, r2] = await Promise.all([
        analyzeImageryWithGemini(
          {
            observationId: 'OBS-100',
            sectorCode: 'SEC-A1',
            modality: 'SAR_RADAR',
            uncertaintyFocus: 'Shadowed roof',
          },
          { textExecutor, retryPolicy: FAST_RETRY },
        ),
        analyzeImageryWithGemini(
          {
            observationId: 'OBS-100',
            sectorCode: 'SEC-A1',
            modality: 'SAR_RADAR',
            uncertaintyFocus: 'Shadowed roof',
          },
          { textExecutor, retryPolicy: FAST_RETRY },
        ),
      ]);

      expect(calls).toBe(2);
      expect(r1.assessmentText).toBe(r2.assessmentText);
    });

    it('supports fallback and non-fabrication on generateNbvPlanWithGemini', async () => {
      const nbvExecutor: TextModelExecutor = vi.fn(async ({ model }) => {
        if (model === 'gemini-3.8-flash') {
          throw new ApiError({ message: '429 quota exceeded', status: 429 });
        }
        return 'Fly oblique UAV at 80m altitude and 45 deg gimbal over SEC-A1.';
      });

      const plan = await generateNbvPlanWithGemini(
        {
          sectorCode: 'SEC-A1',
          currentUncertainty: 0.72,
          dominantDriver: 'cloud_occlusion',
          affectedPeopleAtStake: 120,
          availableModalities: ['OBLIQUE_UAV', 'THERMAL_IR'],
        },
        {
          textExecutor: nbvExecutor,
          fallbackModels: ['gemini-2.5-flash'],
          retryPolicy: { maxTransientRetries: 0, baseDelayMs: 5, maxDelayMs: 10 },
        },
      );

      expect(plan.model).toBe('gemini-2.5-flash');
      expect(plan.provenance).toBe('gemini_live');

      const emptyExecutor: TextModelExecutor = vi.fn(async () => '   ');
      await expect(
        generateNbvPlanWithGemini(
          {
            sectorCode: 'SEC-C3',
            currentUncertainty: 0.5,
            dominantDriver: 'smoke_plume',
            affectedPeopleAtStake: 10,
            availableModalities: ['SAR_RADAR'],
          },
          { textExecutor: emptyExecutor },
        ),
      ).rejects.toBeInstanceOf(GeminiInvalidResponseError);
    });

    it('caches repeated identical imagery assessments and NBV plans in bounded TTL cache', async () => {
      const imagerySpy = vi.fn<TextModelExecutor>(async () => '- Obs 1\n- Cause 2\n- Pass 3');
      const firstAssessment = await analyzeImageryWithGemini(
        {
          observationId: 'OBS-CACHE-1',
          sectorCode: 'SEC-A1',
          modality: 'SAR_RADAR',
          uncertaintyFocus: 'Cloud occlusion',
        },
        { textExecutor: imagerySpy },
      );
      const secondAssessment = await analyzeImageryWithGemini(
        {
          observationId: 'OBS-CACHE-1',
          sectorCode: 'SEC-A1',
          modality: 'SAR_RADAR',
          uncertaintyFocus: 'Cloud occlusion',
        },
        { textExecutor: imagerySpy },
      );

      expect(imagerySpy).toHaveBeenCalledTimes(1);
      expect(secondAssessment.assessmentText).toBe(firstAssessment.assessmentText);

      const nbvSpy = vi.fn<TextModelExecutor>(
        async () => 'Use OBLIQUE_UAV at 85m and 40 deg over SEC-B2.',
      );
      const firstPlan = await generateNbvPlanWithGemini(
        {
          sectorCode: 'SEC-B2',
          currentUncertainty: 0.71,
          dominantDriver: 'structural_shadow',
          affectedPeopleAtStake: 3120,
          availableModalities: ['OBLIQUE_UAV', 'THERMAL_IR'],
        },
        { textExecutor: nbvSpy },
      );
      const secondPlan = await generateNbvPlanWithGemini(
        {
          sectorCode: 'SEC-B2',
          currentUncertainty: 0.71,
          dominantDriver: 'structural_shadow',
          affectedPeopleAtStake: 3120,
          availableModalities: ['THERMAL_IR', 'OBLIQUE_UAV'],
        },
        { textExecutor: nbvSpy },
      );

      expect(nbvSpy).toHaveBeenCalledTimes(1);
      expect(secondPlan.recommendationText).toBe(firstPlan.recommendationText);
    });
  });
});
