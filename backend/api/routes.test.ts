// @vitest-environment node
import { PassThrough } from 'node:stream';
import type { IncomingHttpHeaders } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiRouter, type ApiRouterOptions } from './routes.js';
import { parseAllowedOrigins } from '../server.js';
import {
  clearServerAnalysisCache,
  getGeminiConfigStatus,
  type MultimodalModelExecutor,
} from '../services/geminiService.js';
import {
  MAX_IMAGE_FILE_SIZE_BYTES,
  validateUploadedImage,
} from '../validators/requestValidators.js';

const VALID_JPEG_BUFFER = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  Buffer.alloc(64, 0x11),
]);

const VALID_PNG_BUFFER = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
  Buffer.alloc(64, 0x22),
]);

const VALID_WEBP_BUFFER = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.alloc(64, 0x33),
]);

const VALID_GEMINI_STRUCTURED_JSON = JSON.stringify({
  scene_summary: 'Coastal road flooded near collapsed warehouse under partial cloud haze.',
  disaster_type: 'Cyclonic Flood & Structural Collapse',
  observations: [
    {
      object_class: 'flooded_road',
      description: 'Standing floodwater covering two-lane coastal road.',
      confidence: 0.86,
      severity: 'high',
      bounding_box: { x: 120, y: 400, width: 620, height: 240 },
      uncertainty_reasons: ['Water depth cannot be determined from nadir angle'],
      requires_verification: true,
    },
    {
      object_class: 'potentially_visible_person',
      description: 'Possible individual near rooftop edge partially obscured by shadow.',
      confidence: 0.48,
      severity: 'critical',
      bounding_box: { x: 520, y: 210, width: 85, height: 110 },
      uncertainty_reasons: ['Deep structural shadow', 'Low pixel resolution'],
      requires_verification: true,
    },
  ],
  critical_zones: ['Collapsed warehouse roof perimeter'],
  recommended_investigations: ['Low-altitude oblique UAV pass over shadowed rooftop'],
  limitations: ['Partial cloud haze reduces contrast in upper-right quadrant'],
});

interface MultipartPart {
  name: string;
  value?: string;
  file?: {
    filename: string;
    contentType: string;
    buffer: Buffer;
  };
}

