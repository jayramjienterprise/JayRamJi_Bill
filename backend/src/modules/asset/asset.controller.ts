import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Asset } from '../../database/models/Asset';
import { AppError } from '../../middleware/errorHandler';
import { uploadBufferToCloudinary, isCloudinaryConfigured } from '../../services/cloudinary';
import { validateAndProcessUpload } from '../../services/fileSecurity';
import { recordAuditLogSafely } from '../../utils/audit-logger';

// Zod schemas
const uploadAssetBodySchema = z.object({
  type: z.enum(['LOGO', 'STAMP', 'SIGNATURE', 'OTHER']),
});

/**
 * Handles multipart file upload and creates asset record scoped to active business
 */
export async function uploadAsset(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.file) {
      return next(new AppError('No image file provided', 400, 'BAD_REQUEST'));
    }

    const validated = uploadAssetBodySchema.parse(req.body);
    const type = validated.type;

    const validatedFile = await validateAndProcessUpload(req.file, {
      purpose: 'IMAGE_ONLY',
      maxSizeBytes: 5 * 1024 * 1024,
    });

    const deliveryType: 'upload' | 'authenticated' = type === 'LOGO' ? 'upload' : 'authenticated';
    const purpose =
      type === 'LOGO'
        ? 'BRANDING_LOGO'
        : type === 'STAMP'
          ? 'BRANDING_STAMP'
          : type === 'SIGNATURE'
            ? 'BRANDING_SIGNATURE'
            : 'OTHER';

    let secureUrl = '';
    let cloudinaryPublicId = '';
    let width: number | null = validatedFile.width;
    let height: number | null = validatedFile.height;
    let format: string | null = validatedFile.ext;
    let version: number | null = null;

    const shouldUseTestMockCloud =
      process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true';

    if (shouldUseTestMockCloud || isCloudinaryConfigured) {
      try {
        const folderPath = `businesses/${req.businessId}/assets/${type.toLowerCase()}`;
        const publicId = `${Date.now()}`;

        const uploadResult = await uploadBufferToCloudinary(validatedFile.buffer, {
          folder: folderPath,
          public_id: publicId,
          resource_type: 'image',
          deliveryType,
          format: validatedFile.ext,
        });

        secureUrl = uploadResult.secure_url;
        cloudinaryPublicId = uploadResult.public_id;
        width = uploadResult.width ?? width;
        height = uploadResult.height ?? height;
        format = uploadResult.format || validatedFile.ext;
        version = uploadResult.version ?? 1;
      } catch (uploadErr: any) {
        return next(
          new AppError(
            `Failed to upload asset to Cloudinary: ${uploadErr.message || 'Unknown network error'}`,
            502,
            'BAD_GATEWAY'
          )
        );
      }
    } else {
      return next(
        new AppError(
          'Cloud asset storage is not configured. Configure Cloudinary credentials before uploading assets.',
          503,
          'CLOUD_STORAGE_UNAVAILABLE'
        )
      );
    }

    // Create asset metadata in DB (only one can be active at a time for LOGO, STAMP, SIGNATURE)
    if (type !== 'OTHER') {
      await Asset.updateMany(
        { businessId: req.businessId, type, active: true },
        { $set: { active: false } }
      );
    }

    const asset = await Asset.create({
      businessId: req.businessId,
      type,
      cloudinaryPublicId,
      secureUrl,
      deliveryType,
      resourceType: 'image',
      purpose,
      mimeType: validatedFile.mimeType,
      sizeBytes: validatedFile.sizeBytes,
      sanitizedFilename: validatedFile.sanitizedFilename,
      sha256: validatedFile.sha256,
      uploadedBy: req.user?._id || null,
      parentEntityType: 'BUSINESS',
      parentEntityId: req.businessId ? new Types.ObjectId(req.businessId) : null,
      status: 'ACTIVE',
      format,
      width,
      height,
      version,
      active: true,
      includesSignature:
        type === 'STAMP' &&
        (req.body?.includesSignature === true || req.body?.includesSignature === 'true'),
    });

    if (req.user?._id && req.businessId) {
      await recordAuditLogSafely({
        businessId: req.businessId,
        actorId: String(req.user._id),
        action: 'ASSET_UPLOADED',
        entity: 'ASSET',
        entityId: asset._id,
        eventKey: `ASSET_UPLOADED:${asset._id.toString()}`,
        newState: {
          type: asset.type,
          deliveryType,
          sizeBytes: validatedFile.sizeBytes,
          sanitizedFilename: validatedFile.sanitizedFilename,
        },
      });
    }

    res.status(201).json({
      success: true,
      data: {
        asset,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Lists assets scoped to the active business
 */
export async function listAssets(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const type = req.query.type as string;
    const filter: any = { businessId: req.businessId };

    if (type) {
      filter.type = type;
    }

    const assets = await Asset.find(filter).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: {
        assets,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Activates an asset (deactivates others of the same type for that business)
 */
export async function activateAsset(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { assetId } = req.params;

    if (!assetId || assetId === 'undefined' || !Types.ObjectId.isValid(assetId)) {
      return next(new AppError('Invalid asset ID format', 400, 'BAD_REQUEST'));
    }

    const asset = await Asset.findOne({ _id: assetId, businessId: req.businessId });
    if (!asset) {
      return next(new AppError('Asset record not found', 404, 'NOT_FOUND'));
    }

    // Deactivate all other active assets of the same type for this business
    if (asset.type !== 'OTHER') {
      await Asset.updateMany(
        { businessId: req.businessId, type: asset.type, active: true },
        { $set: { active: false } }
      );
    }

    asset.active = true;
    await asset.save();

    res.status(200).json({
      success: true,
      data: {
        asset,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Deactivates an asset without deleting the physical asset from Cloudinary
 */
export async function deactivateAsset(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { assetId } = req.params;

    if (!assetId || assetId === 'undefined' || !Types.ObjectId.isValid(assetId)) {
      return next(new AppError('Invalid asset ID format', 400, 'BAD_REQUEST'));
    }

    const asset = await Asset.findOneAndUpdate(
      { _id: assetId, businessId: req.businessId },
      { $set: { active: false, status: 'ARCHIVED' } },
      { new: true }
    );

    if (!asset) {
      return next(new AppError('Asset record not found', 404, 'NOT_FOUND'));
    }

    if (req.user?._id && req.businessId) {
      await recordAuditLogSafely({
        businessId: req.businessId,
        actorId: String(req.user._id),
        action: 'ASSET_DEACTIVATED',
        entity: 'ASSET',
        entityId: asset._id,
        eventKey: `ASSET_DEACTIVATED:${asset._id.toString()}:${Date.now()}`,
        newState: { active: false, status: 'ARCHIVED' },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        asset,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Marks or unmarks a STAMP asset as a combined authorized signature + stamp asset
 */
export async function updateAssetSignatureMode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { assetId } = req.params;

    if (!assetId || assetId === 'undefined' || !Types.ObjectId.isValid(assetId)) {
      return next(new AppError('Invalid asset ID format', 400, 'BAD_REQUEST'));
    }

    const existing = await Asset.findOne({ _id: assetId, businessId: req.businessId });
    if (!existing) {
      return next(new AppError('Asset record not found', 404, 'NOT_FOUND'));
    }
    if (existing.type !== 'STAMP') {
      return next(
        new AppError('Only STAMP assets can be configured as combined signature-and-stamp images', 400, 'BAD_REQUEST')
      );
    }

    const includesSignature = req.body?.includesSignature === true || req.body?.includesSignature === 'true';
    existing.includesSignature = includesSignature;
    await existing.save();

    res.status(200).json({
      success: true,
      data: {
        asset: existing,
      },
    });
  } catch (error) {
    next(error);
  }
}
