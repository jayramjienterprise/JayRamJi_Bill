import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { isAllowedTrustedAssetUrl } from '../services/PdfSecurityHelper';

const FORBIDDEN_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OBJECT_DEPTH = 12;

/**
 * Escapes all regular-expression metacharacters so user search text is matched literally.
 */
export function escapeRegex(input: string): string {
  return String(input || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validates and normalizes a literal search query string.
 * Rejects arrays, nested operator objects, and overly long strings (> maxLength).
 */
export function parseLiteralSearch(raw: unknown, maxLength = 100): string | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new AppError('Search query must be a plain text string', 400, 'INVALID_SEARCH_QUERY');
  }
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }
  if (normalized.length > maxLength) {
    throw new AppError(`Search query cannot exceed ${maxLength} characters`, 400, 'SEARCH_TOO_LONG');
  }
  return normalized;
}

/**
 * Builds a case-insensitive literal-match RegExp safely from untrusted search text.
 */
export function buildLiteralSearchRegex(raw: unknown, maxLength = 100): RegExp | null {
  const literal = parseLiteralSearch(raw, maxLength);
  if (!literal) return null;
  return new RegExp(escapeRegex(literal), 'i');
}

/**
 * Validates that a value is a non-empty string representing a valid MongoDB ObjectId.
 */
