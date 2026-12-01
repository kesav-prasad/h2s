import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeUploadedDisasterImage,
  buildClientAnalysisCacheKey,
  clearClientAnalysisCache,
} from '@/gemini/geminiClient';
import {
  computeTargetDimensions,
  preprocessDisasterImage,
} from '@/utils/imagePreprocessing';

describe('imagePreprocessing & client content-hash caching', () => {
  afterEach(() => {
    clearClientAnalysisCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes proportional target dimensions preserving aspect ratio', () => {
    expect(computeTargetDimensions(3200, 1600, 1600)).toEqual({
      width: 1600,
      height: 800,
      resized: true,
    });
    expect(computeTargetDimensions(1200, 2400, 1600)).toEqual({
      width: 800,
      height: 1600,
      resized: true,
    });
    expect(computeTargetDimensions(1280, 720, 1600)).toEqual({
      width: 1280,
      height: 720,
      resized: false,
    });
  });

  it('avoids recompressing small images within maxDimension and size threshold', async () => {
    const mockClose = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 800, height: 600, close: mockClose })),
    );

    const smallFile = new File([new Uint8Array(40 * 1024)], 'small.jpg', {
      type: 'image/jpeg',
    });

    const result = await preprocessDisasterImage(smallFile);
    expect(result.wasRecompressed).toBe(false);
    expect(result.processedFile).toBe(smallFile);
    expect(result.originalDimensions).toEqual({ width: 800, height: 600 });
    expect(result.aspectRatio).toBeCloseTo(1.333, 2);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('resizes oversized images above maxDimension and produces smaller compressed output', async () => {
    const mockClose = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 3200, height: 2400, close: mockClose })),
    );

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            drawImage: vi.fn(),
          }),
          toBlob: (cb: (b: Blob | null) => void, type?: string) => {
            cb(new Blob([new Uint8Array(120 * 1024)], { type: type ?? 'image/jpeg' }));
          },
        };
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    const largeFile = new File([new Uint8Array(2 * 1024 * 1024)], 'large.png', {
      type: 'image/png',
    });

    const result = await preprocessDisasterImage(largeFile, { maxDimension: 1600 });
    expect(result.wasRecompressed).toBe(true);
    expect(result.originalDimensions).toEqual({ width: 3200, height: 2400 });
    expect(result.processedDimensions).toEqual({ width: 1600, height: 1200 });
    expect(result.processedBytes).toBe(120 * 1024);
    expect(result.processedFile.type).toBe('image/jpeg');
  });

  it('computes distinct cache keys for different images or parameters and serves cached hits', async () => {
    const fileA = new File([new Uint8Array([1, 2, 3, 4, 5])], 'a.jpg', { type: 'image/jpeg' });
    const fileB = new File([new Uint8Array([9, 8, 7, 6, 5])], 'b.jpg', { type: 'image/jpeg' });

    const keyA1 = await buildClientAnalysisCacheKey({
      file: fileA,
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    const keyA2 = await buildClientAnalysisCacheKey({
      file: fileA,
      sectorCode: 'SEC-B2',
      modality: 'OBLIQUE_UAV',
    });
    const keyB = await buildClientAnalysisCacheKey({
      file: fileB,
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });

    expect(keyA1).not.toBe(keyA2);
    expect(keyA1).not.toBe(keyB);

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        analysisId: 'GEM-CACHE01',
        sectorCode: 'SEC-A1',
        modality: 'OBLIQUE_UAV',
        fileName: 'a.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: fileA.size,
        model: 'gemini-3.8-flash',
        generatedAtIso: '2026-12-01T04:15:00Z',
        provenance: 'gemini_live',
        timings: {
          validationMs: 1.2,
          cacheLookupMs: 0.4,
          geminiApiMs: 420,
          jsonParseValidationMs: 1.1,
          totalBackendMs: 423,
          cacheHit: false,
        },
        analysis: {
          scene_summary: 'Flooded road',
          disaster_type: 'Flood',
          observations: [],
          critical_zones: [],
          recommended_investigations: [],
          limitations: [],
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const first = await analyzeUploadedDisasterImage({
      file: fileA,
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });
    const second = await analyzeUploadedDisasterImage({
      file: fileA,
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (second.ok) {
      expect(second.performanceReport.cacheHit).toBe(true);
      expect(second.performanceReport.cacheLayer).toBe('client');
    }

    // Different sector must miss cache
    await analyzeUploadedDisasterImage({
      file: fileA,
      sectorCode: 'SEC-B2',
      modality: 'OBLIQUE_UAV',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts in-flight upload cleanly when user cancels via AbortSignal', async () => {
    const file = new File([new Uint8Array(64)], 'cancel.jpg', { type: 'image/jpeg' });
    const controller = new AbortController();

    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }),
    );

    const pending = analyzeUploadedDisasterImage({
      file,
      sectorCode: 'SEC-A1',
      modality: 'OBLIQUE_UAV',
      signal: controller.signal,
    });

    setTimeout(() => controller.abort(), 15);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('REQUEST_CANCELLED');
    }
  });
});
