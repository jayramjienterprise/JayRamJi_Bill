import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { Invoice } from '../../database/models/Invoice';
import { UploadSession } from '../../database/models/UploadSession';
import { Business } from '../../database/models/Business';
import { AppError } from '../../middleware/errorHandler';
import { env } from '../../config/env';
import { assertValidObjectId } from '../../utils/querySecurity';
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../../services/cloudinary';
import { validateAndProcessUpload } from '../../services/fileSecurity';

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * 1. Create a temporary secure upload session
 * POST /api/upload-sessions
 * Protected
 */
export async function createUploadSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { invoiceId, metadata } = req.body;

    if (invoiceId) {
      if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
        return next(new AppError('Invalid invoice identifier', 400, 'BAD_REQUEST'));
      }
      const invoiceExists = await Invoice.exists({ _id: invoiceId, businessId: req.businessId });
      if (!invoiceExists) {
        return next(new AppError('Invoice not found in active business workspace', 404, 'NOT_FOUND'));
      }
    }

    // Generate cryptographically secure random raw token (64 hex characters)
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);

    // 15-minute expiration
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    // Base URL for the public mobile phone upload page
    const frontendBaseUrl = env.FRONTEND_URL || 'http://localhost:3000';
    const uploadUrl = `${frontendBaseUrl}/upload-proof/${rawToken}`;

    // Generate high-resolution QR code data URL
    const qrCodeDataUrl = await QRCode.toDataURL(uploadUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 300,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    });

    const session = await UploadSession.create({
      businessId: req.businessId,
      invoiceId: invoiceId || null,
      tokenHash,
      metadata: {
        invoiceNumber: metadata?.invoiceNumber || null,
        amountMinor: metadata?.amountMinor || null,
        method: metadata?.method || null,
        customerName: metadata?.customerName || null,
      },
      status: 'CREATED',
      expiresAt,
      createdBy: req.user?._id,
    });

    res.status(201).json({
      success: true,
      data: {
        sessionId: session._id,
        token: rawToken,
        qrCodeDataUrl,
        uploadUrl,
        expiresAt: session.expiresAt,
        status: session.status,
        metadata: session.metadata,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

/**
 * 2. Get upload session status (for laptop real-time polling)
 * GET /api/upload-sessions/:id/status
 * Protected
 */
export async function getUploadSessionStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = assertValidObjectId(req.params.id, 'sessionId');
    const session = await UploadSession.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!session) {
      return next(new AppError('Upload session not found', 404, 'NOT_FOUND'));
    }

    // Check if expired
    if (new Date() > session.expiresAt && ['CREATED', 'SCANNED', 'UPLOADING'].includes(session.status)) {
      session.status = 'EXPIRED';
      await session.save();
    }

    res.status(200).json({
      success: true,
      data: {
        sessionId: session._id,
        status: session.status,
        proof: session.proof,
        expiresAt: session.expiresAt,
        scannedAt: session.scannedAt,
        completedAt: session.completedAt,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

/**
 * 3. Cancel upload session
 * POST /api/upload-sessions/:id/cancel
 * Protected
 */
export async function cancelUploadSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = assertValidObjectId(req.params.id, 'sessionId');
    const session = await UploadSession.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!session) {
      return next(new AppError('Upload session not found', 404, 'NOT_FOUND'));
    }

    session.status = 'CANCELLED';
    await session.save();

    res.status(200).json({
      success: true,
      data: {
        sessionId: session._id,
        status: 'CANCELLED',
      },
    });
  } catch (err: any) {
    next(err);
  }
}

/**
 * 4. Get public upload session info (opened by phone upon scanning QR)
 * GET /api/upload-sessions/public/:token
 * Public
 */
export async function getPublicUploadSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.params.token;
    if (!rawToken || rawToken.length < 16) {
      return next(new AppError('Invalid upload token format', 400, 'INVALID_TOKEN'));
    }

    const tokenHash = hashToken(rawToken);
    const session = await UploadSession.findOne({ tokenHash });

    if (!session) {
      return next(new AppError('Upload session not found or link is invalid', 404, 'NOT_FOUND'));
    }

    // Check expiration
    if (new Date() > session.expiresAt) {
      if (['CREATED', 'SCANNED', 'UPLOADING'].includes(session.status)) {
        session.status = 'EXPIRED';
        await session.save();
      }
      return next(new AppError('This upload session has expired. Please request a new QR code on the desktop billing screen.', 410, 'SESSION_EXPIRED'));
    }

    if (session.status === 'CANCELLED') {
      return next(new AppError('This upload session was cancelled from the desktop billing screen.', 400, 'SESSION_CANCELLED'));
    }

    // If first time opened on phone, mark as SCANNED
    if (session.status === 'CREATED') {
      session.status = 'SCANNED';
      session.scannedAt = new Date();
      await session.save();
    }

    // Fetch minimal business info
    const business = await Business.findById(session.businessId).select('name branding');

    res.status(200).json({
      success: true,
      data: {
        businessName: business?.name || 'Jay Ramji',
        invoiceNumber: session.metadata?.invoiceNumber || 'New Bill',
        amountMinor: session.metadata?.amountMinor || null,
        method: session.metadata?.method || 'UPI',
        status: session.status,
        expiresAt: session.expiresAt,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

/**
 * 5. Public proof upload from mobile phone
 * POST /api/upload-sessions/public/:token/upload
 * Public (Single file in 'file' field)
 */
export async function uploadPublicProof(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.params.token;
    if (!rawToken || rawToken.length < 16) {
      return next(new AppError('Invalid upload token', 400, 'INVALID_TOKEN'));
    }

    if (!req.file) {
      return next(new AppError('No proof file provided for upload', 400, 'NO_FILE'));
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    // Check token existence, expiry, and state BEFORE heavy image/PDF decoding
    const preCheck = await UploadSession.findOne({ tokenHash });
    if (!preCheck) {
      return next(new AppError('Upload session not found or link is invalid', 404, 'NOT_FOUND'));
    }
    if (now > preCheck.expiresAt) {
      if (['CREATED', 'SCANNED', 'UPLOADING'].includes(preCheck.status)) {
        preCheck.status = 'EXPIRED';
        await preCheck.save();
      }
      return next(new AppError('This upload session has expired', 410, 'SESSION_EXPIRED'));
    }
    if (preCheck.status === 'CANCELLED') {
      return next(new AppError('This upload session was cancelled', 400, 'SESSION_CANCELLED'));
    }
    if (preCheck.status === 'COMPLETED') {
      return next(new AppError('This upload session has already been completed', 400, 'SESSION_ALREADY_COMPLETED'));
    }
    if (preCheck.status === 'UPLOADING') {
      return next(new AppError('An upload is already in progress for this session', 409, 'SESSION_UPLOAD_IN_PROGRESS'));
    }

    // Validate and sanitize file before claiming session state
    const validatedFile = await validateAndProcessUpload(req.file, {
      purpose: 'PROOF',
      maxSizeBytes: 10 * 1024 * 1024,
      maxPdfPages: 25,
    });

    // Atomically claim the upload session so concurrent uploads on the same QR token cannot race
    const session = await UploadSession.findOneAndUpdate(
      {
        tokenHash,
        status: { $in: ['CREATED', 'SCANNED', 'FAILED'] },
        expiresAt: { $gt: now },
      },
      { $set: { status: 'UPLOADING' } },
      { new: true }
    );

    if (!session) {
      const existing = await UploadSession.findOne({ tokenHash });
      if (!existing) {
        return next(new AppError('Upload session not found or link is invalid', 404, 'NOT_FOUND'));
      }
      if (now > existing.expiresAt) {
        if (['CREATED', 'SCANNED', 'UPLOADING'].includes(existing.status)) {
          existing.status = 'EXPIRED';
          await existing.save();
        }
        return next(new AppError('This upload session has expired', 410, 'SESSION_EXPIRED'));
      }
      if (existing.status === 'CANCELLED') {
        return next(new AppError('This upload session was cancelled', 400, 'SESSION_CANCELLED'));
      }
      if (existing.status === 'COMPLETED') {
        return next(new AppError('This upload session has already been completed', 400, 'SESSION_ALREADY_COMPLETED'));
      }
      if (existing.status === 'UPLOADING') {
        return next(new AppError('An upload is already in progress for this session', 409, 'SESSION_UPLOAD_IN_PROGRESS'));
      }
      return next(new AppError('Upload session is unavailable', 400, 'INVALID_SESSION_STATE'));
    }

    let secureUrl = '';
    let publicId = '';
    let format = validatedFile.ext;

    const shouldUseTestMockCloud =
      process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true';

    if (shouldUseTestMockCloud || isCloudinaryConfigured) {
      try {
        const folderPath = `businesses/${session.businessId}/proofs`;
        const uploadResult = await uploadBufferToCloudinary(validatedFile.buffer, {
          folder: folderPath,
          public_id: `proof_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          resource_type: validatedFile.resourceType,
          deliveryType: 'authenticated',
          format: validatedFile.ext,
        });

        secureUrl = uploadResult.secure_url;
        publicId = uploadResult.public_id;
        format = uploadResult.format || validatedFile.ext;
      } catch (uploadErr: any) {
        session.status = 'FAILED';
        await session.save().catch(() => {});
        return next(new AppError(`Cloud storage upload failed: ${uploadErr.message}`, 502, 'UPLOAD_FAILED'));
      }
    } else {
      session.status = 'FAILED';
      await session.save().catch(() => {});
      return next(new AppError('Cloud payment proof storage is not configured', 503, 'CLOUD_STORAGE_UNAVAILABLE'));
    }

    const proof = {
      publicId,
      secureUrl,
      format,
      fileType: validatedFile.mimeType,
      originalFilename: validatedFile.sanitizedFilename,
      sizeBytes: validatedFile.sizeBytes,
      sha256: validatedFile.sha256,
      deliveryType: 'authenticated' as const,
      resourceType: validatedFile.resourceType,
      uploadedAt: new Date(),
    };

    const completed = await UploadSession.findOneAndUpdate(
      { _id: session._id, status: 'UPLOADING' },
      { $set: { proof, deliveryType: 'authenticated', status: 'COMPLETED', completedAt: new Date() } },
      { new: true }
    );

    if (!completed) {
      return next(new AppError('Upload session state changed before proof could be finalized', 409, 'CONFLICT'));
    }

    res.status(200).json({
      success: true,
      message: 'Payment proof uploaded successfully',
      data: {
        proof,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

/**
 * 6. Direct desktop file proof upload
 * POST /api/upload-sessions/direct-upload
 * Protected (Single file in 'file' field)
 */
export async function directProofUpload(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.file) {
      return next(new AppError('No proof file provided', 400, 'NO_FILE'));
    }

    const validatedFile = await validateAndProcessUpload(req.file, {
      purpose: 'PROOF',
      maxSizeBytes: 10 * 1024 * 1024,
      maxPdfPages: 25,
    });

    const rawInvoiceId = typeof req.body?.invoiceId === 'string' && mongoose.Types.ObjectId.isValid(req.body.invoiceId)
      ? req.body.invoiceId
      : null;
    if (rawInvoiceId) {
      const invoiceExists = await Invoice.exists({ _id: rawInvoiceId, businessId: req.businessId });
      if (!invoiceExists) {
        return next(new AppError('Invoice not found in active business workspace', 404, 'NOT_FOUND'));
      }
    }

    let secureUrl = '';
    let publicId = '';
    let format = validatedFile.ext;

    const shouldUseTestMockCloud =
      process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true';

    if (shouldUseTestMockCloud || isCloudinaryConfigured) {
      try {
        const folderPath = `businesses/${req.businessId}/proofs`;
        const uploadResult = await uploadBufferToCloudinary(validatedFile.buffer, {
          folder: folderPath,
          public_id: `proof_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          resource_type: validatedFile.resourceType,
          deliveryType: 'authenticated',
          format: validatedFile.ext,
        });

        secureUrl = uploadResult.secure_url;
        publicId = uploadResult.public_id;
        format = uploadResult.format || validatedFile.ext;
      } catch (uploadErr: any) {
        return next(new AppError(`Cloud storage upload failed: ${uploadErr.message}`, 502, 'UPLOAD_FAILED'));
      }
    } else {
      return next(new AppError('Cloud payment proof storage is not configured', 503, 'CLOUD_STORAGE_UNAVAILABLE'));
    }

    const proof = {
      publicId,
      secureUrl,
      format,
      fileType: validatedFile.mimeType,
      originalFilename: validatedFile.sanitizedFilename,
      sizeBytes: validatedFile.sizeBytes,
      sha256: validatedFile.sha256,
      deliveryType: 'authenticated' as const,
      resourceType: validatedFile.resourceType,
      uploadedAt: new Date(),
    };

    const directSession = await UploadSession.create({
      businessId: req.businessId,
      invoiceId: rawInvoiceId || null,
      tokenHash: hashToken(crypto.randomBytes(32).toString('hex')),
      metadata: { method: null, invoiceNumber: null, amountMinor: null, customerName: null },
      status: 'COMPLETED',
      uploadChannel: 'DIRECT',
      purpose: 'PAYMENT_PROOF',
      deliveryType: 'authenticated',
      proof,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      createdBy: req.user?._id,
      completedAt: new Date(),
    });

    res.status(200).json({
      success: true,
      message: 'Payment proof uploaded successfully',
      data: {
        sessionId: directSession._id,
        proof,
      },
    });
  } catch (err: any) {
    next(err);
  }
}
