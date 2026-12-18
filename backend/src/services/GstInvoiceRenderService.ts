import { AppError } from '../middleware/errorHandler';
import { IGstSummaryItem, SupplyType } from '../database/models/Invoice';
import { fetchAuthorizedCloudinaryBuffer } from './cloudinary';
import {
  GstPdfRenderInput,
  renderGstInvoiceHtml,
} from './templates/gst-invoice/template';

export const GST_TEMPLATE_VERSION = 'GST_PRETAX_V1';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const IMAGE_FETCH_TIMEOUT_MS = 8000;

export interface AssetUrlRef {
  assetId?: unknown;
  cloudinaryPublicId?: string | null;
  secureUrl?: string | null;
  deliveryType?: 'upload' | 'authenticated' | null;
}

export interface GstRenderOptions {
  requireSignature?: boolean;
  /** Optional custom asset fetcher for isolated offline tests */
  assetFetcher?: (url: string) => Promise<{ buffer: Buffer; contentType?: string }>;
}

/**
 * Verifies magic bytes of PNG, JPEG, or WEBP buffers cleanly.
 */
export function detectImageMimeFromBuffer(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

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
 * Validates that remote asset URLs originate strictly from allowed Cloudinary HTTPS origins (SSRF guard).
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

async function fetchTrustedImageAsDataUri(
  rawUrl: string,
  roleLabel: string,
  customFetcher?: (url: string) => Promise<{ buffer: Buffer; contentType?: string }>,
  assetHint?: AssetUrlRef | null
): Promise<string> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new AppError(`Missing URL for invoice ${roleLabel}`, 400, 'MISSING_ASSET_URL');
  }

  // Direct validated Data URI support
  const dataMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataMatch) {
    const rawBuf = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
    if (rawBuf.length === 0 || rawBuf.length > MAX_IMAGE_BYTES) {
      throw new AppError(`Invoice ${roleLabel} exceeds allowed image size bounds`, 400, 'CORRUPTED_ASSET');
    }
    const detected = detectImageMimeFromBuffer(rawBuf);
    if (!detected) {
      throw new AppError(`Invoice ${roleLabel} contains corrupted or unsupported image data`, 400, 'CORRUPTED_ASSET');
    }
    return `data:${detected};base64,${rawBuf.toString('base64')}`;
  }

  if (!isAllowedTrustedAssetUrl(trimmed)) {
    throw new AppError(
      `Untrusted remote asset URL rejected for invoice ${roleLabel}`,
      400,
      'UNTRUSTED_ASSET_URL'
    );
  }

  let rawBuffer: Buffer;

  if (customFetcher) {
    const fetched = await customFetcher(trimmed);
    rawBuffer = fetched.buffer;
  } else {
    const authFetched = await fetchAuthorizedCloudinaryBuffer(trimmed, {
      publicId: assetHint?.cloudinaryPublicId,
      deliveryType: assetHint?.deliveryType,
      resourceType: 'image',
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
          throw new AppError(
            `Failed to load invoice ${roleLabel} (HTTP ${res.status})`,
            502,
            'ASSET_FETCH_FAILED'
          );
        }
        const arrayBuf = await res.arrayBuffer();
        rawBuffer = Buffer.from(arrayBuf);
      } catch (err: any) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          `Failed to fetch invoice ${roleLabel}: ${err?.name === 'AbortError' ? 'Timed out' : err?.message || 'Network error'}`,
          502,
          'ASSET_FETCH_FAILED'
        );
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (!rawBuffer || rawBuffer.length === 0) {
    throw new AppError(`Invoice ${roleLabel} returned empty image data`, 400, 'CORRUPTED_ASSET');
  }
  if (rawBuffer.length > MAX_IMAGE_BYTES) {
    throw new AppError(`Invoice ${roleLabel} exceeds 5MB limit`, 400, 'ASSET_TOO_LARGE');
  }

  const mime = detectImageMimeFromBuffer(rawBuffer);
  if (!mime) {
    throw new AppError(
      `Invoice ${roleLabel} image bytes are corrupted or not a supported PNG/JPEG/WEBP format`,
      400,
      'CORRUPTED_ASSET'
    );
  }

  return `data:${mime};base64,${rawBuffer.toString('base64')}`;
}

