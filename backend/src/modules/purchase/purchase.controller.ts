import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import {
  Purchase,
  IPurchaseItem,
  PaymentStatus,
} from '../../database/models/Purchase';
import { Vendor } from '../../database/models/Vendor';
import { Product } from '../../database/models/Product';
import { PaymentAccount } from '../../database/models/PaymentAccount';
import { InvoiceSequence } from '../../database/models/InvoiceSequence';
import { AppError } from '../../middleware/errorHandler';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import {
  assertValidObjectId,
  buildLiteralSearchRegex,
  parseDateQueryParam,
  parsePaginationParams,
  parseStringQueryParam,
  validateTrustedProofUrl,
} from '../../utils/querySecurity';
import { processReceiving } from './receiving.controller';

import { VendorPayment } from '../../database/models/VendorPayment';
import { generatePaymentNumber } from './payment.controller';

const purchaseItemInputSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  productName: z.string().optional(),
  sku: z.string().nullable().optional(),
  orderedQuantity: z.number().min(1, 'Ordered quantity must be at least 1'),
  receivedQuantity: z.number().min(0).optional().default(0),
  unitPurchasePrice: z.number().min(0, 'Purchase price cannot be negative'),
  discountPercent: z.number().min(0).max(100).optional().default(0),
  discountAmount: z.number().min(0).optional().default(0),
  taxRate: z.number().min(0).optional().default(0),
});

export const billAttachmentInputSchema = z.object({
  fileName: z.string(),
  fileUrl: z.string(),
  mimeType: z.string().nullable().optional(),
  fileSize: z.number().nullable().optional(),
  publicId: z.string().nullable().optional(),
  documentType: z.string().optional().default('PURCHASE_BILL'),
  uploadedAt: z.date().or(z.string()).optional(),
  uploadedBy: z.string().or(z.instanceof(Types.ObjectId)).optional(),
});

export const purchasePaymentInputSchema = z.object({
  amount: z.number().min(0, 'Payment amount cannot be negative'),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).optional(),
  paymentAccountId: z.string().nullable().optional(),
  paymentDate: z.string().or(z.date()).optional(),
  referenceNumber: z.string().trim().nullable().optional(),
  reference: z.string().trim().nullable().optional(),
  notes: z.string().trim().nullable().optional(),
});

export const createPurchaseSchema = z.object({
  purchaseType: z.enum(['DIRECT_PURCHASE', 'ORDERED_PURCHASE']).default('DIRECT_PURCHASE'),
  vendorId: z.string().min(1, 'Vendor is required'),
  vendorInvoiceNumber: z.string().trim().nullable().optional(),
  purchaseDate: z.string().or(z.date()).optional(),
  invoiceDate: z.string().or(z.date()).nullable().optional(),
  dueDate: z.string().or(z.date()).nullable().optional(),
  status: z.enum(['DRAFT', 'CONFIRMED', 'CANCELLED']).default('CONFIRMED'),
  items: z.array(purchaseItemInputSchema).min(1, 'At least one product item is required'),
  notes: z.string().nullable().optional(),
  billAttachments: z.array(billAttachmentInputSchema).optional().default([]),
  payment: purchasePaymentInputSchema.optional(),
  directReceivedFull: z.boolean().optional().default(false), // Convenience flag for direct purchase
  allowDuplicateInvoice: z.boolean().optional().default(false),
});

export const updatePurchaseSchema = createPurchaseSchema.partial();

/**
 * Compute overall payment status from total and paid
 */
export function calculatePaymentStatus(totalAmount: number, paidAmount: number): PaymentStatus {
  if (paidAmount <= 0) return 'UNPAID';
  if (paidAmount >= totalAmount) return 'PAID';
  return 'PARTIALLY_PAID';
}

/**
 * Generate sequential purchase number (e.g. PUR-2526-0001)
 */
