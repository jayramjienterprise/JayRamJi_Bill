import mongoose from 'mongoose';
import { Business } from '../database/models/Business';
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { GstNumberingService, GST_SEQUENCE_KEY, NORMAL_SEQUENCE_KEY } from '../services/GstNumberingService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_numbering_test';

describe('Phase 1 — GST Numbering Infrastructure, Concurrency & Database Indexes', () => {
  let jreBusiness: any;
  let otherBusiness: any;
  const userId = new mongoose.Types.ObjectId();

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Promise.all([Invoice.syncIndexes(), InvoiceSequence.syncIndexes()]);
  });

  afterAll(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } catch (_) {}
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      Business.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
    ]);

    jreBusiness = await Business.create({
      name: 'Jay Ramji Enterprise',
      address: { line1: 'Mundra', state: 'Gujarat', stateCode: '24' },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-GST',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
    });

    otherBusiness = await Business.create({
      name: 'Other HVAC Pvt Ltd',
      address: { line1: 'Ahmedabad', state: 'Gujarat', stateCode: '24' },
      // No gstPrefix explicitly configured; uses schema default prefix 'JRE'
    });
  });

  it('allocates JRE-GST-0003, 0004, 0005 in order after initializing at 3', async () => {
    await GstNumberingService.initializeSequence({
      businessId: jreBusiness._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });

    const peek1 = await GstNumberingService.peekNextNumber({ businessId: jreBusiness._id });
    expect(peek1.invoiceNumber).toBe('JRE-GST-0003');
    expect(peek1.nextNumber).toBe(3);

    const alloc1 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    const alloc2 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    const alloc3 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });

    expect(alloc1.invoiceNumber).toBe('JRE-GST-0003');
    expect(alloc2.invoiceNumber).toBe('JRE-GST-0004');
    expect(alloc3.invoiceNumber).toBe('JRE-GST-0005');

    const peekAfter = await GstNumberingService.peekNextNumber({ businessId: jreBusiness._id });
    expect(peekAfter.invoiceNumber).toBe('JRE-GST-0006');
  });

  it('peekNextNumber does not increment or create counter records', async () => {
    const peekBefore = await GstNumberingService.peekNextNumber({ businessId: jreBusiness._id });
    expect(peekBefore.isInitialized).toBe(false);
    expect(peekBefore.invoiceNumber).toBe('JRE-GST-0001');

    const seqCount = await InvoiceSequence.countDocuments({
      businessId: jreBusiness._id,
      key: GST_SEQUENCE_KEY,
    });
    expect(seqCount).toBe(0);
  });

  it('reinitialization never resets or decreases an advanced counter and respects existing/cancelled 6-digit & 4-digit GST invoices', async () => {
    await GstNumberingService.initializeSequence({
      businessId: jreBusiness._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });
    await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id }); // 3
    await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id }); // 4

    // Re-initialize with lower number 3 -> must stay at 5
    const reinitSeq = await GstNumberingService.initializeSequence({
      businessId: jreBusiness._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });
    expect(reinitSeq.nextNumber).toBe(5);

    // Insert a cancelled historical 6-digit GST invoice at 000007
    await Invoice.create({
      businessId: jreBusiness._id,
      invoiceType: 'GST',
      invoiceNumber: 'JRE-GST-000007',
      invoiceDate: new Date(),
      status: 'CANCELLED',
      items: [],
      totals: {
        subtotalMinor: 0,
        discountMinor: 0,
        taxableAmountMinor: 0,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 0,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'UNPAID' },
      createdBy: userId,
    });

    // Safe reinitialization detects cancelled 000007 and advances counter to 8 (4-digit output)
    const bumpedSeq = await GstNumberingService.initializeSequence({
      businessId: jreBusiness._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });
    expect(bumpedSeq.nextNumber).toBe(8);

    const nextAlloc = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    expect(nextAlloc.invoiceNumber).toBe('JRE-GST-0008');

    // Historical 6-digit invoice remains unchanged in DB
    const historicalDoc = await Invoice.findOne({ businessId: jreBusiness._id, invoiceNumber: 'JRE-GST-000007' });
    expect(historicalDoc).not.toBeNull();
  });

  it('does not automatically assign JRE-GST prefix to other businesses', async () => {
    const peekOther = await GstNumberingService.peekNextNumber({ businessId: otherBusiness._id });
    expect(peekOther.prefix).toBe('GST');
    expect(peekOther.invoiceNumber).toBe('GST-0001');

    const customPrefixBiz = await Business.create({
      name: 'Alpha Cooling',
      address: { line1: 'Surat' },
      invoiceSettings: { prefix: 'AC' },
    });
    const peekCustom = await GstNumberingService.peekNextNumber({ businessId: customPrefixBiz._id });
    expect(peekCustom.prefix).toBe('AC-GST');
    expect(peekCustom.invoiceNumber).toBe('AC-GST-0001');
  });

  it('rejects invalid or excessively long prefixes and handles 4-digit sequence overflow explicitly', async () => {
    expect(() => GstNumberingService.validateGstPrefix('')).toThrow();
    expect(() => GstNumberingService.validateGstPrefix('INVALID-')).toThrow();
    expect(() => GstNumberingService.validateGstPrefix('ABCDEFGHIJ')).toThrow(); // 10 chars -> blocked

    // Verify requested 4-digit formatting milestones (3, 9, 10, 100, 1000)
    expect(GstNumberingService.formatInvoiceNumber('JRE-2627', 3)).toBe('JRE-2627-0003');
    expect(GstNumberingService.formatInvoiceNumber('JRE-2627', 9)).toBe('JRE-2627-0009');
    expect(GstNumberingService.formatInvoiceNumber('JRE-2627', 10)).toBe('JRE-2627-0010');
    expect(GstNumberingService.formatInvoiceNumber('JRE-2627', 100)).toBe('JRE-2627-0100');
    expect(GstNumberingService.formatInvoiceNumber('JRE-2627', 1000)).toBe('JRE-2627-1000');
    expect(() => GstNumberingService.formatInvoiceNumber('JRE-2627', 10000)).toThrow(/overflow/i);

    // Set counter at max 4-digit boundary 9999
    await GstNumberingService.initializeSequence({
      businessId: jreBusiness._id,
      prefix: 'JRE-GST',
      initialNextNumber: 9999,
    });

    const lastAllowed = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    expect(lastAllowed.invoiceNumber).toBe('JRE-GST-9999');

    // Next allocation beyond 9999 must throw overflow error cleanly
    await expect(
      GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id })
    ).rejects.toThrow(/overflow/i);
  });

  it('handles concurrent initialization and 25 simultaneous GST number allocations with zero duplicates and zero normal counter impact', async () => {
    // Seed an existing normal counter at 10
    await InvoiceSequence.create({
      businessId: jreBusiness._id,
      key: NORMAL_SEQUENCE_KEY,
      prefix: 'JRE',
      nextNumber: 10,
    });

    // Concurrent initialization race
    const initResults = await Promise.all(
      Array.from({ length: 10 }).map(() =>
        GstNumberingService.initializeSequence({
          businessId: jreBusiness._id,
          prefix: 'JRE-GST',
          initialNextNumber: 3,
        })
      )
    );
    expect(initResults.every((s) => s.nextNumber === 3)).toBe(true);
    const gstSeqCount = await InvoiceSequence.countDocuments({
      businessId: jreBusiness._id,
      key: GST_SEQUENCE_KEY,
    });
    expect(gstSeqCount).toBe(1);

    // Concurrent allocation of 25 numbers
    const allocations = await Promise.all(
      Array.from({ length: 25 }).map(() =>
        GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id })
      )
    );

    const numbers = allocations.map((a) => a.invoiceNumber);
    const uniqueNumbers = new Set(numbers);
    expect(uniqueNumbers.size).toBe(25);

    const sortedSeqs = allocations.map((a) => a.sequenceNumber).sort((a, b) => a - b);
    expect(sortedSeqs[0]).toBe(3);
    expect(sortedSeqs[24]).toBe(27);

    // Normal invoice counter must remain untouched at 10
    const normalSeq = await InvoiceSequence.findOne({
      businessId: jreBusiness._id,
      key: NORMAL_SEQUENCE_KEY,
    });
    expect(normalSeq!.nextNumber).toBe(10);
  });

  it('verifies actual MongoDB indexes: allows multiple null drafts, blocks same-business duplicate numbers, allows cross-business identical numbers', async () => {
    const indexes = await Invoice.collection.indexes();
    const uniqueNumIdx = indexes.find((i) => i.name === 'businessId_1_invoiceNumber_1');
    const typeListIdx = indexes.find((i) => i.name === 'businessId_1_invoiceType_1_invoiceDate_-1_createdAt_-1');
    expect(uniqueNumIdx).toBeDefined();
    expect(uniqueNumIdx!.unique).toBe(true);
    expect(typeListIdx).toBeDefined();

    // Multiple GST drafts with invoiceNumber = null allowed in same business
    const baseDoc = {
      businessId: jreBusiness._id,
      invoiceType: 'GST' as const,
      invoiceNumber: null,
      invoiceDate: new Date(),
      status: 'DRAFT' as const,
      items: [],
      totals: {
        subtotalMinor: 0,
        discountMinor: 0,
        taxableAmountMinor: 0,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 0,
        currency: 'INR' as const,
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'UNPAID' as const },
      createdBy: userId,
    };

    await Invoice.create(baseDoc);
    await Invoice.create(baseDoc);

    // Duplicate assigned number in same business rejected by MongoDB unique index (11000)
    await Invoice.create({ ...baseDoc, status: 'FINALIZED', invoiceNumber: 'JRE-GST-000003' });
    await expect(
      Invoice.create({ ...baseDoc, status: 'FINALIZED', invoiceNumber: 'JRE-GST-000003' })
    ).rejects.toMatchObject({ code: 11000 });

    // Identical number in a different business is allowed
    await expect(
      Invoice.create({
        ...baseDoc,
        businessId: otherBusiness._id,
        status: 'FINALIZED',
        invoiceNumber: 'JRE-GST-000003',
      })
    ).resolves.toBeDefined();
  });

  it('supports manual JRE 2627-0003 GST series (internal space, 4-digit pad) and manual series transitions without automatic FY reset', async () => {
    const manual1 = await GstNumberingService.updateManualSeries({
      businessId: jreBusiness._id,
      gstPrefix: 'JRE 2627',
      nextNumber: 3,
      padLength: 4,
    });
    expect(manual1.prefix).toBe('JRE 2627');
    expect(manual1.nextInvoiceNumber).toBe('JRE 2627-0003');

    const a1 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    const a2 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    expect(a1.invoiceNumber).toBe('JRE 2627-0003');
    expect(a2.invoiceNumber).toBe('JRE 2627-0004');

    // Record allocated GST invoices so conflict check sees existing prefix numbers
    await Invoice.create({
      businessId: jreBusiness._id,
      invoiceType: 'GST',
      invoiceNumber: 'JRE 2627-0004',
      invoiceDate: new Date(),
      status: 'FINALIZED',
      items: [],
      totals: {
        subtotalMinor: 0,
        discountMinor: 0,
        taxableAmountMinor: 0,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 0,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'UNPAID' },
      createdBy: userId,
    });

    // Setting backward counter for the same prefix must fail cleanly with 409
    await expect(
      GstNumberingService.updateManualSeries({
        businessId: jreBusiness._id,
        gstPrefix: 'JRE 2627',
        nextNumber: 3,
        padLength: 4,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_SERIES_NUMBER_CONFLICT' });

    // Switching manually to a new prefix (e.g. JRE 2728) allows starting cleanly from 0001
    const manual2 = await GstNumberingService.updateManualSeries({
      businessId: jreBusiness._id,
      gstPrefix: 'JRE 2728',
      nextNumber: 1,
      padLength: 4,
    });
    expect(manual2.nextInvoiceNumber).toBe('JRE 2728-0001');
    const a3 = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    expect(a3.invoiceNumber).toBe('JRE 2728-0001');

    // Normal sequence remains untouched
    const normalSeqCount = await InvoiceSequence.countDocuments({
      businessId: jreBusiness._id,
      key: NORMAL_SEQUENCE_KEY,
    });
    expect(normalSeqCount).toBe(0);
  });

  it('migrates legacy 6-digit sequence counters cleanly to 4-digit formatting without resetting sequence or altering historical 6-digit invoices', async () => {
    await Business.updateOne(
      { _id: jreBusiness._id },
      { $set: { 'invoiceSettings.gstPrefix': 'JRE-2627', 'invoiceSettings.gstNumberPadding': 6 } }
    );
    await InvoiceSequence.collection.insertOne({
      businessId: jreBusiness._id,
      key: GST_SEQUENCE_KEY,
      prefix: 'JRE-2627',
      nextNumber: 3,
      padLength: 6,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await Invoice.create({
      businessId: jreBusiness._id,
      invoiceType: 'GST',
      invoiceNumber: 'JRE-2627-000002',
      invoiceDate: new Date(),
      status: 'FINALIZED',
      items: [],
      totals: {
        subtotalMinor: 0,
        discountMinor: 0,
        taxableAmountMinor: 0,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 0,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'UNPAID' },
      createdBy: userId,
    });

    const peek = await GstNumberingService.peekNextNumber({ businessId: jreBusiness._id });
    expect(peek.invoiceNumber).toBe('JRE-2627-0003');
    expect(peek.nextNumber).toBe(3);

    const alloc = await GstNumberingService.allocateNextNumber({ businessId: jreBusiness._id });
    expect(alloc.invoiceNumber).toBe('JRE-2627-0003');

    // Historical 6-digit finalized invoice remains untouched
    const historical = await Invoice.findOne({ businessId: jreBusiness._id, invoiceNumber: 'JRE-2627-000002' });
    expect(historical).not.toBeNull();

    // Historical 6-digit invoice prevents rewinding counter back to 2 under 4-digit format
    await expect(
      GstNumberingService.updateManualSeries({
        businessId: jreBusiness._id,
        gstPrefix: 'JRE-2627',
        nextNumber: 2,
        padLength: 4,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_SERIES_NUMBER_CONFLICT' });
  });
});
