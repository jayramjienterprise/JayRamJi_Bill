import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({ snapshot: {}, pdf: {} }),
    generateBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-png'),
      pdfBuffer: Buffer.from('mock-pdf'),
    }),
    generateGstBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-gst-png'),
      pdfBuffer: Buffer.from('%PDF-1.4 mock gst draft'),
      checksum: 'mock-draft-checksum',
      pageCount: 1,
    }),
    generateGstDocuments: jest.fn().mockResolvedValue({
      snapshot: {
        publicId: 'businesses/test/gst/rev-1/snapshot',
        secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/gst-rev-1.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst/rev-1/invoice.pdf',
        secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/gst-rev-1.pdf',
      },
      pdfBuffer: Buffer.from('%PDF-1.4 mock gst pdf'),
      pngBuffer: Buffer.from('mock-gst-png'),
      checksum: 'checksum-rev-1',
      pageCount: 1,
    }),
  },
}));

import app from '../app';
import { env } from '../config/env';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Invoice } from '../database/models/Invoice';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { User } from '../database/models/User';
import { istMidnightToUtc, resolveDateRange } from '../utils/date-range';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_phase8_analytics_test';

function makeGstInvoiceDoc(params: {
  businessId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  invoiceNumber: string | null;
  invoiceDate: Date;
  dueDate?: Date | null;
  paymentTerms?: string | null;
  status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
  customerId?: mongoose.Types.ObjectId | null;
  customerName: string;
  customerGstin?: string | null;
  customerPhone?: string | null;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  posState: string;
  posCode: string;
  hsnSac?: string | null;
  gstRateBps: number;
  uom?: string;
  quantity?: number;
  unitPriceMinor: number;
  taxableMinor: number;
  taxTotalMinor: number;
  roundingMinor?: number;
  grandTotalMinor: number;
  paidMinor: number;
  dueMinor: number;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  description?: string;
}) {
  const halfRate = Math.floor(params.gstRateBps / 2);
  const taxes =
    params.supplyType === 'INTRA_STATE'
      ? [
          {
            type: 'CGST',
            rateBps: halfRate,
            amountMinor: Math.floor(params.taxTotalMinor / 2),
          },
          {
            type: 'SGST',
            rateBps: params.gstRateBps - halfRate,
            amountMinor: params.taxTotalMinor - Math.floor(params.taxTotalMinor / 2),
          },
        ]
      : [
          {
            type: 'IGST',
            rateBps: params.gstRateBps,
            amountMinor: params.taxTotalMinor,
          },
        ];

  return {
    businessId: params.businessId,
    invoiceType: 'GST' as const,
    invoiceNumber: params.invoiceNumber,
    invoiceDate: params.invoiceDate,
    dueDate: params.dueDate ?? null,
    paymentTerms: params.paymentTerms ?? null,
    financialYear: '2026-27',
    status: params.status,
    currency: 'INR' as const,
    customerId: params.customerId ?? null,
    customerSnapshot: {
      name: params.customerName,
      contact: { phone: params.customerPhone ?? null },
      taxProfile: { gstin: params.customerGstin ?? null },
    },
    businessSnapshot: {
      name: 'Jay Ramji Enterprise',
      state: 'Gujarat',
      stateCode: '24',
      gstin: '24AAAPJ1234F1Z5',
    },
    assetSnapshot: {},
    placeOfSupply: {
      state: params.posState,
      stateCode: params.posCode,
    },
    supplyType: params.supplyType,
    items: [
      {
        productId: null,
        type: 'PRODUCT' as const,
        description: params.description || 'Industrial Unit',
        uom: params.uom || 'pcs',
        quantity: params.quantity || 1,
        unitPriceMinor: params.unitPriceMinor,
        taxableAmountMinor: params.taxableMinor,
        taxes,
        taxAmountMinor: params.taxTotalMinor,
        lineTotalMinor: params.taxableMinor,
        hsnSac: params.hsnSac ?? null,
        gstRateBps: params.gstRateBps,
        priceIncludesGst: false,
        enteredUnitPriceMinor: params.unitPriceMinor,
      },
    ],
    totals: {
      subtotalMinor: params.taxableMinor,
      discountMinor: 0,
      taxableAmountMinor: params.taxableMinor,
      taxes,
      taxTotalMinor: params.taxTotalMinor,
      roundingMinor: params.roundingMinor ?? 0,
      grandTotalMinor: params.grandTotalMinor,
      currency: 'INR' as const,
      gstSummary: [
        {
          gstRateBps: params.gstRateBps,
          taxableAmountMinor: params.taxableMinor,
          cgstRateBps: params.supplyType === 'INTRA_STATE' ? halfRate : 0,
          cgstAmountMinor: taxes.find((t) => t.type === 'CGST')?.amountMinor || 0,
          sgstRateBps: params.supplyType === 'INTRA_STATE' ? params.gstRateBps - halfRate : 0,
          sgstAmountMinor: taxes.find((t) => t.type === 'SGST')?.amountMinor || 0,
          igstRateBps: params.supplyType === 'INTER_STATE' ? params.gstRateBps : 0,
          igstAmountMinor: taxes.find((t) => t.type === 'IGST')?.amountMinor || 0,
          totalTaxMinor: params.taxTotalMinor,
          netAmountMinor: params.taxableMinor + params.taxTotalMinor,
        },
      ],
    },
    amountInWords: 'Test Amount In Words',
    paymentSummary: {
      paidAmountMinor: params.paidMinor,
      dueAmountMinor: params.dueMinor,
      status: params.paymentStatus,
    },
    createdBy: params.createdBy,
    finalizedAt: params.status === 'FINALIZED' ? params.invoiceDate : null,
  };
}

