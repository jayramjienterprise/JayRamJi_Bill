import { Request, Response, NextFunction } from 'express';
import { isOriginAllowed } from '../config/cors';
import { AppError } from './errorHandler';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractRequestOrigin(req: Request): string | undefined {
  if (typeof req.headers.origin === 'string' && req.headers.origin.trim()) {
    return req.headers.origin.trim();
  }
  if (typeof req.headers.referer === 'string' && req.headers.referer.trim()) {
    try {
      return new URL(req.headers.referer).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Enforces CSRF protection for cookie-authenticated state-changing requests.
 * Requests authenticating purely with an Authorization Bearer header (and unauthenticated public requests)
 * are exempt from cookie CSRF checks.
 */
export function enforceCsrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  const hasBearerAuth = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const hasSessionCookie = Boolean(req.cookies?.token);

  if (!hasSessionCookie || hasBearerAuth) {
    return next();
  }

  const requestOrigin = extractRequestOrigin(req);
  if (!requestOrigin) {
    return next(
      new AppError(
        'Cross-site request blocked: Origin or Referer header is required for cookie-authenticated mutations.',
        403,
        'CSRF_ORIGIN_REQUIRED'
      )
    );
  }

  if (!isOriginAllowed(requestOrigin)) {
    return next(
      new AppError(
        `Cross-site request blocked from untrusted origin: ${requestOrigin}`,
        403,
        'CSRF_ORIGIN_FORBIDDEN'
      )
    );
  }

  const hasCustomAjaxHeader = Boolean(req.headers['x-requested-with']);
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const isJsonContentType = contentType.includes('application/json');

  if (!hasCustomAjaxHeader && !isJsonContentType) {
    return next(
      new AppError(
        'Cross-site request blocked: X-Requested-With or application/json header is required.',
        403,
        'CSRF_HEADER_REQUIRED'
      )
    );
  }

  next();
}
