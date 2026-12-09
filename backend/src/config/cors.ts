import { env } from './env';

/**
 * Normalizes an origin URL by trimming whitespace and stripping trailing slashes.
 */
export function normalizeOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('*')) {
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

/**
 * Builds the strict allowlist of configured browser origins for CORS and CSRF validation.
 */
export function getAllowedOrigins(): string[] {
  const origins = new Set<string>();

  const primary = normalizeOrigin(env.FRONTEND_URL || '');
  if (primary) {
    origins.add(primary);
  }

  if (env.ALLOWED_ORIGINS) {
    for (const candidate of env.ALLOWED_ORIGINS.split(',')) {
      const normalized = normalizeOrigin(candidate);
      if (normalized) {
        origins.add(normalized);
      }
    }
  }

  return Array.from(origins);
}

/**
 * Evaluates whether a request Origin belongs to the explicit allowlist.
 * Localhost origins are permitted ONLY outside production mode.
 */
export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return false;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;

  const allowed = getAllowedOrigins();
  if (allowed.includes(normalized)) {
    return true;
  }

  if (env.NODE_ENV !== 'production') {
    const parsed = new URL(normalized);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
  }

  return false;
}