async function generatePurchaseNumber(businessId: Types.ObjectId | string): Promise<string> {
  const date = new Date();
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endYear = (startYear + 1) % 100;
  const fyPrefix = `${startYear.toString().slice(-2)}${endYear.toString().padStart(2, '0')}`;

  const seq = await InvoiceSequence.findOneAndUpdate(
    { businessId: new Types.ObjectId(businessId), key: 'PURCHASE' },
    { $inc: { nextNumber: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  const formattedNum = String(seq.nextNumber).padStart(4, '0');
  return `PUR-${fyPrefix}-${formattedNum}`;
}

/**
 * Check duplicate invoice number endpoint
 */
export async function checkDuplicateInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { vendorId, vendorInvoiceNumber, excludePurchaseId } = req.query;

    const cleanVendorInv = parseStringQueryParam(vendorInvoiceNumber, 'vendorInvoiceNumber', undefined, { maxLength: 100 });
    if (!vendorId || !cleanVendorInv) {
      res.json({ success: true, isDuplicate: false });
      return;
    }

    const query: any = {
      businessId,
      vendorId: assertValidObjectId(vendorId, 'vendorId'),
      vendorInvoiceNumber: cleanVendorInv,
      status: { $ne: 'CANCELLED' },
    };

    if (excludePurchaseId !== undefined && excludePurchaseId !== '') {
      query._id = { $ne: assertValidObjectId(excludePurchaseId, 'excludePurchaseId') };
    }

    const existing = await Purchase.findOne(query).select('purchaseNumber vendorInvoiceNumber purchaseDate');

    res.json({
      success: true,
      data: {
        isDuplicate: !!existing,
        existingPurchase: existing
          ? {
              id: existing._id,
              purchaseNumber: existing.purchaseNumber,
              vendorInvoiceNumber: existing.vendorInvoiceNumber,
              purchaseDate: existing.purchaseDate,
            }
          : null,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * List purchases with pagination, filters, and summary stats
 */
export async function listPurchases(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const {
      vendorId,
      purchaseType,
      receivingStatus,
      paymentStatus,
      status,
      search,
      startDate,
      endDate,
    } = req.query;

    const pagination = parsePaginationParams(req.query as Record<string, unknown>, {
      defaultLimit: 200,
      maxLimit: 200,
    });

    const query: any = { businessId };

    if (vendorId !== undefined && vendorId !== '' && vendorId !== 'ALL') {
      query.vendorId = assertValidObjectId(vendorId, 'vendorId');
    }

    const parsedType = parseStringQueryParam(purchaseType, 'purchaseType', ['ALL', 'DIRECT_PURCHASE', 'ORDERED_PURCHASE']);
    if (parsedType && parsedType !== 'ALL') {
      query.purchaseType = parsedType;
    }

    const parsedRecv = parseStringQueryParam(receivingStatus, 'receivingStatus', [
      'ALL',
      'NOT_RECEIVED',
      'PARTIALLY_RECEIVED',
      'FULLY_RECEIVED',
    ]);
    if (parsedRecv && parsedRecv !== 'ALL') {
      query.receivingStatus = parsedRecv;
    }

    const parsedPayStatus = parseStringQueryParam(paymentStatus, 'paymentStatus', [
      'ALL',
      'UNPAID',
      'PARTIALLY_PAID',
      'PAID',
    ]);
    if (parsedPayStatus && parsedPayStatus !== 'ALL') {
      query.paymentStatus = parsedPayStatus;
    }

    const parsedStatus = parseStringQueryParam(status, 'status', ['ALL', 'DRAFT', 'CONFIRMED', 'CANCELLED']);
    if (parsedStatus && parsedStatus !== 'ALL') {
      query.status = parsedStatus;
    } else {
      // Default exclude cancelled unless explicitly requested
      query.status = { $ne: 'CANCELLED' };
    }

    const startParsed = parseDateQueryParam(startDate, 'startDate');
    const endParsed = parseDateQueryParam(endDate, 'endDate', true);
    if (startParsed || endParsed) {
      query.purchaseDate = {};
      if (startParsed) query.purchaseDate.$gte = startParsed;
      if (endParsed) query.purchaseDate.$lte = endParsed;
    }

    const regex = buildLiteralSearchRegex(search);
    if (regex) {
      query.$or = [
        { purchaseNumber: regex },
        { vendorInvoiceNumber: regex },
      ];
    }

    const purchases = await Purchase.find(query)
      .populate('vendorId', 'name vendorCode mobile gstNumber')
      .populate('createdBy', 'name email')
      .sort({ purchaseDate: -1, createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean();

    // Summary calculation
    let totalPurchased = 0;
    let totalPaid = 0;
    let totalOutstanding = 0;

    const formattedPurchases = purchases.map((p) => {
      totalPurchased += p.totalAmount || 0;
      totalPaid += p.paidAmount || 0;
      totalOutstanding += p.outstandingAmount || 0;

      return {
        ...p,
        id: p._id.toString(),
        vendor: p.vendorId,
      };
    });

    res.json({
      success: true,
      data: {
        purchases: formattedPurchases,
        summary: {
          totalCount: formattedPurchases.length,
          totalPurchased,
          totalPaid,
          totalOutstanding,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Get single purchase details
 */
export async function getPurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');

    const purchase = await Purchase.findOne({ _id: purchaseId, businessId })
      .populate('vendorId', 'name vendorCode contactPerson mobile alternateMobile email address city state pincode gstNumber paymentTerms')
      .populate('createdBy', 'name email')
      .populate('items.productId', 'name sku uom defaultPriceMinor lastPurchasePriceMinor stockQuantity')
      .lean();

    if (!purchase) {
      return next(new AppError('Purchase not found', 404, 'PURCHASE_NOT_FOUND'));
    }

    res.json({
      success: true,
      data: {
        purchase: {
          ...purchase,
          id: purchase._id.toString(),
          vendor: purchase.vendorId,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
/**
 * Core purchase creation logic shared across manual creation and scanner draft confirmation.
 */
export async function executeCreatePurchaseCore(params: {
  businessId: string | Types.ObjectId;
  userId?: string | Types.ObjectId;
  validated: z.infer<typeof createPurchaseSchema> & {
    sourceDraftId?: Types.ObjectId | string | null;
  };
}): Promise<any> {
  const { businessId, userId, validated } = params;

  // 1. Verify vendor exists
  const vendor = await Vendor.findOne({ _id: validated.vendorId, businessId, isActive: true });
  if (!vendor) {
    throw new AppError('Vendor not found or inactive', 404, 'VENDOR_NOT_FOUND');
  }

  // 2. Duplicate invoice number check
  if (validated.vendorInvoiceNumber?.trim()) {
    const existing = await Purchase.findOne({
      businessId,
      vendorId: validated.vendorId,
      vendorInvoiceNumber: validated.vendorInvoiceNumber.trim(),
      status: { $ne: 'CANCELLED' },
    });

    if (existing && !validated.allowDuplicateInvoice) {
      throw new AppError(
        `A purchase bill with invoice number "${validated.vendorInvoiceNumber}" already exists for ${vendor.name} (${existing.purchaseNumber}).`,
        409,
        'DUPLICATE_VENDOR_INVOICE'
      );
    }
  }

  // 3. Resolve products and build snapshot items
  const productIds = validated.items.map((it) => it.productId);
  const existingProducts = await Product.find({ _id: { $in: productIds }, businessId }).lean();
  const productMap = new Map<string, any>();
  existingProducts.forEach((prod) => productMap.set(prod._id.toString(), prod));

  const processedItems: IPurchaseItem[] = [];
  let subtotal = 0;
  let totalDiscount = 0;
  let totalTax = 0;
  let grandTotal = 0;

  for (const item of validated.items) {
    const prod = productMap.get(item.productId);
    if (!prod) {
      throw new AppError(`Product with ID ${item.productId} not found`, 400, 'PRODUCT_NOT_FOUND');
    }

    // Snapshot product name and SKU
    const productNameSnapshot = prod.name;
    const skuSnapshot = prod.sku || item.sku || null;

    const orderedQty = item.orderedQuantity;

    // Financial calculations per line
    const grossAmount = orderedQty * item.unitPurchasePrice;
    const discountPercent = item.discountPercent || 0;
    const discountAmt = item.discountAmount > 0 ? item.discountAmount : (grossAmount * discountPercent) / 100;
    const taxable = Math.max(0, grossAmount - discountAmt);
    const taxRate = item.taxRate || 0;
    const taxAmt = (taxable * taxRate) / 100;
    const lineTotal = Math.round((taxable + taxAmt) * 100) / 100;

    subtotal += grossAmount;
    totalDiscount += discountAmt;
    totalTax += taxAmt;
    grandTotal += lineTotal;

    processedItems.push({
      productId: prod._id,
      productNameSnapshot,
      skuSnapshot,
      orderedQuantity: orderedQty,
      receivedQuantity: 0,
      remainingQuantity: orderedQty,
      unitPurchasePrice: item.unitPurchasePrice,
      discountPercent,
      discountAmount: discountAmt,
      taxRate,
      taxAmount: taxAmt,
      totalAmount: lineTotal,
      receivingStatus: 'NOT_RECEIVED',
    });
  }

  const purchaseNumber = await generatePurchaseNumber(businessId);

  const paymentInput = validated.payment;
  let paidAmount = 0;
  let outstandingAmount = grandTotal;
  let paymentStatus: PaymentStatus = 'UNPAID';

  if (paymentInput && paymentInput.amount > 0) {
    if (!Number.isFinite(paymentInput.amount) || paymentInput.amount > 100_000_000) {
      throw new AppError('Invalid payment amount', 400, 'INVALID_AMOUNT');
    }
    if (paymentInput.amount > grandTotal) {
      throw new AppError(
        `Payment amount (₹${paymentInput.amount}) cannot exceed purchase grand total (₹${grandTotal}).`,
        400,
        'OVERPAYMENT_NOT_ALLOWED'
      );
    }
    if (!paymentInput.paymentMethod) {
      throw new AppError('Payment method is required when amount paid is greater than 0', 400, 'PAYMENT_METHOD_REQUIRED');
    }
    if (paymentInput.paymentAccountId) {
      const acctId = assertValidObjectId(paymentInput.paymentAccountId, 'paymentAccountId');
      const accountExists = await PaymentAccount.findOne({ _id: acctId, businessId, active: true }).lean();
      if (!accountExists) {
        throw new AppError('Selected payment account not found or inactive in this business', 404, 'PAYMENT_ACCOUNT_NOT_FOUND');
      }
    }
    paidAmount = Math.round(paymentInput.amount * 100) / 100;
    outstandingAmount = Math.max(0, Math.round((grandTotal - paidAmount) * 100) / 100);
    paymentStatus = calculatePaymentStatus(grandTotal, paidAmount);
  }

  const sanitizedAttachments = Array.isArray((validated as any).billAttachments)
    ? (validated as any).billAttachments.map((att: any) => ({
        ...att,
        fileUrl: att?.fileUrl ? validateTrustedProofUrl(String(att.fileUrl), String(businessId)) : att?.fileUrl,
      }))
    : [];

  let purchase: any;
  try {
    purchase = await Purchase.create({
      businessId,
      purchaseNumber,
      purchaseType: validated.purchaseType,
      vendorId: validated.vendorId,
      vendorInvoiceNumber: validated.vendorInvoiceNumber?.trim() || null,
      purchaseDate: validated.purchaseDate ? new Date(validated.purchaseDate) : new Date(),
      invoiceDate: validated.invoiceDate ? new Date(validated.invoiceDate) : null,
      dueDate: validated.dueDate ? new Date(validated.dueDate) : null,
      status: validated.status || 'CONFIRMED',
      receivingStatus: 'NOT_RECEIVED',
      paymentStatus,
      subtotal,
      discountAmount: totalDiscount,
      taxAmount: totalTax,
      totalAmount: grandTotal,
      paidAmount,
      outstandingAmount,
      items: processedItems,
      notes: validated.notes?.trim() || null,
      billAttachments: sanitizedAttachments,
      sourceDraftId: validated.sourceDraftId ? new Types.ObjectId(validated.sourceDraftId) : null,
      createdBy: userId ? new Types.ObjectId(userId) : undefined,
    });
  } catch (err: any) {
    if (err.code === 11000 && (err.keyPattern?.sourceDraftId || JSON.stringify(err.keyValue || {}).includes('sourceDraftId'))) {
      throw new AppError('A purchase has already been created for this draft', 409, 'DUPLICATE_CONVERSION');
    }
    throw err;
  }

  // If payment was provided, record VendorPayment record idempotently
  if (paymentInput && paymentInput.amount > 0) {
    const existingPayment = await VendorPayment.findOne({ purchaseId: purchase._id, businessId });
    if (!existingPayment) {
      const paymentNumber = await generatePaymentNumber(businessId);
      await VendorPayment.create({
        businessId,
        vendorId: purchase.vendorId,
        purchaseId: purchase._id,
        paymentAccountId: paymentInput.paymentAccountId ? new Types.ObjectId(paymentInput.paymentAccountId) : undefined,
        paymentNumber,
        amount: paidAmount,
        paymentMethod: paymentInput.paymentMethod || 'UPI',
        paymentDate: paymentInput.paymentDate ? new Date(paymentInput.paymentDate) : new Date(),
        referenceNumber: paymentInput.referenceNumber || paymentInput.reference || null,
        notes: paymentInput.notes || null,
        createdBy: userId ? new Types.ObjectId(userId) : undefined,
      });
    }
  }

  // If Direct Purchase with immediate physical receipt, execute receiving workflow
  if (validated.purchaseType === 'DIRECT_PURCHASE' && validated.directReceivedFull) {
    await processReceiving({
      businessId,
      purchase,
      itemsToReceive: purchase.items.map((it: any) => ({
        purchaseItemId: it._id,
        quantityReceived: it.orderedQuantity,
      })),
      receivedBy: (userId || purchase.createdBy || businessId) as Types.ObjectId | string,
      notes: 'Initial direct purchase receipt',
      idempotencyKey: `DIRECT_RECEIPT_${purchase._id}`,
    });
  }

  if (userId) {
    await recordAuditLogSafely({
      businessId: String(businessId),
      actorId: String(userId),
      action: 'PURCHASE_CREATED',
      entity: 'PURCHASE',
      entityId: purchase._id,
      eventKey: `PURCHASE_CREATED:${purchase._id.toString()}`,
      previousState: null,
      newState: {
        purchaseNumber: purchase.purchaseNumber,
        vendorId: purchase.vendorId,
        totalAmount: purchase.totalAmount,
        paidAmount: purchase.paidAmount,
        paymentStatus: purchase.paymentStatus,
      },
    });
  }

  return purchase;
}

/**
 * Create a new Purchase
 */
export async function createPurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    if (!businessId) {
      return next(new AppError('Business context required', 400, 'BUSINESS_REQUIRED'));
    }
    const userId = (req as any).user?.id || (req as any).user?._id;
    const validated = createPurchaseSchema.parse(req.body);

    const purchase = await executeCreatePurchaseCore({
      businessId,
      userId,
      validated,
    });

    res.status(201).json({
      success: true,
      data: {
        purchase,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Cancel a purchase
 */
export async function cancelPurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');

    const purchase = await Purchase.findOne({ _id: purchaseId, businessId });
    if (!purchase) {
      return next(new AppError('Purchase not found', 404, 'PURCHASE_NOT_FOUND'));
    }

    if (purchase.receivingStatus !== 'NOT_RECEIVED') {
      return next(
        new AppError(
          'Cannot cancel a purchase where products have already been received. Reverse or return the goods first.',
          400,
          'RECEIVING_IN_PROGRESS'
        )
      );
    }

    if (purchase.paidAmount > 0) {
      return next(
        new AppError(
          'Cannot cancel a purchase with existing payment records. Remove or refund payments first.',
          400,
          'PAYMENTS_EXIST'
        )
      );
    }

    purchase.status = 'CANCELLED';
    await purchase.save();

    if (req.user?._id) {
      await recordAuditLogSafely({
        businessId: String(businessId),
        actorId: String(req.user._id),
        action: 'PURCHASE_CANCELLED',
        entity: 'PURCHASE',
        entityId: purchase._id,
        eventKey: `PURCHASE_CANCELLED:${purchase._id.toString()}`,
        previousState: { status: 'CONFIRMED' },
        newState: { status: 'CANCELLED' },
      });
    }

    res.json({
      success: true,
      data: {
        purchase,
      },
    });
  } catch (error) {
    next(error);
  }
}
