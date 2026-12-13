import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { Request } from 'express';
import { AppError } from '../middleware/errorHandler';
import { validateTrustedProofUrl } from '../utils/querySecurity';
import { UploadSession, IUploadSession } from '../database/models/UploadSession';
import { Asset } from '../database/models/Asset';
import { Types } from 'mongoose';

export type UploadPurpose = 'IMAGE_ONLY' | 'PROOF' | 'SCANNER' | 'CSV';

export interface ValidatedUploadResult {
  buffer: Buffer;
  originalFilename: string;
  sanitizedFilename: string;
  ext: string;
  mimeType: string;
  resourceType: 'image' | 'raw';
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  pageCount: number | null;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-

const PURPOSE_ALLOWLIST: Record<
  UploadPurpose,
  { extensions: string[]; mimes: string[]; defaultMaxBytes: number }
> = {
  IMAGE_ONLY: {
    extensions: ['png', 'jpg', 'jpeg', 'webp'],
    mimes: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'],
    defaultMaxBytes: 5 * 1024 * 1024,
  },
  PROOF: {
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'pdf'],
    mimes: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'],
    defaultMaxBytes: 10 * 1024 * 1024,
  },
  SCANNER: {
    extensions: ['png', 'jpg', 'jpeg', 'pdf'],
    mimes: ['image/png', 'image/jpeg', 'image/jpg', 'application/pdf'],
    defaultMaxBytes: 15 * 1024 * 1024,
  },
  CSV: {
    extensions: ['csv'],
    mimes: ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'],
    defaultMaxBytes: 2 * 1024 * 1024,
  },
};

export function sanitizeUploadedFilename(rawFilename?: string | null, forcedExt?: string): string {
  const baseRaw = String(rawFilename || '').replace(/\\/g, '/');
  const base = path.basename(baseRaw).trim();
  const rawNameNoExt = base.replace(/\.[^.]+$/, '');
  const cleanStem =
    rawNameNoExt
      .replace(/[\r\n\0]/g, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/_{2,}/g, '_')
      .replace(/^[._-]+/, '')
      .slice(0, 80) || `upload_${Date.now()}`;

  const rawExt = path.extname(base).replace(/^\./, '').toLowerCase();
  const safeExt = (forcedExt || rawExt || 'bin').replace(/[^a-z0-9]/g, '');
  return safeExt ? `${cleanStem}.${safeExt}` : cleanStem;
}

function normalizeMime(mime: string): string {
  const lower = String(mime || '').toLowerCase().trim().split(';')[0];
  if (lower === 'image/jpg') return 'image/jpeg';
  return lower;
}

function extToCanonicalMime(ext: string): string {
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'csv') return 'text/csv';
  return '';
}

function assertNoActiveExecutablePayload(buf: Buffer): void {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
    throw new AppError('Executable payloads are not permitted', 400, 'UNSUPPORTED_FILE_TYPE');
  }
  const headText = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.includes('<svg') ||
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<?php') ||
    headText.startsWith('#!')
  ) {
    throw new AppError('SVG, HTML, or script payloads are not permitted', 400, 'UNSUPPORTED_FILE_TYPE');
  }
}

export function detectAuthenticMime(buf: Buffer): string | null {
  if (!buf || buf.length < 4) return null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png';
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_MAGIC)) return 'image/jpeg';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  const searchLimit = Math.min(buf.length, 1024);
  if (buf.subarray(0, searchLimit).includes(PDF_MAGIC)) {
    return 'application/pdf';
  }
  return null;
}

/**
 * Creates a hardened Multer instance enforcing file size, part count, field count,
 * and pre-buffer extension/MIME filtering before buffering full files in memory.
 */
