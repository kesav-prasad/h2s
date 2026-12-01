import 'dotenv/config';
import dns from 'node:dns';
import express, { type NextFunction, type Request, type Response } from 'express';

// Prefer IPv4 first so macOS Node fetch avoids IPv6 connection drops to Gemini APIs
dns.setDefaultResultOrder('ipv4first');
import cors from 'cors';
import { createApiRouter, type ApiRouterOptions } from './api/routes.js';
import { redactSensitiveText } from './validators/requestValidators.js';

const DEFAULT_PORT = 8787;
const DEFAULT_ALLOWED_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const JSON_BODY_LIMIT = '64kb';

export class CorsOriginError extends Error {
  readonly statusCode = 403;
  readonly code = 'CORS_ORIGIN_DENIED';

  constructor() {
    super('Origin not allowed by CORS policy.');
    this.name = 'CorsOriginError';
  }
}

export function resolvePort(rawPort = process.env.PORT): number {
  if (!rawPort) return DEFAULT_PORT;
  const parsed = Number(rawPort);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

function normalizeHttpOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim().replace(/\/$/, '');
  if (!trimmed || trimmed === '*' || trimmed.toLowerCase() === 'null') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(rawOrigin = process.env.CORS_ORIGIN): string[] {
  if (!rawOrigin || !rawOrigin.trim()) {
    return [...DEFAULT_ALLOWED_ORIGINS];
  }

  const configured = rawOrigin
    .split(',')
    .map(normalizeHttpOrigin)
    .filter((origin): origin is string => origin !== null);

  const expanded = new Set<string>(configured);
  for (const origin of configured) {
    if (origin.includes('://localhost:')) {
      expanded.add(origin.replace('://localhost:', '://127.0.0.1:'));
    } else if (origin.includes('://127.0.0.1:')) {
      expanded.add(origin.replace('://127.0.0.1:', '://localhost:'));
    }
  }

  return Array.from(expanded);
}

function applySecurityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
}

export function createApp(routerOptions?: ApiRouterOptions) {
  const app = express();
  const allowedOrigins = parseAllowedOrigins();

  app.disable('x-powered-by');
  app.use(applySecurityHeaders);

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser / same-origin requests without Origin header
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = normalizeHttpOrigin(origin);
        if (normalized && allowedOrigins.includes(normalized)) {
          callback(null, true);
          return;
        }
        callback(new CorsOriginError());
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
      credentials: false,
      maxAge: 600,
      optionsSuccessStatus: 204,
    }),
  );

  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use('/api', createApiRouter(routerOptions));

  app.use((_req: Request, res: Response) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: 'Resource not found.',
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      return;
    }

    if (err instanceof CorsOriginError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
      });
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

    const safeLog =
      err instanceof Error
        ? redactSensitiveText(`${err.name}: ${err.message}`, [process.env.GEMINI_API_KEY])
        : 'Non-Error exception thrown';
    console.error('[LIFELINE SERVER] Unhandled error:', safeLog);

    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal server error occurred.',
    });
  });

  return app;
}

const PORT = resolvePort();
const app = createApp();

// Start listener only when executed directly as server entrypoint
const isTestEnv = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
if (!isTestEnv) {
  const server = app.listen(PORT, () => {
    console.log(`[LIFELINE API] Listening on http://localhost:${PORT}/api`);
  });
  server.requestTimeout = 65_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
}
