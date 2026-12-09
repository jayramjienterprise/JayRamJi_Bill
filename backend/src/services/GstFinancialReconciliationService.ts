import { Types } from 'mongoose';
import { Invoice, IInvoice } from '../database/models/Invoice';
import { Payment } from '../database/models/Payment';
import { AppError } from '../middleware/errorHandler';

export interface GstReconciliationDiscrepancy {
  code: string;
  field: string;
  expected: number | string;
  actual: number | string;
  message: string;
}

export interface GstInvoiceReconciliationResult {
  invoiceId: string;
  invoiceNumber: string | null;
  status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
  isReconciled: boolean;
  metrics: {
    itemTaxableSumMinor: number;
    storedTaxableMinor: number;
    itemTaxSumMinor: number;
    storedTaxTotalMinor: number;
    totalsTaxComponentSumMinor: number;
    summaryTaxableSumMinor: number;
    summaryTaxSumMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    confirmedPaymentCount: number;
    reversedPaymentCount: number;
    confirmedPaidMinor: number;
    storedPaidMinor: number;
    expectedDueMinor: number;
    storedDueMinor: number;
    excessPaidMinor: number;
    expectedPaymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
    storedPaymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  };
  discrepancies: GstReconciliationDiscrepancy[];
}

export interface GstBusinessReconciliationAudit {
  businessId: string;
  inspectedCount: number;
  reconciledCount: number;
  discrepancyCount: number;
  results: GstInvoiceReconciliationResult[];
}

function computeExpectedPaymentStatus(
  grandTotalMinor: number,
  confirmedPaidMinor: number
): {
  paidAmountMinor: number;
  dueAmountMinor: number;
  excessPaidMinor: number;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
} {
  const paid = Math.max(0, confirmedPaidMinor);
  const dueAmountMinor = Math.max(0, grandTotalMinor - paid);
  const excessPaidMinor = Math.max(0, paid - grandTotalMinor);
  let status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' = 'UNPAID';
  if (paid > 0) {
    status = dueAmountMinor === 0 ? 'PAID' : 'PARTIALLY_PAID';
  }
  return { paidAmountMinor: paid, dueAmountMinor, excessPaidMinor, status };
}

/**
 * Pure read-only integer-paise financial reconciliation service for GST invoices.
 * Never mutates persisted documents; reports exact integer-paise discrepancies cleanly.
 */
