import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Business } from '../../database/models/Business';
import { Invoice } from '../../database/models/Invoice';
import { InvoiceSequence } from '../../database/models/InvoiceSequence';
import { GstNumberingService, GST_SEQUENCE_KEY } from '../../services/GstNumberingService';
import { AppError } from '../../middleware/errorHandler';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import { extractRequestContext, recordSecurityEvent } from '../../services/securityMonitor';

function maskAccountNumber(accountNumber: string | null): string | null {
  if (!accountNumber) return null;
  if (accountNumber.length <= 4) return 'XXXX';
  const visibleLength = 4;
  const maskedLength = accountNumber.length - visibleLength;
  return 'X'.repeat(maskedLength) + accountNumber.slice(-visibleLength);
}

// Zod validation schemas
const nullableStateCodeSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
  z
    .string()
    .trim()
    .regex(/^\d{2}$/, 'State code must be a valid 2-digit Indian GST state code (e.g. "24")')
    .nullable()
    .optional()
);

const updateBusinessSchema = z.object({
  name: z.string().min(1, 'Business name cannot be empty').optional(),
  legalName: z.string().nullable().optional(),
  displayName: z.string().nullable().optional(),
  tagline: z.string().max(160, 'Tagline cannot exceed 160 characters').nullable().optional(),
  address: z
    .object({
      line1: z.string().min(1, 'Address Line 1 is required'),
      line2: z.string().nullable().optional(),
      displayAddress: z.string().nullable().optional(),
      city: z.string().nullable().optional(),
      state: z.string().nullable().optional(),
      stateCode: nullableStateCodeSchema,
      postalCode: z.string().nullable().optional(),
      country: z.string().default('India'),
    })
    .optional(),
  contact: z
    .object({
      phone: z.string().nullable().optional(),
      email: z.string().email('Invalid email address').nullable().optional(),
      website: z.string().nullable().optional(),
    })
    .optional(),
  timezone: z.string().optional(),
  taxProfile: z
    .object({
      gstin: z.string().nullable().optional(),
      pan: z.string().nullable().optional(),
      taxRegistrationType: z.string().nullable().optional(),
    })
    .optional(),
  bankDetails: z
    .object({
      bankName: z.string().nullable().optional(),
      accountHolderName: z.string().nullable().optional(),
      accountNumber: z.string().nullable().optional(),
      ifsc: z.string().nullable().optional(),
      branch: z.string().nullable().optional(),
    })
    .optional(),
});

const updateInvoiceSettingsSchema = z.object({
  invoiceTitle: z.string().min(1, 'Invoice title is required'),
  prefix: z.string().min(1, 'Invoice prefix is required'),
  gstPrefix: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z.string().trim().nullable().optional()
  ),
  defaultCurrency: z.enum(['INR']),
  defaultPaymentTerms: z.string().nullable().optional(),
  defaultTaxMode: z.enum(['NONE', 'EXCLUSIVE', 'INCLUSIVE']),
  defaultTaxRateBps: z.coerce.number().min(0, 'Tax rate cannot be negative'),
});

const updatePaymentSettingsSchema = z.object({
  defaultPaymentStatus: z.enum(['UNPAID']),
});

const updateGstSeriesSchema = z.object({
  gstPrefix: z.string().trim().min(1, 'GST prefix is required'),
  nextNumber: z.coerce
    .number()
    .int()
    .min(1, 'Starting number must be at least 1')
    .max(9999, 'Starting number cannot exceed 9999 for 4-digit GST series'),
  padLength: z.coerce.number().int().min(4).max(4).optional(),
});

/**
 * Fetches the current business workspace details
 */
