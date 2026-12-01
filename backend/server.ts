import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createApiRouter } from './api/routes.js';

const PORT = Number(process.env.PORT ?? 8787);

export function parseAllowedOrigins(rawOrigin = process.env.CORS_ORIGIN): string[] {
  const defaults = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  if (!rawOrigin || !rawOrigin.trim()) {
    return defaults;
  }

  const configured = rawOrigin
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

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

export function createApp() {
  const app = express();
  const allowedOrigins = parseAllowedOrigins();

  app.use(
    cors({
      origin(origin, callback) {
        // Allow same-origin / non-browser requests (no Origin header) and matched local origins
        if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiRouter());
  return app;
}

const app = createApp();

// Start listener only when executed directly as server entrypoint
const isTestEnv = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
if (!isTestEnv) {
  app.listen(PORT, () => {
    console.log(`[LIFELINE API] Listening on http://localhost:${PORT}/api`);
  });
}
