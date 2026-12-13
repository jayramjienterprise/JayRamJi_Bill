import crypto from 'crypto';
import mongoose from 'mongoose';
import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';
import { RateLimitBucket } from '../database/models/RateLimitBucket';
import { env } from '../config/env';
import { extractRequestContext, recordSecurityEvent } from '../services/securityMonitor';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export type RateLimitFailureMode = 'fail-closed' | 'bounded-fallback';

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  message?: string;
  failureMode?: RateLimitFailureMode;
  keyGenerator?: (req: Request) => string;
}

export interface ManagedRateLimiter {
  (req: Request, res: Response, next: NextFunction): Promise<void>;
  reset: () => void;
}

const registeredLimiters: ManagedRateLimiter[] = [];
let testEpoch = 0;

/**
 * Extracts and normalizes a client IP address safely from Express (respecting configured trust proxy hops).
 * Strips IPv4-mapped IPv6 prefixes (`::ffff:`) so dual-stack callers share a single IP identity.
 */
export function getClientIp(req: Request): string {
  const raw = String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
  if (raw.startsWith('::ffff:')) {
    return raw.slice(7) || 'unknown';
  }
  return raw || 'unknown';
}

function hashRateLimitKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function incrementMongoBucket(
  bucketKeyHash: string,
  limiterName: string,
  windowStartMs: number,
  windowMs: number
): Promise<number> {
  const expireAt = new Date(windowStartMs + windowMs + 60_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const updated = await RateLimitBucket.findOneAndUpdate(
        { keyHash: bucketKeyHash },
        {
          $inc: { count: 1 },
          $setOnInsert: {
            limiter: limiterName,
            windowStartMs,
            expireAt,
          },
        },
        { upsert: true, new: true }
      );
      if (updated && typeof updated.count === 'number') {
        return updated.count;
      }
      return 1;
    } catch (err: any) {
      if (err?.code === 11000 && attempt === 0) {
        continue;
      }
      throw err;
    }
  }
  return 1;
}

/**
 * Creates a MongoDB-backed distributed fixed-window rate limiter middleware.
 * Uses atomic `$inc` + TTL cleanup across instances, with explicit `fail-closed`
 * vs bounded emergency fallback semantics if shared rate-limit storage becomes unavailable.
 */
export function createRateLimiter(options: RateLimiterOptions): ManagedRateLimiter {
  const fallbackStore = new Map<string, RateLimitEntry>();
  const failureMode: RateLimitFailureMode = options.failureMode || 'bounded-fallback';

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of fallbackStore.entries()) {
      if (entry.resetAt <= now) {
        fallbackStore.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupTimer.unref();

  const applyFallback = (keyHash: string, now: number): { count: number; maxAllowed: number; resetAt: number } => {
    let entry = fallbackStore.get(keyHash);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      fallbackStore.set(keyHash, entry);
    }
    entry.count += 1;
    const boundedMax = Math.max(1, Math.ceil(options.max / 3));
    return { count: entry.count, maxAllowed: boundedMax, resetAt: entry.resetAt };
  };

  const middleware = (async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawKey = options.keyGenerator
        ? options.keyGenerator(req)
        : `${options.name}:${getClientIp(req)}`;
      const now = Date.now();
      const windowStartMs = Math.floor(now / options.windowMs) * options.windowMs;
      const resetAt = windowStartMs + options.windowMs;
      const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));

      const isIsolatedTestEpoch =
        process.env.NODE_ENV === 'test' && process.env.DISTRIBUTED_RATE_LIMIT_SHARED !== 'true';
      const epochSalt = isIsolatedTestEpoch ? `:epoch-${testEpoch}` : '';
      const bucketKeyHash = hashRateLimitKey(`${options.name}:${windowStartMs}:${rawKey}${epochSalt}`);

      let count = 0;
      let effectiveMax = options.max;

      const useMongo = env.RATE_LIMIT_STORE === 'mongodb';
      if (useMongo) {
        try {
          if (mongoose.connection.readyState !== 1) {
            throw new Error('MongoDB rate-limit store disconnected');
          }
          count = await incrementMongoBucket(bucketKeyHash, options.name, windowStartMs, options.windowMs);
        } catch (storageErr: any) {
          const ctx = extractRequestContext(req);
          recordSecurityEvent({
            category: 'RATE_LIMIT',
            eventType: 'RATE_LIMIT_STORAGE_FAILURE',
            severity: failureMode === 'fail-closed' ? 'HIGH' : 'MEDIUM',
            clientIp: ctx.clientIp,
            correlationId: ctx.correlationId,
            path: ctx.path,
            method: ctx.method,
            statusCode: 503,
            summary: `Shared rate-limit store error for ${options.name} (${failureMode}): ${storageErr?.message || 'unavailable'}`,
          }).catch(() => {});

          if (failureMode === 'fail-closed') {
            res.setHeader('Retry-After', '30');
            return next(
              new AppError(
                'Rate-limit protection service is temporarily unavailable. Please retry shortly.',
                503,
                'RATE_LIMIT_STORAGE_UNAVAILABLE'
              )
            );
          }
          const fb = applyFallback(bucketKeyHash, now);
          count = fb.count;
          effectiveMax = fb.maxAllowed;
        }
      } else {
        const fb = applyFallback(bucketKeyHash, now);
        count = fb.count;
        effectiveMax = options.max;
      }

      const remaining = Math.max(0, effectiveMax - count);
      res.setHeader('X-RateLimit-Limit', String(effectiveMax));
      res.setHeader('X-RateLimit-Remaining', String(remaining));

      if (count > effectiveMax) {
        res.setHeader('Retry-After', String(retryAfterSec));
        const ctx = extractRequestContext(req);
        recordSecurityEvent({
          businessId: req.businessId || null,
          actorId: (req as any).user?._id || null,
          category: 'RATE_LIMIT',
          eventType: 'RATE_LIMIT_EXCEEDED',
          severity: 'MEDIUM',
          clientIp: ctx.clientIp,
          correlationId: ctx.correlationId,
          path: ctx.path,
          method: ctx.method,
          statusCode: 429,
          summary: `Rate limit exceeded for policy ${options.name}`,
        }).catch(() => {});

        return next(
          new AppError(
            options.message || 'Too many requests. Please try again later.',
            429,
            'RATE_LIMIT_EXCEEDED',
            { retryAfterSeconds: retryAfterSec }
          )
        );
      }

      next();
    } catch (err) {
      next(err);
    }
  }) as ManagedRateLimiter;

  middleware.reset = () => {
    fallbackStore.clear();
  };

  registeredLimiters.push(middleware);
  return middleware;
}