export function createBoundedMulter(options: {
  purpose: UploadPurpose;
  maxFileSizeBytes?: number;
  maxFiles?: number;
  maxFields?: number;
  maxFieldSizeBytes?: number;
  maxParts?: number;
}): multer.Multer {
  const allow = PURPOSE_ALLOWLIST[options.purpose];
  const maxFileSizeBytes = options.maxFileSizeBytes ?? allow.defaultMaxBytes;

  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileSizeBytes,
      files: options.maxFiles ?? 1,
      fields: options.maxFields ?? 15,
      fieldSize: options.maxFieldSizeBytes ?? 64 * 1024,
      parts: options.maxParts ?? 20,
      headerPairs: 50,
    },
    fileFilter: (_req: Request, file, cb) => {
      const ext = path.extname(String(file.originalname || '')).replace(/^\./, '').toLowerCase();
      const mime = normalizeMime(file.mimetype);

      if (ext === 'svg' || mime === 'image/svg+xml') {
        return cb(new AppError('SVG files are not permitted for security reasons', 400, 'UNSUPPORTED_FILE_TYPE'));
      }
      if (!ext || !allow.extensions.includes(ext)) {
        return cb(
          new AppError(
            `Unsupported file extension '.${ext || 'unknown'}'. Allowed: ${allow.extensions.join(', ').toUpperCase()}.`,
            400,
            'UNSUPPORTED_FILE_TYPE'
          )
        );
      }
      if (!mime || !allow.mimes.includes(mime)) {
        return cb(new AppError('Unsupported or inconsistent uploaded file MIME type', 400, 'UNSUPPORTED_FILE_TYPE'));
      }
      if (options.purpose !== 'CSV') {
        const expectedMime = extToCanonicalMime(ext);
        if (expectedMime && mime !== expectedMime) {
          return cb(
            new AppError(
              'Declared file extension does not match declared MIME content type',
              400,
              'FILE_SIGNATURE_MISMATCH'
            )
          );
        }
      }
      cb(null, true);
    },
  });
}

/**
 * Validates file signature, structural integrity, image bounds / EXIF stripping / re-encoding,
 * and PDF page/encryption constraints deterministically across all environments.
 */
