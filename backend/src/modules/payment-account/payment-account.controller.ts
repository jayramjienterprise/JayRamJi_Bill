import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { PaymentAccount } from '../../database/models/PaymentAccount';
import { Asset } from '../../database/models/Asset';
import { AppError } from '../../middleware/errorHandler';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import { extractRequestContext, recordSecurityEvent } from '../../services/securityMonitor';
import { assertValidObjectId, parseBooleanQueryParam, parseStringQueryParam } from '../../utils/querySecurity';

// Zod validation schemas
const createPaymentAccountSchema = z.object({
  name: z.string().min(1, 'Account name is required').trim(),
  displayName: z.string().trim().optional(),
  type: z.enum(['BANK', 'UPI', 'CASH']),
  // Bank fields
  bankName: z.string().trim().optional().nullable(),
  accountHolderName: z.string().trim().optional().nullable(),
  accountNumber: z.string().trim().optional().nullable(),
  ifsc: z.string().trim().optional().nullable(),
  branch: z.string().trim().optional().nullable(),
  // UPI fields
  upiId: z.string().trim().optional().nullable(),
  qrAssetId: z.string().trim().optional().nullable(),
  qrAssetUrl: z.string().trim().optional().nullable(),
  isDefault: z.boolean().optional().default(false),
});

const updatePaymentAccountSchema = createPaymentAccountSchema.partial();