export class GstInvoiceRenderService {
  /**
   * Builds authoritative pre-tax GST render payload and validates/embeds all historical images.
   * Never mutates financial figures or numbering counters.
   */
  public static async prepareRenderInput(
    invoice: any,
    options: GstRenderOptions = {}
  ): Promise<GstPdfRenderInput> {
    const { requireSignature = invoice.status !== 'DRAFT', assetFetcher } = options;

    const assets = invoice.assetSnapshot || {};
    const signatureUrl = assets.signature?.secureUrl || null;
    const stampUrl = assets.stamp?.secureUrl || null;
    const hasSignatoryAsset = Boolean(signatureUrl) || Boolean(stampUrl);
    if (requireSignature && !hasSignatoryAsset) {
      throw new AppError(
        'Active signature or stamp asset is required to generate GST invoice PDF',
        400,
        'SIGNATURE_REQUIRED'
      );
    }

    const [logoDataUri, signatureDataUri, stampDataUri] = await Promise.all([
      assets.logo?.secureUrl
        ? fetchTrustedImageAsDataUri(assets.logo.secureUrl, 'logo', assetFetcher, assets.logo)
        : Promise.resolve(null),
      signatureUrl
        ? fetchTrustedImageAsDataUri(signatureUrl, 'signature', assetFetcher, assets.signature)
        : Promise.resolve(null),
      stampUrl
        ? fetchTrustedImageAsDataUri(stampUrl, 'stamp', assetFetcher, assets.stamp)
        : Promise.resolve(null),
    ]);

    const items = (invoice.items || []).map((item: any, idx: number) => ({
      serialNumber: idx + 1,
      description: String(item.description || ''),
      hsnSac: item.hsnSac ?? null,
      quantity: Number(item.quantity || 0),
      uom: typeof item.uom === 'string' && item.uom.trim() ? item.uom.trim() : null,
      unitPriceMinor: Number(item.unitPriceMinor || 0),
      gstRateBps: Number(item.gstRateBps ?? 1800),
      taxableAmountMinor: Number(item.taxableAmountMinor || 0),
    }));

    const totals = invoice.totals || {};

    return {
      invoice: {
        id: invoice._id ? invoice._id.toString() : String(invoice.id || ''),
        invoiceNumber: invoice.invoiceNumber ?? null,
        invoiceDate: invoice.invoiceDate,
        status: invoice.status || 'DRAFT',
        supplyType: (invoice.supplyType || 'INTRA_STATE') as SupplyType,
        placeOfSupply: invoice.placeOfSupply || null,
        paymentTerms: invoice.paymentTerms ?? null,
        termsAndConditions: Array.isArray(invoice.termsAndConditions) ? invoice.termsAndConditions : [],
        notes: invoice.notes ?? null,
        amountInWords: invoice.amountInWords || '',
        totalTaxInWords: invoice.gstMetadata?.totalTaxInWords || null,
        cancellationReason: invoice.cancellationReason ?? null,
        revisionNumber: invoice.revisionNumber || 1,
      },
      business: invoice.businessSnapshot || {},
      customer: invoice.customerSnapshot || {},
      bankDetails: invoice.bankAccountSnapshot || null,
      assets: {
        logoDataUri,
        signatureDataUri,
        stampDataUri,
      },
      items,
      totals: {
        taxableAmountMinor: Number(totals.taxableAmountMinor || 0),
        taxes: Array.isArray(totals.taxes) ? totals.taxes : [],
        taxTotalMinor: Number(totals.taxTotalMinor || 0),
        roundingMinor: Number(totals.roundingMinor || 0),
        grandTotalMinor: Number(totals.grandTotalMinor || 0),
        gstSummary: (Array.isArray(totals.gstSummary) ? totals.gstSummary : []) as IGstSummaryItem[],
      },
    };
  }

  public static renderHtml(input: GstPdfRenderInput): string {
    return renderGstInvoiceHtml(input);
  }
}

export default GstInvoiceRenderService;