export async function validateAndProcessUpload(
  file: Express.Multer.File | undefined,
  options: {
    purpose: UploadPurpose;
    maxSizeBytes?: number;
    maxPdfPages?: number;
    maxDimension?: number;
    maxPixels?: number;
    reencodeImages?: boolean;
  }
): Promise<ValidatedUploadResult> {
  if (!file || !file.buffer || file.buffer.length === 0 || file.size === 0) {
    throw new AppError('Uploaded file is missing or empty', 400, 'EMPTY_FILE');
  }

  const allow = PURPOSE_ALLOWLIST[options.purpose];
  const maxSizeBytes = options.maxSizeBytes ?? allow.defaultMaxBytes;
  if (file.buffer.length > maxSizeBytes || file.size > maxSizeBytes) {
    throw new AppError(
      `File size exceeds maximum limit of ${Math.round(maxSizeBytes / (1024 * 1024))}MB`,
      413,
      'FILE_TOO_LARGE'
    );
  }

  const rawExt = path.extname(String(file.originalname || '')).replace(/^\./, '').toLowerCase();
  if (!rawExt || !allow.extensions.includes(rawExt)) {
    throw new AppError(
      `Unsupported file extension. Allowed: ${allow.extensions.join(', ').toUpperCase()}`,
      400,
      'UNSUPPORTED_FILE_TYPE'
    );
  }

  const declaredMime = normalizeMime(file.mimetype);
  if (!allow.mimes.includes(declaredMime)) {
    throw new AppError('Unsupported file MIME type', 400, 'UNSUPPORTED_FILE_TYPE');
  }

  assertNoActiveExecutablePayload(file.buffer);

  if (options.purpose === 'CSV') {
    const cleanName = sanitizeUploadedFilename(file.originalname, 'csv');
    return {
      buffer: file.buffer,
      originalFilename: file.originalname,
      sanitizedFilename: cleanName,
      ext: 'csv',
      mimeType: 'text/csv',
      resourceType: 'raw',
      sizeBytes: file.buffer.length,
      sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
      width: null,
      height: null,
      pageCount: null,
    };
  }

  const detectedMime = detectAuthenticMime(file.buffer);
  const expectedMime = extToCanonicalMime(rawExt);
  if (!detectedMime || !allow.mimes.includes(detectedMime)) {
    throw new AppError(
      'File signature does not match an accepted PNG, JPEG, WEBP, or PDF format',
      400,
      'INVALID_FILE_SIGNATURE'
    );
  }
  if (detectedMime !== declaredMime || detectedMime !== expectedMime) {
    throw new AppError(
      'Uploaded file content signature conflicts with declared extension or MIME type',
      400,
      'FILE_SIGNATURE_MISMATCH'
    );
  }

  const cleanExt = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const sanitizedFilename = sanitizeUploadedFilename(file.originalname, cleanExt);

  if (detectedMime === 'application/pdf') {
    const maxPdfPages = options.maxPdfPages ?? 25;
    let pageCount = 0;
    try {
      const doc = await PDFDocument.load(file.buffer, { ignoreEncryption: false });
      pageCount = doc.getPageCount();
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('encrypt')) {
        throw new AppError('Password-protected or encrypted PDFs are not supported', 400, 'ENCRYPTED_PDF_NOT_SUPPORTED');
      }
      throw new AppError('Uploaded PDF is malformed or corrupted', 400, 'CORRUPTED_PDF');
    }

    if (pageCount < 1) {
      throw new AppError('Uploaded PDF contains no pages', 400, 'CORRUPTED_PDF');
    }
    if (pageCount > maxPdfPages) {
      throw new AppError(
        `Uploaded PDF has ${pageCount} pages, exceeding limit of ${maxPdfPages}`,
        400,
        'PDF_PAGE_LIMIT_EXCEEDED'
      );
    }

    return {
      buffer: file.buffer,
      originalFilename: file.originalname,
      sanitizedFilename,
      ext: 'pdf',
      mimeType: 'application/pdf',
      resourceType: 'raw',
      sizeBytes: file.buffer.length,
      sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
      width: null,
      height: null,
      pageCount,
    };
  }

  // Image validation & safe re-encoding via Sharp (blocks decompression bombs & strips EXIF metadata)
  const maxDimension = options.maxDimension ?? 8192;
  const maxPixels = options.maxPixels ?? 25_000_000;
  let outputBuffer = file.buffer;
  let imgWidth: number | null = null;
  let imgHeight: number | null = null;

  try {
    const pipeline = sharp(file.buffer, {
      limitInputPixels: maxPixels,
      failOn: 'error',
    });
    const meta = await pipeline.metadata();
    if (!meta.width || !meta.height || meta.width <= 0 || meta.height <= 0) {
      throw new AppError('Uploaded image has invalid dimensions', 400, 'CORRUPTED_IMAGE');
    }
    if (meta.width > maxDimension || meta.height > maxDimension || meta.width * meta.height > maxPixels) {
      throw new AppError(
        `Image dimensions (${meta.width}x${meta.height}) exceed safe limit (${maxDimension}px)`,
        400,
        'IMAGE_DIMENSIONS_EXCEEDED'
      );
    }
    imgWidth = meta.width;
    imgHeight = meta.height;

    const shouldReencode = options.reencodeImages !== false;
    if (shouldReencode) {
      const reencoder = sharp(file.buffer, { limitInputPixels: maxPixels, failOn: 'error' }).rotate();
      if (detectedMime === 'image/png') {
        outputBuffer = await reencoder.png({ compressionLevel: 6 }).toBuffer();
      } else if (detectedMime === 'image/jpeg') {
        outputBuffer = await reencoder.jpeg({ quality: 92, mozjpeg: false }).toBuffer();
      } else if (detectedMime === 'image/webp') {
        outputBuffer = await reencoder.webp({ quality: 90 }).toBuffer();
      }
      const postMeta = await sharp(outputBuffer, { limitInputPixels: maxPixels }).metadata();
      imgWidth = postMeta.width ?? imgWidth;
      imgHeight = postMeta.height ?? imgHeight;
    }
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('pixel limit')) {
      throw new AppError('Image resolution exceeds safe pixel limit', 400, 'IMAGE_DIMENSIONS_EXCEEDED');
    }
    throw new AppError('Uploaded image is corrupted or cannot be decoded safely', 400, 'CORRUPTED_IMAGE');
  }

  return {
    buffer: outputBuffer,
    originalFilename: file.originalname,
    sanitizedFilename,
    ext: cleanExt,
    mimeType: detectedMime,
    resourceType: 'image',
    sizeBytes: outputBuffer.length,
    sha256: crypto.createHash('sha256').update(outputBuffer).digest('hex'),
    width: imgWidth,
    height: imgHeight,
    pageCount: null,
  };
}

/**
 * Verifies a client-supplied payment proof reference is backed by an authorized,
 * non-revoked server-side UploadSession or Asset owned by the same business and
 * matches the target invoice/payment association.
 */
