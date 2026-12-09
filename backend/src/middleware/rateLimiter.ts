import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}

export interface ManagedRateLimiter {
  (req: Request, res: Response, next: NextFunction): void;
  reset: () => void;
}

const registeredLimiters: ManagedRateLimiter[] = [];

/**
 * Extracts a client IP identifier safely from Express (respecting trust proxy).
 */
export function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Creates a lightweight in-memory fixed-window rate limiter middleware.
 * Note: For horizontally scaled multi-instance deployments, replace the backing Map with a shared Redis store.
 */
export function createRateLimiter(options: RateLimiterOptions): ManagedRateLimiter {
  const store = new Map<string, RateLimitEntry>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupTimer.unref();

  const middleware = ((req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyGenerator ? options.keyGenerator(req) : `${options.name}:${getClientIp(req)}`;
    const now = Date.now();

    let entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      store.set(key, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, options.max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(retryAfterSec));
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
  }) as ManagedRateLimiter;

  middleware.reset = () => {
    store.clear();
  };

  registeredLimiters.push(middleware);
  return middleware;
}

export function resetAllRateLimiters(): void {
  for (const limiter of registeredLimiters) {
    limiter.reset();
  }
}

export const loginAccountRateLimiter = createRateLimiter({
  name: 'login-account',
  windowMs: 15 * 60 * 1000,
  max: 10,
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
  message: 'Too many login attempts from this IP. Please try again later.',
});

export const registerRateLimiter = createRateLimiter({
  name: 'register-ip',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many registration requests. Please try again later.',
});

export const forgotPasswordAccountRateLimiter = createRateLimiter({
  name: 'forgot-pw-account',
  windowMs: 15 * 60 * 1000,
  max: 5,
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
  message: 'Too many password reset requests from this IP. Please try again later.',
});

export const resetPasswordRateLimiter = createRateLimiter({
  name: 'reset-pw-ip',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many password reset attempts. Please try again later.',
});

export const publicShareRateLimiter = createRateLimiter({
  name: 'public-share',
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many requests to public invoice links. Please try again shortly.',
});

export const publicPdfRateLimiter = createRateLimiter({
  name: 'public-pdf',
  windowMs: 60 * 1000,
  max: 20,
  message: 'Too many public document download requests. Please wait a minute and try again.',
});

export const publicUploadRateLimiter = createRateLimiter({
  name: 'public-upload',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many public upload attempts. Please try again later.',
});
