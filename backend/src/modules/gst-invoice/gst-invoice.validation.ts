import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import { MAX_GST_RATE_BPS, MAX_QUANTITY, MAX_QUANTITY_DECIMALS } from '../../services/GstInvoiceCalculationService';

export const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
export const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const STATE_CODE_REGEX = /^\d{2}$/;
export const HSN_SAC_REGEX = /^(\d{4}|\d{6}|\d{8})$/;

export const GST_PROTECTED_FIELDS = [
  'invoiceNumber',
  'invoiceType',
  'status',
  'financialYear',
  'supplyType',
  'businessSnapshot',
  'assetSnapshot',
  'bankAccountSnapshot',
  'totals',
  'gstSummary',
  'gstMetadata',
  'amountInWords',
  'paymentSummary',
  'revisionNumber',
  'finalizationOperation',
  'finalizedBy',
  'finalizedAt',
  'cancelledBy',
  'cancelledAt',
  'cancellationReason',
  'publicAccess',
  'issuance',
  'document',
  'businessId',
  'createdBy',
] as const;

export const UNSUPPORTED_GST_TREATMENT_FIELDS = [
  'reverseCharge',
  'isReverseCharge',
  'isSez',
  'sez',
  'isExport',
  'exportType',
  'taxTreatment',
  'supplyTreatment',
  'discount',
] as const;

export function assertNoProtectedOrUnsupportedFields(body: unknown, extraProtected: string[] = []): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return;
  }
  const record = body as Record<string, unknown>;

  for (const field of [...GST_PROTECTED_FIELDS, ...extraProtected]) {
    if (record[field] !== undefined) {
      throw new AppError(
        `Field "${field}" is server-managed and cannot be supplied by the client`,
        400,
        'GST_PROTECTED_FIELD',
        { field }
      );
    }
  }

  for (const field of UNSUPPORTED_GST_TREATMENT_FIELDS) {
    if (record[field] !== undefined && record[field] !== null && record[field] !== false) {
      throw new AppError(
        `Field "${field}" is not supported on GST domestic sales invoices`,
        400,
        'UNSUPPORTED_GST_FEATURE',
        { field }
      );
    }
  }

  if (Array.isArray(record.items)) {
    const protectedItemFields = [
      'unitPriceMinor',
      'taxableAmountMinor',
      'taxes',
      'taxAmountMinor',
      'lineTotalMinor',
      'cgstRateBps',
      'cgstAmountMinor',
      'sgstRateBps',
      'sgstAmountMinor',
      'igstRateBps',
      'igstAmountMinor',
    ];
    for (let i = 0; i < record.items.length; i++) {
      const item = record.items[i];
      if (!item || typeof item !== 'object') continue;
      const itemRecord = item as Record<string, unknown>;
      for (const field of protectedItemFields) {
        if (itemRecord[field] !== undefined) {
          throw new AppError(
            `Item ${i + 1}: field "${field}" is server-calculated and cannot be supplied by the client`,
            400,
            'GST_PROTECTED_FIELD',
            { field, itemIndex: i }
          );
        }
      }
      if (itemRecord.discount !== undefined && itemRecord.discount !== null) {
        throw new AppError(
          `Item ${i + 1}: discounts are not supported on GST invoices in this phase`,
          400,
          'UNSUPPORTED_GST_FEATURE',
          { field: 'discount', itemIndex: i }
        );
      }
    }
  }
}

const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_REGEX, 'Invalid MongoDB ObjectId format');

const dateValueSchema = z.union([z.string().trim().min(1), z.date()]).refine((val) => {
  const parsed = val instanceof Date ? val : new Date(val);
  return !isNaN(parsed.getTime());
}, 'Invalid date value');

const placeOfSupplySchema = z
  .object({
    state: z.string().trim().max(100).nullable().optional(),
    stateCode: z
      .preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        z.string().trim().regex(STATE_CODE_REGEX, 'placeOfSupply.stateCode must be a 2-digit GST state code').nullable().optional()
      ),
  })
  .strict();

const hsnSacSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .regex(HSN_SAC_REGEX, 'HSN/SAC code must be 4, 6, or 8 numeric digits when provided')
    .nullable()
    .optional()
);

const quantitySchema = z
  .number({ error: 'Quantity must be a number' })
  .finite('Quantity must be a finite number')
  .positive('Quantity must be greater than zero')
  .max(MAX_QUANTITY, `Quantity cannot exceed ${MAX_QUANTITY}`)
  .refine((val) => {
    const parts = val.toString().split('.');
    return parts.length < 2 || parts[1].length <= MAX_QUANTITY_DECIMALS;
  }, `Quantity supports at most ${MAX_QUANTITY_DECIMALS} decimal places`);

