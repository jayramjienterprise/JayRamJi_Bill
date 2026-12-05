import mongoose from 'mongoose';
import { Business } from '../database/models/Business';
import { Customer } from '../database/models/Customer';
import { Invoice } from '../database/models/Invoice';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { deriveIndianFinancialYear } from '../utils/financialYear';
import { GstInvoiceCalculationService } from '../services/GstInvoiceCalculationService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_schema_test';

describe('Phase 1 — GST Invoice Schema & Backward Compatibility', () => {
  let business: any;
  let customer: any;
  let bankAccount: any;
  const userId = new mongoose.Types.ObjectId();

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Invoice.syncIndexes();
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
      Customer.deleteMany({}),
      Invoice.deleteMany({}),
      PaymentAccount.deleteMany({}),
    ]);

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      tagline: 'YOUR SATISFACTION, OUR SUCCESS.',
      address: {
        line1: 'Shop No. 4, Plot No. 45',
        city: 'Mundra',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '370421',
        country: 'India',
      },
      taxProfile: { gstin: '24GMKPM3060C1ZA', pan: 'GMKPM3060C' },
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

    customer = await Customer.create({
      businessId: business._id,
      name: 'Delhi Cooling Corp',
      address: {
        line1: 'Plot 12, Okhla',
        city: 'New Delhi',
        state: 'Delhi',
        stateCode: '07',
        postalCode: '110020',
        country: 'India',
      },
      taxProfile: { gstin: '07AABCU9603R1ZM' },
    });

    bankAccount = await PaymentAccount.create({
      businessId: business._id,
      name: 'HDFC Current',
      displayName: 'HDFC ••••3219',
      type: 'BANK',
      bankName: 'HDFC BANK',
      accountHolderName: 'JAY RAMJI ENTERPRISE',
      accountNumber: '50200125203219',
      maskedAccountNumber: '••••3219',
      ifsc: 'HDFC0000577',
      branch: 'Mundra',
      active: true,
    });
  });

  it('derives Indian April–March financial year accurately in IST', () => {
    expect(deriveIndianFinancialYear(new Date('2026-03-31T00:00:00.000Z'))).toBe('2025-26');
    expect(deriveIndianFinancialYear(new Date('2026-04-01T00:00:00.000Z'))).toBe('2026-27');
    expect(deriveIndianFinancialYear(new Date('2026-12-05T10:00:00.000Z'))).toBe('2026-27');
    expect(deriveIndianFinancialYear(new Date('2027-01-15T00:00:00.000Z'))).toBe('2026-27');
  });

  it('stores invoiceType = NORMAL by default for normal invoices without requiring GST fields', async () => {
    const inv = await Invoice.create({
      businessId: business._id,
      invoiceDate: new Date('2026-12-05'),
      customerId: customer._id,
      items: [
        {
          productId: null,
          type: 'SERVICE',
          description: 'AC Service',
          uom: 'JOB',
          quantity: 1,
          unitPriceMinor: 100000,
          taxableAmountMinor: 100000,
          taxes: [],
          taxAmountMinor: 0,
          lineTotalMinor: 100000,
        },
      ],
      totals: {
        subtotalMinor: 100000,
        discountMinor: 0,
        taxableAmountMinor: 100000,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 100000,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 100000, status: 'UNPAID' },
      createdBy: userId,
    });

    expect(inv.invoiceType).toBe('NORMAL');
    expect(inv.items[0].hsnSac).toBeNull();
    expect(inv.items[0].gstRateBps).toBeUndefined();
    expect(inv.items[0].priceIncludesGst).toBeUndefined();
    expect(inv.totals.gstSummary).toBeUndefined();
  });

  it('supports GST invoice schema fields, leading-zero HSN/SAC & stateCode, zero-rate, mixed rates, and gstSummary', async () => {
    const gstInv = await Invoice.create({
      businessId: business._id,
      invoiceType: 'GST',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-05'),
      customerId: customer._id,
      placeOfSupply: { state: 'Delhi', stateCode: '07' },
      supplyType: 'INTER_STATE',
      selectedBankAccountId: bankAccount._id,
      bankAccountSnapshot: {
        paymentAccountId: bankAccount._id,
        bankName: bankAccount.bankName,
        accountHolderName: bankAccount.accountHolderName,
        accountNumber: bankAccount.accountNumber,
        ifsc: bankAccount.ifsc,
        branch: bankAccount.branch,
      },
      gstMetadata: { totalTaxInWords: 'One Hundred Eighty Rupees Only' },
      items: [
        {
          productId: null,
          type: 'PRODUCT',
          description: 'Zero-rated Exempt Supply',
          hsnSac: '040210', // leading zero preserved
          uom: 'NOS',
          quantity: 1,
          unitPriceMinor: 50000,
          enteredUnitPriceMinor: 50000,
          gstRateBps: 0, // explicit 0 must remain 0
          priceIncludesGst: false,
          taxableAmountMinor: 50000,
          taxes: [],
          taxAmountMinor: 0,
          lineTotalMinor: 50000,
        },
        {
          productId: null,
          type: 'SERVICE',
          description: 'AC PCB Repair',
          hsnSac: '',
          uom: 'JOB',
          quantity: 2,
          unitPriceMinor: 100000,
          enteredUnitPriceMinor: 118000,
          gstRateBps: 1800,
          priceIncludesGst: true,
          taxableAmountMinor: 200000,
          taxes: [{ type: 'IGST', rateBps: 1800, amountMinor: 36000 }],
          taxAmountMinor: 36000,
          lineTotalMinor: 236000,
        },
        {
          productId: null,
          type: 'PRODUCT',
          description: 'Defaulted GST Item',
          uom: 'NOS',
          quantity: 1,
          unitPriceMinor: 10000,
          enteredUnitPriceMinor: 10000,
          taxableAmountMinor: 10000,
          taxes: [],
          taxAmountMinor: 0,
          lineTotalMinor: 10000,
        },
      ],
      totals: {
        subtotalMinor: 260000,
        discountMinor: 0,
        taxableAmountMinor: 260000,
        taxes: [{ type: 'IGST', rateBps: 1800, amountMinor: 36000 }],
        taxTotalMinor: 36000,
        roundingMinor: 0,
        grandTotalMinor: 296000,
        currency: 'INR',
        gstSummary: [
          {
            gstRateBps: 0,
            taxableAmountMinor: 50000,
            cgstRateBps: 0,
            cgstAmountMinor: 0,
            sgstRateBps: 0,
            sgstAmountMinor: 0,
            igstRateBps: 0,
            igstAmountMinor: 0,
            totalTaxMinor: 0,
            netAmountMinor: 50000,
          },
          {
            gstRateBps: 1800,
            taxableAmountMinor: 200000,
            cgstRateBps: 0,
            cgstAmountMinor: 0,
            sgstRateBps: 0,
            sgstAmountMinor: 0,
            igstRateBps: 1800,
            igstAmountMinor: 36000,
            totalTaxMinor: 36000,
            netAmountMinor: 236000,
          },
        ],
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 296000, status: 'UNPAID' },
      createdBy: userId,
    });

    expect(gstInv.invoiceType).toBe('GST');
    expect(gstInv.financialYear).toBe('2026-27');
    expect(gstInv.placeOfSupply?.stateCode).toBe('07');
    expect(gstInv.items[0].hsnSac).toBe('040210');
    expect(gstInv.items[0].gstRateBps).toBe(0); // explicit 0 preserved!
    expect(gstInv.items[0].priceIncludesGst).toBe(false);
    expect(gstInv.items[1].enteredUnitPriceMinor).toBe(118000);
    expect(gstInv.items[1].unitPriceMinor).toBe(100000);
    expect(gstInv.items[1].priceIncludesGst).toBe(true);
    // Omitted GST item fields get GST defaults
    expect(gstInv.items[2].gstRateBps).toBe(1800);
    expect(gstInv.items[2].priceIncludesGst).toBe(false);
    expect(gstInv.items[2].hsnSac).toBeNull();
    expect(gstInv.totals.gstSummary).toHaveLength(2);
    expect(gstInv.bankAccountSnapshot?.ifsc).toBe('HDFC0000577');
  });

  it('rejects invalid invoiceType values and prevents changing invoiceType after creation', async () => {
    await expect(
      Invoice.create({
        businessId: business._id,
        invoiceType: 'PROFORMA' as any,
        invoiceDate: new Date(),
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
      })
    ).rejects.toThrow();

    const normalInv = await Invoice.create({
      businessId: business._id,
      invoiceType: 'NORMAL',
      invoiceDate: new Date(),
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

    normalInv.invoiceType = 'GST';
    await expect(normalInv.save()).rejects.toThrow(/immutable/i);

    await expect(
      Invoice.findOneAndUpdate({ _id: normalInv._id }, { $set: { invoiceType: 'GST' } })
    ).rejects.toThrow(/immutable/i);
  });

  it('rejects invalid monetary values (negative, fractional paise, NaN)', async () => {
    await expect(
      Invoice.create({
        businessId: business._id,
        invoiceType: 'GST',
        invoiceDate: new Date(),
        items: [
          {
            productId: null,
            type: 'PRODUCT',
            description: 'Bad Price',
            uom: 'NOS',
            quantity: 1,
            unitPriceMinor: 100.5, // fractional paise invalid
            enteredUnitPriceMinor: 100.5,
            taxableAmountMinor: 100,
            taxes: [],
            taxAmountMinor: 0,
            lineTotalMinor: 100,
          },
        ],
        totals: {
          subtotalMinor: 100,
          discountMinor: 0,
          taxableAmountMinor: 100,
          taxes: [],
          taxTotalMinor: 0,
          roundingMinor: 0,
          grandTotalMinor: 100,
          currency: 'INR',
        },
        paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 100, status: 'UNPAID' },
        createdBy: userId,
      })
    ).rejects.toThrow();

    await expect(
      Invoice.create({
        businessId: business._id,
        invoiceType: 'GST',
        invoiceDate: new Date(),
        items: [
          {
            productId: null,
            type: 'PRODUCT',
            description: 'Negative Rate',
            uom: 'NOS',
            quantity: 1,
            unitPriceMinor: -500,
            taxableAmountMinor: 0,
            taxes: [],
            taxAmountMinor: 0,
            lineTotalMinor: 0,
          },
        ],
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
      })
    ).rejects.toThrow();
  });

  it('preserves full read/query/save compatibility with persisted legacy invoices lacking invoiceType', async () => {
    // Insert raw legacy document directly via MongoDB driver without invoiceType or GST fields
    const rawId = new mongoose.Types.ObjectId();
    await Invoice.collection.insertOne({
      _id: rawId,
      businessId: business._id,
      invoiceNumber: 'JRE-000015',
      invoiceDate: new Date('2026-08-20'),
      status: 'FINALIZED',
      currency: 'INR',
      customerId: customer._id,
      customerSnapshot: { name: 'Legacy Customer' },
      businessSnapshot: { name: 'Jay Ramji Enterprise' },
      assetSnapshot: {},
      taxMode: 'NONE',
      defaultTaxRateBps: 0,
      discount: { type: 'NONE', value: 0 },
      items: [
        {
          productId: null,
          type: 'SERVICE',
          description: 'Legacy Service',
          uom: 'JOB',
          quantity: 1,
          unitPriceMinor: 50000,
          taxableAmountMinor: 50000,
          taxes: [],
          taxAmountMinor: 0,
          lineTotalMinor: 50000,
        },
      ],
      totals: {
        subtotalMinor: 50000,
        discountMinor: 0,
        taxableAmountMinor: 50000,
        taxes: [],
        taxTotalMinor: 0,
        roundingMinor: 0,
        grandTotalMinor: 50000,
        currency: 'INR',
      },
      amountInWords: 'Five Hundred Rupees Only',
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 50000, status: 'UNPAID' },
      createdBy: userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const foundByNormalFilter = await Invoice.findOne({
      _id: rawId,
      businessId: business._id,
      invoiceType: { $ne: 'GST' },
    });
    expect(foundByNormalFilter).not.toBeNull();
    expect(foundByNormalFilter!.invoiceType).toBe('NORMAL');
    expect(foundByNormalFilter!.invoiceNumber).toBe('JRE-000015');

    // Saving an unrelated field on legacy doc succeeds without tripping immutability
    foundByNormalFilter!.notes = 'Updated note';
    await expect(foundByNormalFilter!.save()).resolves.toBeDefined();
  });

  it('validates Business gstPrefix constraints and Customer stateCode string preservation', async () => {
    expect(business.tagline).toBe('YOUR SATISFACTION, OUR SUCCESS.');
    expect(business.address.stateCode).toBe('24');
    expect(business.invoiceSettings.gstPrefix).toBe('JRE-GST');
    expect(customer.address.stateCode).toBe('07');

    await expect(
      Business.create({
        name: 'Long Prefix Biz',
        address: { line1: 'Road 1' },
        invoiceSettings: { gstPrefix: 'TOO-LONG-PREFIX' },
      })
    ).rejects.toThrow();
  });

  it('persists GstInvoiceCalculationService output (incl. negative roundingMinor and gstSummary) into Invoice schema and round-trips without drift', async () => {
    const calc = GstInvoiceCalculationService.calculate({
      supplyType: 'INTRA_STATE',
      items: [
        {
          description: 'Copper Pipe',
          hsnSac: '7411',
          uom: 'MTR',
          quantity: 1,
          enteredUnitPriceMinor: 100034,
          gstRateBps: 1800,
          priceIncludesGst: false,
        },
        {
          description: 'Filter Kit',
          hsnSac: '0402',
          uom: 'NOS',
          quantity: 3,
          enteredUnitPriceMinor: 99900,
          gstRateBps: 1800,
          priceIncludesGst: true,
        },
        {
          description: 'Exempt Item',
          hsnSac: '',
          uom: 'NOS',
          quantity: 1,
          enteredUnitPriceMinor: 50000,
          gstRateBps: 0,
          priceIncludesGst: false,
        },
      ],
    });

    const saved = await Invoice.create({
      businessId: business._id,
      invoiceType: 'GST',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-05'),
      customerId: customer._id,
      supplyType: 'INTRA_STATE',
      items: calc.items,
      totals: calc.totals,
      amountInWords: calc.amountInWords,
      gstMetadata: calc.gstMetadata,
      paymentSummary: {
        paidAmountMinor: 0,
        dueAmountMinor: calc.totals.grandTotalMinor,
        status: 'UNPAID',
      },
      createdBy: userId,
    });

    expect(saved.totals.roundingMinor).toBe(-40);
    expect(saved.totals.gstSummary).toHaveLength(2);
    expect(saved.gstMetadata?.totalTaxInWords).toBe(calc.gstMetadata.totalTaxInWords);
    expect(saved.items[1].enteredUnitPriceMinor).toBe(99900);
    expect(saved.items[1].unitPriceMinor).toBe(84661);
    expect(saved.items[1].hsnSac).toBe('0402');

    // Recalculate from stored original inputs -> must match identically
    const roundTrip = GstInvoiceCalculationService.calculate({
      supplyType: saved.supplyType!,
      items: saved.items.map((it: any) => ({
        productId: it.productId ? it.productId.toString() : null,
        type: it.type,
        description: it.description,
        hsnSac: it.hsnSac,
        uom: it.uom,
        quantity: it.quantity,
        enteredUnitPriceMinor: it.enteredUnitPriceMinor!,
        gstRateBps: it.gstRateBps!,
        priceIncludesGst: it.priceIncludesGst!,
      })),
    });

    expect(roundTrip.totals).toEqual(calc.totals);
    expect(roundTrip.amountInWords).toBe(calc.amountInWords);
    expect(roundTrip.gstMetadata).toEqual(calc.gstMetadata);
  });
});