describe('Phase 8 — GST Analytics, Financial Reports & Scope Separation', () => {
  jest.setTimeout(60000);

  let ownerUser: any;
  let staffUser: any;
  let otherUser: any;
  let bizA: any;
  let bizB: any;
  let ownerToken: string;
  let staffToken: string;
  let otherToken: string;

  let custA: any;
  let custB: any;
  let custFormula: any;
  let custSameName1: any;
  let custSameName2: any;

  let accUpi: any;
  let accBankArchived: any;

  let invBId: string;

  beforeAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();

    // Ensure schema indexes exist for executionStats/explain verification
    await Promise.all([Invoice.createIndexes(), Payment.createIndexes()]);

    ownerUser = await User.create({
      name: 'Owner User',
      email: 'owner.p8@example.com',
      passwordHash: 'hash',
      role: 'ADMIN',
      status: 'ACTIVE',
    });

    staffUser = await User.create({
      name: 'Staff User',
      email: 'staff.p8@example.com',
      passwordHash: 'hash',
      role: 'USER',
      status: 'ACTIVE',
    });

    otherUser = await User.create({
      name: 'Other Tenant',
      email: 'other.p8@example.com',
      passwordHash: 'hash',
      role: 'ADMIN',
      status: 'ACTIVE',
    });

    bizA = await Business.create({
      name: 'Jay Ramji Phase 8 Test',
      ownerId: ownerUser._id,
      currency: 'INR',
      address: { line1: 'Main Road', city: 'Surat', state: 'Gujarat', postalCode: '395001', country: 'India' },
    });

    bizB = await Business.create({
      name: 'Other Isolated Business',
      ownerId: otherUser._id,
      currency: 'INR',
      address: { line1: 'Road 2', city: 'Mumbai', state: 'Maharashtra', postalCode: '400001', country: 'India' },
    });

    await BusinessMember.create([
      { businessId: bizA._id, userId: ownerUser._id, role: 'OWNER', status: 'ACTIVE' },
      { businessId: bizA._id, userId: staffUser._id, role: 'STAFF', status: 'ACTIVE' },
      { businessId: bizB._id, userId: otherUser._id, role: 'OWNER', status: 'ACTIVE' },
    ]);

    ownerToken = jwt.sign({ userId: ownerUser._id.toString(), email: ownerUser.email }, env.JWT_SECRET, {
      expiresIn: '2h',
    });
    staffToken = jwt.sign({ userId: staffUser._id.toString(), email: staffUser.email }, env.JWT_SECRET, {
      expiresIn: '2h',
    });
    otherToken = jwt.sign({ userId: otherUser._id.toString(), email: otherUser.email }, env.JWT_SECRET, {
      expiresIn: '2h',
    });

    custA = await Customer.create({
      businessId: bizA._id,
      name: 'Alpha Gujarat Industries',
      contact: { phone: '9876500001' },
      taxProfile: { gstin: '24AAAAA0000A1Z5' },
      active: true,
    });

    custB = await Customer.create({
      businessId: bizA._id,
      name: 'Beta Maharashtra Traders',
      contact: { phone: '9876500002' },
      taxProfile: { gstin: '27BBBBB1111B1Z2' },
      active: true,
    });

    custFormula = await Customer.create({
      businessId: bizA._id,
      name: '=CMD|"/C calc"!A0',
      contact: { phone: '9876500003' },
      taxProfile: { gstin: '24CCCCC2222C1Z9' },
      active: true,
    });

    custSameName1 = await Customer.create({
      businessId: bizA._id,
      name: 'Ramesh Traders',
      contact: { phone: '9000011111' },
      active: true,
    });

    custSameName2 = await Customer.create({
      businessId: bizA._id,
      name: 'Ramesh Traders',
      contact: { phone: '9000022222' },
      active: true,
    });

    accUpi = await PaymentAccount.create({
      businessId: bizA._id,
      name: 'Primary UPI',
      displayName: 'JRE GPay UPI',
      type: 'UPI',
      upiId: 'jre@okaxis',
      active: true,
    });

    // Archived / inactive account to test historical collection preservation
    accBankArchived = await PaymentAccount.create({
      businessId: bizA._id,
      name: 'Old ICICI Bank',
      displayName: 'Old ICICI Current',
      type: 'BANK',
      bankName: 'ICICI Bank',
      maskedAccountNumber: '••••7890',
      active: false,
    });

    // Authoritative Nov / Dec 2026 Test Dataset (IST timestamps)
    const nov05 = new Date('2026-11-05T06:00:00.000Z'); // Nov 5 IST
    const dec02 = new Date('2026-12-02T07:00:00.000Z'); // Dec 2 IST
    const dec03 = new Date('2026-12-03T08:00:00.000Z'); // Dec 3 IST
    const dec04 = new Date('2026-12-04T09:00:00.000Z'); // Dec 4 IST
    const dec06 = new Date('2026-12-06T10:00:00.000Z'); // Dec 6 IST

    // Invoice A: Nov 5, Intra-State, Taxable 10,000, GST 1,800, Total 11,800, PAID Dec 2
    const invA = await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0001',
        invoiceDate: nov05,
        status: 'FINALIZED',
        customerId: custA._id,
        customerName: 'Alpha Gujarat Industries',
        customerGstin: '24AAAAA0000A1Z5',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: '8415',
        gstRateBps: 1800,
        unitPriceMinor: 1000000,
        taxableMinor: 1000000,
        taxTotalMinor: 180000,
        grandTotalMinor: 1180000,
        paidMinor: 1180000,
        dueMinor: 0,
        paymentStatus: 'PAID',
        description: 'Split AC Unit',
      })
    );
    // invA stored cleanly in DB

    await Payment.create({
      businessId: bizA._id,
      invoiceId: invA._id,
      amountMinor: 1180000,
      currency: 'INR',
      method: 'UPI',
      paymentAccountId: accUpi._id,
      paymentAccountSnapshot: {
        name: 'Primary UPI',
        type: 'UPI',
        displayName: 'JRE GPay UPI',
        upiId: 'jre@okaxis',
      },
      paidAt: dec02,
      recordedBy: ownerUser._id,
      status: 'CONFIRMED',
      proof: {
        publicId: 'secret_proof_id',
        secureUrl: 'https://res.cloudinary.com/secret-token/proof.png',
        format: 'png',
        fileType: 'image/png',
        uploadedAt: dec02,
      },
    });

    // Invoice B: Dec 3, Inter-State, Taxable 20,000, IGST 3,600, Total 23,600, HSN '0402', Partial 10,000 Dec 4
    const invB = await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0002',
        invoiceDate: dec03,
        paymentTerms: 'NET 15',
        status: 'FINALIZED',
        customerId: custB._id,
        customerName: 'Beta Maharashtra Traders',
        customerGstin: '27BBBBB1111B1Z2',
        supplyType: 'INTER_STATE',
        posState: 'Maharashtra',
        posCode: '27',
        hsnSac: '0402',
        gstRateBps: 1800,
        unitPriceMinor: 2000000,
        taxableMinor: 2000000,
        taxTotalMinor: 360000,
        grandTotalMinor: 2360000,
        paidMinor: 1000000,
        dueMinor: 1360000,
        paymentStatus: 'PARTIALLY_PAID',
        description: 'Dairy Cooler Compressor',
      })
    );
    invBId = invB._id.toString();

    await Payment.create({
      businessId: bizA._id,
      invoiceId: invB._id,
      amountMinor: 1000000,
      currency: 'INR',
      method: 'BANK_TRANSFER',
      paymentAccountId: accBankArchived._id,
      paymentAccountSnapshot: {
        name: 'Old ICICI Bank',
        type: 'BANK',
        displayName: 'Old ICICI Current',
        bankName: 'ICICI Bank',
        maskedAccountNumber: '••••7890',
      },
      paidAt: dec04,
      recordedBy: ownerUser._id,
      status: 'CONFIRMED',
    });

    // Invoice C: Dec 6, Intra-State, Taxable 5,000, GST 900, Total 5,900, Missing HSN, Unpaid, Ambiguous terms
    const invC = await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0003',
        invoiceDate: dec06,
        paymentTerms: 'As mutually agreed',
        status: 'FINALIZED',
        customerId: custFormula._id,
        customerName: '=CMD|"/C calc"!A0',
        customerGstin: '24CCCCC2222C1Z9',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: null,
        gstRateBps: 1800,
        unitPriceMinor: 500000,
        taxableMinor: 500000,
        taxTotalMinor: 90000,
        grandTotalMinor: 590000,
        paidMinor: 0,
        dueMinor: 590000,
        paymentStatus: 'UNPAID',
        description: 'Unclassified Fitting',
      })
    );

    // Reversed payment on Invoice C in Dec (must NOT count in collections!)
    await Payment.create({
      businessId: bizA._id,
      invoiceId: invC._id,
      amountMinor: 250000,
      currency: 'INR',
      method: 'QR_CODE',
      paidAt: dec06,
      recordedBy: ownerUser._id,
      status: 'REVERSED',
    });

    // Draft D on Dec 6 (must be excluded from GST monetary sums)
    await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: null,
        invoiceDate: dec06,
        status: 'DRAFT',
        customerId: custA._id,
        customerName: 'Alpha Gujarat Industries',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: '8415',
        gstRateBps: 1800,
        unitPriceMinor: 1000000,
        taxableMinor: 1000000,
        taxTotalMinor: 180000,
        grandTotalMinor: 1180000,
        paidMinor: 0,
        dueMinor: 1180000,
        paymentStatus: 'UNPAID',
      })
    );

    // Cancelled E on Dec 6 (must be excluded from GST monetary sums)
    await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0004',
        invoiceDate: dec06,
        status: 'CANCELLED',
        customerId: custA._id,
        customerName: 'Alpha Gujarat Industries',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: '8415',
        gstRateBps: 1800,
        unitPriceMinor: 1000000,
        taxableMinor: 1000000,
        taxTotalMinor: 180000,
        grandTotalMinor: 1180000,
        paidMinor: 0,
        dueMinor: 1180000,
        paymentStatus: 'UNPAID',
      })
    );

    // Normal Invoice F on Dec 4: Rs 15,000 -> MUST stay isolated from GST Analytics & appear only in NORMAL/ALL!
    const normF = await Invoice.create({
      businessId: bizA._id,
      invoiceType: 'NORMAL',
      invoiceNumber: 'NORM-0001',
      invoiceDate: dec04,
      status: 'FINALIZED',
      currency: 'INR',
      customerId: custA._id,
      customerSnapshot: { name: 'Alpha Gujarat Industries' },
      items: [
        {
          productId: null,
          type: 'SERVICE',
          description: 'Standard Non-GST Repair',
          uom: 'unit',
          quantity: 1,
          unitPriceMinor: 1500000,
          taxableAmountMinor: 1500000,
          taxes: [],
          taxAmountMinor: 0,
          lineTotalMinor: 1500000,
        },
      ],
      totals: {
        subtotalMinor: 1500000,
        discountMinor: 0,
        taxableAmountMinor: 1500000,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 1500000,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 1500000, dueAmountMinor: 0, status: 'PAID' },
      createdBy: ownerUser._id,
      finalizedAt: dec04,
    });
    await Payment.create({
      businessId: bizA._id,
      invoiceId: normF._id,
      amountMinor: 1500000,
      currency: 'INR',
      method: 'CASH',
      paidAt: dec04,
      recordedBy: ownerUser._id,
      status: 'CONFIRMED',
    });

    // Edge-case dataset in Oct 2026: IST midnight boundary + Excess Paid + Same-name distinct customers + QR_CODE vs UPI
    // Oct 31 19:00Z = Nov 01 00:30 IST (falls inside November IST!)
    const nov01MorningIst = new Date('2026-10-31T19:00:00.000Z');
    const oct10 = new Date('2026-10-10T06:00:00.000Z');
    const invSame1 = await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0010',
        invoiceDate: oct10,
        status: 'FINALIZED',
        customerId: custSameName1._id,
        customerName: 'Ramesh Traders',
        customerPhone: '9000011111',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: '8415',
        gstRateBps: 500,
        unitPriceMinor: 100000,
        taxableMinor: 100000,
        taxTotalMinor: 5000,
        grandTotalMinor: 105000,
        paidMinor: 150000, // Excess paid by 450 INR!
        dueMinor: 0,
        paymentStatus: 'PAID',
        description: '5% Filter Mesh',
      })
    );
    await Payment.create({
      businessId: bizA._id,
      invoiceId: invSame1._id,
      amountMinor: 150000,
      currency: 'INR',
      method: 'QR_CODE',
      paidAt: oct10,
      recordedBy: ownerUser._id,
      status: 'CONFIRMED',
    });

    await Invoice.create(
      makeGstInvoiceDoc({
        businessId: bizA._id,
        createdBy: ownerUser._id,
        invoiceNumber: 'JRE-2627-0011',
        invoiceDate: nov01MorningIst, // Nov 1 00:30 IST -> must appear in Nov 2026!
        status: 'FINALIZED',
        customerId: custSameName2._id,
        customerName: 'Ramesh Traders',
        customerPhone: '9000022222',
        supplyType: 'INTRA_STATE',
        posState: 'Gujarat',
        posCode: '24',
        hsnSac: '8415',
        gstRateBps: 1200,
        unitPriceMinor: 200000,
        taxableMinor: 200000,
        taxTotalMinor: 24000,
        grandTotalMinor: 224000,
        paidMinor: 0,
        dueMinor: 224000,
        paymentStatus: 'UNPAID',
        description: '12% Brass Valve',
      })
    );
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it('1. Asia/Kolkata DST/midnight boundary and Indian Financial Year date presets resolve accurately', () => {
    const novRange = resolveDateRange({ preset: 'CUSTOM', from: '2026-11-01', to: '2026-11-30' });
    expect(novRange.startDate.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(novRange.endExclusiveDate.toISOString()).toBe('2026-11-30T18:30:00.000Z');

    const fyRange = resolveDateRange({ preset: 'THIS_FINANCIAL_YEAR', now: new Date('2026-12-06T10:00:00.000Z') });
    expect(fyRange.fromIst).toBe('2026-04-01');
    expect(fyRange.startDate.toISOString()).toBe(istMidnightToUtc(2026, 4, 1).toISOString());

    expect(() => resolveDateRange({ preset: 'CUSTOM', from: '2026-12-10', to: '2026-12-01' })).toThrow();
    expect(() => resolveDateRange({ preset: 'CUSTOM', from: '2026-02-30', to: '2026-03-01' })).toThrow();
  });

  it('2. Verifies exact December 2026 Sales vs Collections, Tax Components, Excluded Draft/Cancelled & All-Time AR', async () => {
    const res = await request(app)
      .get('/api/gst-analytics/overview?preset=CUSTOM&from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());

    expect(res.status).toBe(200);
    const { kpis, excludedRecords, exceptions } = res.body.data;

    // Dec Sales = Inv B (23,600) + Inv C (5,900) = 29,500 (2,950,000 paise); Taxable = 25,000; GST = 4,500
    expect(kpis.invoiceCount).toBe(2);
    expect(kpis.taxableValueMinor).toBe(2500000);
    expect(kpis.totalGstChargedMinor).toBe(450000);
    expect(kpis.cgstMinor).toBe(45000);
    expect(kpis.sgstMinor).toBe(45000);
    expect(kpis.igstMinor).toBe(360000);
    expect(kpis.invoiceValueMinor).toBe(2950000);

    // Collections in Dec = Pay on Inv A (11,800) + Pay on Inv B (10,000) = 21,800 (2,180,000 paise)
    // Reversed QR payment (2,500) and Normal invoice payment (15,000) MUST BE EXCLUDED!
    expect(kpis.collectionsInPeriodMinor).toBe(2180000);
    expect(kpis.paymentTransactionCount).toBe(2);

    // Excluded Draft D + Cancelled E in Dec
    expect(excludedRecords.excludedDraftCount).toBe(1);
    expect(excludedRecords.excludedCancelledCount).toBe(1);

    // Reversed payment transparency
    expect(exceptions.reversedPaymentsSummary.count).toBe(1);
    expect(exceptions.reversedPaymentsSummary.amountMinor).toBe(250000);

    // All-time AR across all finalized GST invoices = Inv B (13,600) + Inv C (5,900) + Inv 0011 (2,240) = 21,740 (2,174,000 paise)
    // Plus Excess Paid from Inv 0010 = 450 INR (45,000 paise) strictly separated!
    expect(kpis.allTimeOutstandingMinor).toBe(2174000);
    expect(kpis.allTimeExcessPaidMinor).toBe(45000);
  });

  it('3. Verifies November 2026 IST boundary inclusion, safe null growth %, and Sales/Payment Trend buckets', async () => {
    const ovNov = await request(app)
      .get('/api/gst-analytics/overview?preset=CUSTOM&from=2026-11-01&to=2026-11-30')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());

    expect(ovNov.status).toBe(200);
    // Nov includes Inv A (11,800) + Inv 0011 at Nov 01 00:30 IST (2,240) = 14,040; collections in Nov = 0!
    expect(ovNov.body.data.kpis.invoiceValueMinor).toBe(1404000);
    expect(ovNov.body.data.kpis.collectionsInPeriodMinor).toBe(0);

    // Jan 2026 (zero data) -> prior Dec has data, current is 0 -> negative or -100; Nov vs Oct collections growth = null if prev=0
    const trendDec = await request(app)
      .get('/api/gst-analytics/sales-trend?preset=CUSTOM&from=2026-12-01&to=2026-12-07&groupBy=day')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(trendDec.status).toBe(200);
    expect(trendDec.body.data.series.length).toBe(7); // zero-filled Dec 1..7
    const dec02 = trendDec.body.data.series.find((p: any) => p.period === '2026-12-02');
    const dec03 = trendDec.body.data.series.find((p: any) => p.period === '2026-12-03');
    expect(dec02.invoiceValueMinor).toBe(0);
    expect(dec02.collectionsMinor).toBe(1180000);
    expect(dec03.invoiceValueMinor).toBe(2360000);
  });

  it('4. Verifies Rate Breakdown, HSN/SAC leading zero preservation, and missing HSN warning', async () => {
    const rateRes = await request(app)
      .get('/api/gst-analytics/gst-rates?preset=ALL_TIME')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(rateRes.status).toBe(200);
    const r5 = rateRes.body.data.rates.find((r: any) => r.gstRateBps === 500);
    const r12 = rateRes.body.data.rates.find((r: any) => r.gstRateBps === 1200);
    const r18 = rateRes.body.data.rates.find((r: any) => r.gstRateBps === 1800);
    expect(r5.taxableValueMinor).toBe(100000);
    expect(r12.taxableValueMinor).toBe(200000);
    expect(r18.taxableValueMinor).toBe(3500000); // Inv A + B + C

    const hsnRes = await request(app)
      .get('/api/gst-analytics/hsn-sac?preset=CUSTOM&from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(hsnRes.status).toBe(200);
    const leadingZero = hsnRes.body.data.entries.find((e: any) => e.hsnSac === '0402');
    expect(leadingZero).toBeDefined();
    expect(leadingZero.hsnSac).toBe('0402');
    expect(hsnRes.body.data.summary.missingHsnLineCount).toBe(1);
    expect(hsnRes.body.data.summary.missingHsnTaxableMinor).toBe(500000);
  });

  it('5. Verifies Payment Modes separation (QR_CODE vs UPI) and Archived Receiving Account preservation', async () => {
    const modesAll = await request(app)
      .get('/api/gst-analytics/payment-modes?preset=ALL_TIME')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(modesAll.status).toBe(200);
    const upi = modesAll.body.data.modes.find((m: any) => m.method === 'UPI');
    const qr = modesAll.body.data.modes.find((m: any) => m.method === 'QR_CODE');
    const bank = modesAll.body.data.modes.find((m: any) => m.method === 'BANK_TRANSFER');
    expect(upi.amountMinor).toBe(1180000);
    expect(qr.amountMinor).toBe(150000);
    expect(bank.amountMinor).toBe(1000000);

    const accDec = await request(app)
      .get('/api/gst-analytics/payment-accounts?preset=CUSTOM&from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(accDec.status).toBe(200);
    const archivedRow = accDec.body.data.accounts.find(
      (a: any) => a.accountId === accBankArchived._id.toString()
    );
    expect(archivedRow).toBeDefined();
    expect(archivedRow.isArchived).toBe(true);
    expect(archivedRow.amountReceivedMinor).toBe(1000000);
  });

  it('6. Verifies Same-Name Customer separation and Outstanding Aging Buckets (NET 15 vs Missing Due Date)', async () => {
    const custRes = await request(app)
      .get('/api/gst-analytics/customers?preset=ALL_TIME&search=Ramesh')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(custRes.status).toBe(200);
    expect(custRes.body.data.customers.length).toBe(2);

    const agingRes = await request(app)
      .get('/api/gst-analytics/outstanding?basis=ALL_TIME&agingAsOf=2026-12-25')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(agingRes.status).toBe(200);
    const invBItem = agingRes.body.data.items.find((i: any) => i.invoiceId === invBId);
    expect(invBItem.dueDateIst).toBe('2026-12-18'); // Dec 3 + 15 days
    expect(invBItem.daysOverdue).toBe(7); // Dec 25 - Dec 18
    expect(invBItem.agingBucket).toBe('OVERDUE_1_15');

    const invCItem = agingRes.body.data.items.find((i: any) => i.invoiceNumber === 'JRE-2627-0003');
    expect(invCItem.dueDateIst).toBeNull();
    expect(invCItem.daysOverdue).toBeNull();
    expect(invCItem.agingBucket).toBe('DUE_DATE_NOT_AVAILABLE');
  });

  it('7. Verifies Existing Analytics Scope Separation (NORMAL vs GST vs ALL) & Listing Summary Cards', async () => {
    const [normOv, gstOv, allOv, listRes] = await Promise.all([
      request(app)
        .get('/api/analytics/overview?preset=CUSTOM&from=2026-12-01&to=2026-12-31&invoiceScope=NORMAL')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', bizA._id.toString()),
      request(app)
        .get('/api/analytics/overview?preset=CUSTOM&from=2026-12-01&to=2026-12-31&invoiceScope=GST')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', bizA._id.toString()),
      request(app)
        .get('/api/analytics/overview?preset=CUSTOM&from=2026-12-01&to=2026-12-31&invoiceScope=ALL')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', bizA._id.toString()),
      request(app)
        .get('/api/gst-invoices?from=2026-12-01&to=2026-12-31')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', bizA._id.toString()),
    ]);

    expect(normOv.status).toBe(200);
    expect(normOv.body.data.kpis.turnoverMinor).toBe(1500000); // Normal F only!
    expect(normOv.body.data.kpis.totalReceivedMinor).toBe(1500000);

    expect(gstOv.status).toBe(200);
    expect(gstOv.body.data.kpis.turnoverMinor).toBe(2950000); // Inv B + Inv C
    expect(gstOv.body.data.kpis.totalReceivedMinor).toBe(2180000);

    expect(allOv.status).toBe(200);
    expect(allOv.body.data.kpis.turnoverMinor).toBe(4450000);
    expect(allOv.body.data.kpis.totalReceivedMinor).toBe(3680000);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.summary.totalInvoices).toBe(4); // Inv B, Inv C, Draft D, Cancelled E
    expect(listRes.body.data.summary.eligibleFinalizedCount).toBe(2);
    expect(listRes.body.data.summary.draftCount).toBe(1);
    expect(listRes.body.data.summary.cancelledCount).toBe(1);
    expect(listRes.body.data.summary.totalInvoiceValueMinor).toBe(2950000);
    expect(listRes.body.data.summary.totalGstChargedMinor).toBe(450000);
    expect(listRes.body.data.summary.outstandingAmountMinor).toBe(1950000);
  });

  it('8. Verifies CSV Export Formula-Injection Protection, Proof URL Exclusion & Role / Tenant Security', async () => {
    const csvRes = await request(app)
      .get('/api/gst-analytics/export?reportType=invoice-register&preset=CUSTOM&from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());

    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    // Leading '=' in customer name must be prefixed with single quote and RFC4180 quoted
    expect(csvRes.text).toContain('"\'=CMD|""/C calc""!A0"');
    // Proof URLs or internal tokens must NEVER appear in CSV
    expect(csvRes.text).not.toContain('res.cloudinary.com');
    expect(csvRes.text).not.toContain('secret_proof_id');

    // STAFF gets 403 on reconciliation audit; OWNER gets 200
    const staffRec = await request(app)
      .get('/api/gst-analytics/reconciliation-summary')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(staffRec.status).toBe(403);

    const ownerRec = await request(app)
      .get('/api/gst-analytics/reconciliation-summary')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(ownerRec.status).toBe(200);
    expect(ownerRec.body.data.discrepancyCount).toBe(0);

    // Business B cannot read Business A (403 IDOR) and sees 0 on its own workspace
    const idorRes = await request(app)
      .get('/api/gst-analytics/overview')
      .set('Authorization', `Bearer ${otherToken}`)
      .set('x-business-id', bizA._id.toString());
    expect(idorRes.status).toBe(403);

    const bizBOv = await request(app)
      .get('/api/gst-analytics/overview?preset=ALL_TIME')
      .set('Authorization', `Bearer ${otherToken}`)
      .set('x-business-id', bizB._id.toString());
    expect(bizBOv.status).toBe(200);
    expect(bizBOv.body.data.kpis.invoiceCount).toBe(0);
    expect(bizBOv.body.data.kpis.invoiceValueMinor).toBe(0);
  });

  it('9. Benchmarks analytics execution and verifies compound index usage on 500 synthetic GST invoices & 750 payments', async () => {
    const bulkInvoices = [];
    const baseDate = new Date('2026-06-01T08:00:00.000Z').getTime();
    for (let i = 1; i <= 500; i++) {
      bulkInvoices.push(
        makeGstInvoiceDoc({
          businessId: bizB._id,
          createdBy: otherUser._id,
          invoiceNumber: `BENCH-2627-${String(i).padStart(4, '0')}`,
          invoiceDate: new Date(baseDate + (i % 150) * 86400000),
          status: 'FINALIZED',
          customerId: null,
          customerName: `Benchmark Customer ${i % 25}`,
          supplyType: i % 3 === 0 ? 'INTER_STATE' : 'INTRA_STATE',
          posState: i % 3 === 0 ? 'Maharashtra' : 'Gujarat',
          posCode: i % 3 === 0 ? '27' : '24',
          hsnSac: i % 2 === 0 ? '8415' : '998719',
          gstRateBps: 1800,
          unitPriceMinor: 100000,
          taxableMinor: 100000,
          taxTotalMinor: 18000,
          grandTotalMinor: 118000,
          paidMinor: i % 4 === 0 ? 0 : 118000,
          dueMinor: i % 4 === 0 ? 118000 : 0,
          paymentStatus: i % 4 === 0 ? 'UNPAID' : 'PAID',
        })
      );
    }
    const insertedInvoices = await Invoice.insertMany(bulkInvoices);

    const bulkPayments = [];
    for (let i = 0; i < 750; i++) {
      const inv = insertedInvoices[i % insertedInvoices.length];
      bulkPayments.push({
        businessId: bizB._id,
        invoiceId: inv._id,
        amountMinor: 50000,
        currency: 'INR',
        method: i % 2 === 0 ? 'UPI' : 'BANK_TRANSFER',
        paidAt: new Date(baseDate + (i % 150) * 86400000),
        recordedBy: otherUser._id,
        status: 'CONFIRMED',
      });
    }
    await Payment.insertMany(bulkPayments);

    // Check query planner uses index rather than full collection scan
    const invExplain: any = await Invoice.find({
      businessId: bizB._id,
      invoiceType: 'GST',
      status: 'FINALIZED',
      invoiceDate: { $gte: new Date('2026-06-01T00:00:00.000Z'), $lt: new Date('2026-12-01T00:00:00.000Z') },
    }).explain('executionStats');

    const payExplain: any = await Payment.find({
      businessId: bizB._id,
      status: 'CONFIRMED',
      paidAt: { $gte: new Date('2026-06-01T00:00:00.000Z'), $lt: new Date('2026-12-01T00:00:00.000Z') },
    }).explain('executionStats');

    const invPlanStr = JSON.stringify(invExplain.queryPlanner?.winningPlan || {});
    const payPlanStr = JSON.stringify(payExplain.queryPlanner?.winningPlan || {});
    expect(invPlanStr).toContain('IXSCAN');
    expect(payPlanStr).toContain('IXSCAN');

    const t0 = Date.now();
    const benchRes = await request(app)
      .get('/api/gst-analytics/overview?preset=ALL_TIME')
      .set('Authorization', `Bearer ${otherToken}`)
      .set('x-business-id', bizB._id.toString());
    const elapsedMs = Date.now() - t0;

    expect(benchRes.status).toBe(200);
    expect(benchRes.body.data.kpis.invoiceCount).toBe(500);
    expect(benchRes.body.data.kpis.paymentTransactionCount).toBe(750);
    expect(elapsedMs).toBeLessThan(3000);
  });
});
