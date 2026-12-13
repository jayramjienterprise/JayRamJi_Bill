import { AppError } from '../middleware/errorHandler';
import { env } from '../config/env';
import { fetchAuthorizedCloudinaryBuffer } from './cloudinary';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const IMAGE_FETCH_TIMEOUT_MS = 8000;

/**
 * Escapes all HTML-significant characters before template interpolation.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Validates that a remote asset or document URL strictly uses HTTPS and resolves to Cloudinary.
 * Blocks HTTP, file://, metadata IPs (169.254.169.254), localhost, private IPs, and arbitrary origins.
 */
export function isAllowedTrustedAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'res.cloudinary.com' || host.endsWith('.res.cloudinary.com');
  } catch {
    return false;
  }
}

export function detectImageMimeFromBuffer(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Returns true if the src attribute is either an allowlisted data:image URI or trusted Cloudinary HTTPS URL.
 */
export function isSafeRenderImageSrc(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  return isAllowedTrustedAssetUrl(trimmed);
}

/**
 * Fetches an asset image strictly from validated Data URI or trusted Cloudinary HTTPS origin,
 * enforces size/timeout/redirect/magic-byte constraints, and returns a local base64 Data URI.
 */
export async function fetchTrustedImageAsDataUri(
  rawUrl: string,
  roleLabel: string
): Promise<string | null> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  const dataMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataMatch) {
    const rawBuf = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
    if (rawBuf.length === 0 || rawBuf.length > MAX_IMAGE_BYTES) {
      throw new AppError(`Asset ${roleLabel} exceeds allowed image size bounds`, 400, 'CORRUPTED_ASSET');
    }
    const detected = detectImageMimeFromBuffer(rawBuf);
    if (!detected) {
      throw new AppError(`Asset ${roleLabel} contains corrupted or unsupported image data`, 400, 'CORRUPTED_ASSET');
    }
    return `data:${detected};base64,${rawBuf.toString('base64')}`;
  }

  if (!isAllowedTrustedAssetUrl(trimmed)) {
    throw new AppError(
      `Untrusted remote asset URL rejected for document ${roleLabel}`,
      400,
      'UNTRUSTED_ASSET_URL'
    );
  }

  const parsed = new URL(trimmed);
  if (env.NODE_ENV === 'test' && parsed.pathname.startsWith('/mock-cloud/')) {
    return null;
  }

  let rawBuffer: Buffer;
  const authFetched = await fetchAuthorizedCloudinaryBuffer(trimmed, {
    timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
    maxBytes: MAX_IMAGE_BYTES,
  });
  if (authFetched) {
    rawBuffer = authFetched.buffer;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(trimmed, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'error',
      });
      if (!res.ok) {
        throw new AppError(`Failed to load document ${roleLabel} (HTTP ${res.status})`, 502, 'ASSET_FETCH_FAILED');
      }
      const arrayBuf = await res.arrayBuffer();
      rawBuffer = Buffer.from(arrayBuf);
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        `Failed to fetch document ${roleLabel}: ${err?.name === 'AbortError' ? 'Timed out' : err?.message || 'Network error'}`,
        502,
        'ASSET_FETCH_FAILED'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  if (!rawBuffer || rawBuffer.length === 0 || rawBuffer.length > MAX_IMAGE_BYTES) {
    throw new AppError(`Document ${roleLabel} exceeds allowed image bounds`, 400, 'CORRUPTED_ASSET');
  }

  const mime = detectImageMimeFromBuffer(rawBuffer);
  if (!mime) {
    throw new AppError(
      `Document ${roleLabel} image bytes are corrupted or not a supported PNG/JPEG/WEBP format`,
      400,
      'CORRUPTED_ASSET'
    );
  }

  return `data:${mime};base64,${rawBuffer.toString('base64')}`;
}

export async function resolveRenderAssetsToDataUris<
  T extends
    | {
        logo?: { secureUrl?: string | null } | null;
        stamp?: { secureUrl?: string | null } | null;
        signature?: { secureUrl?: string | null } | null;
      }
    | null
    | undefined
>(assets: T): Promise<any> {
  if (!assets) return {};
  const resolved: any = { ...assets };

  if (assets.logo?.secureUrl) {
    const uri = await fetchTrustedImageAsDataUri(assets.logo.secureUrl, 'logo');
    resolved.logo = uri ? { secureUrl: uri } : null;
  }
  if (assets.stamp?.secureUrl) {
    const uri = await fetchTrustedImageAsDataUri(assets.stamp.secureUrl, 'stamp');
    resolved.stamp = uri ? { secureUrl: uri } : null;
  }
  if (assets.signature?.secureUrl) {
    const uri = await fetchTrustedImageAsDataUri(assets.signature.secureUrl, 'signature');
    resolved.signature = uri ? { secureUrl: uri } : null;
  }

  return resolved;
}

/**
 * Fetches a cached trusted PDF/PNG document buffer from Cloudinary with redirect blocking and timeouts.
 */
export async function fetchTrustedDocumentBuffer(rawUrl: string): Promise<Buffer | null> {
  if (!rawUrl || !isAllowedTrustedAssetUrl(rawUrl)) {
    return null;
  }
  const parsed = new URL(rawUrl);
  if (env.NODE_ENV === 'test' && parsed.pathname.startsWith('/mock-cloud/')) {
    return null;
  }

  const authFetched = await fetchAuthorizedCloudinaryBuffer(rawUrl, {
    timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
    maxBytes: 20 * 1024 * 1024,
  });
  if (authFetched) {
    return authFetched.buffer;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(rawUrl, {
      method: 'GET',
      signal: controller.signal,
      redirect: 'error',
    });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Locks down a Puppeteer Page before loading HTML for PDF/PNG rendering:
 * - Disables HTML script execution (static template output needs zero JS)
 * - Blocks all outbound HTTP/HTTPS/file/ws network requests from Chromium via request interception
 */
export async function hardenPuppeteerPage(page: any): Promise<void> {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (req: any) => {
    const url = String(req.url() || '');
    if (url === 'about:blank' || url.startsWith('data:')) {
      req.continue();
    } else {
      req.abort('blockedbyclient');
    }
  });
}

/**
 * Sanitizes filenames used in Content-Disposition headers to prevent header injection and traversal.
 */
export function sanitizeDownloadFilename(rawName: string, fallback: string): string {
  const cleaned = String(rawName || '')
    .replace(/[\r\n"\\\/]/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+/, '');
  return cleaned || fallback;
}
