import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_MAX_IMAGE_BYTES,
  analyzeUploadedDisasterImage,
  clearClientAnalysisCache,
  fetchGeminiBackendStatus,
  requestImageryAnalysis,
  validateClientImageFile,
} from '@/gemini/geminiClient';

function makeValidFile(name = 'frame.jpg', type = 'image/jpeg', bytes = 128) {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe('geminiClient API integration & failure handling', () => {
  afterEach(() => {
    clearClientAnalysisCache();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('validates client upload limits including >10 MB oversized files and WebP support', () => {
    const oversized = new File([new Uint8Array(10)], 'huge.webp', { type: 'image/webp' });
    Object.defineProperty(oversized, 'size', { value: CLIENT_MAX_IMAGE_BYTES + 1 });
    const err = validateClientImageFile(oversized);
    expect(err?.code).toBe('FILE_TOO_LARGE');

    const validWebp = makeValidFile('valid.webp', 'image/webp', 64);
    expect(validateClientImageFile(validWebp)).toBeNull();
  });

  it('reports backend status cleanly for configured, unconfigured, non-OK, and offline states', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            configured: true,
            model: 'gemini-3.8-flash',
            mode: 'gemini_live_ready',
          }),
        })
        .mockResolvedValueOnce({ ok: false, status: 500 })
        .mockRejectedValueOnce(new Error('Network error')),
    );

    await expect(fetchGeminiBackendStatus()).resolves.toEqual({
      reachable: true,
      configured: true,
      model: 'gemini-3.8-flash',
      mode: 'gemini_live_ready',
    });
    await expect(fetchGeminiBackendStatus()).resolves.toEqual({
      reachable: false,
      configured: false,
      model: null,
      mode: 'backend_offline',
    });
    await expect(fetchGeminiBackendStatus()).resolves.toEqual({
      reachable: false,
      configured: false,
      model: null,
      mode: 'backend_offline',
    });
  });

  it('handles Gemini HTTP failures (429 rate limit, 502 invalid response, non-JSON, and network unreachable)', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          json: async () => ({ error: 'GEMINI_RATE_LIMITED', message: 'Quota exceeded' }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          json: async () => ({ error: 'GEMINI_INVALID_RESPONSE', message: 'Invalid JSON' }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        })
        .mockRejectedValueOnce(new Error('ECONNREFUSED')),
    );

    const rateLimited = await analyzeUploadedDisasterImage({
      file: makeValidFile('a.jpg'),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    expect(rateLimited).toEqual({
      ok: false,
      code: 'GEMINI_RATE_LIMITED',
      message: 'Quota exceeded',
    });

    const invalidResp = await analyzeUploadedDisasterImage({
      file: makeValidFile('b.jpg', 'image/jpeg', 130),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    expect(invalidResp).toEqual({
      ok: false,
      code: 'GEMINI_INVALID_RESPONSE',
      message: 'Invalid JSON',
    });

    const nonJson = await analyzeUploadedDisasterImage({
      file: makeValidFile('c.jpg', 'image/jpeg', 132),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    expect(nonJson.ok).toBe(false);
    if (!nonJson.ok) {
      expect(nonJson.code).toBe('API_ERROR');
      expect(nonJson.message).toMatch(/non-JSON HTTP 500/i);
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response('<!doctype html><html>404</html>', {
          status: 404,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    const nonJson404 = await analyzeUploadedDisasterImage({
      file: makeValidFile('c404.jpg', 'image/jpeg', 133),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    expect(nonJson404.ok).toBe(false);
    if (!nonJson404.ok) {
      expect(nonJson404.code).toBe('API_ERROR');
      expect(nonJson404.message).toMatch(/HTTP 404/i);
      expect(nonJson404.message).toMatch(/npm run dev:api/i);
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')),
    );

    const offline = await analyzeUploadedDisasterImage({
      file: makeValidFile('d.jpg', 'image/jpeg', 134),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    expect(offline.ok).toBe(false);
    if (!offline.ok) {
      expect(offline.code).toBe('BACKEND_UNREACHABLE');
    }
  });

  it('returns GEMINI_TIMEOUT when request exceeds client timeout window', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          Promise.resolve().then(() => {
            vi.advanceTimersByTime(65_100);
          });
        });
      }),
    );

    const result = await analyzeUploadedDisasterImage({
      file: makeValidFile('timeout.jpg', 'image/jpeg', 140),
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GEMINI_TIMEOUT');
    }
  });

  it('tracks lifecycle stage transitions, forwards FormData metadata, and deduplicates concurrent requests', async () => {
    const stages: string[] = [];

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          analysisId: 'GEM-STAGE1',
          sectorCode: 'SEC-B2',
          modality: 'THERMAL_IR',
          fileName: 'thermal.png',
          mimeType: 'image/png',
          fileSizeBytes: 256,
          model: 'gemini-3.8-flash',
          generatedAtIso: '2026-12-01T05:00:00Z',
          provenance: 'gemini_live',
          cacheHit: true,
          timings: {
            validationMs: 1,
            cacheLookupMs: 0.5,
            geminiApiMs: 120,
            jsonParseValidationMs: 1,
            totalBackendMs: 123,
            cacheHit: true,
          },
          analysis: {
            scene_summary: 'Thermal cluster along warehouse wall',
            disaster_type: 'Industrial Fire',
            observations: [],
            critical_zones: [],
            recommended_investigations: [],
            limitations: [],
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const file1 = makeValidFile('thermal.png', 'image/png', 256);
    const res1 = await analyzeUploadedDisasterImage({
      file: file1,
      sectorCode: 'SEC-B2',
      modality: 'THERMAL_IR',
      operatorNotes: '  Check south wall  ',
      onStageChange: (stage) => stages.push(stage),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const capturedFormData = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect(res1.ok).toBe(true);
    expect(stages).toEqual(['preparing', 'uploading', 'validating', 'building_report']);
    expect(capturedFormData.get('sectorCode')).toBe('SEC-B2');
    expect(capturedFormData.get('modality')).toBe('THERMAL_IR');
    expect(capturedFormData.get('operatorNotes')).toBe('Check south wall');

    if (res1.ok) {
      expect(res1.performanceReport.cacheHit).toBe(true);
      expect(res1.performanceReport.cacheLayer).toBe('server');
    }

    // Concurrent identical in-flight requests share a single fetch
    const file2 = makeValidFile('thermal2.png', 'image/png', 260);
    const [c1, c2] = await Promise.all([
      analyzeUploadedDisasterImage({
        file: file2,
        sectorCode: 'SEC-C3',
        modality: 'THERMAL_IR',
      }),
      analyzeUploadedDisasterImage({
        file: file2,
        sectorCode: 'SEC-C3',
        modality: 'THERMAL_IR',
      }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(c1.ok).toBe(true);
    expect(c2.ok).toBe(true);
  });

  it('validates and handles errors in requestImageryAnalysis', async () => {
    const invalid = await requestImageryAnalysis({
      observationId: 'X',
      sectorCode: 'A',
      modality: 'EO_OPTICAL',
      uncertaintyFocus: 'ok',
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.code).toBe('VALIDATION_ERROR');
    }

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: async () => ({
            error: 'GEMINI_NOT_CONFIGURED',
            message: 'Missing key',
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            observationId: 'OBS-1041',
            sectorCode: 'SEC-A1',
            model: 'gemini-3.8-flash',
            assessmentText: 'Recommend low oblique pass.',
            generatedAtIso: '2026-12-01T05:00:00Z',
          }),
        })
        .mockRejectedValueOnce(new Error('Offline')),
    );

    const notConfigured = await requestImageryAnalysis({
      observationId: 'OBS-1041',
      sectorCode: 'SEC-A1',
      modality: 'SAR_RADAR',
      uncertaintyFocus: 'Cloud occlusion over sluice gate',
    });
    expect(notConfigured).toEqual({
      ok: false,
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'Missing key',
    });

    const success = await requestImageryAnalysis({
      observationId: 'OBS-1041',
      sectorCode: 'SEC-A1',
      modality: 'SAR_RADAR',
      uncertaintyFocus: 'Cloud occlusion over sluice gate',
    });
    expect(success.ok).toBe(true);
    if (success.ok) {
      expect(success.provenance).toBe('gemini_live');
      expect(success.assessmentText).toBe('Recommend low oblique pass.');
    }

    const unreachable = await requestImageryAnalysis({
      observationId: 'OBS-1041',
      sectorCode: 'SEC-A1',
      modality: 'SAR_RADAR',
      uncertaintyFocus: 'Cloud occlusion over sluice gate',
    });
    expect(unreachable.ok).toBe(false);
    if (!unreachable.ok) {
      expect(unreachable.code).toBe('BACKEND_UNREACHABLE');
    }
  });

  it('deduplicates concurrent fetchGeminiBackendStatus calls and avoids duplicate preprocessing on concurrent uploads', async () => {
    const statusFetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        configured: true,
        model: 'gemini-3.8-flash',
        mode: 'gemini_live_ready',
      }),
    }));
    vi.stubGlobal('fetch', statusFetchMock);

    const [s1, s2] = await Promise.all([
      fetchGeminiBackendStatus(),
      fetchGeminiBackendStatus(),
    ]);
    expect(statusFetchMock).toHaveBeenCalledTimes(1);
    expect(s1).toEqual(s2);

    const bitmapSpy = vi.fn(async () => ({ width: 800, height: 600, close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', bitmapSpy);

    const uploadFetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        analysisId: 'GEM-DEDUPE',
        sectorCode: 'SEC-A1',
        modality: 'OBLIQUE_UAV',
        fileName: 'dup.png',
        mimeType: 'image/png',
        fileSizeBytes: 256,
        model: 'gemini-3.8-flash',
        generatedAtIso: '2026-12-01T05:00:00Z',
        provenance: 'gemini_live',
        cacheHit: false,
        timings: {
          validationMs: 1,
          cacheLookupMs: 0.2,
          geminiApiMs: 100,
          jsonParseValidationMs: 1,
          totalBackendMs: 103,
          cacheHit: false,
        },
        analysis: {
          scene_summary: 'Clear rooftop',
          disaster_type: 'Flood',
          observations: [],
          critical_zones: [],
          recommended_investigations: [],
          limitations: [],
        },
      }),
    }));
    vi.stubGlobal('fetch', uploadFetchMock);

    const file = makeValidFile('dup.png', 'image/png', 256);
    const [u1, u2] = await Promise.all([
      analyzeUploadedDisasterImage({
        file,
        sectorCode: 'SEC-A1',
        modality: 'OBLIQUE_UAV',
      }),
      analyzeUploadedDisasterImage({
        file,
        sectorCode: 'SEC-A1',
        modality: 'OBLIQUE_UAV',
      }),
    ]);

    expect(u1.ok).toBe(true);
    expect(u2.ok).toBe(true);
    expect(uploadFetchMock).toHaveBeenCalledTimes(1);
    expect(bitmapSpy).toHaveBeenCalledTimes(1);
  });
});
