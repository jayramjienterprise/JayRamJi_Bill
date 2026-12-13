import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { extractRequestContext, recordSecurityEvent, sanitizeLoggedPath } from '../services/securityMonitor';

/**
 * Base custom application error class
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly details: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 500,
    errorCode = 'INTERNAL_SERVER_ERROR',
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Redacts connection strings, bearer tokens, secrets, and credential query fields from logs.
 */
export function redactSensitiveText(raw: string): string {
  return String(raw || '')
    .replace(/(mongodb(?:\+srv)?:\/\/)[^:\s]+:[^@\s]+@/gi, '$1***:***@')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/([a-zA-Z0-9_-]*(?:password|secret|token|apikey|api_key)\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]');
}

/**
 * Express error handler middleware with production error sanitization and correlation tracking.
 */
export function errorHandler(
  err: Error | AppError | any,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const isProd = env.NODE_ENV === 'production';
  const rawCorr = req.headers?.['x-correlation-id'] || req.headers?.['x-request-id'];
  const correlationId =
    typeof rawCorr === 'string' && rawCorr.trim() && rawCorr.trim().length <= 128
      ? rawCorr.trim()
      : crypto.randomUUID();

  let statusCode = 500;
  let errorCode = 'INTERNAL_SERVER_ERROR';
  let message = 'An unexpected error occurred';
  let details: Record<string, unknown> = {};

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    errorCode = err.errorCode;
    if (isProd && statusCode >= 500) {
      message = 'An internal service error occurred. Please try again later.';
      details = { correlationId };
    } else {
      message = err.message;
      details = isProd ? { ...err.details, correlationId } : err.details;
      if (isProd) {
        delete details.stack;
        delete details.originalMessage;
      }
    }
  } else if (err.name === 'ZodError' || err.constructor?.name === 'ZodError') {
    statusCode = 400;
    errorCode = 'VALIDATION_ERROR';
    message =
      err.issues && Array.isArray(err.issues)
        ? err.issues.map((i: any) => i.message).join(', ')
        : 'Validation failed';
    details = isProd
      ? {
          validationErrors: Array.isArray(err.issues)
            ? err.issues.map((i: any) => ({ path: i.path, message: i.message }))
            : [],
          correlationId,
        }
      : { validationErrors: err.issues || [] };
  } else if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      statusCode = 413;
      errorCode = 'FILE_TOO_LARGE';
      message = 'Uploaded file exceeds maximum permitted size limit';
    } else {
      statusCode = 400;
      errorCode = 'MULTIPART_LIMIT_EXCEEDED';
      message = 'Upload request exceeds multipart file, field, or part count limits';
    }
  } else if (err.name === 'ValidationError') {
    statusCode = 400;
    errorCode = 'VALIDATION_ERROR';
    message = 'Data validation failed';
    const validationDetails: Record<string, string> = {};
    if (err.errors) {
      for (const field of Object.keys(err.errors)) {
        validationDetails[field] = err.errors[field].message;
      }
    }
    details = isProd
      ? { validationErrors: validationDetails, correlationId }
      : { validationErrors: validationDetails };
  } else if (err.name === 'CastError') {
    statusCode = 400;
    errorCode = 'BAD_REQUEST';
    message = isProd
      ? 'Invalid identifier or parameter format'
      : `Invalid data format for path: ${err.path}`;
    details = isProd ? { field: err.path, correlationId } : { field: err.path };
  } else if (err.code === 11000) {
    statusCode = 409;
    errorCode = 'CONFLICT';
    message = 'A resource with these details already exists';
    details = isProd ? { correlationId } : {};
  } else if (err?.type === 'entity.parse.failed') {
    statusCode = 400;
    errorCode = 'INVALID_JSON';
    message = 'Malformed JSON request body';
    details = isProd ? { correlationId } : {};
  } else {
    statusCode = 500;
    errorCode = 'INTERNAL_SERVER_ERROR';
    if (isProd) {
      message = 'An unexpected internal error occurred. Please contact support with the correlation ID.';
      details = { correlationId };
    } else {
      message = err.message || message;
      details = {
        originalMessage: err.message,
        stack: err.stack,
        correlationId,
      };
    }
  }

  const safeLogMessage = redactSensitiveText(sanitizeLoggedPath(err?.message || message));
  const safePath = sanitizeLoggedPath(req.originalUrl || req.url);
  console.error(`[Error Handler] [${correlationId}] ${errorCode} (${statusCode}) ${safePath}: ${safeLogMessage}`);
  if (err?.stack) {
    console.error(redactSensitiveText(err.stack));
  }

  const uploadSecurityCodes = new Set([
    'UNSUPPORTED_FILE_TYPE',
    'INVALID_FILE_SIGNATURE',
    'FILE_SIGNATURE_MISMATCH',
    'ENCRYPTED_PDF_NOT_SUPPORTED',
    'CORRUPTED_IMAGE',
    'CORRUPTED_PDF',
    'IMAGE_DIMENSIONS_EXCEEDED',
    'FILE_TOO_LARGE',
    'MULTIPART_LIMIT_EXCEEDED',
  ]);
  if (uploadSecurityCodes.has(errorCode)) {
    const ctx = extractRequestContext(req);
    recordSecurityEvent({
      businessId: req.businessId || null,
      actorId: (req as any).user?._id || null,
      category: 'UPLOAD',
      eventType: 'SUSPICIOUS_UPLOAD_REJECTED',
      severity: 'MEDIUM',
      clientIp: ctx.clientIp,
      correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode,
      summary: `Upload rejected with ${errorCode}: ${safeLogMessage.slice(0, 200)}`,
    }).catch(() => {});
  } else if (
    statusCode >= 500 &&
    errorCode !== 'RATE_LIMIT_STORAGE_UNAVAILABLE'
  ) {
    const ctx = extractRequestContext(req);
    recordSecurityEvent({
      businessId: req.businessId || null,
      actorId: (req as any).user?._id || null,
      category: errorCode.includes('CLOUD') || errorCode === 'BAD_GATEWAY' ? 'UPLOAD' : 'SYSTEM',
      eventType: errorCode.includes('CLOUD') || errorCode === 'BAD_GATEWAY' ? 'STORAGE_FAILURE' : 'INTERNAL_ERROR',
      severity: 'HIGH',
      clientIp: ctx.clientIp,
      correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode,
      summary: `${errorCode} (${statusCode}) encountered`,
    }).catch(() => {});
  }

  res.status(statusCode).json({
    success: false,
    correlationId,
    error: {
      code: errorCode,
      message,
      details,
    },
  });
}
export default errorHandler;