export class GstFinancialReconciliationService {
  public static evaluateInvoice(
    invoice: Pick<
      IInvoice,
      '_id' | 'invoiceNumber' | 'status' | 'items' | 'totals' | 'paymentSummary'
    >,
    payments: Array<{ status: 'CONFIRMED' | 'REVERSED'; amountMinor: number }>
  ): GstInvoiceReconciliationResult {
    const discrepancies: GstReconciliationDiscrepancy[] = [];

    const items = Array.isArray(invoice.items) ? invoice.items : [];
    const totals = invoice.totals || {
      subtotalMinor: 0,
      discountMinor: 0,
      taxableAmountMinor: 0,
      taxes: [],
      taxTotalMinor: 0,
      roundingMinor: 0,
      grandTotalMinor: 0,
      currency: 'INR',
      gstSummary: [],
    };

    const itemTaxableSumMinor = items.reduce((s, item) => s + (item.taxableAmountMinor || 0), 0);
    const itemTaxSumMinor = items.reduce((s, item) => s + (item.taxAmountMinor || 0), 0);
    const storedTaxableMinor = totals.taxableAmountMinor ?? 0;
    const storedTaxTotalMinor = totals.taxTotalMinor ?? 0;
    const roundingMinor = totals.roundingMinor ?? 0;
    const grandTotalMinor = totals.grandTotalMinor ?? 0;

    if (itemTaxableSumMinor !== storedTaxableMinor) {
      discrepancies.push({
        code: 'ITEM_TAXABLE_MISMATCH',
        field: 'totals.taxableAmountMinor',
        expected: itemTaxableSumMinor,
        actual: storedTaxableMinor,
        message: `Sum of item taxable amounts (${itemTaxableSumMinor}) != stored taxableAmountMinor (${storedTaxableMinor})`,
      });
    }

    if (itemTaxSumMinor !== storedTaxTotalMinor) {
      discrepancies.push({
        code: 'ITEM_TAX_MISMATCH',
        field: 'totals.taxTotalMinor',
        expected: itemTaxSumMinor,
        actual: storedTaxTotalMinor,
        message: `Sum of item taxes (${itemTaxSumMinor}) != stored taxTotalMinor (${storedTaxTotalMinor})`,
      });
    }

    const totalsTaxComponentSumMinor = (totals.taxes || []).reduce((s, t) => s + (t.amountMinor || 0), 0);
    if (totalsTaxComponentSumMinor !== storedTaxTotalMinor) {
      discrepancies.push({
        code: 'TAX_COMPONENT_SUM_MISMATCH',
        field: 'totals.taxes',
        expected: storedTaxTotalMinor,
        actual: totalsTaxComponentSumMinor,
        message: `Sum of tax components (${totalsTaxComponentSumMinor}) != taxTotalMinor (${storedTaxTotalMinor})`,
      });
    }

    const gstSummary = totals.gstSummary || [];
    const summaryTaxableSumMinor = gstSummary.reduce((s, r) => s + (r.taxableAmountMinor || 0), 0);
    const summaryTaxSumMinor = gstSummary.reduce((s, r) => s + (r.totalTaxMinor || 0), 0);

    if (gstSummary.length > 0) {
      if (summaryTaxableSumMinor !== storedTaxableMinor) {
        discrepancies.push({
          code: 'GST_SUMMARY_TAXABLE_MISMATCH',
          field: 'totals.gstSummary.taxableAmountMinor',
          expected: storedTaxableMinor,
          actual: summaryTaxableSumMinor,
          message: `GST summary taxable sum (${summaryTaxableSumMinor}) != taxableAmountMinor (${storedTaxableMinor})`,
        });
      }
      if (summaryTaxSumMinor !== storedTaxTotalMinor) {
        discrepancies.push({
          code: 'GST_SUMMARY_TAX_MISMATCH',
          field: 'totals.gstSummary.totalTaxMinor',
          expected: storedTaxTotalMinor,
          actual: summaryTaxSumMinor,
          message: `GST summary tax sum (${summaryTaxSumMinor}) != taxTotalMinor (${storedTaxTotalMinor})`,
        });
      }
      for (const row of gstSummary) {
        const componentSum = (row.cgstAmountMinor || 0) + (row.sgstAmountMinor || 0) + (row.igstAmountMinor || 0);
        if (componentSum !== row.totalTaxMinor) {
          discrepancies.push({
            code: 'GST_SUMMARY_ROW_COMPONENT_MISMATCH',
            field: `totals.gstSummary[${row.gstRateBps}]`,
            expected: row.totalTaxMinor,
            actual: componentSum,
            message: `GST slab ${row.gstRateBps} bps component sum (${componentSum}) != row.totalTaxMinor (${row.totalTaxMinor})`,
          });
        }
      }
    }

    const expectedGrandTotalMinor = storedTaxableMinor + storedTaxTotalMinor + roundingMinor;
    if (expectedGrandTotalMinor !== grandTotalMinor) {
      discrepancies.push({
        code: 'GRAND_TOTAL_EQUATION_MISMATCH',
        field: 'totals.grandTotalMinor',
        expected: expectedGrandTotalMinor,
        actual: grandTotalMinor,
        message: `taxable (${storedTaxableMinor}) + tax (${storedTaxTotalMinor}) + roundOff (${roundingMinor}) != grandTotalMinor (${grandTotalMinor})`,
      });
    }

    const confirmedPayments = payments.filter((p) => p.status === 'CONFIRMED');
    const reversedPayments = payments.filter((p) => p.status === 'REVERSED');
    const confirmedPaidMinor = confirmedPayments.reduce((s, p) => s + (p.amountMinor || 0), 0);

    const storedPaidMinor = invoice.paymentSummary?.paidAmountMinor ?? 0;
    const storedDueMinor = invoice.paymentSummary?.dueAmountMinor ?? grandTotalMinor;
    const storedPaymentStatus = invoice.paymentSummary?.status ?? 'UNPAID';

    const expectedPay = computeExpectedPaymentStatus(grandTotalMinor, confirmedPaidMinor);

    if (invoice.status !== 'DRAFT') {
      if (storedPaidMinor !== expectedPay.paidAmountMinor) {
        discrepancies.push({
          code: 'PAID_AMOUNT_MISMATCH',
          field: 'paymentSummary.paidAmountMinor',
          expected: expectedPay.paidAmountMinor,
          actual: storedPaidMinor,
          message: `Confirmed Payment sum (${expectedPay.paidAmountMinor}) != stored paidAmountMinor (${storedPaidMinor})`,
        });
      }
      if (storedDueMinor !== expectedPay.dueAmountMinor) {
        discrepancies.push({
          code: 'DUE_AMOUNT_MISMATCH',
          field: 'paymentSummary.dueAmountMinor',
          expected: expectedPay.dueAmountMinor,
          actual: storedDueMinor,
          message: `Expected due (${expectedPay.dueAmountMinor}) != stored dueAmountMinor (${storedDueMinor})`,
        });
      }
      if (storedPaymentStatus !== expectedPay.status) {
        discrepancies.push({
          code: 'PAYMENT_STATUS_MISMATCH',
          field: 'paymentSummary.status',
          expected: expectedPay.status,
          actual: storedPaymentStatus,
          message: `Expected payment status (${expectedPay.status}) != stored status (${storedPaymentStatus})`,
        });
      }
    }

    return {
      invoiceId: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber ?? null,
      status: invoice.status,
      isReconciled: discrepancies.length === 0,
      metrics: {
        itemTaxableSumMinor,
        storedTaxableMinor,
        itemTaxSumMinor,
        storedTaxTotalMinor,
        totalsTaxComponentSumMinor,
        summaryTaxableSumMinor,
        summaryTaxSumMinor,
        roundingMinor,
        grandTotalMinor,
        confirmedPaymentCount: confirmedPayments.length,
        reversedPaymentCount: reversedPayments.length,
        confirmedPaidMinor,
        storedPaidMinor,
        expectedDueMinor: invoice.status === 'DRAFT' ? grandTotalMinor : expectedPay.dueAmountMinor,
        storedDueMinor,
        excessPaidMinor: invoice.status === 'DRAFT' ? 0 : expectedPay.excessPaidMinor,
        expectedPaymentStatus: invoice.status === 'DRAFT' ? 'UNPAID' : expectedPay.status,
        storedPaymentStatus,
      },
      discrepancies,
    };
  }

