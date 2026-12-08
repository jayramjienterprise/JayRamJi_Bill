import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const VALID_1PX_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({ snapshot: {}, pdf: {} }),
    generateBuffers: jest.fn().mockResolvedValue({ pngBuffer: Buffer.from('mock'), pdfBuffer: Buffer.from('mock') }),
    generateGstBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64'
      ),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
    }),
    generateGstDocuments: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64'
      ),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
      snapshot: {
        publicId: 'businesses/test/gst_invoices/test/rev_1_preview',
        secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/rev_1_preview.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst_invoices/test/rev_1.pdf',
        secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/rev_1.pdf',
      },
    }),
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
import { DocumentGenerationService } from '../services/DocumentGenerationService';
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
    (DocumentGenerationService.generateDocuments as jest.Mock).mockResolvedValue({ snapshot: {}, pdf: {} });
    (DocumentGenerationService.generateBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from('mock'),
      pdfBuffer: Buffer.from('mock'),
    });
    (DocumentGenerationService.generateGstBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from(VALID_1PX_PNG_BASE64, 'base64'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
    });
    (DocumentGenerationService.generateGstDocuments as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from(VALID_1PX_PNG_BASE64, 'base64'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
      snapshot: {
        publicId: 'businesses/test/gst_invoices/test/rev_1_preview',
        secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/rev_1_preview.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst_invoices/test/rev_1.pdf',
        secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/rev_1.pdf',
      },
    });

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
    (DocumentGenerationService.generateDocuments as jest.Mock).mockResolvedValue({ snapshot: {}, pdf: {} });
    (DocumentGenerationService.generateBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from('mock'),
      pdfBuffer: Buffer.from('mock'),
    });
    (DocumentGenerationService.generateGstBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from(VALID_1PX_PNG_BASE64, 'base64'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
    });
    (DocumentGenerationService.generateGstDocuments as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from(VALID_1PX_PNG_BASE64, 'base64'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%MockGstPdf\n%%EOF\n'),
      checksum: 'mock_gst_checksum',
      pageCount: 1,
      snapshot: {
        publicId: 'businesses/test/gst_invoices/test/rev_1_preview',
        secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/rev_1_preview.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst_invoices/test/rev_1.pdf',
        secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/rev_1.pdf',
      },
    });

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
      contact: { phone: '9876501234', email: 'kutch@example.com' },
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
    expect(next1.body.data.nextNumber).toBe('JRE-GST-0003');
    expect(next2.body.data.nextNumber).toBe('JRE-GST-0003');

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
      .get('/api/gst-invoices?search=998719&supplyType=INTRA_STATE&financialYear=2026-27&from=2026-09-01&to=2026-09-01')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.invoices).toHaveLength(1);
    expect(listRes.body.data.invoices[0].invoiceNumber).toBe('JRE-GST-0003');

    const phoneSearchRes = await request(app)
      .get('/api/gst-invoices?search=9876501234')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(phoneSearchRes.status).toBe(200);
    expect(phoneSearchRes.body.data.invoices).toHaveLength(1);

    const previewRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/preview`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(previewRes.status).toBe(200);
    const preview = previewRes.body.data.preview;
    expect(preview.invoice.invoiceNumber).toBe('JRE-GST-0003');
    expect(preview.totals.cgstTotalMinor).toBe(40500);
    expect(preview.totals.sgstTotalMinor).toBe(40500);
    expect(preview.totals.grandTotalMinor).toBe(531000);
    expect(preview.bankDetails.ifsc).toBe('SBIN0001234');
    expect(preview.assets.signature.secureUrl).toBe('https://res.cloudinary.com/test/image/upload/sig_1.png');
    expect(preview.renderContract.pdfAvailable).toBe(true);

    // Downloading with an unreachable mock signature URL must fail explicitly rather than falling back to unsigned PDF
    const downloadFailRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(downloadFailRes.status).toBe(502);
    expect(downloadFailRes.body.error.code).toBe('ASSET_FETCH_FAILED');

    // Once valid embedded signature data URI is snapshotted, download succeeds with sanitized filename
    await Invoice.updateOne(
      { _id: gstId },
      { $set: { 'assetSnapshot.signature.secureUrl': `data:image/png;base64,${VALID_1PX_PNG_BASE64}` } }
    );
    const downloadOkRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(downloadOkRes.status).toBe(200);
    expect(downloadOkRes.headers['content-type']).toContain('application/pdf');
    expect(downloadOkRes.headers['content-disposition']).toContain('JRE-GST-0003.pdf');
  });

  it('supports Customer address.stateCode, invoice-only customerSnapshot overrides without mutating Customer master, and IST YYYY-MM-DD date filters', async () => {
    const custCreateRes = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        name: 'Phase 5 Buyer Pvt Ltd',
        contact: { phone: '9825011122', email: 'buyer@phase5.test' },
        address: {
          line1: '100 Marine Lines',
          city: 'Mumbai',
          state: 'Maharashtra',
          stateCode: '27',
          postalCode: '400020',
          country: 'India',
        },
        taxProfile: {
          gstin: '27Phase5000A1Z9'.toUpperCase(),
        },
      });

    // Ensure valid GSTIN format for customer creation if validated strictly, use compliant 15-char GSTIN
    expect([200, 201]).toContain(custCreateRes.status);
    const createdCust = custCreateRes.body.data.customer;
    expect(createdCust.address.stateCode).toBe('27');

    // Reject inconsistent customerSnapshot GSTIN vs stateCode
    const badOverrideRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-04-01',
        customerId: createdCust._id,
        customerSnapshot: {
          taxProfile: { gstin: '27ABCDE1234F1Z5' },
          address: { state: 'Gujarat', stateCode: '24' },
        },
        items: [
          {
            description: 'State code validation test',
            quantity: 1,
            enteredUnitPriceMinor: 10000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(badOverrideRes.status).toBe(400);

    // Valid invoice-only customerSnapshot override at IST boundary (2026-03-31T18:30:00.000Z == 2026-04-01 00:00:00 IST)
    const draftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-03-31T18:30:00.000Z',
        customerId: createdCust._id,
        customerSnapshot: {
          name: 'Phase 5 Site Office Override',
          contact: { phone: '9999900000' },
        },
        items: [
          {
            description: 'Valve Assembly',
            hsnSac: '004411',
            quantity: 1,
            enteredUnitPriceMinor: 100000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });

    expect(draftRes.status).toBe(201);
    const draftInv = draftRes.body.data.invoice;
    expect(draftInv.financialYear).toBe('2026-27');
    expect(draftInv.customerSnapshot.name).toBe('Phase 5 Site Office Override');
    expect(draftInv.customerSnapshot.contact.phone).toBe('9999900000');

    // Customer master record must remain untouched
    const reloadedCust = await Customer.findById(createdCust._id).lean();
    expect(reloadedCust?.name).toBe('Phase 5 Buyer Pvt Ltd');
    expect(reloadedCust?.contact?.phone).toBe('9825011122');

    // Finalizing draft preserves custom invoice customerSnapshot override
    const finalizeRes = await request(app)
      .post(`/api/gst-invoices/${draftInv._id}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ selectedBankAccountId: bankAcc._id.toString() });
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.data.invoice.customerSnapshot.name).toBe('Phase 5 Site Office Override');
    expect(finalizeRes.body.data.invoice.items[0].hsnSac).toBe('004411');

    // IST YYYY-MM-DD filter: 2026-04-01 includes 2026-03-31T18:30:00.000Z, 2026-03-31 excludes it
    const istApr1Res = await request(app)
      .get('/api/gst-invoices?from=2026-04-01&to=2026-04-01')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(istApr1Res.status).toBe(200);
    expect(istApr1Res.body.data.invoices.some((i: any) => i._id === draftInv._id)).toBe(true);

    const istMar31Res = await request(app)
      .get('/api/gst-invoices?from=2026-03-31&to=2026-03-31')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(istMar31Res.status).toBe(200);
    expect(istMar31Res.body.data.invoices.some((i: any) => i._id === draftInv._id)).toBe(false);
  });

  it('supports manual JRE 2627-0003 GST series configuration and Section 9 pre-tax numerical verification test cases 1, 2 & 3', async () => {
    // Configure GST series manually to JRE 2627-0003 (4 digits)
    const seriesRes = await request(app)
      .patch('/api/business/gst-series')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ gstPrefix: 'JRE 2627', nextNumber: 3, padLength: 4 });

    expect(seriesRes.status).toBe(200);
    expect(seriesRes.body.data.series.prefix).toBe('JRE 2627');
    expect(seriesRes.body.data.series.nextInvoiceNumber).toBe('JRE 2627-0003');

    // Test Case 1: Reference 5-item invoice -> ₹10,000 taxable, ₹900 CGST, ₹900 SGST, ₹11,800 Grand Total
    const tc1Calc = await request(app)
      .post('/api/gst-invoices/calculate')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        customerId: customerIntra._id.toString(),
        items: [
          { description: 'Voltas inverter AC PCB repair charges', quantity: 1, enteredUnitPriceMinor: 290000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Outdoor DC fan motor', quantity: 1, enteredUnitPriceMinor: 390000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Plant visit charge', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'PCB replacement charge', quantity: 1, enteredUnitPriceMinor: 60000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'AC service', quantity: 1, enteredUnitPriceMinor: 160000, gstRateBps: 1800, priceIncludesGst: false },
        ],
      });
    expect(tc1Calc.status).toBe(200);
    expect(tc1Calc.body.data.totals.taxableAmountMinor).toBe(1000000);
    expect(tc1Calc.body.data.totals.taxTotalMinor).toBe(180000);
    expect(tc1Calc.body.data.totals.roundingMinor).toBe(0);
    expect(tc1Calc.body.data.totals.grandTotalMinor).toBe(1180000);
    expect(tc1Calc.body.data.amountInWords).toBe('Eleven Thousand Eight Hundred Rupees Only');
    expect(tc1Calc.body.data.gstMetadata.totalTaxInWords).toBe('One Thousand Eight Hundred Rupees Only');

    // Test Case 2: Mixed pricing modes -> ₹1,180 incl qty 2, ₹2,000 excl qty 1, ₹500 excl qty 1 -> ₹4,500 taxable / ₹5,310 total
    const tc2Draft = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-12-05',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [
          { description: 'Item 1 Incl', quantity: 2, enteredUnitPriceMinor: 118000, gstRateBps: 1800, priceIncludesGst: true },
          { description: 'Item 2 Excl', quantity: 1, enteredUnitPriceMinor: 200000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Item 3 Excl', quantity: 1, enteredUnitPriceMinor: 50000, gstRateBps: 1800, priceIncludesGst: false },
        ],
      });
    expect(tc2Draft.status).toBe(201);
    const tc2Fin = await request(app)
      .post(`/api/gst-invoices/${tc2Draft.body.data.invoice._id}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(tc2Fin.status).toBe(200);
    const inv2 = tc2Fin.body.data.invoice;
    expect(inv2.invoiceNumber).toBe('JRE 2627-0003');
    expect(inv2.items[0].enteredUnitPriceMinor).toBe(118000);
    expect(inv2.items[0].unitPriceMinor).toBe(100000);
    expect(inv2.items[0].taxableAmountMinor).toBe(200000);
    expect(inv2.items[1].taxableAmountMinor).toBe(200000);
    expect(inv2.items[2].taxableAmountMinor).toBe(50000);
    expect(inv2.totals.taxableAmountMinor).toBe(450000);
    expect(inv2.totals.taxTotalMinor).toBe(81000);
    expect(inv2.totals.grandTotalMinor).toBe(531000);

    // Test Case 3: Inclusive precision ₹999 x 100 @ 18% -> Rate 84661, Taxable Amount 8466102, Tax 1523898, GrandTotal 9990000
    const tc3Calc = await request(app)
      .post('/api/gst-invoices/calculate')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        customerId: customerIntra._id.toString(),
        items: [
          { description: 'Precision Filter Pack', quantity: 100, enteredUnitPriceMinor: 99900, gstRateBps: 1800, priceIncludesGst: true },
        ],
      });
    expect(tc3Calc.status).toBe(200);
    expect(tc3Calc.body.data.items[0].unitPriceMinor).toBe(84661);
    expect(tc3Calc.body.data.items[0].taxableAmountMinor).toBe(8466102);
    expect(tc3Calc.body.data.items[0].taxAmountMinor).toBe(1523898);
    expect(tc3Calc.body.data.totals.taxableAmountMinor).toBe(8466102);
    expect(tc3Calc.body.data.totals.taxTotalMinor).toBe(1523898);
    expect(tc3Calc.body.data.totals.grandTotalMinor).toBe(9990000);
  });
});