const gstItemSchema = z
  .object({
    productId: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      objectIdSchema.nullable().optional()
    ),
    type: z.enum(['PRODUCT', 'SERVICE']).optional(),
    description: z.string().trim().min(1, 'Item description is required').max(500),
    hsnSac: hsnSacSchema,
    uom: z.string().trim().min(1).max(32).optional(),
    quantity: quantitySchema.optional(),
    enteredUnitPriceMinor: z
      .number({ error: 'enteredUnitPriceMinor must be an integer in paise' })
      .int('enteredUnitPriceMinor must be an integer in paise')
      .nonnegative('enteredUnitPriceMinor cannot be negative')
      .refine((v) => Number.isSafeInteger(v), 'enteredUnitPriceMinor exceeds safe integer limits'),
    gstRateBps: z
      .number({ error: 'gstRateBps must be an integer' })
      .int('gstRateBps must be an integer')
      .min(0, 'gstRateBps cannot be negative')
      .max(MAX_GST_RATE_BPS, `gstRateBps cannot exceed ${MAX_GST_RATE_BPS}`)
      .optional(),
    priceIncludesGst: z.boolean({ error: 'priceIncludesGst must be a boolean' }).optional(),
    section: z.enum(['ITEM', 'LABOUR', 'PART']).optional(),
  })
  .strict();

const paymentProofSchema = z
  .object({
    publicId: z.string().nullable().optional(),
    secureUrl: z.string().url('Invalid payment proof URL').optional(),
    format: z.string().nullable().optional(),
    fileType: z.string().nullable().optional(),
    originalFilename: z.string().max(260).nullable().optional(),
    sizeBytes: z.number().int().nonnegative().nullable().optional(),
    sha256: z.string().max(128).nullable().optional(),
    deliveryType: z.enum(['upload', 'authenticated']).nullable().optional(),
    resourceType: z.enum(['image', 'raw']).nullable().optional(),
    uploadedAt: dateValueSchema.nullable().optional(),
  })
  .strict();

const draftPaymentSchema = z
  .object({
    amountMinor: z.number().int().nonnegative().optional(),
    method: z.enum(['CASH', 'UPI', 'QR_CODE', 'BANK_TRANSFER', 'CHEQUE']).optional(),
    paymentAccountId: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      objectIdSchema.nullable().optional()
    ),
    referenceNumber: z.string().trim().max(120).nullable().optional(),
    paidAt: dateValueSchema.nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    proof: paymentProofSchema.nullable().optional(),
  })
  .passthrough();

export const idParamSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
});

export const paymentIdParamSchema = z.object({
  params: z.object({
    id: objectIdSchema,
    paymentId: objectIdSchema,
  }),
});

const nullableTrimmedStr = (max = 200) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().optional()
  );

const customerSnapshotOverrideSchema = z
  .object({
    name: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().trim().min(1).max(200).optional()
    ),
    contact: z
      .object({
        phone: nullableTrimmedStr(40),
        email: nullableTrimmedStr(160),
      })
      .optional(),
    address: z
      .object({
        line1: nullableTrimmedStr(250),
        line2: nullableTrimmedStr(250),
        city: nullableTrimmedStr(120),
        state: nullableTrimmedStr(120),
        stateCode: z.preprocess(
          (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
          z.string().trim().regex(STATE_CODE_REGEX, 'customerSnapshot.address.stateCode must be a 2-digit GST state code').nullable().optional()
        ),
        postalCode: nullableTrimmedStr(20),
        country: nullableTrimmedStr(80),
      })
      .optional(),
    taxProfile: z
      .object({
        gstin: nullableTrimmedStr(15),
        pan: nullableTrimmedStr(10),
      })
      .optional(),
  })
  .nullable()
  .optional();

export const calculateGstPreviewSchema = z.object({
  body: z
    .object({
      customerId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      customerSnapshot: customerSnapshotOverrideSchema,
      placeOfSupply: placeOfSupplySchema.nullable().optional(),
      items: z.array(gstItemSchema).min(1, 'At least one item is required for GST calculation').max(200),
    })
    .passthrough(),
});

export const createGstInvoiceSchema = z.object({
  body: z
    .object({
      invoiceDate: dateValueSchema,
      dueDate: dateValueSchema.nullable().optional(),
      customerId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      customerSnapshot: customerSnapshotOverrideSchema,
      placeOfSupply: placeOfSupplySchema.nullable().optional(),
      selectedBankAccountId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      items: z.array(gstItemSchema).min(1, 'At least one item is required').max(200),
      paymentTerms: z.string().trim().max(250).nullable().optional(),
      termsAndConditions: z.array(z.string().trim().max(500)).max(50).optional(),
      notes: z.string().trim().max(2000).nullable().optional(),
      customInvoiceNumber: nullableTrimmedStr(64),
      paymentStatus: z.enum(['UNPAID', 'PAID', 'PARTIAL']).optional(),
      payment: draftPaymentSchema.nullable().optional(),
    })
    .passthrough(),
});

