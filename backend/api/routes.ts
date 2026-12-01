import { performance } from 'node:perf_hooks';
import multer from 'multer';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { createRateLimiter } from './rateLimiter.js';
import {
  GeminiApiError,
  GeminiCancelledError,
  GeminiInvalidResponseError,
  GeminiNotConfiguredError,
  GeminiRateLimitError,
  GeminiTimeoutError,
  analyzeImageryWithGemini,
  analyzeUploadedImageWithGemini,
  generateNbvPlanWithGemini,
  getGeminiConfigStatus,
  type MultimodalModelExecutor,
} from '../services/geminiService.js';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ImageValidationError,
  MAX_IMAGE_FILE_SIZE_BYTES,
  type AllowedImageMimeType,
  analyzeImageryBodySchema,
  isAllowedImageExtension,
  normalizeImageMimeType,
  planNbvBodySchema,
  redactSensitiveText,
  uploadImageMetadataSchema,
  validateUploadedImage,
} from '../validators/requestValidators.js';

export interface ApiRouterOptions {
  multimodalExecutor?: MultimodalModelExecutor;
  rateLimit?: {
    enabled?: boolean;
    windowMs?: number;
    inferenceMaxRequests?: number;
    statusMaxRequests?: number;
  };
}

const MAX_MULTIPART_FIELD_BYTES = 4 * 1024;
const MAX_MULTIPART_FIELDS = 10;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
    files: 1,
    fields: MAX_MULTIPART_FIELDS,
    fieldSize: MAX_MULTIPART_FIELD_BYTES,
    fieldNameSize: 100,
    parts: 15,
    headerPairs: 50,
  },
  fileFilter: (_req, file, callback) => {
    const normalizedMime = normalizeImageMimeType(file.mimetype || '');
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime as AllowedImageMimeType)) {
      callback(
        new ImageValidationError(
          'INVALID_IMAGE_TYPE',
          'Unsupported image MIME type. Only JPEG, PNG, and WebP images are accepted.',
          415,
        ),
      );
      return;
    }
    if (!isAllowedImageExtension(file.originalname, normalizedMime as AllowedImageMimeType)) {
      callback(
        new ImageValidationError(
          'INVALID_IMAGE_TYPE',
          `File extension does not match the declared ${normalizedMime} image format.`,
          415,
        ),
      );
      return;
    }
    callback(null, true);
  },
});

function parseRequestPayload<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  failureMessage: string,
  res: Response,
): z.infer<TSchema> | null {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: failureMessage,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'root',
        code: issue.code,
        message: issue.message,
      })),
    });
    return null;
  }
  return parsed.data;
}

function mapMulterError(err: multer.MulterError): ImageValidationError {
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new ImageValidationError(
        'FILE_TOO_LARGE',
        `Image file exceeds the ${MAX_IMAGE_FILE_SIZE_BYTES / (1024 * 1024)} MB maximum limit.`,
        413,
      );
    case 'LIMIT_FIELD_VALUE':
      return new ImageValidationError(
        'FIELD_TOO_LARGE',
        'Multipart metadata field exceeds maximum allowed length.',
        413,
      );
    case 'LIMIT_FILE_COUNT':
    case 'LIMIT_UNEXPECTED_FILE':
      return new ImageValidationError(
        'UPLOAD_ERROR',
        'Attach a single image file under field name "image".',
        400,
      );
    case 'LIMIT_FIELD_COUNT':
    case 'LIMIT_FIELD_KEY':
    case 'LIMIT_PART_COUNT':
      return new ImageValidationError(
        'UPLOAD_ERROR',
        'Multipart upload exceeds allowed field or part limits.',
        400,
      );
    default:
      return new ImageValidationError('UPLOAD_ERROR', 'Invalid multipart upload request.', 400);
  }
}

function requireMultipartContentType(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('multipart/form-data')) {
    res.status(415).json({
      error: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Content-Type must be multipart/form-data for image uploads.',
    });
    return;
  }
  next();
}

function requireJsonContentType(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('application/json')) {
    res.status(415).json({
      error: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Content-Type must be application/json.',
    });
    return;
  }
  next();
}