export async function listPaymentAccounts(req: Request, res: Response, next: NextFunction) {
  try {
    const filter: any = { businessId: req.businessId };

    const activeFlag = parseBooleanQueryParam(req.query.active, 'active');
    if (activeFlag !== undefined) {
      filter.active = activeFlag;
    }

    const typeFilter = parseStringQueryParam(req.query.type, 'type', ['BANK', 'UPI', 'CASH'], { upperCase: true });
    if (typeFilter) {
      filter.type = typeFilter;
    }

    const accounts = await PaymentAccount.find(filter).sort({ isDefault: -1, createdAt: -1 });

    res.status(200).json({
      success: true,
      data: {
        accounts,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function getPaymentAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = assertValidObjectId(req.params.id, 'paymentAccountId');
    const account = await PaymentAccount.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!account) {
      throw new AppError('Payment account not found', 404, 'NOT_FOUND');
    }

    res.status(200).json({
      success: true,
      data: {
        account,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function createPaymentAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = createPaymentAccountSchema.parse(req.body);

    let maskedAccountNumber: string | null = null;
    if (parsed.accountNumber) {
      const cleanNum = parsed.accountNumber.trim();
      const last4 = cleanNum.slice(-4);
      maskedAccountNumber = `••••${last4}`;
    }

    let resolvedQrUrl: string | null = null;
    if (parsed.qrAssetId) {
      const qrAssetObjectId = assertValidObjectId(parsed.qrAssetId, 'qrAssetId');
      const qrAsset = await Asset.findOne({
        _id: qrAssetObjectId,
        businessId: req.businessId,
      });
      if (!qrAsset) {
        throw new AppError('Referenced QR asset not found in this business workspace', 404, 'ASSET_NOT_FOUND');
      }
      resolvedQrUrl = qrAsset.secureUrl;
    } else if (parsed.qrAssetUrl) {
      // Raw QR URLs must correspond to an existing Asset owned by this business
      const matchedAsset = await Asset.findOne({
        businessId: req.businessId,
        secureUrl: parsed.qrAssetUrl,
      });
      if (!matchedAsset) {
        throw new AppError(
          'Payment QR image must reference an uploaded business asset (qrAssetId)',
          400,
          'INVALID_QR_ASSET'
        );
      }
      resolvedQrUrl = matchedAsset.secureUrl;
    }

    // Generate smart display name if not explicitly provided
    let displayName = parsed.displayName;
    if (!displayName || displayName.trim().length === 0) {
      if (parsed.type === 'BANK') {
        const bName = parsed.bankName || parsed.name;
        displayName = `${bName} ${maskedAccountNumber || ''}`.trim();
      } else if (parsed.type === 'UPI') {
        displayName = `${parsed.name} - ${parsed.upiId || ''}`.trim();
      } else {
        displayName = parsed.name || 'Cash Account';
      }
    }

    // Validation according to account type
    if (parsed.type === 'BANK' && !parsed.accountNumber && !parsed.bankName) {
      throw new AppError('Bank accounts require bank name or account number', 400, 'BAD_REQUEST');
    }
    if (parsed.type === 'UPI' && !parsed.upiId) {
      throw new AppError('UPI accounts require a valid UPI ID', 400, 'BAD_REQUEST');
    }

    const account = await PaymentAccount.create({
      businessId: req.businessId,
      name: parsed.name,
      displayName,
      type: parsed.type,
      bankName: parsed.bankName || null,
      accountHolderName: parsed.accountHolderName || null,
      accountNumber: parsed.accountNumber || null,
      maskedAccountNumber,
      ifsc: parsed.ifsc ? parsed.ifsc.toUpperCase() : null,
      branch: parsed.branch || null,
      upiId: parsed.upiId || null,
      qrAssetId: parsed.qrAssetId || null,
      qrAssetUrl: resolvedQrUrl,
      isDefault: parsed.isDefault || false,
      active: true,
    });

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: 'PAYMENT_ACCOUNT_CREATED',
        entity: 'BUSINESS',
        entityId: account._id,
        eventKey: `PAYMENT_ACCOUNT_CREATED:${account._id.toString()}`,
        previousState: null,
        newState: {
          name: account.name,
          type: account.type,
          hasQrAsset: Boolean(account.qrAssetUrl),
        },
      });
    }

    res.status(201).json({
      success: true,
      data: {
        account,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function updatePaymentAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = assertValidObjectId(req.params.id, 'paymentAccountId');
    const account = await PaymentAccount.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!account) {
      throw new AppError('Payment account not found', 404, 'NOT_FOUND');
    }

    const previousState = {
      name: account.name,
      type: account.type,
      upiId: account.upiId,
      qrAssetId: account.qrAssetId,
      qrAssetUrl: account.qrAssetUrl,
      active: account.active,
    };

    const parsed = updatePaymentAccountSchema.parse(req.body);

    if (parsed.name !== undefined) account.name = parsed.name;
    if (parsed.type !== undefined) account.type = parsed.type;
    if (parsed.bankName !== undefined) account.bankName = parsed.bankName;
    if (parsed.accountHolderName !== undefined) account.accountHolderName = parsed.accountHolderName;
    if (parsed.ifsc !== undefined) account.ifsc = parsed.ifsc ? parsed.ifsc.toUpperCase() : null;
    if (parsed.branch !== undefined) account.branch = parsed.branch;
    if (parsed.upiId !== undefined) account.upiId = parsed.upiId;
    if (parsed.isDefault !== undefined) account.isDefault = parsed.isDefault;

    if (parsed.accountNumber !== undefined) {
      account.accountNumber = parsed.accountNumber;
      if (parsed.accountNumber) {
        account.maskedAccountNumber = `••••${parsed.accountNumber.trim().slice(-4)}`;
      } else {
        account.maskedAccountNumber = null;
      }
    }

    if (parsed.qrAssetId !== undefined) {
      if (parsed.qrAssetId === null || parsed.qrAssetId === '') {
        account.qrAssetId = null;
        account.qrAssetUrl = null;
      } else {
        const qrAssetObjectId = assertValidObjectId(parsed.qrAssetId, 'qrAssetId');
        const qrAsset = await Asset.findOne({ _id: qrAssetObjectId, businessId: req.businessId });
        if (!qrAsset) {
          throw new AppError('Referenced QR asset not found in this business workspace', 404, 'ASSET_NOT_FOUND');
        }
        account.qrAssetId = String(qrAsset._id);
        account.qrAssetUrl = qrAsset.secureUrl;
      }
    } else if (parsed.qrAssetUrl !== undefined) {
      if (parsed.qrAssetUrl === null || parsed.qrAssetUrl === '') {
        account.qrAssetUrl = null;
      } else if (parsed.qrAssetUrl !== account.qrAssetUrl) {
        const matchedAsset = await Asset.findOne({
          businessId: req.businessId,
          secureUrl: parsed.qrAssetUrl,
        });
        if (!matchedAsset) {
          throw new AppError(
            'Payment QR image must reference an uploaded business asset (qrAssetId)',
            400,
            'INVALID_QR_ASSET'
          );
        }
        account.qrAssetId = String(matchedAsset._id);
        account.qrAssetUrl = matchedAsset.secureUrl;
      }
    }

    if (parsed.displayName !== undefined && parsed.displayName.trim().length > 0) {
      account.displayName = parsed.displayName;
    } else {
      if (account.type === 'BANK') {
        const bName = account.bankName || account.name;
        account.displayName = `${bName} ${account.maskedAccountNumber || ''}`.trim();
      } else if (account.type === 'UPI') {
        account.displayName = `${account.name} - ${account.upiId || ''}`.trim();
      } else {
        account.displayName = account.name || 'Cash Account';
      }
    }

    await account.save();

    if (req.user?._id) {
      const qrChanged =
        previousState.qrAssetUrl !== account.qrAssetUrl || previousState.qrAssetId !== account.qrAssetId;
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: qrChanged ? 'PAYMENT_ACCOUNT_QR_UPDATED' : 'PAYMENT_ACCOUNT_UPDATED',
        entity: 'BUSINESS',
        entityId: account._id,
        previousState,
        newState: {
          name: account.name,
          type: account.type,
          upiId: account.upiId,
          qrAssetId: account.qrAssetId,
          qrAssetUrl: account.qrAssetUrl,
          active: account.active,
        },
      });
      const ctx = extractRequestContext(req);
      await recordSecurityEvent({
        businessId: String(req.businessId),
        actorId: req.user._id,
        actorRole: req.membership?.role || null,
        category: 'FINANCIAL',
        eventType: 'PAYMENT_ACCOUNT_CHANGED',
        severity: 'HIGH',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 200,
        summary: qrChanged
          ? `Payment receiving account QR updated (${account.name})`
          : `Payment receiving account updated (${account.name})`,
      });
    }

    res.status(200).json({
      success: true,
      data: {
        account,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function deactivatePaymentAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = assertValidObjectId(req.params.id, 'paymentAccountId');
    const account = await PaymentAccount.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!account) {
      throw new AppError('Payment account not found', 404, 'NOT_FOUND');
    }

    account.active = false;
    account.deletedAt = new Date();
    await account.save();

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: 'PAYMENT_ACCOUNT_DEACTIVATED',
        entity: 'BUSINESS',
        entityId: account._id,
        previousState: { active: true },
        newState: { active: false },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        account,
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function activatePaymentAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const id = assertValidObjectId(req.params.id, 'paymentAccountId');
    const account = await PaymentAccount.findOne({
      _id: id,
      businessId: req.businessId,
    });

    if (!account) {
      throw new AppError('Payment account not found', 404, 'NOT_FOUND');
    }

    account.active = true;
    account.deletedAt = null;
    await account.save();

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: 'PAYMENT_ACCOUNT_ACTIVATED',
        entity: 'BUSINESS',
        entityId: account._id,
        previousState: { active: false },
        newState: { active: true },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        account,
      },
    });
  } catch (err: any) {
    next(err);
  }
}