export function resetAllRateLimiters(): void {
  testEpoch += 1;
  for (const limiter of registeredLimiters) {
    limiter.reset();
  }
  if (mongoose.connection.readyState === 1 && process.env.NODE_ENV === 'test') {
    RateLimitBucket.deleteMany({}).catch(() => {});
  }
}

export const loginAccountRateLimiter = createRateLimiter({
  name: 'login-account',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failureMode: 'fail-closed',
  message: 'Too many login attempts for this account. Please wait 15 minutes and try again.',
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anonymous';
    return `login:${getClientIp(req)}:${email}`;
  },
});

export const loginIpRateLimiter = createRateLimiter({
  name: 'login-ip',
  windowMs: 15 * 60 * 1000,
  max: 30,
  failureMode: 'fail-closed',
  message: 'Too many login attempts from this IP. Please try again later.',
});

export const registerRateLimiter = createRateLimiter({
  name: 'register-ip',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failureMode: 'fail-closed',
  message: 'Too many registration requests. Please try again later.',
});

export const forgotPasswordAccountRateLimiter = createRateLimiter({
  name: 'forgot-pw-account',
  windowMs: 15 * 60 * 1000,
  max: 5,
  failureMode: 'fail-closed',
  message: 'Too many password reset requests. Please try again later.',
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anonymous';
    return `forgot:${getClientIp(req)}:${email}`;
  },
});

export const forgotPasswordIpRateLimiter = createRateLimiter({
  name: 'forgot-pw-ip',
  windowMs: 15 * 60 * 1000,
  max: 20,
  failureMode: 'fail-closed',
  message: 'Too many password reset requests from this IP. Please try again later.',
});

export const resetPasswordRateLimiter = createRateLimiter({
  name: 'reset-pw-ip',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failureMode: 'fail-closed',
  message: 'Too many password reset attempts. Please try again later.',
});

export const twoFactorVerifyRateLimiter = createRateLimiter({
  name: '2fa-verify',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failureMode: 'fail-closed',
  message: 'Too many two-factor authentication verification attempts. Please try again later.',
  keyGenerator: (req) => {
    const actor = String((req as any).user?._id || '').trim();
    const challengeHash =
      typeof req.body?.challengeToken === 'string'
        ? hashRateLimitKey(req.body.challengeToken).slice(0, 16)
        : 'no-chal';
    return `2fa:${getClientIp(req)}:${actor || challengeHash}`;
  },
});

