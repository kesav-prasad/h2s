import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxTrackedClients?: number;
  enabled?: boolean;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_TRACKED_CLIENTS = 5_000;

function extractClientKey(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return ip.trim() || 'unknown';
}

function pruneExpiredBuckets(buckets: Map<string, RateLimitBucket>, now: number): void {
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
}

/**
 * Creates a bounded in-memory fixed-window rate limiter middleware to protect
 * expensive AI inference and upload endpoints from abuse and resource exhaustion.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const enabled = options.enabled ?? true;
  const windowMs = Math.max(1_000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const maxTrackedClients = Math.max(100, options.maxTrackedClients ?? DEFAULT_MAX_TRACKED_CLIENTS);
  const buckets = new Map<string, RateLimitBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!enabled) {
      next();
      return;
    }

    const now = Date.now();
    const key = extractClientKey(req);
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= maxTrackedClients) {
        pruneExpiredBuckets(buckets, now);
      }
      if (buckets.size >= maxTrackedClients) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = {
        count: 0,
        resetAt: now + windowMs,
      };
    } else {
      // Refresh insertion order for bounded LRU eviction
      buckets.delete(key);
    }

    bucket.count += 1;
    buckets.set(key, bucket);

    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    if (typeof res.setHeader === 'function') {
      res.setHeader('RateLimit-Limit', String(maxRequests));
      res.setHeader('RateLimit-Remaining', String(remaining));
      res.setHeader('RateLimit-Reset', String(resetSeconds));
    }

    if (bucket.count > maxRequests) {
      if (typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(resetSeconds));
      }
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please wait briefly before retrying.',
      });
      return;
    }

    next();
  };
}
