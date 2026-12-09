import mongoose from 'mongoose';
import { Invoice } from '../../database/models/Invoice';
import { Payment } from '../../database/models/Payment';
import { PaymentAccount } from '../../database/models/PaymentAccount';
import {
  AnalyticsGroupBy,
  ResolvedDateRange,
  buildEmptyIstBuckets,
  formatIstYmd,
  getIstYmdParts,
  istMidnightToUtc,
  parseStrictYmd,
  resolveDateRange,
} from '../../utils/date-range';
import GstFinancialReconciliationService from '../../services/GstFinancialReconciliationService';

export interface GstAnalyticsFilters {
  preset?: string;
  from?: string;
  to?: string;
  groupBy?: string;
  financialYear?: string;
  supplyType?: 'INTRA_STATE' | 'INTER_STATE';
  paymentStatus?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  paymentMode?: 'CASH' | 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'CHEQUE';
  accountId?: string;
  customerId?: string;
  status?: 'DRAFT' | 'FINALIZED' | 'CANCELLED' | 'ALL';
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  basis?: 'ALL_TIME' | 'PERIOD';
  dueStatus?: 'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID';
  agingAsOf?: string;
  gstRateBps?: number;
  itemType?: 'PRODUCT' | 'SERVICE';
}

export type GstExportReportType =
  | 'overview'
  | 'sales-trend'
  | 'tax-breakdown'
  | 'gst-rates'
  | 'hsn-sac'
  | 'payment-modes'
  | 'payment-accounts'
  | 'customers'
  | 'products'
  | 'outstanding'
  | 'invoice-register';

const DAY_MS = 24 * 60 * 60 * 1000;

function calcGrowthPercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function buildTaxComponentReduce(taxesPath: string, taxTypeUpper: string): any {
  return {
    $reduce: {
      input: { $ifNull: [taxesPath, []] },
      initialValue: 0,
      in: {
        $add: [
          '$$value',
          {
            $cond: [
              { $eq: [{ $toUpper: { $ifNull: ['$$this.type', ''] } }, taxTypeUpper] },
              { $ifNull: ['$$this.amountMinor', 0] },
              0,
            ],
          },
        ],
      },
    },
  };
}

function buildIstGroupIdExpr(fieldPath: string, groupBy: AnalyticsGroupBy): any {
  if (groupBy === 'quarter') {
    return {
      $concat: [
        { $toString: { $year: { date: fieldPath, timezone: 'Asia/Kolkata' } } },
        '-Q',
        {
          $toString: {
            $ceil: {
              $divide: [{ $month: { date: fieldPath, timezone: 'Asia/Kolkata' } }, 3],
            },
          },
        },
      ],
    };
  }
  let format = '%Y-%m-%d';
  if (groupBy === 'hour') format = '%Y-%m-%d %H:00';
  else if (groupBy === 'week') format = '%G-W%V';
  else if (groupBy === 'month') format = '%Y-%m';
  else if (groupBy === 'year') format = '%Y';
  return { $dateToString: { format, date: fieldPath, timezone: 'Asia/Kolkata' } };
}

function buildBaseInvoiceMatch(
  bId: mongoose.Types.ObjectId,
  filters: GstAnalyticsFilters,
  options?: { status?: 'FINALIZED' | 'DRAFT' | 'CANCELLED' | 'ALL'; includeDateRange?: ResolvedDateRange }
): Record<string, any> {
  const match: Record<string, any> = {
    businessId: bId,
    invoiceType: 'GST',
  };

  const statusFilter = options?.status ?? 'FINALIZED';
  if (statusFilter !== 'ALL') {
    match.status = statusFilter;
  }

  if (options?.includeDateRange && !options.includeDateRange.isAllTime) {
    match.invoiceDate = {
      $gte: options.includeDateRange.startDate,
      $lt: options.includeDateRange.endExclusiveDate,
    };
  } else if (options?.includeDateRange?.isAllTime) {
    // Allow future or historical dates when ALL_TIME is explicitly selected
  }

  if (filters.financialYear) {
    match.financialYear = filters.financialYear;
  }
  if (filters.supplyType) {
    match.supplyType = filters.supplyType;
  }
  if (filters.paymentStatus) {
    match['paymentSummary.status'] = filters.paymentStatus;
  }
  if (filters.customerId && mongoose.Types.ObjectId.isValid(filters.customerId)) {
    match.customerId = new mongoose.Types.ObjectId(filters.customerId);
  }
  return match;
}

function buildPaymentLookupPipeline(
  bId: mongoose.Types.ObjectId,
  filters: GstAnalyticsFilters,
  startDate: Date,
  endExclusiveDate: Date,
  isAllTime: boolean,
  paymentStatus: 'CONFIRMED' | 'REVERSED' = 'CONFIRMED'
): any[] {
  const matchPayment: Record<string, any> = {
    businessId: bId,
    status: paymentStatus,
  };
  if (!isAllTime) {
    matchPayment.paidAt = { $gte: startDate, $lt: endExclusiveDate };
  }
  if (filters.paymentMode) {
    matchPayment.method = filters.paymentMode;
  }
  if (filters.accountId) {
    if (filters.accountId === 'CASH_COUNTER') {
      matchPayment.paymentAccountId = null;
    } else if (mongoose.Types.ObjectId.isValid(filters.accountId)) {
      matchPayment.paymentAccountId = new mongoose.Types.ObjectId(filters.accountId);
    }
  }

  const invMatch: Record<string, any> = {
    'inv.invoiceType': 'GST',
    'inv.status': 'FINALIZED',
  };
  if (filters.financialYear) invMatch['inv.financialYear'] = filters.financialYear;
  if (filters.supplyType) invMatch['inv.supplyType'] = filters.supplyType;
  if (filters.paymentStatus) invMatch['inv.paymentSummary.status'] = filters.paymentStatus;
  if (filters.customerId && mongoose.Types.ObjectId.isValid(filters.customerId)) {
    invMatch['inv.customerId'] = new mongoose.Types.ObjectId(filters.customerId);
  }

  return [
    { $match: matchPayment },
    {
      $lookup: {
        from: 'invoices',
        localField: 'invoiceId',
        foreignField: '_id',
        pipeline: [
          {
            $project: {
              _id: 1,
              invoiceType: 1,
              status: 1,
              financialYear: 1,
              supplyType: 1,
              paymentSummary: 1,
              customerId: 1,
              customerSnapshot: 1,
              invoiceNumber: 1,
            },
          },
        ],
        as: 'inv',
      },
    },
    { $unwind: '$inv' },
    { $match: invMatch },
  ];
}

function resolveAuthoritativeDueDate(
  invoiceDate: Date,
  dueDate?: Date | null,
  paymentTerms?: string | null
): { effectiveDueDate: Date | null; dueDateSource: 'DUE_DATE' | 'PAYMENT_TERMS' | 'NOT_AVAILABLE' } {
  if (dueDate instanceof Date && !Number.isNaN(dueDate.getTime())) {
    const parts = getIstYmdParts(dueDate);
    return {
      effectiveDueDate: istMidnightToUtc(parts.year, parts.month, parts.day),
      dueDateSource: 'DUE_DATE',
    };
  }

  const terms = String(paymentTerms || '').trim().toUpperCase();
  if (!terms) {
    return { effectiveDueDate: null, dueDateSource: 'NOT_AVAILABLE' };
  }

  if (/^(IMMEDIATE|DUE ON RECEIPT|ON RECEIPT|COD|CASH ON DELIVERY)$/i.test(terms)) {
    const invParts = getIstYmdParts(invoiceDate);
    return {
      effectiveDueDate: istMidnightToUtc(invParts.year, invParts.month, invParts.day),
      dueDateSource: 'PAYMENT_TERMS',
    };
  }

  const netMatch =
    terms.match(/^(?:NET[\s-]*)(\d{1,3})(?:\s*DAYS?)?$/i) ||
    terms.match(/^(?:WITHIN|DUE\s+IN)\s+(\d{1,3})\s*DAYS?$/i) ||
    terms.match(/^(\d{1,3})\s*DAYS?$/i);

  if (netMatch) {
    const days = Number(netMatch[1]);
    if (Number.isInteger(days) && days >= 0 && days <= 365) {
      const invParts = getIstYmdParts(invoiceDate);
      return {
        effectiveDueDate: istMidnightToUtc(invParts.year, invParts.month, invParts.day + days),
        dueDateSource: 'PAYMENT_TERMS',
      };
    }
  }

  return { effectiveDueDate: null, dueDateSource: 'NOT_AVAILABLE' };
}

type AgingBucketKey =
  | 'CURRENT_NOT_DUE'
  | 'OVERDUE_1_15'
  | 'OVERDUE_16_30'
  | 'OVERDUE_31_60'
  | 'OVERDUE_61_90'
  | 'OVERDUE_90_PLUS'
  | 'DUE_DATE_NOT_AVAILABLE';

