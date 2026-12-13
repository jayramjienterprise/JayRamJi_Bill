import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { Purchase, PaymentStatus } from '../../database/models/Purchase';
import { VendorPayment, VendorPaymentMethod } from '../../database/models/VendorPayment';
import { InvoiceSequence } from '../../database/models/InvoiceSequence';
import { AppError } from '../../middleware/errorHandler';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import { assertValidObjectId } from '../../utils/querySecurity';
import { executeWithOptionalTransaction } from '../../utils/mongo-transaction';

const recordPaymentSchema = z.object({
  amount: z
    .number()
    .finite('Payment amount must be a finite number')
    .min(0.01, 'Payment amount must be greater than 0')
    .max(100_000_000, 'Payment amount exceeds maximum permitted limit'),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).default('UPI'),
  paymentDate: z.string().or(z.date()).optional(),
  referenceNumber: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

/**
 * Generate sequential vendor payment number (e.g. VPAY-2526-0001)
 */
export async function generatePaymentNumber(businessId: Types.ObjectId | string): Promise<string> {
  const date = new Date();
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endYear = (startYear + 1) % 100;
  const fyPrefix = `${startYear.toString().slice(-2)}${endYear.toString().padStart(2, '0')}`;

  const seq = await InvoiceSequence.findOneAndUpdate(
    { businessId: new Types.ObjectId(businessId), key: 'VENDOR_PAYMENT' },
    { $inc: { nextNumber: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  const formattedNum = String(seq.nextNumber).padStart(4, '0');
  return `VPAY-${fyPrefix}-${formattedNum}`;
}

/**
 * Compute payment status from total and paid amounts
 */
export function calculatePaymentStatus(totalAmount: number, paidAmount: number): PaymentStatus {
  if (paidAmount <= 0) return 'UNPAID';
  if (paidAmount >= totalAmount) return 'PAID';
  return 'PARTIALLY_PAID';
}

/**
 * Record a payment against a purchase bill
 */
export async function recordPurchasePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    if (!businessId) {
      return next(new AppError('Business context required', 400, 'BUSINESS_REQUIRED'));
    }

    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');
    const userId = (req as any).user?.id || (req as any).user?._id;
    const validated = recordPaymentSchema.parse(req.body);
    const roundedPaymentAmount = Math.round(validated.amount * 100) / 100;

    const { result } = await executeWithOptionalTransaction(async (session) => {
      const purchaseBeforeQuery = Purchase.findOne({ _id: purchaseId, businessId });
      if (session) purchaseBeforeQuery.session(session);
      const purchaseBefore = await purchaseBeforeQuery;
      if (!purchaseBefore) {
        throw new AppError('Purchase not found', 404, 'PURCHASE_NOT_FOUND');
      }
      if (purchaseBefore.status === 'CANCELLED') {
        throw new AppError('Cannot record payment for a cancelled purchase', 400, 'PURCHASE_CANCELLED');
      }

      // Atomic conditional increment + paymentStatus update guarding against concurrent overpayment races
      const updatedPurchase = await Purchase.findOneAndUpdate(
        {
          _id: purchaseId,
          businessId,
          status: { $ne: 'CANCELLED' },
          $expr: {
            $gte: [
              { $round: [{ $subtract: ['$totalAmount', { $ifNull: ['$paidAmount', 0] }] }, 2] },
              roundedPaymentAmount,
            ],
          },
        },
        [
          {
            $set: {
              paidAmount: { $round: [{ $add: [{ $ifNull: ['$paidAmount', 0] }, roundedPaymentAmount] }, 2] },
              outstandingAmount: {
                $max: [
                  0,
                  {
                    $round: [
                      { $subtract: ['$totalAmount', { $add: [{ $ifNull: ['$paidAmount', 0] }, roundedPaymentAmount] }] },
                      2,
                    ],
                  },
                ],
              },
              paymentStatus: {
                $cond: [
                  { $gte: [{ $round: [{ $add: [{ $ifNull: ['$paidAmount', 0] }, roundedPaymentAmount] }, 2] }, '$totalAmount'] },
                  'PAID',
                  'PARTIALLY_PAID',
                ],
              },
            },
          },
        ],
        { new: true, session: session || undefined }
      );

      if (!updatedPurchase) {
        const currentOutstanding =
          purchaseBefore.outstandingAmount ??
          Math.max(0, Math.round((purchaseBefore.totalAmount - (purchaseBefore.paidAmount || 0)) * 100) / 100);
        throw new AppError(
          `Payment amount (₹${roundedPaymentAmount}) cannot exceed current outstanding balance (₹${currentOutstanding}).`,
          400,
          'OVERPAYMENT_NOT_ALLOWED'
        );
      }

      try {
        const paymentNumber = await generatePaymentNumber(businessId);
        const createdPayments = await VendorPayment.create(
          [
            {
              businessId,
              vendorId: updatedPurchase.vendorId,
              purchaseId: updatedPurchase._id,
              paymentNumber,
              amount: roundedPaymentAmount,
              paymentMethod: validated.paymentMethod as VendorPaymentMethod,
              paymentDate: validated.paymentDate ? new Date(validated.paymentDate) : new Date(),
              referenceNumber: validated.referenceNumber || null,
              notes: validated.notes || null,
              createdBy: userId ? new Types.ObjectId(userId) : undefined,
            },
          ],
          session ? { session } : undefined
        );
        const payment = createdPayments[0];

        if (userId) {
          await recordAuditLogSafely(
            {
              businessId: String(businessId),
              actorId: String(userId),
              action: 'VENDOR_PAYMENT_RECORDED',
              entity: 'VENDOR_PAYMENT',
              entityId: payment._id,
              eventKey: `VENDOR_PAYMENT_RECORDED:${payment._id.toString()}`,
              previousState: null,
              newState: {
                paymentNumber,
                purchaseId: updatedPurchase._id,
                amount: roundedPaymentAmount,
                paymentStatus: updatedPurchase.paymentStatus,
              },
            },
            session
          );
        }

        return { payment, purchase: updatedPurchase };
      } catch (err) {
        if (!session) {
          // Standalone MongoDB compensating rollback so Purchase balance never diverges from VendorPayment ledger
          await Purchase.findOneAndUpdate(
            {
              _id: purchaseId,
              businessId,
              paidAmount: updatedPurchase.paidAmount,
            },
            [
              {
                $set: {
                  paidAmount: {
                    $max: [0, { $round: [{ $subtract: ['$paidAmount', roundedPaymentAmount] }, 2] }],
                  },
                  outstandingAmount: {
                    $min: [
                      '$totalAmount',
                      { $round: [{ $add: ['$outstandingAmount', roundedPaymentAmount] }, 2] },
                    ],
                  },
                  paymentStatus: {
                    $cond: [
                      { $lte: [{ $round: [{ $subtract: ['$paidAmount', roundedPaymentAmount] }, 2] }, 0] },
                      'UNPAID',
                      'PARTIALLY_PAID',
                    ],
                  },
                },
              },
            ]
          ).catch(() => {});
        }
        throw err;
      }
    });

    res.status(201).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * List all payment records for a specific purchase
 */
export async function listPurchasePayments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const purchaseId = assertValidObjectId(req.params.purchaseId, 'purchaseId');

    const payments = await VendorPayment.find({ purchaseId, businessId })
      .populate('createdBy', 'name email')
      .sort({ paymentDate: -1, createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: {
        payments: payments.map((p) => ({
          ...p,
          id: p._id.toString(),
        })),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * List all payments for a vendor across all purchases
 */
export async function listVendorPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const vendorId = assertValidObjectId(req.params.vendorId, 'vendorId');

    const payments = await VendorPayment.find({ vendorId, businessId })
      .populate('purchaseId', 'purchaseNumber vendorInvoiceNumber totalAmount paidAmount outstandingAmount')
      .populate('createdBy', 'name email')
      .sort({ paymentDate: -1, createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: {
        payments: payments.map((p) => ({
          ...p,
          id: p._id.toString(),
        })),
      },
    });
  } catch (error) {
    next(error);
  }
}