  public static async reconcileGstInvoice(
    businessId: string,
    invoiceId: string
  ): Promise<GstInvoiceReconciliationResult> {
    if (!Types.ObjectId.isValid(invoiceId)) {
      throw new AppError('Invalid GST invoice ID', 400, 'BAD_REQUEST');
    }

    const invoice = await Invoice.findOne({
      _id: invoiceId,
      businessId,
      invoiceType: 'GST',
    }).lean<IInvoice | null>();

    if (!invoice) {
      throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
    }

    const payments = await Payment.find({
      businessId,
      invoiceId: invoice._id,
    })
      .select('status amountMinor')
      .lean<Array<{ status: 'CONFIRMED' | 'REVERSED'; amountMinor: number }>>();

    return this.evaluateInvoice(invoice, payments);
  }

  public static async auditBusinessGstInvoices(
    businessId: string,
    options?: { limit?: number; onlyDiscrepancies?: boolean }
  ): Promise<GstBusinessReconciliationAudit> {
    const limit = Math.min(Math.max(options?.limit ?? 200, 1), 1000);
    const invoices = await Invoice.find({
      businessId,
      invoiceType: 'GST',
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<IInvoice[]>();

    const invoiceIds = invoices.map((inv) => inv._id);
    const payments = await Payment.find({
      businessId,
      invoiceId: { $in: invoiceIds },
    })
      .select('invoiceId status amountMinor')
      .lean<Array<{ invoiceId: Types.ObjectId; status: 'CONFIRMED' | 'REVERSED'; amountMinor: number }>>();

    const paymentsByInvoice = new Map<string, Array<{ status: 'CONFIRMED' | 'REVERSED'; amountMinor: number }>>();
    for (const p of payments) {
      const key = p.invoiceId.toString();
      const arr = paymentsByInvoice.get(key) || [];
      arr.push({ status: p.status, amountMinor: p.amountMinor });
      paymentsByInvoice.set(key, arr);
    }

    const allResults = invoices.map((inv) =>
      this.evaluateInvoice(inv, paymentsByInvoice.get(String(inv._id)) || [])
    );

    const discrepancyCount = allResults.filter((r) => !r.isReconciled).length;
    const results = options?.onlyDiscrepancies
      ? allResults.filter((r) => !r.isReconciled)
      : allResults;

    return {
      businessId,
      inspectedCount: allResults.length,
      reconciledCount: allResults.length - discrepancyCount,
      discrepancyCount,
      results,
    };
  }
}

export default GstFinancialReconciliationService;