export async function getBusiness(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const business = await Business.findById(req.businessId);
    if (!business) {
      return next(new AppError('Business settings not found', 404, 'NOT_FOUND'));
    }

    const businessObj = business.toObject();
    if (req.membership && req.membership.role === 'STAFF') {
      if (businessObj.bankDetails && businessObj.bankDetails.accountNumber) {
        businessObj.bankDetails.accountNumber = maskAccountNumber(businessObj.bankDetails.accountNumber);
      }
    }

    res.status(200).json({
      success: true,
      data: {
        business: businessObj,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Updates basic business workspace profile information
 */
export async function updateBusiness(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = updateBusinessSchema.parse(req.body);

    const updateFields: Record<string, any> = {};
    if (validated.name !== undefined) updateFields.name = validated.name;
    if (validated.legalName !== undefined) updateFields.legalName = validated.legalName;
    if (validated.displayName !== undefined) updateFields.displayName = validated.displayName;
    if (validated.tagline !== undefined) {
      updateFields.tagline =
        typeof validated.tagline === 'string' && validated.tagline.trim() === ''
          ? null
          : validated.tagline?.trim() ?? null;
    }
    if (validated.timezone !== undefined) updateFields.timezone = validated.timezone;

    if (validated.address) {
      for (const [key, value] of Object.entries(validated.address)) {
        updateFields[`address.${key}`] = value;
      }
    }
    if (validated.contact) {
      for (const [key, value] of Object.entries(validated.contact)) {
        updateFields[`contact.${key}`] = value;
      }
    }
    if (validated.taxProfile) {
      for (const [key, value] of Object.entries(validated.taxProfile)) {
        updateFields[`taxProfile.${key}`] = value;
      }
    }
    if (validated.bankDetails) {
      for (const [key, value] of Object.entries(validated.bankDetails)) {
        updateFields[`bankDetails.${key}`] = value;
      }
    }

    const previousBusiness = await Business.findById(req.businessId).lean();

    const business = await Business.findByIdAndUpdate(
      req.businessId,
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    if (!business) {
      return next(new AppError('Business settings not found', 404, 'NOT_FOUND'));
    }

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: validated.bankDetails ? 'BUSINESS_BANK_DETAILS_UPDATED' : 'BUSINESS_PROFILE_UPDATED',
        entity: 'BUSINESS',
        entityId: business._id,
        previousState: {
          bankDetails: previousBusiness?.bankDetails || null,
          taxProfile: previousBusiness?.taxProfile || null,
        },
        newState: {
          bankDetails: business.bankDetails || null,
          taxProfile: business.taxProfile || null,
        },
      });
      if (validated.bankDetails) {
        const ctx = extractRequestContext(req);
        await recordSecurityEvent({
          businessId: String(req.businessId),
          actorId: req.user._id,
          actorRole: req.membership?.role || null,
          category: 'FINANCIAL',
          eventType: 'BANK_DETAILS_CHANGED',
          severity: 'HIGH',
          clientIp: ctx.clientIp,
          correlationId: ctx.correlationId,
          path: ctx.path,
          method: ctx.method,
          statusCode: 200,
          summary: 'Business printed bank details updated',
        });
      }
    }

    res.status(200).json({
      success: true,
      data: {
        business,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Updates default settings for future generated invoices
 */
export async function updateInvoiceSettings(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const validated = updateInvoiceSettingsSchema.parse(req.body);

    const existingBusiness = await Business.findById(req.businessId);
    if (!existingBusiness) {
      return next(new AppError('Business settings not found', 404, 'NOT_FOUND'));
    }

    const updateFields: Record<string, any> = {};
    for (const [key, value] of Object.entries(validated)) {
      if (key === 'gstPrefix') continue;
      updateFields[`invoiceSettings.${key}`] = value;
    }

    if (validated.gstPrefix !== undefined) {
      const normalizedGstPrefix =
        validated.gstPrefix !== null ? GstNumberingService.validateGstPrefix(validated.gstPrefix) : null;
      const currentConfiguredGstPrefix = existingBusiness.invoiceSettings?.gstPrefix ?? null;

      if (normalizedGstPrefix !== currentConfiguredGstPrefix) {
        const [existingGstSeq, existingGstInvoice] = await Promise.all([
          InvoiceSequence.exists({ businessId: req.businessId, key: GST_SEQUENCE_KEY }),
          Invoice.exists({
            businessId: req.businessId,
            invoiceType: 'GST',
            invoiceNumber: { $ne: null },
          }),
        ]);

        if (existingGstSeq || existingGstInvoice) {
          return next(
            new AppError(
              'GST invoice prefix cannot be modified after GST numbering sequence or finalized GST invoices exist',
              409,
              'GST_PREFIX_LOCKED'
            )
          );
        }
      }

      updateFields['invoiceSettings.gstPrefix'] = normalizedGstPrefix;
    }

    const business = await Business.findByIdAndUpdate(
      req.businessId,
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    if (!business) {
      return next(new AppError('Business settings not found', 404, 'NOT_FOUND'));
    }

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: 'BUSINESS_INVOICE_SETTINGS_UPDATED',
        entity: 'BUSINESS',
        entityId: business._id,
        previousState: { invoiceSettings: existingBusiness.invoiceSettings || null },
        newState: { invoiceSettings: business.invoiceSettings || null },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        invoiceSettings: business.invoiceSettings,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Updates default settings for invoice payment tracking
 */
export async function updatePaymentSettings(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const validated = updatePaymentSettingsSchema.parse(req.body);

    const updateFields: Record<string, any> = {};
    for (const [key, value] of Object.entries(validated)) {
      updateFields[`paymentSettings.${key}`] = value;
    }

    const business = await Business.findByIdAndUpdate(
      req.businessId,
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    if (!business) {
      return next(new AppError('Business settings not found', 404, 'NOT_FOUND'));
    }

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(req.businessId),
        actorId: String(req.user._id),
        action: 'BUSINESS_PAYMENT_SETTINGS_UPDATED',
        entity: 'BUSINESS',
        entityId: business._id,
        previousState: null,
        newState: { paymentSettings: business.paymentSettings || null },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        paymentSettings: business.paymentSettings,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Manually updates the active GST invoice series prefix, sequence start number, and padding.
 */
export async function updateGstSeries(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const validated = updateGstSeriesSchema.parse(req.body);
    const result = await GstNumberingService.updateManualSeries({
      businessId: req.businessId!,
      gstPrefix: validated.gstPrefix,
      nextNumber: validated.nextNumber,
      padLength: validated.padLength,
      actorId: req.user?._id,
    });

    const ctx = extractRequestContext(req);
    await recordSecurityEvent({
      businessId: String(req.businessId),
      actorId: req.user?._id || null,
      actorRole: req.membership?.role || null,
      category: 'FINANCIAL',
      eventType: 'GST_SERIES_CHANGED',
      severity: 'MEDIUM',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: `GST invoice numbering series updated (${validated.gstPrefix})`,
    });

    res.status(200).json({
      success: true,
      data: {
        series: result,
      },
    });
  } catch (error) {
    next(error);
  }
}