export async function verifyAuthorizedProofAttachment(params: {
  businessId: string;
  invoiceId?: string | null;
  paymentId?: string | null;
  proof: {
    publicId?: string | null;
    secureUrl?: string | null;
    format?: string | null;
    fileType?: string | null;
    uploadedAt?: string | Date | null;
  };
}): Promise<{
  safeSecureUrl: string;
  publicId: string | null;
  uploadSession: IUploadSession | null;
}> {
  const safeSecureUrl = validateTrustedProofUrl(
    String(params.proof?.secureUrl || ''),
    params.businessId,
    params.proof?.publicId
  );
  const publicId = params.proof?.publicId ? String(params.proof.publicId).trim() : null;

  const orClauses: Record<string, any>[] = [{ 'proof.secureUrl': safeSecureUrl }];
  if (publicId) {
    orClauses.push({ 'proof.publicId': publicId });
  }

  const session = await UploadSession.findOne({
    businessId: params.businessId,
    status: 'COMPLETED',
    revokedAt: null,
    $or: orClauses,
  });

  if (session) {
    if (params.invoiceId && session.invoiceId && String(session.invoiceId) !== String(params.invoiceId)) {
      throw new AppError(
        'Payment proof upload session is bound to a different invoice',
        403,
        'PROOF_INVOICE_MISMATCH'
      );
    }
    if (params.invoiceId && session.attachedInvoiceId && String(session.attachedInvoiceId) !== String(params.invoiceId)) {
      throw new AppError(
        'Payment proof has already been attached to another invoice',
        409,
        'PROOF_ALREADY_ATTACHED'
      );
    }
    if (session.attachedPaymentId) {
      if (!params.paymentId || String(session.attachedPaymentId) !== String(params.paymentId)) {
        throw new AppError(
          'Payment proof has already been attached to a different payment record',
          409,
          'PROOF_ALREADY_ATTACHED'
        );
      }
    }

    return {
      safeSecureUrl: session.proof?.secureUrl || safeSecureUrl,
      publicId: session.proof?.publicId || publicId,
      uploadSession: session,
    };
  }

  // Fallback check: Asset ownership record matching publicId / secureUrl in same business
  const assetMatch = await Asset.findOne({
    businessId: params.businessId,
    status: { $ne: 'REVOKED' },
    $or: [
      { secureUrl: safeSecureUrl },
      ...(publicId ? [{ cloudinaryPublicId: publicId }] : []),
    ],
  });

  if (assetMatch) {
    if (
      params.invoiceId &&
      assetMatch.parentEntityType === 'INVOICE' &&
      assetMatch.parentEntityId &&
      String(assetMatch.parentEntityId) !== String(params.invoiceId)
    ) {
      throw new AppError('Proof asset belongs to a different invoice', 403, 'PROOF_INVOICE_MISMATCH');
    }
    return {
      safeSecureUrl: assetMatch.secureUrl,
      publicId: assetMatch.cloudinaryPublicId,
      uploadSession: null,
    };
  }

  // Detect if proof belongs to another business's UploadSession / Asset to return explicit 403
  const crossBusinessSession = await UploadSession.findOne({
    $or: orClauses,
    businessId: { $ne: new Types.ObjectId(params.businessId) },
  }).lean();
  if (crossBusinessSession) {
    throw new AppError(
      'Payment proof belongs to a different business workspace',
      403,
      'PROOF_BUSINESS_MISMATCH'
    );
  }

  throw new AppError(
    'Payment proof is missing an authorized server-side upload record for this business',
    400,
    'UNVERIFIED_PROOF_OWNERSHIP'
  );
}

export async function markUploadSessionAttached(
  session: IUploadSession | null | undefined,
  params: { invoiceId?: string | Types.ObjectId | null; paymentId?: string | Types.ObjectId | null }
): Promise<void> {
  if (!session) return;
  const updateSet: Record<string, any> = {};
  if (params.invoiceId && !session.attachedInvoiceId) {
    updateSet.attachedInvoiceId = new Types.ObjectId(String(params.invoiceId));
  }
  if (params.paymentId && !session.attachedPaymentId) {
    updateSet.attachedPaymentId = new Types.ObjectId(String(params.paymentId));
  }
  if (Object.keys(updateSet).length > 0) {
    await UploadSession.updateOne({ _id: session._id }, { $set: updateSet });
  }
}
