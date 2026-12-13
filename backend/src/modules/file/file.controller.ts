import { Request, Response, NextFunction } from 'express';
import { Asset } from '../../database/models/Asset';
import { Payment } from '../../database/models/Payment';
import Purchase from '../../database/models/Purchase';
import { PurchaseDraft } from '../../database/models/PurchaseDraft';
import { UploadSession } from '../../database/models/UploadSession';
import { AppError } from '../../middleware/errorHandler';
import { assertValidObjectId } from '../../utils/querySecurity';
import { fetchAuthorizedCloudinaryBuffer } from '../../services/cloudinary';
import { isAllowedTrustedAssetUrl, sanitizeDownloadFilename } from '../../services/PdfSecurityHelper';

async function fetchStoredBytes(params: {
  secureUrl: string;
  publicId?: string | null;
  resourceType?: 'image' | 'raw' | null;
  deliveryType?: 'upload' | 'authenticated' | null;
  format?: string | null;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const { secureUrl, publicId, resourceType, deliveryType, format } = params;
  if (!secureUrl) {
    throw new AppError('File URL is unavailable', 404, 'FILE_NOT_FOUND');
  }

  const dataMatch = secureUrl.match(/^data:([a-zA-Z0-9+.-]+\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (dataMatch) {
    return {
      contentType: dataMatch[1],
      buffer: Buffer.from(dataMatch[2], 'base64'),
    };
  }

  if (!isAllowedTrustedAssetUrl(secureUrl)) {
    throw new AppError('Untrusted storage reference rejected', 403, 'UNTRUSTED_FILE_URL');
  }

  const fetched = await fetchAuthorizedCloudinaryBuffer(secureUrl, {
    publicId,
    resourceType,
    deliveryType,
    format,
    timeoutMs: 10000,
    maxBytes: 25 * 1024 * 1024,
  });
  if (!fetched) {
    throw new AppError('Stored file content could not be retrieved securely', 404, 'FILE_UNAVAILABLE');
  }

  const inferredMime =
    fetched.contentType ||
    (format === 'pdf' || resourceType === 'raw'
      ? 'application/pdf'
      : format === 'webp'
        ? 'image/webp'
        : format === 'jpg' || format === 'jpeg'
          ? 'image/jpeg'
          : 'image/png');

  return {
    buffer: fetched.buffer,
    contentType: inferredMime,
  };
}

function sendProtectedFileStream(
  res: Response,
  buffer: Buffer,
  contentType: string,
  filename: string,
  download = false
): void {
  const safeName = sanitizeDownloadFilename(filename, 'document');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.send(buffer);
}

/**
 * Authorized Asset Retrieval
 * GET /api/files/assets/:assetId
 */
export async function streamAuthorizedAsset(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const assetId = assertValidObjectId(req.params.assetId, 'assetId');
    const asset = await Asset.findOne({
      _id: assetId,
      businessId: req.businessId,
      status: { $ne: 'REVOKED' },
    });

    if (!asset) {
      return next(new AppError('Asset not found in active business workspace', 404, 'ASSET_NOT_FOUND'));
    }

    const { buffer, contentType } = await fetchStoredBytes({
      secureUrl: asset.secureUrl,
      publicId: asset.cloudinaryPublicId,
      resourceType: (asset.resourceType as 'image' | 'raw') || 'image',
      deliveryType: (asset.deliveryType as 'upload' | 'authenticated') || (asset.secureUrl.includes('/authenticated/') ? 'authenticated' : 'upload'),
      format: asset.format || 'png',
    });

    const filename = asset.sanitizedFilename || `${asset.type.toLowerCase()}.${asset.format || 'png'}`;
    sendProtectedFileStream(res, buffer, contentType, filename, req.query.download === 'true');
  } catch (err) {
    next(err);
  }
}

/**
 * Authorized Customer Payment Proof Retrieval
 * GET /api/files/proofs/:paymentId
 */
export async function streamAuthorizedPaymentProof(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const paymentId = assertValidObjectId(req.params.paymentId, 'paymentId');
    const payment = await Payment.findOne({
      _id: paymentId,
      businessId: req.businessId,
    });

    if (!payment || !payment.proof?.secureUrl) {
      return next(new AppError('Payment proof not found in active business workspace', 404, 'PROOF_NOT_FOUND'));
    }

    const format = payment.proof.format || (payment.proof.fileType === 'application/pdf' ? 'pdf' : 'png');
    const resourceType = payment.proof.fileType === 'application/pdf' || format === 'pdf' ? 'raw' : 'image';
    const deliveryType = payment.proof.secureUrl.includes('/authenticated/') ? 'authenticated' : 'upload';

    const { buffer, contentType } = await fetchStoredBytes({
      secureUrl: payment.proof.secureUrl,
      publicId: payment.proof.publicId,
      resourceType,
      deliveryType,
      format,
    });

    const filename = `payment-proof-${paymentId.toString()}.${format}`;
    sendProtectedFileStream(res, buffer, contentType, filename, req.query.download === 'true');
  } catch (err) {
    next(err);
  }
}

/**
 * Authorized Purchase Attachment Retrieval
 * GET /api/files/purchases/:purchaseId/attachments/:attachmentId
 */
export async function streamAuthorizedPurchaseAttachment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');
    const attachmentId = assertValidObjectId(req.params.attachmentId, 'attachmentId').toString();

    const purchase = await Purchase.findOne({
      _id: purchaseId,
      businessId: req.businessId,
    });

    if (!purchase) {
      return next(new AppError('Purchase not found in active business workspace', 404, 'PURCHASE_NOT_FOUND'));
    }

    const attachment: any = purchase.billAttachments.find((att: any) => String(att._id) === attachmentId);
    if (!attachment || !attachment.fileUrl) {
      return next(new AppError('Purchase attachment not found', 404, 'ATTACHMENT_NOT_FOUND'));
    }

    const ext = (attachment.fileName || '').split('.').pop()?.toLowerCase() || 'png';
    const resourceType = ext === 'pdf' ? 'raw' : 'image';
    const deliveryType = String(attachment.fileUrl).includes('/authenticated/') ? 'authenticated' : 'upload';

    const { buffer, contentType } = await fetchStoredBytes({
      secureUrl: attachment.fileUrl,
      publicId: attachment.publicId || null,
      resourceType,
      deliveryType,
      format: ext,
    });

    sendProtectedFileStream(res, buffer, contentType, attachment.fileName || `attachment.${ext}`, req.query.download === 'true');
  } catch (err) {
    next(err);
  }
}

