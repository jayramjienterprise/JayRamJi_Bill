import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import Purchase from '../../database/models/Purchase';
import { Asset } from '../../database/models/Asset';
import { AppError } from '../../middleware/errorHandler';
import { uploadBufferToCloudinary } from '../../services/cloudinary';
import { validateAndProcessUpload } from '../../services/fileSecurity';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import { extractBillData } from './billExtraction.service';
import { parsePurchaseItemsCsv } from './csvImport.service';
import { assertValidObjectId } from '../../utils/querySecurity';
import { env } from '../../config/env';

/**
 * Extract structured draft purchase from uploaded bill (PDF/Image)
 */
export async function extractBillDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    if (!businessId) {
      return next(new AppError('Business context required', 400, 'BUSINESS_REQUIRED'));
    }

    const file = req.file;
    if (!file) {
      return next(new AppError('Purchase bill file (PDF, PNG, JPG) is required', 400, 'FILE_REQUIRED'));
    }

    const validatedFile = await validateAndProcessUpload(file, {
      purpose: 'SCANNER',
      maxSizeBytes: Math.min(env.PURCHASE_SCANNER_MAX_FILE_SIZE_MB || 15, 15) * 1024 * 1024,
      maxPdfPages: env.PURCHASE_SCANNER_MAX_PAGES || 10,
    });

    const publicId = `purchase_bill_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    let uploadedFileUrl = '';
    try {
      const uploadResult = await uploadBufferToCloudinary(validatedFile.buffer, {
        folder: `businesses/${businessId}/purchases`,
        public_id: publicId,
        resource_type: validatedFile.resourceType,
        deliveryType: 'authenticated',
        format: validatedFile.ext,
      });
      uploadedFileUrl = uploadResult.secure_url;
    } catch (uploadErr: any) {
      return next(
        new AppError(
          `Failed to store uploaded purchase document: ${uploadErr?.message || 'Cloud storage error'}`,
          502,
          'CLOUD_STORAGE_UPLOAD_FAILED'
        )
      );
    }

    const extraction = await extractBillData(validatedFile.buffer, validatedFile.sanitizedFilename, businessId);

    res.json({
      success: true,
      data: {
        attachmentUrl: uploadedFileUrl,
        fileName: validatedFile.sanitizedFilename,
        extraction,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Parse CSV file or raw CSV text for purchase items
 */
export async function parsePurchaseCsv(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    if (!businessId) {
      return next(new AppError('Business context required', 400, 'BUSINESS_REQUIRED'));
    }

    let csvContent = '';
    if (req.file) {
      const validatedCsv = await validateAndProcessUpload(req.file, {
        purpose: 'CSV',
        maxSizeBytes: 2 * 1024 * 1024,
      });
      csvContent = validatedCsv.buffer.toString('utf-8');
    } else if (req.body?.csvText) {
      const rawCsvText = String(req.body.csvText);
      if (Buffer.byteLength(rawCsvText, 'utf8') > 2 * 1024 * 1024) {
        return next(new AppError('CSV text exceeds 2MB size limit', 413, 'FILE_TOO_LARGE'));
      }
      csvContent = rawCsvText;
    } else {
      return next(new AppError('CSV file or csvText body is required', 400, 'CSV_REQUIRED'));
    }

    const result = await parsePurchaseItemsCsv(csvContent, businessId);

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Upload an attachment to an existing purchase order
 */
export async function uploadPurchaseAttachment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const businessId = req.businessId;
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');
    const userId = (req as any).user?.id || (req as any).user?._id;

    const file = req.file;
    if (!file) {
      return next(new AppError('Attachment file is required', 400, 'FILE_REQUIRED'));
    }

    const purchase = await Purchase.findOne({ _id: purchaseId, businessId });
    if (!purchase) {
      return next(new AppError('Purchase not found', 404, 'PURCHASE_NOT_FOUND'));
    }

    const validatedFile = await validateAndProcessUpload(file, {
      purpose: 'PROOF',
      maxSizeBytes: 10 * 1024 * 1024,
      maxPdfPages: 25,
    });

    const publicId = `attachment_${purchaseId}_${Date.now()}`;
    const uploadResult = await uploadBufferToCloudinary(validatedFile.buffer, {
      folder: `businesses/${businessId}/purchases/${purchaseId}`,
      public_id: publicId,
      resource_type: validatedFile.resourceType,
      deliveryType: 'authenticated',
      format: validatedFile.ext,
    });

    const attachmentId = new Types.ObjectId();
    const newAttachment = {
      _id: attachmentId,
      fileName: validatedFile.sanitizedFilename,
      fileUrl: uploadResult.secure_url,
      publicId: uploadResult.public_id,
      deliveryType: 'authenticated',
      uploadedAt: new Date(),
      uploadedBy: userId ? new Types.ObjectId(userId) : undefined,
    };

    purchase.billAttachments.push(newAttachment as any);
    await purchase.save();

    await Asset.create({
      businessId,
      type: 'OTHER',
      cloudinaryPublicId: uploadResult.public_id,
      secureUrl: uploadResult.secure_url,
      deliveryType: 'authenticated',
      resourceType: validatedFile.resourceType,
      purpose: 'PURCHASE_ATTACHMENT',
      mimeType: validatedFile.mimeType,
      sizeBytes: validatedFile.sizeBytes,
      sanitizedFilename: validatedFile.sanitizedFilename,
      sha256: validatedFile.sha256,
      uploadedBy: userId ? new Types.ObjectId(userId) : null,
      parentEntityType: 'PURCHASE',
      parentEntityId: purchase._id,
      status: 'ACTIVE',
      format: uploadResult.format || validatedFile.ext,
      width: validatedFile.width,
      height: validatedFile.height,
      version: uploadResult.version ?? 1,
      active: true,
    });

    if (userId && businessId) {
      await recordAuditLogSafely({
        businessId: String(businessId),
        actorId: String(userId),
        action: 'PURCHASE_ATTACHMENT_ADDED',
        entity: 'PURCHASE',
        entityId: purchase._id,
        eventKey: `PURCHASE_ATTACHMENT_ADDED:${attachmentId.toString()}`,
        newState: {
          attachmentId: attachmentId.toString(),
          fileName: validatedFile.sanitizedFilename,
          deliveryType: 'authenticated',
        },
      });
    }

    res.json({
      success: true,
      data: {
        attachment: newAttachment,
        purchase,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Delete an attachment from a purchase order
 */
export async function deletePurchaseAttachment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const businessId = req.businessId;
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');
    const attachmentId = assertValidObjectId(req.params.attachmentId, 'attachmentId').toString();
    const userId = (req as any).user?.id || (req as any).user?._id;

    const purchase = await Purchase.findOne({ _id: purchaseId, businessId });
    if (!purchase) {
      return next(new AppError('Purchase not found', 404, 'PURCHASE_NOT_FOUND'));
    }

    const existingAtt = purchase.billAttachments.find((att: any) => att._id.toString() === attachmentId);
    if (!existingAtt) {
      return next(new AppError('Purchase attachment not found', 404, 'ATTACHMENT_NOT_FOUND'));
    }

    purchase.billAttachments = purchase.billAttachments.filter(
      (att: any) => att._id.toString() !== attachmentId
    );
    await purchase.save();

    if (existingAtt.fileUrl) {
      await Asset.updateMany(
        { businessId, secureUrl: existingAtt.fileUrl, parentEntityType: 'PURCHASE', parentEntityId: purchase._id },
        { $set: { active: false, status: 'ARCHIVED' } }
      ).catch(() => {});
    }

    if (userId && businessId) {
      await recordAuditLogSafely({
        businessId: String(businessId),
        actorId: String(userId),
        action: 'PURCHASE_ATTACHMENT_DELETED',
        entity: 'PURCHASE',
        entityId: purchase._id,
        eventKey: `PURCHASE_ATTACHMENT_DELETED:${attachmentId}`,
        previousState: { attachmentId, fileName: existingAtt.fileName },
        newState: { deleted: true },
      });
    }

    res.json({
      success: true,
      message: 'Attachment deleted successfully',
      data: {
        purchase,
      },
    });
  } catch (error) {
    next(error);
  }
}
