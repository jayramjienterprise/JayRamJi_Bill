export interface CspBuildOptions {
  nodeEnv?: string;
  apiUrl?: string;
}

/**
 * Resolves explicit backend and Cloudinary origins permitted in img-src / connect-src.
 */
export function resolveConfiguredApiOrigins(options: CspBuildOptions = {}): string[] {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'production';
  const rawApiUrl = (options.apiUrl ?? process.env.NEXT_PUBLIC_API_URL ?? '').trim();

  const origins = new Set<string>([
    'https://backend.invoice.jayramjienterprise.in',
    'https://res.cloudinary.com',
  ]);

  if (rawApiUrl) {
    try {
      origins.add(new URL(rawApiUrl).origin);
    } catch {
      // Ignore malformed build-time URL string
    }
  }

  if (nodeEnv !== 'production') {
    origins.add('http://localhost:5000');
    origins.add('http://localhost:5015');
    origins.add('http://127.0.0.1:5000');
    origins.add('http://127.0.0.1:5015');
  }

  return Array.from(origins);
}

/**
 * Builds environment-aware Content-Security-Policy directives.
 * Allows `'unsafe-eval'` and localhost HMR WebSockets ONLY when NODE_ENV === 'development'.
 */
export function buildCspDirectives(options: CspBuildOptions = {}): string {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'production';
  const isDevelopment = nodeEnv === 'development';
  const allowedOrigins = resolveConfiguredApiOrigins({ nodeEnv, apiUrl: options.apiUrl }).join(' ');

  const scriptSrc = isDevelopment
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

  const connectSrc = isDevelopment
    ? `connect-src 'self' ${allowedOrigins} ws://localhost:* ws://127.0.0.1:* wss://localhost:* wss://127.0.0.1:*`
    : `connect-src 'self' ${allowedOrigins}`;

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${allowedOrigins}`,
    "font-src 'self' data:",
    connectSrc,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Returns Next.js security headers for the active runtime environment.
 */
export function buildSecurityHeaders(options: CspBuildOptions = {}) {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'production';
  const securityHeaders = [
    { key: 'Content-Security-Policy', value: buildCspDirectives({ nodeEnv, apiUrl: options.apiUrl }) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
  ];

  if (nodeEnv === 'production') {
    securityHeaders.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }

  return securityHeaders;
}