function buildMultipartBody(parts: MultipartPart[], boundary: string): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (part.file) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.file.filename}"\r\n` +
            `Content-Type: ${part.file.contentType}\r\n\r\n`,
        ),
      );
      chunks.push(part.file.buffer);
      chunks.push(Buffer.from('\r\n'));
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value ?? ''}\r\n`,
        ),
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

async function dispatchMultipartRequest(
  executor: ApiRouterOptions['multimodalExecutor'],
  parts: MultipartPart[],
): Promise<{ status: number; body: Record<string, unknown> }> {
  const app = express();
  app.use('/api', createApiRouter({ multimodalExecutor: executor }));

  const boundary = '----LifelineTestBoundary7MA4YWxkTrZu0gW';
  const bodyBuffer = buildMultipartBody(parts, boundary);

  const reqStream = new PassThrough() as PassThrough & {
    url: string;
    method: string;
    headers: IncomingHttpHeaders;
    socket: Record<string, unknown>;
    connection: Record<string, unknown>;
  };

  reqStream.url = '/api/gemini/analyze-image';
  reqStream.method = 'POST';
  reqStream.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(bodyBuffer.length),
  };
  reqStream.socket = { remoteAddress: '127.0.0.1' };
  reqStream.connection = reqStream.socket;

  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const responseHeaders: Record<string, string | string[]> = {};
    const chunks: Buffer[] = [];

    const mockRes = {
      statusCode: 200,
      headersSent: false,
      locals: {},
      setHeader(name: string, value: string | string[]) {
        responseHeaders[name.toLowerCase()] = value;
      },
      getHeader(name: string) {
        return responseHeaders[name.toLowerCase()];
      },
      removeHeader(name: string) {
        delete responseHeaders[name.toLowerCase()];
      },
      status(code: number) {
        statusCode = code;
        this.statusCode = code;
        return this;
      },
      writeHead(code: number) {
        statusCode = code;
        this.statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        this.headersSent = true;
        resolve({ status: statusCode, body: payload });
        return this;
      },
      send(payload: unknown) {
        this.headersSent = true;
        const parsed =
          typeof payload === 'string' ? (JSON.parse(payload) as Record<string, unknown>) : (payload as Record<string, unknown>);
        resolve({ status: statusCode, body: parsed });
        return this;
      },
      end(chunk?: Buffer | string) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        this.headersSent = true;
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: statusCode, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
        } catch {
          resolve({ status: statusCode, body: { raw } });
        }
        return this;
      },
    };

    (app as unknown as (req: unknown, res: unknown, next: (err?: unknown) => void) => void)(
      reqStream,
      mockRes,
      (err?: unknown) => {
        if (err) reject(err);
      },
    );

    reqStream.push(bodyBuffer);
    reqStream.push(null);
  });
}

describe('POST /api/gemini/analyze-image', () => {
  const originalApiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    clearServerAnalysisCache();
    if (originalApiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

  it('rejects invalid image MIME types (text/plain and image/gif)', async () => {
    const textRes = await dispatchMultipartRequest(undefined, [
      {
        name: 'image',
        file: {
          filename: 'notes.txt',
          contentType: 'text/plain',
          buffer: Buffer.from('hello world'),
        },
      },
    ]);

    expect(textRes.status).toBe(415);
    expect(textRes.body.error).toBe('INVALID_IMAGE_TYPE');

    const gifRes = await dispatchMultipartRequest(undefined, [
      {
        name: 'image',
        file: {
          filename: 'anim.gif',
          contentType: 'image/gif',
          buffer: Buffer.from('GIF89a00000000'),
        },
      },
    ]);

    expect(gifRes.status).toBe(415);
    expect(gifRes.body.error).toBe('INVALID_IMAGE_TYPE');
  });

  it('rejects spoofed MIME type whose binary signature does not match JPEG/PNG/WebP', async () => {
    const res = await dispatchMultipartRequest(undefined, [
      {
        name: 'image',
        file: {
          filename: 'fake.jpg',
          contentType: 'image/jpeg',
          buffer: Buffer.from('NOT_A_REAL_JPEG_BYTES_123456'),
        },
      },
    ]);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_IMAGE_SIGNATURE');
  });

  it('rejects oversized uploads exceeding 10 MB', async () => {
    const oversized = Buffer.concat([
      VALID_JPEG_BUFFER,
      Buffer.alloc(MAX_IMAGE_FILE_SIZE_BYTES + 128),
    ]);

    const res = await dispatchMultipartRequest(undefined, [
      {
        name: 'image',
        file: {
          filename: 'huge.jpg',
          contentType: 'image/jpeg',
          buffer: oversized,
        },
      },
    ]);

    expect(res.status).toBe(413);
    expect(res.body.error).toBe('FILE_TOO_LARGE');
  });

  it('rejects empty 0-byte image files via validator', () => {
    expect(() =>
      validateUploadedImage({
        mimetype: 'image/png',
        size: 0,
        buffer: Buffer.alloc(0),
        originalname: 'empty.png',
      }),
    ).toThrow(/empty/i);
  });

  it('returns 503 GEMINI_NOT_CONFIGURED when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;

    const res = await dispatchMultipartRequest(undefined, [
      { name: 'sectorCode', value: 'SEC-A1' },
      { name: 'modality', value: 'OBLIQUE_UAV' },
      {
        name: 'image',
        file: {
          filename: 'harbor.jpg',
          contentType: 'image/jpeg',
          buffer: VALID_JPEG_BUFFER,
        },
      },
    ]);

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('GEMINI_NOT_CONFIGURED');
  });

  it('returns 502 GEMINI_INVALID_RESPONSE when Gemini returns malformed JSON or invalid bounding boxes', async () => {
    process.env.GEMINI_API_KEY = 'test-key-placeholder';

    const res1 = await dispatchMultipartRequest(async () => 'not valid json', [
      {
        name: 'image',
        file: {
          filename: 'frame.png',
          contentType: 'image/png',
          buffer: VALID_PNG_BUFFER,
        },
      },
    ]);
    expect(res1.status).toBe(502);
    expect(res1.body.error).toBe('GEMINI_INVALID_RESPONSE');

    const res2 = await dispatchMultipartRequest(
      async () =>
        JSON.stringify({
          scene_summary: 'Flooded area',
          disaster_type: 'Flood',
          observations: [
            {
              object_class: 'building',
              description: 'Damaged roof',
              confidence: 0.7,
              severity: 'high',
              bounding_box: { x: 10, y: 10, width: 1400, height: 200 },
              uncertainty_reasons: [],
              requires_verification: true,
            },
          ],
          critical_zones: [],
          recommended_investigations: [],
          limitations: [],
        }),
      [
        {
          name: 'image',
          file: {
            filename: 'frame.png',
            contentType: 'image/png',
            buffer: VALID_PNG_BUFFER,
          },
        },
      ],
    );
    expect(res2.status).toBe(502);
    expect(res2.body.error).toBe('GEMINI_INVALID_RESPONSE');
  });

  it('returns 429 GEMINI_RATE_LIMITED on quota exhaustion and 502 GEMINI_API_ERROR on upstream SDK failure with redacted keys', async () => {
    process.env.GEMINI_API_KEY = 'test-key-placeholder';

    const rateRes = await dispatchMultipartRequest(
      async () => {
        throw new Error('Upstream 429 quota exceeded for AIzaSyDummySecretPattern1234567890');
      },
      [
        {
          name: 'image',
          file: {
            filename: 'delta.webp',
            contentType: 'image/webp',
            buffer: VALID_WEBP_BUFFER,
          },
        },
      ],
    );

    expect(rateRes.status).toBe(429);
    expect(rateRes.body.error).toBe('GEMINI_RATE_LIMITED');
    expect(String(rateRes.body.message)).not.toContain('AIzaSyDummySecretPattern1234567890');
    expect(String(rateRes.body.message)).toContain('[REDACTED_KEY]');

    const apiRes = await dispatchMultipartRequest(
      async () => {
        throw new Error('Upstream 500 internal error for AIzaSyDummySecretPattern1234567890');
      },
      [
        {
          name: 'image',
          file: {
            filename: 'delta2.webp',
            contentType: 'image/webp',
            buffer: VALID_WEBP_BUFFER,
          },
        },
      ],
    );

    expect(apiRes.status).toBe(502);
    expect(apiRes.body.error).toBe('GEMINI_API_ERROR');
    expect(String(apiRes.body.message)).not.toContain('AIzaSyDummySecretPattern1234567890');
    expect(String(apiRes.body.message)).toContain('[REDACTED_KEY]');
  });

  it('passes base64 image bytes (never URLs) and returns validated structured analysis for JPEG/PNG/WebP', async () => {
    process.env.GEMINI_API_KEY = 'test-key-placeholder';

    const executorSpy = vi.fn<MultimodalModelExecutor>(async () => VALID_GEMINI_STRUCTURED_JSON);

    const res = await dispatchMultipartRequest(executorSpy, [
      { name: 'sectorCode', value: 'SEC-B2' },
      { name: 'modality', value: 'OBLIQUE_UAV' },
      { name: 'operatorNotes', value: 'Check warehouse shadow' },
      {
        name: 'image',
        file: {
          filename: 'warehouse.webp',
          contentType: 'image/webp',
          buffer: VALID_WEBP_BUFFER,
        },
      },
    ]);

    expect(res.status).toBe(200);
    expect(executorSpy).toHaveBeenCalledTimes(1);
    const callArg = executorSpy.mock.calls[0]?.[0];
    expect(callArg?.mimeType).toBe('image/webp');
    expect(callArg?.imageBase64).toBe(VALID_WEBP_BUFFER.toString('base64'));

    expect(res.body.provenance).toBe('gemini_live');
    expect(res.body.sectorCode).toBe('SEC-B2');
    const analysis = res.body.analysis as { observations: Array<{ requires_verification: boolean }> };
    expect(analysis.observations).toHaveLength(2);
    expect(analysis.observations[1]?.requires_verification).toBe(true);
  });

  it('expands localhost CORS origin to also allow 127.0.0.1 loopback', () => {
    const origins = parseAllowedOrigins('http://localhost:5173');
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('http://127.0.0.1:5173');
  });

  it('reports gemini-3.8-flash as default model and respects GEMINI_MODEL override on /api/gemini/status', async () => {
    const prevModel = process.env.GEMINI_MODEL;
    try {
      delete process.env.GEMINI_MODEL;
      expect(getGeminiConfigStatus().model).toBe('gemini-3.8-flash');

      const app = express();
      app.use('/api', createApiRouter());

      const statusRes = await new Promise<{ status: number; body: Record<string, unknown> }>(
        (resolve, reject) => {
          const reqStream = new PassThrough() as PassThrough & {
            url: string;
            method: string;
            headers: IncomingHttpHeaders;
            socket: Record<string, unknown>;
            connection: Record<string, unknown>;
          };
          reqStream.url = '/api/gemini/status';
          reqStream.method = 'GET';
          reqStream.headers = {};
          reqStream.socket = { remoteAddress: '127.0.0.1' };
          reqStream.connection = reqStream.socket;

          const mockRes = {
            statusCode: 200,
            headersSent: false,
            locals: {},
            setHeader() {},
            getHeader() {
              return undefined;
            },
            removeHeader() {},
            status(code: number) {
              this.statusCode = code;
              return this;
            },
            json(payload: Record<string, unknown>) {
              this.headersSent = true;
              resolve({ status: this.statusCode, body: payload });
              return this;
            },
          };

          (app as unknown as (req: unknown, res: unknown, next: (err?: unknown) => void) => void)(
            reqStream,
            mockRes,
            (err?: unknown) => {
              if (err) reject(err);
            },
          );
          reqStream.push(null);
        },
      );

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.model).toBe('gemini-3.8-flash');

      process.env.GEMINI_MODEL = 'gemini-3.8-pro';
      expect(getGeminiConfigStatus().model).toBe('gemini-3.8-pro');
    } finally {
      if (prevModel === undefined) {
        delete process.env.GEMINI_MODEL;
      } else {
        process.env.GEMINI_MODEL = prevModel;
      }
    }
  });

  it('caches identical backend requests by image content hash + params and never serves cache for different images', async () => {
    process.env.GEMINI_API_KEY = 'test-key-placeholder';
    const executorSpy = vi.fn<MultimodalModelExecutor>(async () => VALID_GEMINI_STRUCTURED_JSON);

    const first = await dispatchMultipartRequest(executorSpy, [
      { name: 'sectorCode', value: 'SEC-A1' },
      { name: 'modality', value: 'OBLIQUE_UAV' },
      {
        name: 'image',
        file: {
          filename: 'same.webp',
          contentType: 'image/webp',
          buffer: VALID_WEBP_BUFFER,
        },
      },
    ]);

    const secondSame = await dispatchMultipartRequest(executorSpy, [
      { name: 'sectorCode', value: 'SEC-A1' },
      { name: 'modality', value: 'OBLIQUE_UAV' },
      {
        name: 'image',
        file: {
          filename: 'same.webp',
          contentType: 'image/webp',
          buffer: VALID_WEBP_BUFFER,
        },
      },
    ]);

    const thirdDifferentImage = await dispatchMultipartRequest(executorSpy, [
      { name: 'sectorCode', value: 'SEC-A1' },
      { name: 'modality', value: 'OBLIQUE_UAV' },
      {
        name: 'image',
        file: {
          filename: 'other.png',
          contentType: 'image/png',
          buffer: VALID_PNG_BUFFER,
        },
      },
    ]);

    expect(first.status).toBe(200);
    expect(first.body.cacheHit).toBe(false);
    expect(secondSame.status).toBe(200);
    expect(secondSame.body.cacheHit).toBe(true);
    expect(thirdDifferentImage.status).toBe(200);
    expect(thirdDifferentImage.body.cacheHit).toBe(false);
    expect(executorSpy).toHaveBeenCalledTimes(2);
  });

  it('retries temporary 503 errors and falls back only when configured & supported on /api/gemini/analyze-image', async () => {
    process.env.GEMINI_API_KEY = 'test-key-placeholder';
    const prevFallback = process.env.GEMINI_FALLBACK_MODELS;

    try {
      let attempt = 0;
      const transient503Spy = vi.fn<MultimodalModelExecutor>(async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('503 Service Unavailable: temporary overload');
        }
        return VALID_GEMINI_STRUCTURED_JSON;
      });

      const recovered = await dispatchMultipartRequest(transient503Spy, [
        { name: 'sectorCode', value: 'SEC-A1' },
        { name: 'modality', value: 'OBLIQUE_UAV' },
        {
          name: 'image',
          file: {
            filename: 'retry503.webp',
            contentType: 'image/webp',
            buffer: VALID_WEBP_BUFFER,
          },
        },
      ]);

      expect(recovered.status).toBe(200);
      expect(transient503Spy).toHaveBeenCalledTimes(2);
      expect(recovered.body.model).toBe('gemini-3.8-flash');

      clearServerAnalysisCache();
      process.env.GEMINI_FALLBACK_MODELS = 'gemini-2.5-flash';

      const fallbackSpy = vi.fn<MultimodalModelExecutor>(async ({ model }) => {
        if (model === 'gemini-3.8-flash') {
          throw new Error('429 RESOURCE_EXHAUSTED');
        }
        return VALID_GEMINI_STRUCTURED_JSON;
      });

      const fallbackRes = await dispatchMultipartRequest(fallbackSpy, [
        { name: 'sectorCode', value: 'SEC-A1' },
        { name: 'modality', value: 'OBLIQUE_UAV' },
        {
          name: 'image',
          file: {
            filename: 'fallback.png',
            contentType: 'image/png',
            buffer: VALID_PNG_BUFFER,
          },
        },
      ]);

      expect(fallbackRes.status).toBe(200);
      expect(fallbackRes.body.model).toBe('gemini-2.5-flash');
      expect(fallbackSpy).toHaveBeenCalledTimes(4);
    } finally {
      if (prevFallback === undefined) {
        delete process.env.GEMINI_FALLBACK_MODELS;
      } else {
        process.env.GEMINI_FALLBACK_MODELS = prevFallback;
      }
    }
  });
});