export const recoveryCodeRateLimiter = createRateLimiter({
  name: 'recovery-verify',
  windowMs: 15 * 60 * 1000,
  max: 5,
  failureMode: 'fail-closed',
  message: 'Too many recovery code attempts. Please wait 15 minutes and try again.',
  keyGenerator: (req) => {
    const actor = String((req as any).user?._id || '').trim();
    const challengeHash =
      typeof req.body?.challengeToken === 'string'
        ? hashRateLimitKey(req.body.challengeToken).slice(0, 16)
        : 'no-chal';
    return `recov:${getClientIp(req)}:${actor || challengeHash}`;
  },
});

export const reauthRateLimiter = createRateLimiter({
  name: 'reauth',
  windowMs: 15 * 60 * 1000,
  max: 15,
  failureMode: 'fail-closed',
  message: 'Too many re-authentication attempts. Please wait before trying again.',
  keyGenerator: (req) => `reauth:${getClientIp(req)}:${String((req as any).user?._id || 'anon')}`,
});

export const publicShareRateLimiter = createRateLimiter({
  name: 'public-share',
  windowMs: 60 * 1000,
  max: 60,
  failureMode: 'bounded-fallback',
  message: 'Too many requests to public invoice links. Please try again shortly.',
  keyGenerator: (req) => {
    const tokenHash = req.params?.token ? hashRateLimitKey(String(req.params.token)).slice(0, 16) : 'none';
    return `pub-share:${getClientIp(req)}:${tokenHash}`;
  },
});

export const publicPdfRateLimiter = createRateLimiter({
  name: 'public-pdf',
  windowMs: 60 * 1000,
  max: 20,
  failureMode: 'bounded-fallback',
  message: 'Too many public document download requests. Please wait a minute and try again.',
  keyGenerator: (req) => {
    const tokenHash = req.params?.token ? hashRateLimitKey(String(req.params.token)).slice(0, 16) : 'none';
    return `pub-pdf:${getClientIp(req)}:${tokenHash}`;
  },
});

export const publicUploadRateLimiter = createRateLimiter({
  name: 'public-upload',
  windowMs: 15 * 60 * 1000,
  max: 20,
  failureMode: 'fail-closed',
  message: 'Too many public upload attempts. Please try again later.',
  keyGenerator: (req) => {
    const tokenHash = req.params?.token ? hashRateLimitKey(String(req.params.token)).slice(0, 16) : 'none';
    return `pub-up:${getClientIp(req)}:${tokenHash}`;
  },
});

export const authenticatedUploadRateLimiter = createRateLimiter({
  name: 'auth-upload',
  windowMs: 15 * 60 * 1000,
  max: 45,
  failureMode: 'bounded-fallback',
  message: 'Too many file uploads. Please wait before uploading additional files.',
  keyGenerator: (req) => `auth-up:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});

export const scannerUploadRateLimiter = createRateLimiter({
  name: 'scanner-upload',
  windowMs: 15 * 60 * 1000,
  max: 25,
  failureMode: 'bounded-fallback',
  message: 'Too many purchase bill scanner requests. Please try again shortly.',
  keyGenerator: (req) => `scan-up:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});

export const uploadSessionStatusRateLimiter = createRateLimiter({
  name: 'upload-session-status',
  windowMs: 60 * 1000,
  max: 180,
  failureMode: 'bounded-fallback',
  message: 'Too many upload session status polls. Please slow down.',
  keyGenerator: (req) => `sess-poll:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});

export const privateDocumentRateLimiter = createRateLimiter({
  name: 'private-doc-access',
  windowMs: 60 * 1000,
  max: 80,
  failureMode: 'bounded-fallback',
  message: 'Too many document retrieval requests. Please wait a minute and try again.',
  keyGenerator: (req) => `priv-doc:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});

export const analyticsExportRateLimiter = createRateLimiter({
  name: 'analytics-export',
  windowMs: 15 * 60 * 1000,
  max: 30,
  failureMode: 'bounded-fallback',
  message: 'Too many analytics export requests. Please wait before exporting again.',
  keyGenerator: (req) => `an-exp:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});

export const sensitiveMutationRateLimiter = createRateLimiter({
  name: 'sensitive-mutation',
  windowMs: 15 * 60 * 1000,
  max: 30,
  failureMode: 'bounded-fallback',
  message: 'Too many administrative security or payment-account updates. Please try again shortly.',
  keyGenerator: (req) => `sens-mut:${String((req as any).user?._id || getClientIp(req))}:${String(req.businessId || 'none')}`,
});
