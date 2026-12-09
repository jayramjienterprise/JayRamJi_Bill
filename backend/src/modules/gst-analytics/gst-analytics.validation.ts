import { z } from 'zod';

const optionalTrimmedString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const optionalObjectId = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || objectIdRegex.test(v), { message: 'Invalid ObjectId format' })
  .transform((v) => (v === '' ? undefined : v));

const baseAnalyticsQueryShape = {
  preset: optionalTrimmedString,
  from: optionalTrimmedString,
  to: optionalTrimmedString,
  groupBy: optionalTrimmedString,
  financialYear: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{4}-\d{2}$/.test(v), {
      message: 'financialYear must be formatted as YYYY-YY',
    })
    .transform((v) => (v === '' ? undefined : v)),
  supplyType: z.enum(['INTRA_STATE', 'INTER_STATE']).optional(),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
  paymentMode: z.enum(['CASH', 'UPI', 'QR_CODE', 'BANK_TRANSFER', 'CHEQUE']).optional(),
  accountId: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || v === 'CASH_COUNTER' || objectIdRegex.test(v), {
      message: 'Invalid accountId filter',
    })
    .transform((v) => (v === '' ? undefined : v)),
  customerId: optionalObjectId,
  status: z.enum(['DRAFT', 'FINALIZED', 'CANCELLED', 'ALL']).optional(),
  search: z.string().trim().max(120).optional(),
  sortBy: optionalTrimmedString,
  sortOrder: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  basis: z.enum(['ALL_TIME', 'PERIOD']).optional(),
  dueStatus: z.enum(['ALL_DUE', 'UNPAID', 'PARTIALLY_PAID', 'EXCESS_PAID']).optional(),
  agingAsOf: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), {
      message: 'agingAsOf must be formatted as YYYY-MM-DD',
    }),
  gstRateBps: z.coerce.number().int().min(0).max(10000).optional(),
  itemType: z.enum(['PRODUCT', 'SERVICE']).optional(),
};

export const gstAnalyticsQuerySchema = z.object({
  query: z.object(baseAnalyticsQueryShape),
});

export const gstAnalyticsExportSchema = z.object({
  query: z.object({
    ...baseAnalyticsQueryShape,
    reportType: z.enum([
      'overview',
      'sales-trend',
      'tax-breakdown',
      'gst-rates',
      'hsn-sac',
      'payment-modes',
      'payment-accounts',
      'customers',
      'products',
      'outstanding',
      'invoice-register',
    ]),
  }),
});