/**
 * Authorized Purchase Scanner Source Document Retrieval
 * GET /api/files/purchases/scanner-drafts/:draftId/source
 */
export async function streamAuthorizedScannerDraftSource(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const draftId = assertValidObjectId(req.params.draftId, 'draftId');
    const draft = await PurchaseDraft.findOne({
      _id: draftId,
      businessId: req.businessId,
    });

    if (!draft || !draft.originalFile?.fileUrl) {
      return next(new AppError('Purchase scanner draft source not found', 404, 'DRAFT_NOT_FOUND'));
    }

    const ext = draft.originalFile.mimeType === 'application/pdf' ? 'pdf' : 'png';
    const resourceType = draft.originalFile.mimeType === 'application/pdf' ? 'raw' : 'image';
    const deliveryType = String(draft.originalFile.fileUrl).includes('/authenticated/') ? 'authenticated' : 'upload';

    const { buffer, contentType } = await fetchStoredBytes({
      secureUrl: draft.originalFile.fileUrl,
      publicId: draft.originalFile.publicId || null,
      resourceType,
      deliveryType,
      format: ext,
    });

    sendProtectedFileStream(
      res,
      buffer,
      contentType,
      draft.originalFile.fileName || `scanner-source.${ext}`,
      req.query.download === 'true'
    );
  } catch (err) {
    next(err);
  }
}

/**
 * Authorized UploadSession Proof Retrieval
 * GET /api/files/upload-sessions/:id/proof
 */
export async function streamAuthorizedUploadSessionProof(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const sessionId = assertValidObjectId(req.params.id, 'sessionId');
    const session = await UploadSession.findOne({
      _id: sessionId,
      businessId: req.businessId,
      revokedAt: null,
    });

    if (!session || !session.proof?.secureUrl) {
      return next(new AppError('Upload session proof not found in active business workspace', 404, 'PROOF_NOT_FOUND'));
    }

    const format = session.proof.format || (session.proof.fileType === 'application/pdf' ? 'pdf' : 'png');
    const resourceType = session.proof.fileType === 'application/pdf' || format === 'pdf' ? 'raw' : 'image';
    const deliveryType =
      session.proof.deliveryType ||
      (String(session.proof.secureUrl).includes('/authenticated/') ? 'authenticated' : 'upload');

    const { buffer, contentType } = await fetchStoredBytes({
      secureUrl: session.proof.secureUrl,
      publicId: session.proof.publicId || null,
      resourceType,
      deliveryType,
      format,
    });

    sendProtectedFileStream(
      res,
      buffer,
      contentType,
      session.proof.originalFilename || `proof.${format}`,
      req.query.download === 'true'
    );
  } catch (err) {
    next(err);
  }
}