function attachRequestAbortSignal(
  req: Request,
  res: Response,
): { signal: AbortSignal; cleanup: () => void } {
  const abortController = new AbortController();

  const onAborted = () => {
    abortController.abort(new GeminiCancelledError('Client aborted HTTP request.'));
  };
  const onReqClose = () => {
    if (!req.complete) {
      abortController.abort(
        new GeminiCancelledError('Client closed request before upload completed.'),
      );
    }
  };
  const onResClose = () => {
    if (!res.writableEnded) {
      abortController.abort(
        new GeminiCancelledError('Client disconnected before response completed.'),
      );
    }
  };

  req.on('aborted', onAborted);
  req.on('close', onReqClose);
  res.on?.('close', onResClose);

  const cleanup = () => {
    req.off('aborted', onAborted);
    req.off('close', onReqClose);
    if (typeof res.off === 'function') {
      res.off('close', onResClose);
    } else if (typeof res.removeListener === 'function') {
      res.removeListener('close', onResClose);
    }
  };

  return { signal: abortController.signal, cleanup };
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();
  const rateLimitEnabled = options.rateLimit?.enabled ?? true;
  const rateLimitWindowMs = options.rateLimit?.windowMs ?? 60_000;

  const statusRateLimiter = createRateLimiter({
    enabled: rateLimitEnabled,
    windowMs: rateLimitWindowMs,
    maxRequests: options.rateLimit?.statusMaxRequests ?? 120,
  });

  const inferenceRateLimiter = createRateLimiter({
    enabled: rateLimitEnabled,
    windowMs: rateLimitWindowMs,
    maxRequests: options.rateLimit?.inferenceMaxRequests ?? 30,
  });

  router.get('/health', statusRateLimiter, (_req: Request, res: Response) => {
    const gemini = getGeminiConfigStatus();
    res.json({
      status: 'ok',
      service: 'lifeline-backend',
      timestampIso: new Date().toISOString(),
      geminiConfigured: gemini.configured,
      geminiModel: gemini.model,
    });
  });

  router.get('/gemini/status', statusRateLimiter, (_req: Request, res: Response) => {
    const gemini = getGeminiConfigStatus();
    res.json({
      configured: gemini.configured,
      model: gemini.model,
      fallbackModels: gemini.fallbackModels,
      mode: gemini.configured ? 'gemini_live_ready' : 'sample_demonstration_only',
    });
  });

  router.post(
    '/gemini/analyze-image',
    inferenceRateLimiter,
    requireMultipartContentType,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('image')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          next(mapMulterError(err));
          return;
        }
        if (err) {
          next(err);
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response, next: NextFunction) => {
      const { signal, cleanup } = attachRequestAbortSignal(req, res);

      try {
        const validationStart = performance.now();
        const validatedImage = validateUploadedImage(req.file);

        const metadata = parseRequestPayload(
          uploadImageMetadataSchema,
          req.body ?? {},
          'Invalid upload metadata.',
          res,
        );
        if (!metadata) {
          return;
        }
        const validationMs = Math.round((performance.now() - validationStart) * 100) / 100;

        const result = await analyzeUploadedImageWithGemini(
          {
            ...validatedImage,
            metadata,
            validationMs,
            abortSignal: signal,
          },
          options.multimodalExecutor,
        );

        if (!res.writableEnded) {
          res.setHeader(
            'Server-Timing',
            `total;dur=${result.timings.totalBackendMs},gemini;dur=${result.timings.geminiApiMs}`,
          );
          res.json(result);
        }
      } catch (err) {
        if (!res.writableEnded) {
          next(err);
        }
      } finally {
        cleanup();
      }
    },
  );

  router.post(
    '/gemini/analyze-imagery',
    inferenceRateLimiter,
    requireJsonContentType,
    async (req: Request, res: Response, next: NextFunction) => {
      const { signal, cleanup } = attachRequestAbortSignal(req, res);
      try {
        const payload = parseRequestPayload(
          analyzeImageryBodySchema,
          req.body,
          'Invalid imagery analysis payload.',
          res,
        );
        if (!payload) {
          return;
        }
        const assessment = await analyzeImageryWithGemini(payload, { abortSignal: signal });
        if (!res.writableEnded) {
          res.json(assessment);
        }
      } catch (err) {
        if (!res.writableEnded) {
          next(err);
        }
      } finally {
        cleanup();
      }
    },
  );

  router.post(
    '/gemini/plan-nbv',
    inferenceRateLimiter,
    requireJsonContentType,
    async (req: Request, res: Response, next: NextFunction) => {
      const { signal, cleanup } = attachRequestAbortSignal(req, res);
      try {
        const payload = parseRequestPayload(
          planNbvBodySchema,
          req.body,
          'Invalid Next-Best-View planning payload.',
          res,
        );
        if (!payload) {
          return;
        }
        const plan = await generateNbvPlanWithGemini(payload, { abortSignal: signal });
        if (!res.writableEnded) {
          res.json(plan);
        }
      } catch (err) {
        if (!res.writableEnded) {
          next(err);
        }
      } finally {
        cleanup();
      }
    },
  );

  router.use((_req: Request, res: Response) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: 'API endpoint not found.',
    });
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      return;
    }

    const bodyParserType =
      typeof err === 'object' && err !== null && 'type' in err
        ? (err as { type?: unknown }).type
        : undefined;

    if (bodyParserType === 'entity.parse.failed') {
      res.status(400).json({
        error: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      });
      return;
    }

    if (bodyParserType === 'entity.too.large') {
      res.status(413).json({
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the maximum allowed size.',
      });
      return;
    }

    if (err instanceof ImageValidationError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: redactSensitiveText(err.message, [process.env.GEMINI_API_KEY]),
      });
      return;
    }

    if (
      err instanceof GeminiNotConfiguredError ||
      err instanceof GeminiInvalidResponseError ||
      err instanceof GeminiRateLimitError ||
      err instanceof GeminiTimeoutError ||
      err instanceof GeminiCancelledError ||
      err instanceof GeminiApiError
    ) {
      res.status(err.statusCode).json({
        error: err.code,
        message: redactSensitiveText(err.message, [process.env.GEMINI_API_KEY]),
      });
      return;
    }

    const safeLog =
      err instanceof Error
        ? redactSensitiveText(`${err.name}: ${err.message}`, [process.env.GEMINI_API_KEY])
        : 'Non-Error exception thrown';
    console.error('[LIFELINE API] Unhandled route error:', safeLog);

    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal server error occurred.',
    });
  });

  return router;
}
