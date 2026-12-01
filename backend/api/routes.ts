import { performance } from 'node:perf_hooks';
import multer from 'multer';
import { Router, type NextFunction, type Request, type Response } from 'express';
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
  ImageValidationError,
  MAX_IMAGE_FILE_SIZE_BYTES,
  analyzeImageryBodySchema,
  planNbvBodySchema,
  uploadImageMetadataSchema,
  validateUploadedImage,
} from '../validators/requestValidators.js';

export interface ApiRouterOptions {
  multimodalExecutor?: MultimodalModelExecutor;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
    files: 1,
  },
});

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    const gemini = getGeminiConfigStatus();
    res.json({
      status: 'ok',
      service: 'lifeline-backend',
      timestampIso: new Date().toISOString(),
      geminiConfigured: gemini.configured,
      geminiModel: gemini.model,
    });
  });

  router.get('/gemini/status', (_req: Request, res: Response) => {
    const gemini = getGeminiConfigStatus();
    res.json({
      configured: gemini.configured,
      model: gemini.model,
      mode: gemini.configured ? 'gemini_live_ready' : 'sample_demonstration_only',
    });
  });

  router.post(
    '/gemini/analyze-image',
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('image')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            next(
              new ImageValidationError(
                'FILE_TOO_LARGE',
                `Image file exceeds the ${MAX_IMAGE_FILE_SIZE_BYTES / (1024 * 1024)} MB maximum limit.`,
                413,
              ),
            );
            return;
          }
          next(new ImageValidationError('UPLOAD_ERROR', err.message, 400));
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
      const abortController = new AbortController();
      const onAborted = () => abortController.abort();
      req.on('aborted', onAborted);
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      try {
        const validationStart = performance.now();
        const validatedImage = validateUploadedImage(req.file);

        const parsedMeta = uploadImageMetadataSchema.safeParse(req.body ?? {});
        if (!parsedMeta.success) {
          res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'Invalid upload metadata.',
            issues: parsedMeta.error.issues,
          });
          return;
        }
        const validationMs = Math.round((performance.now() - validationStart) * 100) / 100;

        const result = await analyzeUploadedImageWithGemini(
          {
            ...validatedImage,
            metadata: parsedMeta.data,
            validationMs,
            abortSignal: abortController.signal,
          },
          options.multimodalExecutor,
        );

        if (!res.writableEnded) {
          res.setHeader('Server-Timing', `total;dur=${result.timings.totalBackendMs},gemini;dur=${result.timings.geminiApiMs}`);
          res.json(result);
        }
      } catch (err) {
        if (!res.writableEnded) {
          next(err);
        }
      } finally {
        req.off('aborted', onAborted);
      }
    },
  );

  router.post(
    '/gemini/analyze-imagery',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = analyzeImageryBodySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'Invalid imagery analysis payload.',
            issues: parsed.error.issues,
          });
          return;
        }
        const assessment = await analyzeImageryWithGemini(parsed.data);
        res.json(assessment);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/gemini/plan-nbv', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = planNbvBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Invalid Next-Best-View planning payload.',
          issues: parsed.error.issues,
        });
        return;
      }
      const plan = await generateNbvPlanWithGemini(parsed.data);
      res.json(plan);
    } catch (err) {
      next(err);
    }
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ImageValidationError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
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
        message: err.message,
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Unexpected backend error';
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message,
    });
  });

  return router;
}