export const updateGstInvoiceSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      invoiceDate: dateValueSchema.optional(),
      dueDate: dateValueSchema.nullable().optional(),
      customerId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      customerSnapshot: customerSnapshotOverrideSchema,
      placeOfSupply: placeOfSupplySchema.nullable().optional(),
      selectedBankAccountId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      items: z.array(gstItemSchema).min(1, 'Invoice must have at least one item').max(200).optional(),
      paymentTerms: z.string().trim().max(250).nullable().optional(),
      termsAndConditions: z.array(z.string().trim().max(500)).max(50).optional(),
      notes: z.string().trim().max(2000).nullable().optional(),
      customInvoiceNumber: nullableTrimmedStr(64),
      paymentStatus: z.enum(['UNPAID', 'PAID', 'PARTIAL']).optional(),
      payment: draftPaymentSchema.nullable().optional(),
      revisionReason: z.string().trim().max(500).optional(),
      expectedRevisionNumber: z.number().int().positive().optional(),
    })
    .passthrough(),
});

export const finalizeGstInvoiceSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      customInvoiceNumber: nullableTrimmedStr(64),
      selectedBankAccountId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      paymentStatus: z.enum(['UNPAID', 'PAID', 'PARTIAL']).optional(),
      payment: draftPaymentSchema.nullable().optional(),
    })
    .passthrough()
    .optional(),
});

export const cancelGstInvoiceSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      reason: z.string().trim().min(1, 'Cancellation reason is required').max(500),
    })
    .passthrough(),
});

export const recordGstPaymentSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      amountMinor: z
        .number({ error: 'Payment amountMinor must be an integer in paise' })
        .int('Payment amountMinor must be an integer in paise')
        .positive('Payment amount must be greater than zero')
        .refine((v) => Number.isSafeInteger(v), 'Payment amount exceeds safe integer limits'),
      method: z.enum(['CASH', 'UPI', 'QR_CODE', 'BANK_TRANSFER', 'CHEQUE']).default('CASH'),
      paymentAccountId: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
        objectIdSchema.nullable().optional()
      ),
      referenceNumber: z.string().trim().max(120).nullable().optional(),
      chequeDetails: z
        .object({
          chequeNumber: z.string().trim().max(64).nullable().optional(),
          chequeDate: dateValueSchema.nullable().optional(),
          bankName: z.string().trim().max(120).nullable().optional(),
          status: z.enum(['RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED']).optional(),
        })
        .optional(),
      proof: paymentProofSchema.nullable().optional(),
      paidAt: dateValueSchema.nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    })
    .passthrough(),
});

export const reverseGstPaymentSchema = z.object({
  params: z.object({
    id: objectIdSchema,
    paymentId: objectIdSchema,
  }),
  body: z
    .object({
      reason: z.string().trim().max(500).optional(),
    })
    .passthrough()
    .optional(),
});

export const listGstInvoicesSchema = z.object({
  query: z.object({
    search: z.string().trim().max(120).optional(),
    status: z.enum(['DRAFT', 'FINALIZED', 'CANCELLED']).optional(),
    paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
    supplyType: z.enum(['INTRA_STATE', 'INTER_STATE']).optional(),
    financialYear: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'Invalid financialYear format (expected YYYY-YY)')
      .optional(),
    customerId: objectIdSchema.optional(),
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(['createdAt', 'invoiceDate', 'invoiceNumber', 'grandTotalMinor']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
});

export const downloadGstInvoiceSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  query: z.object({
    format: z.enum(['pdf', 'png']).default('pdf'),
    disposition: z.enum(['attachment', 'inline']).default('attachment'),
  }),
});

export const shareGstInvoiceSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
  body: z
    .object({
      expiresAt: dateValueSchema.nullable().optional(),
    })
    .passthrough()
    .optional(),
});

export const attachGstPaymentProofSchema = z.object({
  params: z.object({
    id: objectIdSchema,
    paymentId: objectIdSchema,
  }),
  body: z
    .object({
      proof: paymentProofSchema.extend({
        secureUrl: z.string().url('A valid payment proof URL is required'),
      }),
    })
    .passthrough(),
});

export const auditGstReconciliationSchema = z.object({
  query: z.object({
    limit: z.coerce.number().int().min(1).max(1000).optional(),
    onlyDiscrepancies: z
      .enum(['true', 'false'])
      .optional(),
  }),
});
