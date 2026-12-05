import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({ snapshot: {}, pdf: {} }),
    generateBuffers: jest.fn().mockResolvedValue({ pngBuffer: Buffer.from('mock'), pdfBuffer: Buffer.from('mock') }),
  },
}));

import app from '../app';
import { env } from '../config/env';
import { Asset } from '../database/models/Asset';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { IdempotencyKey } from '../database/models/IdempotencyKey';
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { Product } from '../database/models/Product';
import { User } from '../database/models/User';
import { GstNumberingService } from '../services/GstNumberingService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_api_test';

describe('Phase 3 — GST Invoice API, Preview DTO & Filtering', () => {
  let token: string;
  let user: any;
  let business: any;
  let customerIntra: any;
  let customerInter: any;
  let productA: any;
  let bankAcc: any;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Promise.all([
      Invoice.syncIndexes(),
      InvoiceRevision.syncIndexes(),
      Payment.syncIndexes(),
      IdempotencyKey.syncIndexes(),
      InvoiceSequence.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } catch (_) {}
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      BusinessMember.deleteMany({}),
      Customer.deleteMany({}),
      Product.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      Payment.deleteMany({}),
      PaymentAccount.deleteMany({}),
      Asset.deleteMany({}),
      IdempotencyKey.deleteMany({}),
    ]);

    user = await User.create({
      email: 'gst-api@jayramji.test',
      passwordHash: 'hashed',
      name: 'Jay Owner',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      tagline: 'YOUR SATISFACTION, OUR SUCCESS.',
      address: {
        line1: 'Plot 45, Sector 8',
        city: 'Gandhidham',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '370201',
        country: 'India',
      },
      taxProfile: { gstin: '24ABCDE1234F1Z5', pan: 'ABCDE1234F' },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-GST',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
      status: 'ACTIVE',
    });

    await BusinessMember.create({
      businessId: business._id,
      userId: user._id,
      role: 'OWNER',
      status: 'ACTIVE',
    });

    token = jwt.sign({ userId: user._id, email: user.email }, env.JWT_SECRET);

    customerIntra = await Customer.create({
      businessId: business._id,
      name: 'Kutch Copper Industries',
      address: { line1: 'Mundra Road', city: 'Bhuj', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAACK1111A1Z2' },
      active: true,
    });

    customerInter = await Customer.create({
      businessId: business._id,
      name: 'Mumbai Logistics Pvt Ltd',
      address: { line1: 'Andheri East', city: 'Mumbai', state: 'Maharashtra', stateCode: '27', country: 'India' },
      taxProfile: { gstin: '27AAACM2222B1Z9' },
      active: true,
    });

    productA = await Product.create({
      businessId: business._id,
      type: 'PRODUCT',
      name: 'Copper Cable',
      hsnCode: '85441100',
      uom: 'Mtr',
      defaultPriceMinor: 50000,
      taxable: true,
      active: true,
    });

    bankAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'SBI Current',
      displayName: 'SBI Current A/c',
      type: 'BANK',
      bankName: 'State Bank of India',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '123456789012',
      maskedAccountNumber: 'XXXXXXXX9012',
      ifsc: 'SBIN0001234',
      branch: 'Gandhidham',
      active: true,
    });

    await Asset.create({
      businessId: business._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sig_1',
      secureUrl: 'https://res.cloudinary.com/test/image/upload/sig_1.png',
      active: true,
    });
  });

  it('POST /calculate computes authoritative intra-state and inter-state previews and does NOT auto-fill HSN/SAC', async () => {
    const intraRes = await request(app)
      .post('/api/gst-invoices/calculate')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        customerId: customerIntra._id.toString(),
        items: [
          {
            productId: productA._id.toString(),
            description: 'Split AC Copper Kit',
            quantity: 1,
            enteredUnitPriceMinor: 450000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            description: 'Exempt Labour Charge',
            hsnSac: '998719',
            quantity: 2,
            enteredUnitPriceMinor: 10000,
            gstRateBps: 0,
            priceIncludesGst: false,
          },
        ],
      });

    expect(intraRes.status).toBe(200);
    expect(intraRes.body.data.supplyType).toBe('INTRA_STATE');
    expect(intraRes.body.data.items[0].hsnSac).toBeNull(); // Never auto-assigned from Product.hsnCode
    expect(intraRes.body.data.items[0].gstRateBps).toBe(1800);
    expect(intraRes.body.data.items[1].hsnSac).toBe('998719');
    expect(intraRes.body.data.items[1].gstRateBps).toBe(0); // Explicit 0 preserved
    expect(intraRes.body.data.totals.grandTotalMinor).toBe(551000);

    const interRes = await request(app)
      .post('/api/gst-invoices/calculate')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        customerId: customerInter._id.toString(),
        items: [
          {
            description: 'Interstate Service',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: 100000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });

    expect(interRes.status).toBe(200);
    expect(interRes.body.data.supplyType).toBe('INTER_STATE');
    expect(interRes.body.data.placeOfSupply.stateCode).toBe('27');
    expect(interRes.body.data.totals.taxes).toEqual([
      { type: 'IGST', rateBps: 1800, amountMinor: 18000 },
    ]);
  });

  it('Business Settings controller persists tagline, stateCode, and locks gstPrefix after sequence exists', async () => {
    const profileRes = await request(app)
      .patch('/api/business')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        name: 'Jay Ramji Enterprise',
        tagline: 'QUALITY SERVICE EVERY TIME',
        address: {
          line1: 'Plot 45, Sector 8',
          state: 'Gujarat',
          stateCode: '24',
          country: 'India',
        },
      });

    expect(profileRes.status).toBe(200);
    expect(profileRes.body.data.business.tagline).toBe('QUALITY SERVICE EVERY TIME');
    expect(profileRes.body.data.business.address.stateCode).toBe('24');

    const settingsBeforeSeq = await request(app)
      .patch('/api/business/invoice-settings')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-TAX',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
      });

    expect(settingsBeforeSeq.status).toBe(200);
    expect(settingsBeforeSeq.body.data.invoiceSettings.gstPrefix).toBe('JRE-TAX');

    await GstNumberingService.initializeSequence({
      businessId: business._id,
      prefix: 'JRE-TAX',
      initialNextNumber: 3,
    });

    const lockedRes = await request(app)
      .patch('/api/business/invoice-settings')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'OTHER',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
      });

    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.error.code).toBe('GST_PREFIX_LOCKED');
  });

  it('GET /number/next returns preview without consuming sequence, and listing filters exclude NORMAL invoices', async () => {
    await GstNumberingService.initializeSequence({
      businessId: business._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });

    // Seed a normal invoice so we verify listing excludes it
    await Invoice.create({
      businessId: business._id,
      invoiceType: 'NORMAL',
      invoiceNumber: 'JRE-000001',
      invoiceDate: new Date('2026-08-01'),
      status: 'FINALIZED',
      currency: 'INR',
      totals: { subtotalMinor: 10000, discountMinor: 0, taxableAmountMinor: 10000, taxes: [], taxTotalMinor: 0, roundingMinor: 0, grandTotalMinor: 10000, currency: 'INR' },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 10000, status: 'UNPAID' },
      createdBy: user._id,
    });

    const next1 = await request(app)
      .get('/api/gst-invoices/number/next')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    const next2 = await request(app)
      .get('/api/gst-invoices/number/next')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(next1.status).toBe(200);
    expect(next1.body.data.nextNumber).toBe('JRE-GST-000003');
    expect(next2.body.data.nextNumber).toBe('JRE-GST-000003');

    const createRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [
          {
            description: 'AC Installation',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: 450000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });

    expect(createRes.status).toBe(201);
    const gstId = createRes.body.data.invoice._id;

    await request(app)
      .post(`/api/gst-invoices/${gstId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    const listRes = await request(app)
      .get('/api/gst-invoices?search=998719&supplyType=INTRA_STATE&financialYear=2026-27')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.invoices).toHaveLength(1);
    expect(listRes.body.data.invoices[0].invoiceNumber).toBe('JRE-GST-000003');

    const previewRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/preview`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(previewRes.status).toBe(200);
    const preview = previewRes.body.data.preview;
    expect(preview.invoice.invoiceNumber).toBe('JRE-GST-000003');
    expect(preview.totals.cgstTotalMinor).toBe(40500);
    expect(preview.totals.sgstTotalMinor).toBe(40500);
    expect(preview.totals.grandTotalMinor).toBe(531000);
    expect(preview.bankDetails.ifsc).toBe('SBIN0001234');
    expect(preview.assets.signature.secureUrl).toBe('https://res.cloudinary.com/test/image/upload/sig_1.png');
    expect(preview.renderContract.pdfAvailable).toBe(false);

    const downloadRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(downloadRes.status).toBe(501);
    expect(downloadRes.body.error.code).toBe('GST_PDF_NOT_AVAILABLE');
  });
});