export function assertValidObjectId(value: unknown, fieldName = 'id'): Types.ObjectId {
  if (typeof value !== 'string' || !Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName} identifier`, 400, 'INVALID_ID');
  }
  return new Types.ObjectId(value);
}

/**
 * Validates an optional query parameter as a primitive string (blocking Mongo operator objects)
 * and optionally checks against an allowlist of uppercase or exact values.
 */
export function parseStringQueryParam(
  raw: unknown,
  fieldName: string,
  allowedValues?: readonly string[],
  options: { upperCase?: boolean; maxLength?: number } = {}
): string | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new AppError(`Query parameter "${fieldName}" must be a string`, 400, 'INVALID_QUERY_PARAM');
  }
  let normalized = raw.trim();
  if (!normalized) return undefined;
  if (options.maxLength && normalized.length > options.maxLength) {
    throw new AppError(`Query parameter "${fieldName}" exceeds allowed length`, 400, 'INVALID_QUERY_PARAM');
  }
  if (options.upperCase) {
    normalized = normalized.toUpperCase();
  }
  if (allowedValues && !allowedValues.includes(normalized)) {
    throw new AppError(`Invalid value for "${fieldName}"`, 400, 'INVALID_QUERY_PARAM');
  }
  return normalized;
}

/**
 * Parses an optional boolean query string ('true' | 'false').
 */
export function parseBooleanQueryParam(raw: unknown, fieldName: string): boolean | undefined {
  const str = parseStringQueryParam(raw, fieldName);
  if (str === undefined) return undefined;
  if (str === 'true') return true;
  if (str === 'false') return false;
  throw new AppError(`Query parameter "${fieldName}" must be "true" or "false"`, 400, 'INVALID_QUERY_PARAM');
}

/**
 * Parses an optional date string query parameter cleanly, rejecting objects or invalid dates.
 */
export function parseDateQueryParam(raw: unknown, fieldName: string, endOfDayUtc = false): Date | undefined {
  const str = parseStringQueryParam(raw, fieldName, undefined, { maxLength: 64 });
  if (!str) return undefined;
  const isoCandidate = endOfDayUtc && /^\d{4}-\d{2}-\d{2}$/.test(str) ? `${str}T23:59:59.999Z` : str;
  const parsed = new Date(isoCandidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(`Invalid date format for "${fieldName}"`, 400, 'INVALID_DATE_RANGE');
  }
  return parsed;
}

/**
 * Enforces bounded pagination integers. Rejects negative numbers, NaN, objects, or unbounded limits.
 */
export function parsePaginationParams(
  query: Record<string, unknown>,
  options: { defaultLimit?: number; maxLimit?: number } = {}
): { page: number; limit: number; skip: number } {
  const defaultLimit = options.defaultLimit ?? 20;
  const maxLimit = options.maxLimit ?? 100;

  let page = 1;
  if (query.page !== undefined && query.page !== '') {
    if (typeof query.page !== 'string' && typeof query.page !== 'number') {
      throw new AppError('Pagination "page" must be a positive integer', 400, 'INVALID_PAGINATION');
    }
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 100_000) {
      throw new AppError('Pagination "page" must be a positive integer', 400, 'INVALID_PAGINATION');
    }
    page = parsedPage;
  }

  let limit = defaultLimit;
  if (query.limit !== undefined && query.limit !== '') {
    if (typeof query.limit !== 'string' && typeof query.limit !== 'number') {
      throw new AppError('Pagination "limit" must be a positive integer', 400, 'INVALID_PAGINATION');
    }
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > maxLimit) {
      throw new AppError(`Pagination "limit" must be an integer between 1 and ${maxLimit}`, 400, 'INVALID_PAGINATION');
    }
    limit = parsedLimit;
  }

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

/**
 * Resolves sort field and direction strictly from a static allowlist map.
 */
export function parseSortParams(
  query: Record<string, unknown>,
  allowedFields: Record<string, string>,
  defaultField: string,
  defaultOrder: 1 | -1 = -1
): Record<string, 1 | -1> {
  let sortKey = defaultField;
  if (query.sortBy !== undefined && query.sortBy !== '') {
    const rawSort = parseStringQueryParam(query.sortBy, 'sortBy', undefined, { maxLength: 64 });
    if (!rawSort || !Object.prototype.hasOwnProperty.call(allowedFields, rawSort)) {
      throw new AppError('Unsupported sortBy field requested', 400, 'INVALID_SORT_FIELD');
    }
    sortKey = allowedFields[rawSort];
  } else if (Object.prototype.hasOwnProperty.call(allowedFields, defaultField)) {
    sortKey = allowedFields[defaultField];
  }

  let sortOrder: 1 | -1 = defaultOrder;
  if (query.sortOrder !== undefined && query.sortOrder !== '') {
    const rawOrder = parseStringQueryParam(query.sortOrder, 'sortOrder', ['asc', 'desc'], { maxLength: 10 });
    sortOrder = rawOrder === 'asc' ? 1 : -1;
  }

  const sortCriteria: Record<string, 1 | -1> = { [sortKey]: sortOrder };
  if (sortKey !== 'createdAt') {
    sortCriteria.createdAt = -1;
  }
  return sortCriteria;
}

/**
 * Validates that a proof/document URL points either to an expected tenant-scoped Cloudinary path
 * or (strictly in test execution without real Cloudinary) a valid test-mode Cloudinary URL.
 */
export function validateTrustedProofUrl(rawUrl: string, businessId: string, publicId?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || !isAllowedTrustedAssetUrl(trimmed)) {
    throw new AppError(
      'Payment proof URL must originate from verified Cloudinary HTTPS storage',
      400,
      'INVALID_PROOF_URL'
    );
  }

  const parsed = new URL(trimmed);
  const pathStr = parsed.pathname;

  // Check if either URL path or publicId explicitly embeds a different businessId
  const pathBizMatch =
    pathStr.match(/\/businesses\/([a-f0-9]{24})\//i) ||
    pathStr.match(/mock_proof_([a-f0-9]{24})/i) ||
    (publicId ? String(publicId).match(/businesses\/([a-f0-9]{24})\//i) : null) ||
    (publicId ? String(publicId).match(/mock_proof_([a-f0-9]{24})/i) : null);

  if (pathBizMatch && pathBizMatch[1].toLowerCase() !== String(businessId).toLowerCase()) {
    throw new AppError(
      'Payment proof belongs to a different business workspace',
      403,
      'PROOF_BUSINESS_MISMATCH'
    );
  }

  const isIsolatedTestEnv = process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true';
  if (isIsolatedTestEnv) {
    return trimmed;
  }

  if (pathStr.includes('/mock-cloud/')) {
    throw new AppError(
      'Synthetic mock-cloud proof URLs are not allowed outside isolated test mode',
      400,
      'INVALID_PROOF_URL'
    );
  }

  const tenantSegment = `/businesses/${String(businessId)}/`;
  if (!pathStr.includes(tenantSegment)) {
    throw new AppError(
      'Payment proof URL does not belong to the active business workspace',
      403,
      'PROOF_BUSINESS_MISMATCH'
    );
  }

  return trimmed;
}

function inspectForUnsafeKeys(value: unknown, depth = 0): string | null {
  if (depth > MAX_OBJECT_DEPTH) {
    return 'Request payload exceeds maximum nesting depth';
  }
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = inspectForUnsafeKeys(value[i], depth + 1);
      if (err) return err;
    }
    return null;
  }

  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key.startsWith('$') || FORBIDDEN_PROTOTYPE_KEYS.has(key)) {
      return `Disallowed key "${key}" detected in request payload`;
    }
    const err = inspectForUnsafeKeys((value as Record<string, unknown>)[key], depth + 1);
    if (err) return err;
  }
  return null;
}

/**
 * Global defense-in-depth middleware rejecting MongoDB query operators ($gt, $ne, $where, etc.)
 * and prototype-pollution property keys anywhere in req.query or req.body.
 */
export function rejectUnsafeMongoKeysMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const queryViolation = inspectForUnsafeKeys(req.query);
  if (queryViolation) {
    return next(new AppError('Malformed query parameters rejected', 400, 'UNSAFE_QUERY_OPERATOR'));
  }

  const bodyViolation = inspectForUnsafeKeys(req.body);
  if (bodyViolation) {
    return next(new AppError('Malformed request payload rejected', 400, 'UNSAFE_PAYLOAD_OPERATOR'));
  }

  next();
}

export function extractOrCreateCorrelationId(req: Request): string {
  const headerVal = req.headers['x-correlation-id'] || req.headers['x-request-id'];
  if (typeof headerVal === 'string' && headerVal.trim() && headerVal.trim().length <= 128) {
    return headerVal.trim();
  }
  return crypto.randomUUID();
}