function classifyAgingBucket(daysOverdue: number | null): AgingBucketKey {
  if (daysOverdue === null) return 'DUE_DATE_NOT_AVAILABLE';
  if (daysOverdue <= 0) return 'CURRENT_NOT_DUE';
  if (daysOverdue <= 15) return 'OVERDUE_1_15';
  if (daysOverdue <= 30) return 'OVERDUE_16_30';
  if (daysOverdue <= 60) return 'OVERDUE_31_60';
  if (daysOverdue <= 90) return 'OVERDUE_61_90';
  return 'OVERDUE_90_PLUS';
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Protect spreadsheet tools against formula injection (leading =, +, -, @, \t, \r)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatMinorInrDecimal(minor: number): string {
  return (minor / 100).toFixed(2);
}

function buildCsvString(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\r\n');
}

function buildCustomerGroupIdExpr(prefix = ''): Record<string, any> {
  const p = prefix ? `${prefix}.` : '';
  return {
    $cond: [
      { $ne: [`$${p}customerId`, null] },
      { $concat: ['ID:', { $toString: `$${p}customerId` }] },
      {
        $concat: [
          'SNAPSHOT:',
          { $ifNull: [`$${p}customerSnapshot.name`, 'Walk-in Customer'] },
          '|',
          { $ifNull: [`$${p}customerSnapshot.contact.phone`, ''] },
          '|',
          { $ifNull: [`$${p}customerSnapshot.taxProfile.gstin`, ''] },
        ],
      },
    ],
  };
}

export class GstAnalyticsService {
  private static resolveRange(filters: GstAnalyticsFilters): ResolvedDateRange {
    return resolveDateRange({
      preset: filters.preset || 'THIS_MONTH',
      from: filters.from,
      to: filters.to,
      groupBy: filters.groupBy,
    });
  }

  public static async getOverview(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, previousStartDate, previousEndExclusiveDate, isAllTime } = range;

    const currentInvoiceMatch = buildBaseInvoiceMatch(bId, filters, {
      status: 'FINALIZED',
      includeDateRange: range,
    });

    const excludedMatch = buildBaseInvoiceMatch(bId, filters, {
      status: 'ALL',
      includeDateRange: range,
    });
    excludedMatch.status = { $in: ['DRAFT', 'CANCELLED'] };

    const allTimeInvoiceMatch = buildBaseInvoiceMatch(bId, {
      financialYear: filters.financialYear,
      supplyType: filters.supplyType,
      customerId: filters.customerId,
    }, { status: 'FINALIZED' });

    const paymentPipeline = buildPaymentLookupPipeline(
      bId,
      filters,
      startDate,
      endExclusiveDate,
      isAllTime,
      'CONFIRMED'
    );

    const reversedPaymentPipeline = buildPaymentLookupPipeline(
      bId,
      filters,
      startDate,
      endExclusiveDate,
      isAllTime,
      'REVERSED'
    );

    const previousInvoicePromise =
      previousStartDate && previousEndExclusiveDate
        ? Invoice.aggregate([
            {
              $match: {
                ...buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED' }),
                invoiceDate: { $gte: previousStartDate, $lt: previousEndExclusiveDate },
              },
            },
            {
              $group: {
                _id: null,
                invoiceCount: { $sum: 1 },
                taxableValueMinor: { $sum: '$totals.taxableAmountMinor' },
                totalGstChargedMinor: { $sum: '$totals.taxTotalMinor' },
                invoiceValueMinor: { $sum: '$totals.grandTotalMinor' },
              },
            },
          ])
        : Promise.resolve([]);

    const previousCollectionsPromise =
      previousStartDate && previousEndExclusiveDate
        ? Payment.aggregate([
            ...buildPaymentLookupPipeline(
              bId,
              filters,
              previousStartDate,
              previousEndExclusiveDate,
              false,
              'CONFIRMED'
            ),
            {
              $group: {
                _id: null,
                collectionsMinor: { $sum: '$amountMinor' },
                paymentCount: { $sum: 1 },
              },
            },
          ])
        : Promise.resolve([]);

    const [
      salesAgg,
      excludedAgg,
      collectionsAgg,
      reversedAgg,
      allTimeArAgg,
      cancelledPaidAgg,
      prevSalesAgg,
      prevCollectionsAgg,
    ] = await Promise.all([
      Invoice.aggregate([
        { $match: currentInvoiceMatch },
        {
          $project: {
            supplyType: 1,
            customerKey: buildCustomerGroupIdExpr(),
            taxableValueMinor: { $ifNull: ['$totals.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$totals.taxTotalMinor', 0] },
            roundingMinor: { $ifNull: ['$totals.roundingMinor', 0] },
            grandTotalMinor: { $ifNull: ['$totals.grandTotalMinor', 0] },
            cgstMinor: buildTaxComponentReduce('$totals.taxes', 'CGST'),
            sgstMinor: buildTaxComponentReduce('$totals.taxes', 'SGST'),
            igstMinor: buildTaxComponentReduce('$totals.taxes', 'IGST'),
            cessMinor: buildTaxComponentReduce('$totals.taxes', 'CESS'),
            paidMinor: { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
            dueMinor: { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
            excessMinor: {
              $max: [
                0,
                {
                  $subtract: [
                    { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
                    { $ifNull: ['$totals.grandTotalMinor', 0] },
                  ],
                },
              ],
            },
            paymentStatus: '$paymentSummary.status',
          },
        },
        {
          $group: {
            _id: null,
            invoiceCount: { $sum: 1 },
            uniqueCustomers: { $addToSet: '$customerKey' },
            taxableValueMinor: { $sum: '$taxableValueMinor' },
            cgstMinor: { $sum: '$cgstMinor' },
            sgstMinor: { $sum: '$sgstMinor' },
            igstMinor: { $sum: '$igstMinor' },
            cessMinor: { $sum: '$cessMinor' },
            totalGstChargedMinor: { $sum: '$totalTaxMinor' },
            roundingMinor: { $sum: '$roundingMinor' },
            invoiceValueMinor: { $sum: '$grandTotalMinor' },
            linkedPaidMinor: { $sum: '$paidMinor' },
            linkedDueMinor: { $sum: '$dueMinor' },
            linkedExcessPaidMinor: { $sum: '$excessMinor' },
            paidCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'PAID'] }, 1, 0] } },
            partialCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'PARTIALLY_PAID'] }, 1, 0] } },
            unpaidCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'UNPAID'] }, 1, 0] } },
            intraStateCount: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTRA_STATE'] }, 1, 0] } },
            intraStateValueMinor: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTRA_STATE'] }, '$grandTotalMinor', 0] } },
            intraStateTaxMinor: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTRA_STATE'] }, '$totalTaxMinor', 0] } },
            interStateCount: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTER_STATE'] }, 1, 0] } },
            interStateValueMinor: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTER_STATE'] }, '$grandTotalMinor', 0] } },
            interStateTaxMinor: { $sum: { $cond: [{ $eq: ['$supplyType', 'INTER_STATE'] }, '$totalTaxMinor', 0] } },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: excludedMatch },
        { $group: { _id: '$status', count: { $sum: 1 }, valueMinor: { $sum: '$totals.grandTotalMinor' } } },
      ]),
      Payment.aggregate([
        ...paymentPipeline,
        {
          $group: {
            _id: null,
            collectionsMinor: { $sum: '$amountMinor' },
            paymentCount: { $sum: 1 },
          },
        },
      ]),
      Payment.aggregate([
        ...reversedPaymentPipeline,
        {
          $group: {
            _id: null,
            reversedCount: { $sum: 1 },
            reversedAmountMinor: { $sum: '$amountMinor' },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: allTimeInvoiceMatch },
        {
          $group: {
            _id: null,
            totalFinalizedCount: { $sum: 1 },
            outstandingMinor: { $sum: { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] } },
            excessPaidMinor: {
              $sum: {
                $max: [
                  0,
                  {
                    $subtract: [
                      { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
                      { $ifNull: ['$totals.grandTotalMinor', 0] },
                    ],
                  },
                ],
              },
            },
            outstandingInvoiceCount: {
              $sum: { $cond: [{ $gt: ['$paymentSummary.dueAmountMinor', 0] }, 1, 0] },
            },
            excessPaidInvoiceCount: {
              $sum: {
                $cond: [
                  { $gt: ['$paymentSummary.paidAmountMinor', '$totals.grandTotalMinor'] },
                  1,
                  0,
                ],
              },
            },
            paidCount: { $sum: { $cond: [{ $eq: ['$paymentSummary.status', 'PAID'] }, 1, 0] } },
            partialCount: { $sum: { $cond: [{ $eq: ['$paymentSummary.status', 'PARTIALLY_PAID'] }, 1, 0] } },
            partialDueMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$paymentSummary.status', 'PARTIALLY_PAID'] },
                  { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
                  0,
                ],
              },
            },
            unpaidCount: { $sum: { $cond: [{ $eq: ['$paymentSummary.status', 'UNPAID'] }, 1, 0] } },
            unpaidDueMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$paymentSummary.status', 'UNPAID'] },
                  { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      Invoice.aggregate([
        {
          $match: {
            businessId: bId,
            invoiceType: 'GST',
            status: 'CANCELLED',
            'paymentSummary.paidAmountMinor': { $gt: 0 },
          },
        },
        {
          $project: {
            _id: 1,
            invoiceNumber: 1,
            paidAmountMinor: '$paymentSummary.paidAmountMinor',
          },
        },
      ]),
      previousInvoicePromise,
      previousCollectionsPromise,
    ]);

    const s = salesAgg[0] || {
      invoiceCount: 0,
      uniqueCustomers: [],
      taxableValueMinor: 0,
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
      cessMinor: 0,
      totalGstChargedMinor: 0,
      roundingMinor: 0,
      invoiceValueMinor: 0,
      linkedPaidMinor: 0,
      linkedDueMinor: 0,
      linkedExcessPaidMinor: 0,
      paidCount: 0,
      partialCount: 0,
      unpaidCount: 0,
      intraStateCount: 0,
      intraStateValueMinor: 0,
      intraStateTaxMinor: 0,
      interStateCount: 0,
      interStateValueMinor: 0,
      interStateTaxMinor: 0,
    };

    const excludedDraft = excludedAgg.find((e) => e._id === 'DRAFT');
    const excludedCancelled = excludedAgg.find((e) => e._id === 'CANCELLED');
    const col = collectionsAgg[0] || { collectionsMinor: 0, paymentCount: 0 };
    const rev = reversedAgg[0] || { reversedCount: 0, reversedAmountMinor: 0 };
    const ar = allTimeArAgg[0] || {
      totalFinalizedCount: 0,
      outstandingMinor: 0,
      excessPaidMinor: 0,
      outstandingInvoiceCount: 0,
      excessPaidInvoiceCount: 0,
      paidCount: 0,
      partialCount: 0,
      partialDueMinor: 0,
      unpaidCount: 0,
      unpaidDueMinor: 0,
    };

    const prevSales = prevSalesAgg[0] || {
      invoiceCount: 0,
      taxableValueMinor: 0,
      totalGstChargedMinor: 0,
      invoiceValueMinor: 0,
    };
    const prevCol = prevCollectionsAgg[0] || { collectionsMinor: 0, paymentCount: 0 };

    const avgInvoiceValueMinor =
      s.invoiceCount > 0 ? Math.round(s.invoiceValueMinor / s.invoiceCount) : 0;
    const periodSettledRatePercent =
      s.invoiceValueMinor > 0
        ? Math.min(100, Math.round((s.linkedPaidMinor / s.invoiceValueMinor) * 1000) / 10)
        : 0;
    const cashflowToSalesRatioPercent =
      s.invoiceValueMinor > 0
        ? Math.round((col.collectionsMinor / s.invoiceValueMinor) * 1000) / 10
        : null;

    return {
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      dateRange: {
        from: range.fromIst,
        to: range.toIst,
        preset: range.preset,
        groupBy: range.groupBy,
        isAllTime: range.isAllTime,
      },
      kpis: {
        taxableValueMinor: s.taxableValueMinor,
        totalGstChargedMinor: s.totalGstChargedMinor,
        cgstMinor: s.cgstMinor,
        sgstMinor: s.sgstMinor,
        igstMinor: s.igstMinor,
        cessMinor: s.cessMinor,
        roundingMinor: s.roundingMinor,
        invoiceValueMinor: s.invoiceValueMinor,
        invoiceCount: s.invoiceCount,
        uniqueCustomerCount: Array.isArray(s.uniqueCustomers) ? s.uniqueCustomers.length : 0,
        averageInvoiceValueMinor: avgInvoiceValueMinor,
        // Cashflow Basis in selected date range (Payment.paidAt)
        collectionsInPeriodMinor: col.collectionsMinor,
        paymentTransactionCount: col.paymentCount,
        cashflowToSalesRatioPercent,
        // Invoice-linked payments & period dues (Invoice.invoiceDate in period)
        linkedPaidOnPeriodInvoicesMinor: s.linkedPaidMinor,
        dueOnPeriodInvoicesMinor: s.linkedDueMinor,
        excessPaidOnPeriodInvoicesMinor: s.linkedExcessPaidMinor,
        periodSettledRatePercent,
        // Authoritative All-Time Receivables across all finalized GST invoices
        allTimeOutstandingMinor: ar.outstandingMinor,
        allTimeExcessPaidMinor: ar.excessPaidMinor,
        allTimeOutstandingInvoiceCount: ar.outstandingInvoiceCount,
        allTimeExcessPaidInvoiceCount: ar.excessPaidInvoiceCount,
        allTimeTotalFinalizedCount: ar.totalFinalizedCount,
        periodPaymentStatusCounts: {
          paid: s.paidCount,
          partiallyPaid: s.partialCount,
          unpaid: s.unpaidCount,
        },
        allTimePaymentStatusBreakdown: {
          paidCount: ar.paidCount,
          partialCount: ar.partialCount,
          partialDueMinor: ar.partialDueMinor,
          unpaidCount: ar.unpaidCount,
          unpaidDueMinor: ar.unpaidDueMinor,
        },
        supplySplit: {
          intraStateCount: s.intraStateCount,
          intraStateValueMinor: s.intraStateValueMinor,
          intraStateTaxMinor: s.intraStateTaxMinor,
          interStateCount: s.interStateCount,
          interStateValueMinor: s.interStateValueMinor,
          interStateTaxMinor: s.interStateTaxMinor,
        },
      },
      excludedRecords: {
        excludedDraftCount: excludedDraft?.count || 0,
        excludedDraftValueMinor: excludedDraft?.valueMinor || 0,
        excludedCancelledCount: excludedCancelled?.count || 0,
        excludedCancelledValueMinor: excludedCancelled?.valueMinor || 0,
      },
      exceptions: {
        reversedPaymentsSummary: {
          count: rev.reversedCount,
          amountMinor: rev.reversedAmountMinor,
        },
        cancelledWithPaymentsException: {
          count: cancelledPaidAgg.length,
          invoices: cancelledPaidAgg.map((doc) => ({
            invoiceId: String(doc._id),
            invoiceNumber: doc.invoiceNumber || null,
            paidAmountMinor: doc.paidAmountMinor,
          })),
        },
      },
      comparison: {
        hasPreviousRange: Boolean(previousStartDate && previousEndExclusiveDate),
        hasPreviousData: prevSales.invoiceValueMinor > 0 || prevCol.collectionsMinor > 0,
        prevInvoiceCount: prevSales.invoiceCount,
        prevTaxableValueMinor: prevSales.taxableValueMinor,
        prevTotalGstChargedMinor: prevSales.totalGstChargedMinor,
        prevInvoiceValueMinor: prevSales.invoiceValueMinor,
        prevCollectionsMinor: prevCol.collectionsMinor,
        invoiceValueGrowthPercent: calcGrowthPercent(s.invoiceValueMinor, prevSales.invoiceValueMinor),
        taxableGrowthPercent: calcGrowthPercent(s.taxableValueMinor, prevSales.taxableValueMinor),
        gstGrowthPercent: calcGrowthPercent(s.totalGstChargedMinor, prevSales.totalGstChargedMinor),
        collectionsGrowthPercent: calcGrowthPercent(col.collectionsMinor, prevCol.collectionsMinor),
        invoiceCountGrowthPercent: calcGrowthPercent(s.invoiceCount, prevSales.invoiceCount),
      },
    };
  }

  public static async getSalesTrend(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, groupBy, isAllTime } = range;

    const match = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });
    const periodExpr = buildIstGroupIdExpr('$invoiceDate', groupBy);
    const paymentPeriodExpr = buildIstGroupIdExpr('$paidAt', groupBy);

    const [salesBuckets, paymentBuckets] = await Promise.all([
      Invoice.aggregate([
        { $match: match },
        {
          $group: {
            _id: periodExpr,
            invoiceCount: { $sum: 1 },
            taxableValueMinor: { $sum: { $ifNull: ['$totals.taxableAmountMinor', 0] } },
            gstChargedMinor: { $sum: { $ifNull: ['$totals.taxTotalMinor', 0] } },
            roundingMinor: { $sum: { $ifNull: ['$totals.roundingMinor', 0] } },
            invoiceValueMinor: { $sum: { $ifNull: ['$totals.grandTotalMinor', 0] } },
            cgstMinor: { $sum: buildTaxComponentReduce('$totals.taxes', 'CGST') },
            sgstMinor: { $sum: buildTaxComponentReduce('$totals.taxes', 'SGST') },
            igstMinor: { $sum: buildTaxComponentReduce('$totals.taxes', 'IGST') },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Payment.aggregate([
        ...buildPaymentLookupPipeline(bId, filters, startDate, endExclusiveDate, isAllTime, 'CONFIRMED'),
        {
          $group: {
            _id: paymentPeriodExpr,
            collectionsMinor: { $sum: '$amountMinor' },
            paymentCount: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const map: Record<
      string,
      {
        period: string;
        dateLabel: string;
        invoiceCount: number;
        taxableValueMinor: number;
        gstChargedMinor: number;
        cgstMinor: number;
        sgstMinor: number;
        igstMinor: number;
        roundingMinor: number;
        invoiceValueMinor: number;
        collectionsMinor: number;
        paymentCount: number;
      }
    > = {};

    if (!isAllTime && groupBy !== 'hour') {
      for (const b of buildEmptyIstBuckets(startDate, endExclusiveDate, groupBy)) {
        map[b.period] = {
          period: b.period,
          dateLabel: b.dateLabel,
          invoiceCount: 0,
          taxableValueMinor: 0,
          gstChargedMinor: 0,
          cgstMinor: 0,
          sgstMinor: 0,
          igstMinor: 0,
          roundingMinor: 0,
          invoiceValueMinor: 0,
          collectionsMinor: 0,
          paymentCount: 0,
        };
      }
    }

    for (const row of salesBuckets) {
      if (!row._id) continue;
      if (!map[row._id]) {
        map[row._id] = {
          period: row._id,
          dateLabel: row._id,
          invoiceCount: 0,
          taxableValueMinor: 0,
          gstChargedMinor: 0,
          cgstMinor: 0,
          sgstMinor: 0,
          igstMinor: 0,
          roundingMinor: 0,
          invoiceValueMinor: 0,
          collectionsMinor: 0,
          paymentCount: 0,
        };
      }
      map[row._id].invoiceCount = row.invoiceCount;
      map[row._id].taxableValueMinor = row.taxableValueMinor;
      map[row._id].gstChargedMinor = row.gstChargedMinor;
      map[row._id].cgstMinor = row.cgstMinor;
      map[row._id].sgstMinor = row.sgstMinor;
      map[row._id].igstMinor = row.igstMinor;
      map[row._id].roundingMinor = row.roundingMinor;
      map[row._id].invoiceValueMinor = row.invoiceValueMinor;
    }

    for (const row of paymentBuckets) {
      if (!row._id) continue;
      if (!map[row._id]) {
        map[row._id] = {
          period: row._id,
          dateLabel: row._id,
          invoiceCount: 0,
          taxableValueMinor: 0,
          gstChargedMinor: 0,
          cgstMinor: 0,
          sgstMinor: 0,
          igstMinor: 0,
          roundingMinor: 0,
          invoiceValueMinor: 0,
          collectionsMinor: 0,
          paymentCount: 0,
        };
      }
      map[row._id].collectionsMinor = row.collectionsMinor;
      map[row._id].paymentCount = row.paymentCount;
    }

    const series = Object.values(map).sort((a, b) => a.period.localeCompare(b.period));

    return {
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      dateRange: {
        from: range.fromIst,
        to: range.toIst,
        preset: range.preset,
        groupBy,
      },
      series,
    };
  }

  public static async getTaxBreakdown(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const match = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });

    const [totalsAgg, posAgg] = await Promise.all([
      Invoice.aggregate([
        { $match: match },
        {
          $project: {
            supplyType: 1,
            taxableValueMinor: { $ifNull: ['$totals.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$totals.taxTotalMinor', 0] },
            roundingMinor: { $ifNull: ['$totals.roundingMinor', 0] },
            grandTotalMinor: { $ifNull: ['$totals.grandTotalMinor', 0] },
            cgstMinor: buildTaxComponentReduce('$totals.taxes', 'CGST'),
            sgstMinor: buildTaxComponentReduce('$totals.taxes', 'SGST'),
            igstMinor: buildTaxComponentReduce('$totals.taxes', 'IGST'),
            cessMinor: buildTaxComponentReduce('$totals.taxes', 'CESS'),
          },
        },
        {
          $group: {
            _id: '$supplyType',
            invoiceCount: { $sum: 1 },
            taxableValueMinor: { $sum: '$taxableValueMinor' },
            cgstMinor: { $sum: '$cgstMinor' },
            sgstMinor: { $sum: '$sgstMinor' },
            igstMinor: { $sum: '$igstMinor' },
            cessMinor: { $sum: '$cessMinor' },
            totalTaxMinor: { $sum: '$totalTaxMinor' },
            roundingMinor: { $sum: '$roundingMinor' },
            invoiceValueMinor: { $sum: '$grandTotalMinor' },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: match },
        {
          $project: {
            state: { $ifNull: ['$placeOfSupply.state', 'Unspecified'] },
            stateCode: { $ifNull: ['$placeOfSupply.stateCode', ''] },
            supplyType: { $ifNull: ['$supplyType', 'INTRA_STATE'] },
            taxableValueMinor: { $ifNull: ['$totals.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$totals.taxTotalMinor', 0] },
            grandTotalMinor: { $ifNull: ['$totals.grandTotalMinor', 0] },
            cgstMinor: buildTaxComponentReduce('$totals.taxes', 'CGST'),
            sgstMinor: buildTaxComponentReduce('$totals.taxes', 'SGST'),
            igstMinor: buildTaxComponentReduce('$totals.taxes', 'IGST'),
          },
        },
        {
          $group: {
            _id: { state: '$state', stateCode: '$stateCode', supplyType: '$supplyType' },
            invoiceCount: { $sum: 1 },
            taxableValueMinor: { $sum: '$taxableValueMinor' },
            cgstMinor: { $sum: '$cgstMinor' },
            sgstMinor: { $sum: '$sgstMinor' },
            igstMinor: { $sum: '$igstMinor' },
            totalTaxMinor: { $sum: '$totalTaxMinor' },
            invoiceValueMinor: { $sum: '$grandTotalMinor' },
          },
        },
        { $sort: { invoiceValueMinor: -1, '_id.state': 1 } },
      ]),
    ]);

    const summary = {
      invoiceCount: 0,
      taxableValueMinor: 0,
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
      cessMinor: 0,
      totalGstChargedMinor: 0,
      roundingMinor: 0,
      invoiceValueMinor: 0,
    };

    const bySupplyType = {
      INTRA_STATE: {
        invoiceCount: 0,
        taxableValueMinor: 0,
        cgstMinor: 0,
        sgstMinor: 0,
        igstMinor: 0,
        totalTaxMinor: 0,
        invoiceValueMinor: 0,
      },
      INTER_STATE: {
        invoiceCount: 0,
        taxableValueMinor: 0,
        cgstMinor: 0,
        sgstMinor: 0,
        igstMinor: 0,
        totalTaxMinor: 0,
        invoiceValueMinor: 0,
      },
    };

    for (const row of totalsAgg) {
      summary.invoiceCount += row.invoiceCount;
      summary.taxableValueMinor += row.taxableValueMinor;
      summary.cgstMinor += row.cgstMinor;
      summary.sgstMinor += row.sgstMinor;
      summary.igstMinor += row.igstMinor;
      summary.cessMinor += row.cessMinor;
      summary.totalGstChargedMinor += row.totalTaxMinor;
      summary.roundingMinor += row.roundingMinor;
      summary.invoiceValueMinor += row.invoiceValueMinor;

      const key = row._id === 'INTER_STATE' ? 'INTER_STATE' : 'INTRA_STATE';
      bySupplyType[key].invoiceCount += row.invoiceCount;
      bySupplyType[key].taxableValueMinor += row.taxableValueMinor;
      bySupplyType[key].cgstMinor += row.cgstMinor;
      bySupplyType[key].sgstMinor += row.sgstMinor;
      bySupplyType[key].igstMinor += row.igstMinor;
      bySupplyType[key].totalTaxMinor += row.totalTaxMinor;
      bySupplyType[key].invoiceValueMinor += row.invoiceValueMinor;
    }

    const totalTax = summary.totalGstChargedMinor;
    const componentShares = [
      { component: 'CGST', amountMinor: summary.cgstMinor },
      { component: 'SGST', amountMinor: summary.sgstMinor },
      { component: 'IGST', amountMinor: summary.igstMinor },
      ...(summary.cessMinor > 0 ? [{ component: 'CESS', amountMinor: summary.cessMinor }] : []),
    ].map((c) => ({
      ...c,
      sharePercent: totalTax > 0 ? Math.round((c.amountMinor / totalTax) * 1000) / 10 : 0,
    }));

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      summary,
      componentShares,
      bySupplyType,
      byPlaceOfSupply: posAgg.map((row) => ({
        state: row._id.state || 'Unspecified',
        stateCode: row._id.stateCode || null,
        supplyType: row._id.supplyType,
        invoiceCount: row.invoiceCount,
        taxableValueMinor: row.taxableValueMinor,
        cgstMinor: row.cgstMinor,
        sgstMinor: row.sgstMinor,
        igstMinor: row.igstMinor,
        totalTaxMinor: row.totalTaxMinor,
        invoiceValueMinor: row.invoiceValueMinor,
      })),
    };
  }

  public static async getGstRateBreakdown(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const match = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });

    const [rateRows, invoiceTotalsAgg] = await Promise.all([
      Invoice.aggregate([
        { $match: match },
        { $unwind: '$items' },
        {
          $project: {
            invoiceId: '$_id',
            gstRateBps: { $ifNull: ['$items.gstRateBps', 0] },
            quantity: { $ifNull: ['$items.quantity', 0] },
            taxableValueMinor: { $ifNull: ['$items.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$items.taxAmountMinor', 0] },
            cgstMinor: buildTaxComponentReduce('$items.taxes', 'CGST'),
            sgstMinor: buildTaxComponentReduce('$items.taxes', 'SGST'),
            igstMinor: buildTaxComponentReduce('$items.taxes', 'IGST'),
          },
        },
        {
          $group: {
            _id: '$gstRateBps',
            invoiceIds: { $addToSet: '$invoiceId' },
            lineItemCount: { $sum: 1 },
            totalQuantity: { $sum: '$quantity' },
            taxableValueMinor: { $sum: '$taxableValueMinor' },
            cgstMinor: { $sum: '$cgstMinor' },
            sgstMinor: { $sum: '$sgstMinor' },
            igstMinor: { $sum: '$igstMinor' },
            totalTaxMinor: { $sum: '$totalTaxMinor' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Invoice.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            taxableValueMinor: { $sum: { $ifNull: ['$totals.taxableAmountMinor', 0] } },
            totalTaxMinor: { $sum: { $ifNull: ['$totals.taxTotalMinor', 0] } },
            roundingMinor: { $sum: { $ifNull: ['$totals.roundingMinor', 0] } },
            grandTotalMinor: { $sum: { $ifNull: ['$totals.grandTotalMinor', 0] } },
          },
        },
      ]),
    ]);

    const totals = invoiceTotalsAgg[0] || {
      taxableValueMinor: 0,
      totalTaxMinor: 0,
      roundingMinor: 0,
      grandTotalMinor: 0,
    };

    const rates = rateRows.map((r) => {
      const rateBps = Number(r._id || 0);
      const ratePercent = Math.round((rateBps / 100) * 100) / 100;
      const grossBeforeRoundingMinor = r.taxableValueMinor + r.totalTaxMinor;
      return {
        gstRateBps: rateBps,
        gstRatePercent: ratePercent,
        rateLabel: `${ratePercent}% GST`,
        invoiceCount: Array.isArray(r.invoiceIds) ? r.invoiceIds.length : 0,
        lineItemCount: r.lineItemCount,
        totalQuantity: Math.round(r.totalQuantity * 1000) / 1000,
        taxableValueMinor: r.taxableValueMinor,
        cgstMinor: r.cgstMinor,
        sgstMinor: r.sgstMinor,
        igstMinor: r.igstMinor,
        totalTaxMinor: r.totalTaxMinor,
        grossAmountMinor: grossBeforeRoundingMinor,
        taxableSharePercent:
          totals.taxableValueMinor > 0
            ? Math.round((r.taxableValueMinor / totals.taxableValueMinor) * 1000) / 10
            : 0,
      };
    });

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      totals: {
        ...totals,
        note: 'Gross column per GST rate shows Taxable + GST before invoice-level rounding; invoice rounding adjustments are reported separately.',
      },
      rates,
    };
  }

  public static async getHsnSacReport(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const match = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });

    const page = filters.page || 1;
    const limit = filters.limit || 25;
    const skip = (page - 1) * limit;

    const itemMatch: Record<string, any> = {};
    if (filters.gstRateBps !== undefined) {
      itemMatch['items.gstRateBps'] = filters.gstRateBps;
    }
    if (filters.search) {
      const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      itemMatch.$or = [{ 'items.hsnSac': regex }, { 'items.description': regex }];
    }

    const pipeline: mongoose.PipelineStage[] = [
      { $match: match },
      { $unwind: '$items' },
      ...(Object.keys(itemMatch).length > 0 ? [{ $match: itemMatch }] : []),
      {
        $project: {
          invoiceId: '$_id',
          rawHsnSac: {
            $trim: {
              input: { $toString: { $ifNull: ['$items.hsnSac', ''] } },
            },
          },
          uom: { $ifNull: ['$items.uom', 'unit'] },
          gstRateBps: { $ifNull: ['$items.gstRateBps', 0] },
          itemType: { $ifNull: ['$items.type', 'PRODUCT'] },
          description: { $ifNull: ['$items.description', 'Item'] },
          quantity: { $ifNull: ['$items.quantity', 0] },
          taxableValueMinor: { $ifNull: ['$items.taxableAmountMinor', 0] },
          totalTaxMinor: { $ifNull: ['$items.taxAmountMinor', 0] },
          cgstMinor: buildTaxComponentReduce('$items.taxes', 'CGST'),
          sgstMinor: buildTaxComponentReduce('$items.taxes', 'SGST'),
          igstMinor: buildTaxComponentReduce('$items.taxes', 'IGST'),
        },
      },
      {
        $group: {
          _id: {
            hsnSacKey: {
              $cond: [{ $eq: ['$rawHsnSac', ''] }, 'MISSING_HSN_SAC', '$rawHsnSac'],
            },
            uom: '$uom',
            gstRateBps: '$gstRateBps',
          },
          sampleDescriptions: { $addToSet: '$description' },
          itemTypes: { $addToSet: '$itemType' },
          invoiceIds: { $addToSet: '$invoiceId' },
          lineItemCount: { $sum: 1 },
          totalQuantity: { $sum: '$quantity' },
          taxableValueMinor: { $sum: '$taxableValueMinor' },
          cgstMinor: { $sum: '$cgstMinor' },
          sgstMinor: { $sum: '$sgstMinor' },
          igstMinor: { $sum: '$igstMinor' },
          totalTaxMinor: { $sum: '$totalTaxMinor' },
        },
      },
      { $sort: { taxableValueMinor: -1, '_id.hsnSacKey': 1, '_id.gstRateBps': 1 } },
    ];

    const allGroups = await Invoice.aggregate(pipeline);
    const total = allGroups.length;
    const paged = allGroups.slice(skip, skip + limit);

    let missingHsnLineCount = 0;
    let missingHsnTaxableMinor = 0;
    let totalTaxableValueMinor = 0;
    let totalTaxMinor = 0;

    for (const row of allGroups) {
      totalTaxableValueMinor += row.taxableValueMinor;
      totalTaxMinor += row.totalTaxMinor;
      if (row._id.hsnSacKey === 'MISSING_HSN_SAC') {
        missingHsnLineCount += row.lineItemCount;
        missingHsnTaxableMinor += row.taxableValueMinor;
      }
    }

    const entries = paged.map((row) => {
      const isMissing = row._id.hsnSacKey === 'MISSING_HSN_SAC';
      const rateBps = Number(row._id.gstRateBps || 0);
      return {
        hsnSac: isMissing ? null : String(row._id.hsnSacKey),
        hsnSacDisplay: isMissing ? 'Missing / Unspecified' : String(row._id.hsnSacKey),
        isMissingHsnSac: isMissing,
        uom: row._id.uom,
        gstRateBps: rateBps,
        gstRatePercent: Math.round((rateBps / 100) * 100) / 100,
        itemTypes: row.itemTypes,
        sampleDescriptions: (row.sampleDescriptions || []).slice(0, 3),
        invoiceCount: Array.isArray(row.invoiceIds) ? row.invoiceIds.length : 0,
        lineItemCount: row.lineItemCount,
        totalQuantity: Math.round(row.totalQuantity * 1000) / 1000,
        taxableValueMinor: row.taxableValueMinor,
        cgstMinor: row.cgstMinor,
        sgstMinor: row.sgstMinor,
        igstMinor: row.igstMinor,
        totalTaxMinor: row.totalTaxMinor,
        grossAmountMinor: row.taxableValueMinor + row.totalTaxMinor,
      };
    });

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      summary: {
        distinctGroupCount: total,
        totalTaxableValueMinor,
        totalTaxMinor,
        missingHsnLineCount,
        missingHsnTaxableMinor,
      },
      entries,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getPaymentTrend(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, groupBy, isAllTime } = range;
    const periodExpr = buildIstGroupIdExpr('$paidAt', groupBy);

    const rows = await Payment.aggregate([
      ...buildPaymentLookupPipeline(bId, filters, startDate, endExclusiveDate, isAllTime, 'CONFIRMED'),
      {
        $group: {
          _id: periodExpr,
          totalReceivedMinor: { $sum: '$amountMinor' },
          paymentCount: { $sum: 1 },
          cashMinor: { $sum: { $cond: [{ $eq: ['$method', 'CASH'] }, '$amountMinor', 0] } },
          upiMinor: { $sum: { $cond: [{ $eq: ['$method', 'UPI'] }, '$amountMinor', 0] } },
          qrCodeMinor: { $sum: { $cond: [{ $eq: ['$method', 'QR_CODE'] }, '$amountMinor', 0] } },
          bankTransferMinor: { $sum: { $cond: [{ $eq: ['$method', 'BANK_TRANSFER'] }, '$amountMinor', 0] } },
          chequeMinor: { $sum: { $cond: [{ $eq: ['$method', 'CHEQUE'] }, '$amountMinor', 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const map: Record<string, any> = {};
    if (!isAllTime && groupBy !== 'hour') {
      for (const b of buildEmptyIstBuckets(startDate, endExclusiveDate, groupBy)) {
        map[b.period] = {
          period: b.period,
          dateLabel: b.dateLabel,
          totalReceivedMinor: 0,
          paymentCount: 0,
          cashMinor: 0,
          upiMinor: 0,
          qrCodeMinor: 0,
          bankTransferMinor: 0,
          chequeMinor: 0,
        };
      }
    }

    for (const r of rows) {
      if (!r._id) continue;
      map[r._id] = {
        period: r._id,
        dateLabel: map[r._id]?.dateLabel || r._id,
        totalReceivedMinor: r.totalReceivedMinor,
        paymentCount: r.paymentCount,
        cashMinor: r.cashMinor,
        upiMinor: r.upiMinor,
        qrCodeMinor: r.qrCodeMinor,
        bankTransferMinor: r.bankTransferMinor,
        chequeMinor: r.chequeMinor,
      };
    }

    return {
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset, groupBy },
      series: Object.values(map).sort((a: any, b: any) => a.period.localeCompare(b.period)),
    };
  }

  public static async getPaymentModes(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, isAllTime } = range;

    const rows = await Payment.aggregate([
      ...buildPaymentLookupPipeline(bId, filters, startDate, endExclusiveDate, isAllTime, 'CONFIRMED'),
      {
        $group: {
          _id: '$method',
          amountMinor: { $sum: '$amountMinor' },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { amountMinor: -1, transactionCount: -1 } },
    ]);

    const totalReceivedMinor = rows.reduce((s, r) => s + r.amountMinor, 0);
    const totalTransactions = rows.reduce((s, r) => s + r.transactionCount, 0);

    const modeLabels: Record<string, string> = {
      CASH: 'Cash',
      UPI: 'UPI',
      QR_CODE: 'QR Code',
      BANK_TRANSFER: 'Bank Transfer',
      CHEQUE: 'Cheque',
    };

    const modes = rows.map((r) => ({
      method: r._id,
      label: modeLabels[r._id] || String(r._id).replace(/_/g, ' '),
      transactionCount: r.transactionCount,
      amountMinor: r.amountMinor,
      sharePercent:
        totalReceivedMinor > 0 ? Math.round((r.amountMinor / totalReceivedMinor) * 1000) / 10 : 0,
      transactionSharePercent:
        totalTransactions > 0 ? Math.round((r.transactionCount / totalTransactions) * 1000) / 10 : 0,
    }));

    const highestValueMode = modes[0] || null;
    const mostFrequentMode =
      modes.length > 0 ? [...modes].sort((a, b) => b.transactionCount - a.transactionCount)[0] : null;

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      totalReceivedMinor,
      totalTransactions,
      highestValueMode,
      mostFrequentMode,
      modes,
    };
  }

  public static async getPaymentAccounts(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, isAllTime } = range;

    const [rows, allAccounts] = await Promise.all([
      Payment.aggregate([
        ...buildPaymentLookupPipeline(bId, filters, startDate, endExclusiveDate, isAllTime, 'CONFIRMED'),
        {
          $group: {
            _id: {
              accountId: { $ifNull: ['$paymentAccountId', null] },
              displayName: {
                $ifNull: [
                  '$paymentAccountSnapshot.displayName',
                  { $ifNull: ['$paymentAccountSnapshot.name', 'Shop Counter Cash'] },
                ],
              },
              type: { $ifNull: ['$paymentAccountSnapshot.type', '$method'] },
              maskedIdentifier: {
                $ifNull: [
                  '$paymentAccountSnapshot.maskedAccountNumber',
                  { $ifNull: ['$paymentAccountSnapshot.upiId', null] },
                ],
              },
            },
            amountReceivedMinor: { $sum: '$amountMinor' },
            paymentCount: { $sum: 1 },
            methodsUsed: { $addToSet: '$method' },
          },
        },
        { $sort: { amountReceivedMinor: -1 } },
      ]),
      PaymentAccount.find({ businessId: bId })
        .select('_id name displayName type maskedAccountNumber upiId active isDefault')
        .lean(),
    ]);

    const accountLookup = new Map<string, any>();
    for (const acc of allAccounts) {
      accountLookup.set(String(acc._id), acc);
    }

    const totalReceivedMinor = rows.reduce((s, r) => s + r.amountReceivedMinor, 0);

    const accounts = rows.map((r) => {
      const accountId = r._id.accountId ? String(r._id.accountId) : null;
      const master = accountId ? accountLookup.get(accountId) : null;
      return {
        accountId,
        isCashCounter: !accountId && r._id.type === 'CASH',
        accountName: master?.displayName || r._id.displayName || 'Shop Counter Cash',
        type: master?.type || r._id.type,
        maskedIdentifier:
          master?.maskedAccountNumber || master?.upiId || r._id.maskedIdentifier || null,
        isActive: accountId ? Boolean(master?.active) : true,
        isArchived: Boolean(accountId && master && !master.active),
        paymentCount: r.paymentCount,
        amountReceivedMinor: r.amountReceivedMinor,
        methodsUsed: r.methodsUsed,
        sharePercent:
          totalReceivedMinor > 0
            ? Math.round((r.amountReceivedMinor / totalReceivedMinor) * 1000) / 10
            : 0,
      };
    });

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      totalReceivedMinor,
      accounts,
    };
  }

  public static async getCustomerReport(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const { startDate, endExclusiveDate, isAllTime } = range;

    const page = filters.page || 1;
    const limit = filters.limit || 25;
    const skip = (page - 1) * limit;

    const invoiceMatch = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });

    const [periodInvoices, periodPayments, allTimeDueByCustomer] = await Promise.all([
      Invoice.aggregate([
        { $match: invoiceMatch },
        {
          $project: {
            customerKey: buildCustomerGroupIdExpr(),
            customerId: 1,
            customerName: { $ifNull: ['$customerSnapshot.name', 'Walk-in Customer'] },
            phone: { $ifNull: ['$customerSnapshot.contact.phone', null] },
            gstin: { $ifNull: ['$customerSnapshot.taxProfile.gstin', null] },
            taxableValueMinor: { $ifNull: ['$totals.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$totals.taxTotalMinor', 0] },
            grandTotalMinor: { $ifNull: ['$totals.grandTotalMinor', 0] },
            paidMinor: { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
            dueMinor: { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
          },
        },
        {
          $group: {
            _id: '$customerKey',
            customerId: { $first: '$customerId' },
            customerName: { $first: '$customerName' },
            phone: { $first: '$phone' },
            gstin: { $first: '$gstin' },
            invoiceCount: { $sum: 1 },
            taxableValueMinor: { $sum: '$taxableValueMinor' },
            totalGstMinor: { $sum: '$totalTaxMinor' },
            invoiceValueMinor: { $sum: '$grandTotalMinor' },
            invoiceLinkedPaidMinor: { $sum: '$paidMinor' },
            periodDueMinor: { $sum: '$dueMinor' },
          },
        },
      ]),
      Payment.aggregate([
        ...buildPaymentLookupPipeline(bId, filters, startDate, endExclusiveDate, isAllTime, 'CONFIRMED'),
        {
          $project: {
            customerKey: buildCustomerGroupIdExpr('inv'),
            customerId: '$inv.customerId',
            customerName: { $ifNull: ['$inv.customerSnapshot.name', 'Walk-in Customer'] },
            phone: { $ifNull: ['$inv.customerSnapshot.contact.phone', null] },
            gstin: { $ifNull: ['$inv.customerSnapshot.taxProfile.gstin', null] },
            amountMinor: 1,
          },
        },
        {
          $group: {
            _id: '$customerKey',
            customerId: { $first: '$customerId' },
            customerName: { $first: '$customerName' },
            phone: { $first: '$phone' },
            gstin: { $first: '$gstin' },
            collectionsInPeriodMinor: { $sum: '$amountMinor' },
            paymentCountInPeriod: { $sum: 1 },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: buildBaseInvoiceMatch(bId, {}, { status: 'FINALIZED' }) },
        {
          $project: {
            customerKey: buildCustomerGroupIdExpr(),
            dueMinor: { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
            excessMinor: {
              $max: [
                0,
                {
                  $subtract: [
                    { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
                    { $ifNull: ['$totals.grandTotalMinor', 0] },
                  ],
                },
              ],
            },
          },
        },
        {
          $group: {
            _id: '$customerKey',
            allTimeOutstandingMinor: { $sum: '$dueMinor' },
            allTimeExcessPaidMinor: { $sum: '$excessMinor' },
          },
        },
      ]),
    ]);

    const merged = new Map<string, any>();

    for (const inv of periodInvoices) {
      merged.set(inv._id, {
        customerKey: inv._id,
        customerId: inv.customerId ? String(inv.customerId) : null,
        customerName: inv.customerName,
        phone: inv.phone || null,
        gstin: inv.gstin || null,
        invoiceCount: inv.invoiceCount,
        taxableValueMinor: inv.taxableValueMinor,
        totalGstMinor: inv.totalGstMinor,
        invoiceValueMinor: inv.invoiceValueMinor,
        invoiceLinkedPaidMinor: inv.invoiceLinkedPaidMinor,
        periodDueMinor: inv.periodDueMinor,
        collectionsInPeriodMinor: 0,
        paymentCountInPeriod: 0,
        allTimeOutstandingMinor: 0,
        allTimeExcessPaidMinor: 0,
      });
    }

    for (const col of periodPayments) {
      const existing = merged.get(col._id);
      if (existing) {
        existing.collectionsInPeriodMinor = col.collectionsInPeriodMinor;
        existing.paymentCountInPeriod = col.paymentCountInPeriod;
      } else {
        merged.set(col._id, {
          customerKey: col._id,
          customerId: col.customerId ? String(col.customerId) : null,
          customerName: col.customerName,
          phone: col.phone || null,
          gstin: col.gstin || null,
          invoiceCount: 0,
          taxableValueMinor: 0,
          totalGstMinor: 0,
          invoiceValueMinor: 0,
          invoiceLinkedPaidMinor: 0,
          periodDueMinor: 0,
          collectionsInPeriodMinor: col.collectionsInPeriodMinor,
          paymentCountInPeriod: col.paymentCountInPeriod,
          allTimeOutstandingMinor: 0,
          allTimeExcessPaidMinor: 0,
        });
      }
    }

    const arMap = new Map<string, { out: number; excess: number }>();
    for (const row of allTimeDueByCustomer) {
      arMap.set(row._id, {
        out: row.allTimeOutstandingMinor,
        excess: row.allTimeExcessPaidMinor,
      });
    }

    let list = Array.from(merged.values()).map((c) => {
      const ar = arMap.get(c.customerKey);
      return {
        ...c,
        allTimeOutstandingMinor: ar?.out ?? 0,
        allTimeExcessPaidMinor: ar?.excess ?? 0,
        averageInvoiceValueMinor:
          c.invoiceCount > 0 ? Math.round(c.invoiceValueMinor / c.invoiceCount) : 0,
      };
    });

    if (filters.search) {
      const q = filters.search.toLowerCase();
      list = list.filter(
        (c) =>
          (c.customerName || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.gstin || '').toLowerCase().includes(q)
      );
    }

    const sortDir = filters.sortOrder === 'asc' ? 1 : -1;
    const sortBy = filters.sortBy || 'sales';
    list.sort((a, b) => {
      let diff = 0;
      if (sortBy === 'taxable') diff = a.taxableValueMinor - b.taxableValueMinor;
      else if (sortBy === 'gst') diff = a.totalGstMinor - b.totalGstMinor;
      else if (sortBy === 'outstanding') diff = a.allTimeOutstandingMinor - b.allTimeOutstandingMinor;
      else if (sortBy === 'invoices') diff = a.invoiceCount - b.invoiceCount;
      else if (sortBy === 'collections') diff = a.collectionsInPeriodMinor - b.collectionsInPeriodMinor;
      else diff = a.invoiceValueMinor - b.invoiceValueMinor;
      if (diff !== 0) return diff * sortDir;
      return a.customerName.localeCompare(b.customerName);
    });

    const total = list.length;
    const customers = list.slice(skip, skip + limit);

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      customers,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getProductReport(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const match = buildBaseInvoiceMatch(bId, filters, { status: 'FINALIZED', includeDateRange: range });

    const page = filters.page || 1;
    const limit = filters.limit || 25;
    const skip = (page - 1) * limit;

    const itemFilter: Record<string, any> = {};
    if (filters.itemType) {
      itemFilter['items.type'] = filters.itemType;
    }
    if (filters.search) {
      const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      itemFilter.$or = [{ 'items.description': regex }, { 'items.hsnSac': regex }];
    }

    const rows = await Invoice.aggregate([
      { $match: match },
      { $unwind: '$items' },
      ...(Object.keys(itemFilter).length > 0 ? [{ $match: itemFilter }] : []),
      {
        $project: {
          invoiceId: '$_id',
          itemKey: {
            $cond: [
              { $ne: ['$items.productId', null] },
              { $concat: ['PID:', { $toString: '$items.productId' }] },
              { $concat: ['DESC:', { $toLower: { $trim: { input: { $ifNull: ['$items.description', ''] } } } }] },
            ],
          },
          productId: '$items.productId',
          description: { $ifNull: ['$items.description', 'Unnamed Item'] },
          type: { $ifNull: ['$items.type', 'PRODUCT'] },
          uom: { $ifNull: ['$items.uom', 'unit'] },
          hsnSac: {
            $let: {
              vars: { trimmed: { $trim: { input: { $toString: { $ifNull: ['$items.hsnSac', ''] } } } } },
              in: { $cond: [{ $eq: ['$$trimmed', ''] }, null, '$$trimmed'] },
            },
          },
          gstRateBps: { $ifNull: ['$items.gstRateBps', 0] },
          quantity: { $ifNull: ['$items.quantity', 0] },
          taxableValueMinor: { $ifNull: ['$items.taxableAmountMinor', 0] },
          totalTaxMinor: { $ifNull: ['$items.taxAmountMinor', 0] },
        },
      },
      {
        $group: {
          _id: {
            itemKey: '$itemKey',
            uom: '$uom',
            gstRateBps: '$gstRateBps',
            hsnSac: '$hsnSac',
          },
          productId: { $first: '$productId' },
          description: { $first: '$description' },
          type: { $first: '$type' },
          invoiceIds: { $addToSet: '$invoiceId' },
          lineItemCount: { $sum: 1 },
          quantitySold: { $sum: '$quantity' },
          taxableValueMinor: { $sum: '$taxableValueMinor' },
          totalTaxMinor: { $sum: '$totalTaxMinor' },
        },
      },
    ]);

    const sortDir = filters.sortOrder === 'asc' ? 1 : -1;
    const sortBy = filters.sortBy || 'taxable';

    const enriched = rows.map((r) => {
      const rateBps = Number(r._id.gstRateBps || 0);
      const grossAmountMinor = r.taxableValueMinor + r.totalTaxMinor;
      return {
        productId: r.productId ? String(r.productId) : null,
        description: r.description,
        type: r.type,
        uom: r._id.uom,
        hsnSac: r._id.hsnSac || null,
        gstRateBps: rateBps,
        gstRatePercent: Math.round((rateBps / 100) * 100) / 100,
        invoiceCount: Array.isArray(r.invoiceIds) ? r.invoiceIds.length : 0,
        lineItemCount: r.lineItemCount,
        quantitySold: Math.round(r.quantitySold * 1000) / 1000,
        taxableValueMinor: r.taxableValueMinor,
        totalTaxMinor: r.totalTaxMinor,
        grossAmountMinor,
        averageTaxableRateMinor:
          r.quantitySold > 0 ? Math.round(r.taxableValueMinor / r.quantitySold) : 0,
      };
    });

    enriched.sort((a, b) => {
      let diff = 0;
      if (sortBy === 'revenue') diff = a.grossAmountMinor - b.grossAmountMinor;
      else if (sortBy === 'quantity') diff = a.quantitySold - b.quantitySold;
      else if (sortBy === 'invoices') diff = a.invoiceCount - b.invoiceCount;
      else if (sortBy === 'gst') diff = a.totalTaxMinor - b.totalTaxMinor;
      else diff = a.taxableValueMinor - b.taxableValueMinor;
      if (diff !== 0) return diff * sortDir;
      return a.description.localeCompare(b.description);
    });

    const total = enriched.length;
    const products = enriched.slice(skip, skip + limit);

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      products,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getOutstandingReport(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const basis = filters.basis || 'ALL_TIME';
    const range = this.resolveRange(filters);

    const asOfIstParts = filters.agingAsOf
      ? parseStrictYmd(filters.agingAsOf, 'agingAsOf')
      : getIstYmdParts(new Date());
    const agingAsOfMidnight = istMidnightToUtc(asOfIstParts.year, asOfIstParts.month, asOfIstParts.day);
    const agingAsOfIso = formatIstYmd(agingAsOfMidnight);

    const match = buildBaseInvoiceMatch(bId, filters, {
      status: 'FINALIZED',
      includeDateRange: basis === 'PERIOD' ? range : undefined,
    });

    if (filters.dueStatus === 'EXCESS_PAID') {
      match.$expr = { $gt: ['$paymentSummary.paidAmountMinor', '$totals.grandTotalMinor'] };
    } else if (filters.dueStatus === 'UNPAID') {
      match['paymentSummary.status'] = 'UNPAID';
      match['paymentSummary.dueAmountMinor'] = { $gt: 0 };
    } else if (filters.dueStatus === 'PARTIALLY_PAID') {
      match['paymentSummary.status'] = 'PARTIALLY_PAID';
      match['paymentSummary.dueAmountMinor'] = { $gt: 0 };
    } else {
      match.$or = [
        { 'paymentSummary.dueAmountMinor': { $gt: 0 } },
        { $expr: { $gt: ['$paymentSummary.paidAmountMinor', '$totals.grandTotalMinor'] } },
      ];
    }

    if (filters.search) {
      const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      match.$and = [
        {
          $or: [
            { invoiceNumber: regex },
            { 'customerSnapshot.name': regex },
            { 'customerSnapshot.contact.phone': regex },
            { 'customerSnapshot.taxProfile.gstin': regex },
          ],
        },
      ];
    }

    const docs = await Invoice.find(match)
      .select(
        '_id invoiceNumber invoiceDate dueDate financialYear supplyType customerId customerSnapshot totals paymentSummary paymentTerms'
      )
      .lean();

    const bucketsMap: Record<
      AgingBucketKey,
      { bucket: AgingBucketKey; label: string; invoiceCount: number; dueAmountMinor: number }
    > = {
      CURRENT_NOT_DUE: { bucket: 'CURRENT_NOT_DUE', label: 'Current (Not Yet Due)', invoiceCount: 0, dueAmountMinor: 0 },
      OVERDUE_1_15: { bucket: 'OVERDUE_1_15', label: '1 - 15 Days Overdue', invoiceCount: 0, dueAmountMinor: 0 },
      OVERDUE_16_30: { bucket: 'OVERDUE_16_30', label: '16 - 30 Days Overdue', invoiceCount: 0, dueAmountMinor: 0 },
      OVERDUE_31_60: { bucket: 'OVERDUE_31_60', label: '31 - 60 Days Overdue', invoiceCount: 0, dueAmountMinor: 0 },
      OVERDUE_61_90: { bucket: 'OVERDUE_61_90', label: '61 - 90 Days Overdue', invoiceCount: 0, dueAmountMinor: 0 },
      OVERDUE_90_PLUS: { bucket: 'OVERDUE_90_PLUS', label: '90+ Days Overdue', invoiceCount: 0, dueAmountMinor: 0 },
      DUE_DATE_NOT_AVAILABLE: {
        bucket: 'DUE_DATE_NOT_AVAILABLE',
        label: 'Due Date Not Available',
        invoiceCount: 0,
        dueAmountMinor: 0,
      },
    };

    let totalOutstandingMinor = 0;
    let totalExcessPaidMinor = 0;
    let outstandingInvoiceCount = 0;
    let excessPaidInvoiceCount = 0;

    const enriched = docs.map((doc: any) => {
      const grandTotalMinor = doc.totals?.grandTotalMinor ?? 0;
      const paidAmountMinor = doc.paymentSummary?.paidAmountMinor ?? 0;
      const dueAmountMinor = Math.max(0, doc.paymentSummary?.dueAmountMinor ?? Math.max(0, grandTotalMinor - paidAmountMinor));
      const excessPaidMinor = Math.max(0, paidAmountMinor - grandTotalMinor);

      const { effectiveDueDate, dueDateSource } = resolveAuthoritativeDueDate(
        doc.invoiceDate,
        doc.dueDate,
        doc.paymentTerms
      );

      let daysOverdue: number | null = null;
      if (effectiveDueDate) {
        daysOverdue = Math.round((agingAsOfMidnight.getTime() - effectiveDueDate.getTime()) / DAY_MS);
      }

      const agingBucket = classifyAgingBucket(daysOverdue);

      if (dueAmountMinor > 0) {
        totalOutstandingMinor += dueAmountMinor;
        outstandingInvoiceCount += 1;
        bucketsMap[agingBucket].invoiceCount += 1;
        bucketsMap[agingBucket].dueAmountMinor += dueAmountMinor;
      }
      if (excessPaidMinor > 0) {
        totalExcessPaidMinor += excessPaidMinor;
        excessPaidInvoiceCount += 1;
      }

      return {
        invoiceId: String(doc._id),
        invoiceNumber: doc.invoiceNumber || null,
        invoiceDate: doc.invoiceDate,
        invoiceDateIst: formatIstYmd(new Date(doc.invoiceDate)),
        dueDate: effectiveDueDate,
        dueDateIst: effectiveDueDate ? formatIstYmd(effectiveDueDate) : null,
        dueDateSource,
        daysOverdue,
        agingBucket,
        financialYear: doc.financialYear || null,
        supplyType: doc.supplyType || 'INTRA_STATE',
        customerId: doc.customerId ? String(doc.customerId) : null,
        customerName: doc.customerSnapshot?.name || 'Walk-in Customer',
        customerPhone: doc.customerSnapshot?.contact?.phone || null,
        customerGstin: doc.customerSnapshot?.taxProfile?.gstin || null,
        paymentTerms: doc.paymentTerms || null,
        taxableValueMinor: doc.totals?.taxableAmountMinor ?? 0,
        totalTaxMinor: doc.totals?.taxTotalMinor ?? 0,
        grandTotalMinor,
        paidAmountMinor,
        dueAmountMinor,
        excessPaidMinor,
        paymentStatus: doc.paymentSummary?.status || 'UNPAID',
      };
    });

    const sortDir = filters.sortOrder === 'asc' ? 1 : -1;
    const sortBy = filters.sortBy || 'due';
    enriched.sort((a, b) => {
      let diff = 0;
      if (sortBy === 'daysOverdue') diff = (a.daysOverdue ?? -99999) - (b.daysOverdue ?? -99999);
      else if (sortBy === 'invoiceDate') diff = new Date(a.invoiceDate).getTime() - new Date(b.invoiceDate).getTime();
      else if (sortBy === 'grandTotal') diff = a.grandTotalMinor - b.grandTotalMinor;
      else diff = a.dueAmountMinor - b.dueAmountMinor;
      if (diff !== 0) return diff * sortDir;
      return new Date(b.invoiceDate).getTime() - new Date(a.invoiceDate).getTime();
    });

    const page = filters.page || 1;
    const limit = filters.limit || 25;
    const skip = (page - 1) * limit;
    const total = enriched.length;

    return {
      currency: 'INR',
      basis,
      agingAsOf: agingAsOfIso,
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      summary: {
        totalOutstandingMinor,
        outstandingInvoiceCount,
        totalExcessPaidMinor,
        excessPaidInvoiceCount,
      },
      agingBuckets: Object.values(bucketsMap),
      items: enriched.slice(skip, skip + limit),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getInvoiceRegister(businessId: string, filters: GstAnalyticsFilters) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const range = this.resolveRange(filters);
    const requestedStatus = filters.status || 'FINALIZED';

    const match = buildBaseInvoiceMatch(bId, filters, {
      status: requestedStatus,
      includeDateRange: range,
    });

    if (filters.search) {
      const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      match.$or = [
        { invoiceNumber: regex },
        { 'customerSnapshot.name': regex },
        { 'customerSnapshot.contact.phone': regex },
        { 'customerSnapshot.taxProfile.gstin': regex },
        { 'items.hsnSac': regex },
      ];
    }

    const page = filters.page || 1;
    const limit = filters.limit || 25;
    const skip = (page - 1) * limit;

    const sortDir = filters.sortOrder === 'asc' ? 1 : -1;
    const sortBy = filters.sortBy || 'invoiceDate';
    const sortFieldMap: Record<string, string> = {
      invoiceDate: 'invoiceDate',
      invoiceNumber: 'invoiceNumber',
      grandTotal: 'totals.grandTotalMinor',
      taxable: 'totals.taxableAmountMinor',
      due: 'paymentSummary.dueAmountMinor',
    };
    const sortField = sortFieldMap[sortBy] || 'invoiceDate';

    const [docs, total, totalsAgg] = await Promise.all([
      Invoice.find(match)
        .select(
          '_id invoiceNumber invoiceDate dueDate status financialYear customerId customerSnapshot placeOfSupply supplyType totals paymentSummary paymentTerms'
        )
        .sort({ [sortField]: sortDir, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(match),
      Invoice.aggregate([
        { $match: match },
        {
          $project: {
            status: 1,
            taxableValueMinor: { $ifNull: ['$totals.taxableAmountMinor', 0] },
            totalTaxMinor: { $ifNull: ['$totals.taxTotalMinor', 0] },
            roundingMinor: { $ifNull: ['$totals.roundingMinor', 0] },
            grandTotalMinor: { $ifNull: ['$totals.grandTotalMinor', 0] },
            cgstMinor: buildTaxComponentReduce('$totals.taxes', 'CGST'),
            sgstMinor: buildTaxComponentReduce('$totals.taxes', 'SGST'),
            igstMinor: buildTaxComponentReduce('$totals.taxes', 'IGST'),
            paidAmountMinor: { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
            dueAmountMinor: { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
            excessPaidMinor: {
              $max: [
                0,
                {
                  $subtract: [
                    { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
                    { $ifNull: ['$totals.grandTotalMinor', 0] },
                  ],
                },
              ],
            },
          },
        },
        {
          $group: {
            _id: null,
            finalizedCount: { $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, 1, 0] } },
            draftCount: { $sum: { $cond: [{ $eq: ['$status', 'DRAFT'] }, 1, 0] } },
            cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
            taxableValueMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$taxableValueMinor', 0] },
            },
            cgstMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$cgstMinor', 0] },
            },
            sgstMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$sgstMinor', 0] },
            },
            igstMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$igstMinor', 0] },
            },
            totalTaxMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$totalTaxMinor', 0] },
            },
            roundingMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$roundingMinor', 0] },
            },
            grandTotalMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$grandTotalMinor', 0] },
            },
            paidAmountMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$paidAmountMinor', 0] },
            },
            dueAmountMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$dueAmountMinor', 0] },
            },
            excessPaidMinor: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, '$excessPaidMinor', 0] },
            },
          },
        },
      ]),
    ]);

    const invoiceIds = docs.map((d: any) => d._id);
    const paymentModesDocs =
      invoiceIds.length > 0
        ? await Payment.aggregate([
            { $match: { businessId: bId, invoiceId: { $in: invoiceIds }, status: 'CONFIRMED' } },
            { $group: { _id: '$invoiceId', modes: { $addToSet: '$method' } } },
          ])
        : [];
    const modesMap = new Map<string, string[]>();
    for (const pm of paymentModesDocs) {
      modesMap.set(String(pm._id), pm.modes || []);
    }

    const rows = docs.map((doc: any) => {
      const taxes = Array.isArray(doc.totals?.taxes) ? doc.totals.taxes : [];
      const sumComp = (name: string) =>
        taxes
          .filter((t: any) => String(t.type || '').toUpperCase() === name)
          .reduce((s: number, t: any) => s + (t.amountMinor || 0), 0);

      const grandTotalMinor = doc.totals?.grandTotalMinor ?? 0;
      const paidAmountMinor = doc.paymentSummary?.paidAmountMinor ?? 0;
      const dueAmountMinor = Math.max(0, doc.paymentSummary?.dueAmountMinor ?? 0);
      const excessPaidMinor = Math.max(0, paidAmountMinor - grandTotalMinor);
      const { effectiveDueDate } = resolveAuthoritativeDueDate(
        doc.invoiceDate,
        doc.dueDate,
        doc.paymentTerms
      );

      return {
        invoiceId: String(doc._id),
        invoiceNumber: doc.invoiceNumber || null,
        invoiceDate: doc.invoiceDate,
        invoiceDateIst: formatIstYmd(new Date(doc.invoiceDate)),
        dueDate: effectiveDueDate,
        dueDateIst: effectiveDueDate ? formatIstYmd(effectiveDueDate) : null,
        status: doc.status,
        financialYear: doc.financialYear || null,
        customerId: doc.customerId ? String(doc.customerId) : null,
        customerName: doc.customerSnapshot?.name || 'Walk-in Customer',
        customerGstin: doc.customerSnapshot?.taxProfile?.gstin || null,
        placeOfSupplyState: doc.placeOfSupply?.state || null,
        placeOfSupplyStateCode: doc.placeOfSupply?.stateCode || null,
        supplyType: doc.supplyType || 'INTRA_STATE',
        taxableValueMinor: doc.totals?.taxableAmountMinor ?? 0,
        cgstMinor: sumComp('CGST'),
        sgstMinor: sumComp('SGST'),
        igstMinor: sumComp('IGST'),
        totalTaxMinor: doc.totals?.taxTotalMinor ?? 0,
        roundingMinor: doc.totals?.roundingMinor ?? 0,
        grandTotalMinor,
        paidAmountMinor,
        dueAmountMinor,
        excessPaidMinor,
        paymentStatus: doc.paymentSummary?.status || 'UNPAID',
        paymentModesUsed: modesMap.get(String(doc._id)) || [],
      };
    });

    const totalsSummary = totalsAgg[0] || {
      finalizedCount: 0,
      draftCount: 0,
      cancelledCount: 0,
      taxableValueMinor: 0,
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
      totalTaxMinor: 0,
      roundingMinor: 0,
      grandTotalMinor: 0,
      paidAmountMinor: 0,
      dueAmountMinor: 0,
      excessPaidMinor: 0,
    };

    return {
      currency: 'INR',
      dateRange: { from: range.fromIst, to: range.toIst, preset: range.preset },
      totalsSummary,
      rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getReconciliationSummary(businessId: string) {
    const bId = new mongoose.Types.ObjectId(businessId);
    const [audit, cancelledPaid, reversedAgg] = await Promise.all([
      GstFinancialReconciliationService.auditBusinessGstInvoices(businessId, {
        limit: 1000,
        onlyDiscrepancies: true,
      }),
      Invoice.find({
        businessId: bId,
        invoiceType: 'GST',
        status: 'CANCELLED',
        'paymentSummary.paidAmountMinor': { $gt: 0 },
      })
        .select('_id invoiceNumber paymentSummary.paidAmountMinor')
        .lean(),
      Payment.aggregate([
        ...buildPaymentLookupPipeline(bId, {}, new Date(0), new Date(9999, 0, 1), true, 'REVERSED'),
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            amountMinor: { $sum: '$amountMinor' },
          },
        },
      ]),
    ]);

    const rev = reversedAgg[0] || { count: 0, amountMinor: 0 };

    return {
      inspectedCount: audit.inspectedCount,
      reconciledCount: audit.reconciledCount,
      discrepancyCount: audit.discrepancyCount,
      discrepancies: audit.results.slice(0, 20),
      cancelledWithPaymentsCount: cancelledPaid.length,
      cancelledWithPayments: cancelledPaid.map((c: any) => ({
        invoiceId: String(c._id),
        invoiceNumber: c.invoiceNumber || null,
        paidAmountMinor: c.paymentSummary?.paidAmountMinor ?? 0,
      })),
      reversedPaymentsSummary: {
        count: rev.count,
        amountMinor: rev.amountMinor,
      },
    };
  }

  public static async exportCsv(
    businessId: string,
    reportType: GstExportReportType,
    filters: GstAnalyticsFilters
  ): Promise<{ filename: string; contentType: string; csv: string }> {
    const range = this.resolveRange(filters);
    const dateSlug = `${range.fromIst}_to_${range.toIst}`;
    const fullFilters: GstAnalyticsFilters = { ...filters, page: 1, limit: 10000 };

    if (reportType === 'overview') {
      const data = await this.getOverview(businessId, fullFilters);
      const k = data.kpis;
      const headers = ['Metric', 'Value'];
      const rows = [
        ['Date Range (IST)', `${data.dateRange.from} to ${data.dateRange.to}`],
        ['Finalized GST Invoices', k.invoiceCount],
        ['Unique Customers', k.uniqueCustomerCount],
        ['Taxable Sales Value (INR)', formatMinorInrDecimal(k.taxableValueMinor)],
        ['CGST (INR)', formatMinorInrDecimal(k.cgstMinor)],
        ['SGST (INR)', formatMinorInrDecimal(k.sgstMinor)],
        ['IGST (INR)', formatMinorInrDecimal(k.igstMinor)],
        ['Total GST Charged (INR)', formatMinorInrDecimal(k.totalGstChargedMinor)],
        ['Round Off (INR)', formatMinorInrDecimal(k.roundingMinor)],
        ['Total Invoice Value (INR)', formatMinorInrDecimal(k.invoiceValueMinor)],
        ['Collections Received in Period (INR)', formatMinorInrDecimal(k.collectionsInPeriodMinor)],
        ['All-Time Outstanding Receivables (INR)', formatMinorInrDecimal(k.allTimeOutstandingMinor)],
        ['All-Time Excess Paid (INR)', formatMinorInrDecimal(k.allTimeExcessPaidMinor)],
        ['Excluded Draft Invoices', data.excludedRecords.excludedDraftCount],
        ['Excluded Cancelled Invoices', data.excludedRecords.excludedCancelledCount],
      ];
      return {
        filename: `gst-overview-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'sales-trend') {
      const data = await this.getSalesTrend(businessId, fullFilters);
      const headers = [
        'Period (IST)',
        'Label',
        'Invoices',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'GST Charged (INR)',
        'Round Off (INR)',
        'Invoice Value (INR)',
        'Collections Received (INR)',
      ];
      const rows = data.series.map((s) => [
        s.period,
        s.dateLabel,
        s.invoiceCount,
        formatMinorInrDecimal(s.taxableValueMinor),
        formatMinorInrDecimal(s.cgstMinor),
        formatMinorInrDecimal(s.sgstMinor),
        formatMinorInrDecimal(s.igstMinor),
        formatMinorInrDecimal(s.gstChargedMinor),
        formatMinorInrDecimal(s.roundingMinor),
        formatMinorInrDecimal(s.invoiceValueMinor),
        formatMinorInrDecimal(s.collectionsMinor),
      ]);
      return {
        filename: `gst-sales-trend-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'tax-breakdown') {
      const data = await this.getTaxBreakdown(businessId, fullFilters);
      const headers = [
        'Place of Supply State',
        'State Code',
        'Supply Type',
        'Invoices',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'Total GST Charged (INR)',
        'Invoice Value (INR)',
      ];
      const rows = data.byPlaceOfSupply.map((r) => [
        r.state,
        r.stateCode || '',
        r.supplyType,
        r.invoiceCount,
        formatMinorInrDecimal(r.taxableValueMinor),
        formatMinorInrDecimal(r.cgstMinor),
        formatMinorInrDecimal(r.sgstMinor),
        formatMinorInrDecimal(r.igstMinor),
        formatMinorInrDecimal(r.totalTaxMinor),
        formatMinorInrDecimal(r.invoiceValueMinor),
      ]);
      return {
        filename: `gst-tax-breakdown-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'gst-rates') {
      const data = await this.getGstRateBreakdown(businessId, fullFilters);
      const headers = [
        'GST Rate (%)',
        'Invoices',
        'Line Items',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'Total GST (INR)',
        'Gross Amount Before Rounding (INR)',
      ];
      const rows = data.rates.map((r) => [
        r.gstRatePercent,
        r.invoiceCount,
        r.lineItemCount,
        formatMinorInrDecimal(r.taxableValueMinor),
        formatMinorInrDecimal(r.cgstMinor),
        formatMinorInrDecimal(r.sgstMinor),
        formatMinorInrDecimal(r.igstMinor),
        formatMinorInrDecimal(r.totalTaxMinor),
        formatMinorInrDecimal(r.grossAmountMinor),
      ]);
      return {
        filename: `gst-rate-summary-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'hsn-sac') {
      const data = await this.getHsnSacReport(businessId, fullFilters);
      const headers = [
        'HSN / SAC Code',
        'UOM',
        'GST Rate (%)',
        'Line Items',
        'Quantity',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'Total Tax (INR)',
        'Total Value Before Rounding (INR)',
      ];
      const rows = data.entries.map((e) => [
        e.hsnSacDisplay,
        e.uom,
        e.gstRatePercent,
        e.lineItemCount,
        e.totalQuantity,
        formatMinorInrDecimal(e.taxableValueMinor),
        formatMinorInrDecimal(e.cgstMinor),
        formatMinorInrDecimal(e.sgstMinor),
        formatMinorInrDecimal(e.igstMinor),
        formatMinorInrDecimal(e.totalTaxMinor),
        formatMinorInrDecimal(e.grossAmountMinor),
      ]);
      return {
        filename: `gst-hsn-sac-summary-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'payment-modes') {
      const data = await this.getPaymentModes(businessId, fullFilters);
      const headers = ['Payment Mode', 'Transactions', 'Amount Received (INR)', 'Amount Share (%)'];
      const rows = data.modes.map((m) => [
        m.label,
        m.transactionCount,
        formatMinorInrDecimal(m.amountMinor),
        m.sharePercent,
      ]);
      return {
        filename: `gst-payment-modes-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'payment-accounts') {
      const data = await this.getPaymentAccounts(businessId, fullFilters);
      const headers = [
        'Account Name',
        'Account Type',
        'Identifier',
        'Status',
        'Payments',
        'Amount Received (INR)',
        'Share (%)',
      ];
      const rows = data.accounts.map((a) => [
        a.accountName,
        a.type,
        a.maskedIdentifier || '',
        a.isArchived ? 'Archived' : 'Active',
        a.paymentCount,
        formatMinorInrDecimal(a.amountReceivedMinor),
        a.sharePercent,
      ]);
      return {
        filename: `gst-payment-accounts-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'customers') {
      const data = await this.getCustomerReport(businessId, fullFilters);
      const headers = [
        'Customer Name',
        'GSTIN',
        'Phone',
        'Period Invoices',
        'Taxable Sales (INR)',
        'GST Charged (INR)',
        'Total Invoice Value (INR)',
        'Collections in Period (INR)',
        'All-Time Outstanding (INR)',
        'All-Time Excess Paid (INR)',
      ];
      const rows = data.customers.map((c) => [
        c.customerName,
        c.gstin || '',
        c.phone || '',
        c.invoiceCount,
        formatMinorInrDecimal(c.taxableValueMinor),
        formatMinorInrDecimal(c.totalGstMinor),
        formatMinorInrDecimal(c.invoiceValueMinor),
        formatMinorInrDecimal(c.collectionsInPeriodMinor),
        formatMinorInrDecimal(c.allTimeOutstandingMinor),
        formatMinorInrDecimal(c.allTimeExcessPaidMinor),
      ]);
      return {
        filename: `gst-customer-summary-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'products') {
      const data = await this.getProductReport(businessId, fullFilters);
      const headers = [
        'Item Description',
        'Type',
        'HSN / SAC',
        'UOM',
        'GST Rate (%)',
        'Invoices',
        'Quantity Sold',
        'Taxable Value (INR)',
        'Total GST (INR)',
        'Gross Amount Before Rounding (INR)',
      ];
      const rows = data.products.map((p) => [
        p.description,
        p.type,
        p.hsnSac || '',
        p.uom,
        p.gstRatePercent,
        p.invoiceCount,
        p.quantitySold,
        formatMinorInrDecimal(p.taxableValueMinor),
        formatMinorInrDecimal(p.totalTaxMinor),
        formatMinorInrDecimal(p.grossAmountMinor),
      ]);
      return {
        filename: `gst-product-summary-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    if (reportType === 'outstanding') {
      const data = await this.getOutstandingReport(businessId, fullFilters);
      const headers = [
        'Invoice Number',
        'Invoice Date (IST)',
        'Due Date (IST)',
        'Days Overdue',
        'Aging Bucket',
        'Customer Name',
        'Customer GSTIN',
        'Payment Terms',
        'Invoice Value (INR)',
        'Paid Amount (INR)',
        'Outstanding Due (INR)',
        'Excess Paid (INR)',
        'Payment Status',
      ];
      const rows = data.items.map((i) => [
        i.invoiceNumber || 'DRAFT',
        i.invoiceDateIst,
        i.dueDateIst || 'N/A',
        i.daysOverdue ?? 'N/A',
        i.agingBucket,
        i.customerName,
        i.customerGstin || '',
        i.paymentTerms || '',
        formatMinorInrDecimal(i.grandTotalMinor),
        formatMinorInrDecimal(i.paidAmountMinor),
        formatMinorInrDecimal(i.dueAmountMinor),
        formatMinorInrDecimal(i.excessPaidMinor),
        i.paymentStatus,
      ]);
      return {
        filename: `gst-outstanding-aging-${dateSlug}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: buildCsvString(headers, rows),
      };
    }

    // Default: invoice-register
    const reg = await this.getInvoiceRegister(businessId, fullFilters);
    const headers = [
      'Invoice Number',
      'Invoice Date (IST)',
      'Due Date (IST)',
      'Status',
      'Financial Year',
      'Customer Name',
      'Customer GSTIN',
      'Place of Supply State',
      'State Code',
      'Supply Type',
      'Taxable Value (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'IGST (INR)',
      'Total GST (INR)',
      'Round Off (INR)',
      'Grand Total (INR)',
      'Paid Amount (INR)',
      'Due Amount (INR)',
      'Excess Paid (INR)',
      'Payment Status',
      'Payment Modes',
    ];
    const rows = reg.rows.map((r) => [
      r.invoiceNumber || 'DRAFT',
      r.invoiceDateIst,
      r.dueDateIst || '',
      r.status,
      r.financialYear || '',
      r.customerName,
      r.customerGstin || '',
      r.placeOfSupplyState || '',
      r.placeOfSupplyStateCode || '',
      r.supplyType,
      formatMinorInrDecimal(r.taxableValueMinor),
      formatMinorInrDecimal(r.cgstMinor),
      formatMinorInrDecimal(r.sgstMinor),
      formatMinorInrDecimal(r.igstMinor),
      formatMinorInrDecimal(r.totalTaxMinor),
      formatMinorInrDecimal(r.roundingMinor),
      formatMinorInrDecimal(r.grandTotalMinor),
      formatMinorInrDecimal(r.paidAmountMinor),
      formatMinorInrDecimal(r.dueAmountMinor),
      formatMinorInrDecimal(r.excessPaidMinor),
      r.paymentStatus,
      (r.paymentModesUsed || []).join('; '),
    ]);
    return {
      filename: `gst-invoice-register-${dateSlug}.csv`,
      contentType: 'text/csv; charset=utf-8',
      csv: buildCsvString(headers, rows),
    };
  }
}

export default GstAnalyticsService;
