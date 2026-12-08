import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

// Mock DocumentGenerationService to bypass Puppeteer while verifying it is NEVER invoked for GST invoices
jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({
      snapshot: {
        publicId: 'businesses/test/invoices/test/original',
        secureUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/original.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        secureUrl: 'https://res.cloudinary.com/test-cloud/raw/upload/v1/invoice.pdf',
      },
    }),
    generateBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-png'),
      pdfBuffer: Buffer.from('mock-pdf'),
    }),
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
        secureUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/rev_1_preview.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst_invoices/test/rev_1.pdf',
        secureUrl: 'https://res.cloudinary.com/test-cloud/raw/upload/v1/rev_1.pdf',
      },
    }),
  },
}));

import app from '../app';
import { env } from '../config/env';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Product } from '../database/models/Product';
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { GstNumberingService } from '../services/GstNumberingService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_isolation_test';

describe('Phase 1 — Normal vs GST Invoice Isolation & Backward Compatibility', () => {
  let userA: any;
  let userB: any;
  let tokenA: string;
  let businessA: any;
  let businessB: any;
  let customerA: any;
  let productA: any;
  let gstInvoiceA: any;
  let normalInvoiceA: any;
  let legacyInvoiceId: mongoose.Types.ObjectId;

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
    jest.clearAllMocks();
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      BusinessMember.deleteMany({}),
      Customer.deleteMany({}),
      Product.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
    ]);

    userA = await User.create({
      name: 'Owner A',
      email: 'ownera@example.com',
      passwordHash: 'hash',
      status: 'ACTIVE',
    });
    userB = await User.create({
      name: 'Owner B',
      email: 'ownerb@example.com',
      passwordHash: 'hash',
      status: 'ACTIVE',
    });

    businessA = await Business.create({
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
    businessB = await Business.create({
      name: 'Business B',
      address: { line1: 'Surat', state: 'Gujarat', stateCode: '24' },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'BIZB',
        gstPrefix: 'BIZB-GST',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
    });

    await BusinessMember.create({ businessId: businessA._id, userId: userA._id, role: 'OWNER', status: 'ACTIVE' });
    await BusinessMember.create({ businessId: businessB._id, userId: userB._id, role: 'OWNER', status: 'ACTIVE' });

    tokenA = jwt.sign({ userId: userA._id.toString(), email: userA.email }, env.JWT_SECRET, { expiresIn: '1h' });

    customerA = await Customer.create({
      businessId: businessA._id,
      name: 'Customer Alpha',
      address: { line1: 'Road 1', state: 'Gujarat', stateCode: '24' },
      active: true,
    });
    productA = await Product.create({
      businessId: businessA._id,
      type: 'SERVICE',
      name: 'AC Service',
      uom: 'JOB',
      defaultPriceMinor: 100000,
      active: true,
    });

    // 1. Legacy normal invoice inserted raw without invoiceType
    legacyInvoiceId = new mongoose.Types.ObjectId();
    await Invoice.collection.insertOne({
      _id: legacyInvoiceId,
      businessId: businessA._id,
      invoiceNumber: 'JRE-000001',
      invoiceDate: new Date('2026-08-01'),
      status: 'FINALIZED',
      currency: 'INR',
      customerId: customerA._id,
      customerSnapshot: { name: 'Customer Alpha' },
      items: [],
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
      createdBy: userA._id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 2. Typed normal draft invoice
    normalInvoiceA = await Invoice.create({
      businessId: businessA._id,
      invoiceType: 'NORMAL',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-01'),
      status: 'DRAFT',
      customerId: customerA._id,
      items: [
        {
          productId: productA._id,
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
      createdBy: userA._id,
    });

    // 3. High-numbered GST invoice (JRE-GST-999999) to test sequence isolation
    const shareToken = 'gst-public-token-test-123456';
    const tokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
    gstInvoiceA = await Invoice.create({
      businessId: businessA._id,
      invoiceType: 'GST',
      invoiceNumber: 'JRE-GST-999999',
      invoiceDate: new Date('2026-12-05'),
      status: 'DRAFT',
      customerId: customerA._id,
      items: [
        {
          productId: productA._id,
          type: 'SERVICE',
          description: 'AC GST Service',
          uom: 'JOB',
          quantity: 1,
          unitPriceMinor: 100000,
          enteredUnitPriceMinor: 100000,
          gstRateBps: 1800,
          priceIncludesGst: false,
          taxableAmountMinor: 100000,
          taxes: [],
          taxAmountMinor: 18000,
          lineTotalMinor: 118000,
        },
      ],
      totals: {
        subtotalMinor: 100000,
        discountMinor: 0,
        taxableAmountMinor: 100000,
        taxes: [],
        taxTotalMinor: 18000,
        roundingMinor: 0,
        grandTotalMinor: 118000,
        currency: 'INR',
      },
      paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 118000, status: 'UNPAID' },
      publicAccess: {
        enabled: true,
        tokenHash,
        createdAt: new Date(),
        expiresAt: null,
      },
      createdBy: userA._id,
    });
  });

  it('normal invoice listing excludes GST invoices and includes legacy invoices without invoiceType', async () => {
    const res = await request(app)
      .get('/api/invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());

    expect(res.status).toBe(200);
    const ids = res.body.data.invoices.map((i: any) => i.id.toString());
    expect(ids).toContain(legacyInvoiceId.toString());
    expect(ids).toContain(normalInvoiceA._id.toString());
    expect(ids).not.toContain(gstInvoiceA._id.toString());
  });

  it('normal numbering ignores high-numbered GST invoices and GST allocation ignores normal suffixes', async () => {
    // Normal next number should be JRE-000002 (NOT JRE-1000000 from JRE-GST-999999!)
    const nextRes = await request(app)
      .get('/api/invoices/number/next')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());

    expect(nextRes.status).toBe(200);
    expect(nextRes.body.data.invoiceNumber).toBe('JRE-000002');

    // Finalizing normal draft allocates JRE-000002
    const finRes = await request(app)
      .post(`/api/invoices/${normalInvoiceA._id}/finalize`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());
    expect(finRes.status).toBe(200);
    expect(finRes.body.data.invoice.invoiceNumber).toBe('JRE-000002');

    // Business B's GST allocation is completely unaffected by Business A's normal/GST numbers
    await GstNumberingService.initializeSequence({
      businessId: businessB._id,
      prefix: 'BIZB-GST',
      initialNextNumber: 3,
    });
    const allocB = await GstNumberingService.allocateNextNumber({ businessId: businessB._id });
    expect(allocB.invoiceNumber).toBe('BIZB-GST-0003');
  });

  it('checks exact invoice number availability across both normal and GST invoices within the business', async () => {
    const res = await request(app)
      .get('/api/invoices/number/check?invoiceNumber=JRE-GST-999999')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());

    expect(res.status).toBe(200);
    expect(res.body.data.available).toBe(false);
  });

  it('prevents normal invoice creation/update payloads from setting or changing invoiceType to GST', async () => {
    const createRes = await request(app)
      .post('/api/invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceType: 'GST',
        customerId: customerA._id.toString(),
        invoiceDate: '2026-12-05',
        items: [
          {
            productId: productA._id.toString(),
            type: 'SERVICE',
            description: 'Attempted GST via normal',
            uom: 'JOB',
            quantity: 1,
            unitPriceMinor: 100000,
          },
        ],
        taxMode: 'NONE',
        defaultTaxRateBps: 0,
      });

    expect(createRes.status).toBe(400);
    expect(createRes.body.error.code).toBe('INVALID_INVOICE_TYPE');

    const updateRes = await request(app)
      .patch(`/api/invoices/${normalInvoiceA._id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({ invoiceType: 'GST' });

    expect(updateRes.status).toBe(400);
    expect(updateRes.body.error.code).toBe('IMMUTABLE_INVOICE_TYPE');
  });

  it('rejects GST invoice IDs on all normal mutation and rendering endpoints without calling normal PDF renderer', async () => {
    const authHeaders = {
      Authorization: `Bearer ${tokenA}`,
      'x-business-id': businessA._id.toString(),
    };

    const [patchRes, delRes, finRes, cancelRes, previewRes, downloadRes, retryRes, calcRes] = await Promise.all([
      request(app).patch(`/api/invoices/${gstInvoiceA._id}`).set(authHeaders).send({ notes: 'hack' }),
      request(app).delete(`/api/invoices/${gstInvoiceA._id}`).set(authHeaders),
      request(app).post(`/api/invoices/${gstInvoiceA._id}/finalize`).set(authHeaders),
      request(app).post(`/api/invoices/${gstInvoiceA._id}/cancel`).set(authHeaders).send({ reason: 'test' }),
      request(app).get(`/api/invoices/${gstInvoiceA._id}/preview`).set(authHeaders),
      request(app).get(`/api/invoices/${gstInvoiceA._id}/download?format=pdf`).set(authHeaders),
      request(app).post(`/api/invoices/${gstInvoiceA._id}/documents/pdf/retry`).set(authHeaders),
      request(app)
        .post('/api/invoices/calculate')
        .set(authHeaders)
        .send({ invoiceType: 'GST', items: [], taxMode: 'NONE', defaultTaxRateBps: 0 }),
    ]);

    for (const r of [patchRes, delRes, finRes, cancelRes, previewRes, downloadRes, retryRes, calcRes]) {
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('INVALID_INVOICE_TYPE');
    }

    // Public GST endpoints reject DRAFT invoices cleanly and route finalized GST through GST renderer without ever calling normal renderer
    const pubInfo = await request(app).get('/api/public/invoices/gst-public-token-test-123456');
    expect(pubInfo.status).toBe(400);
    expect(pubInfo.body.error.code).toBe('INVOICE_NOT_EDITABLE');

    await Invoice.updateOne({ _id: gstInvoiceA._id }, { $set: { status: 'FINALIZED' } });
    const pubInfoFinal = await request(app).get('/api/public/invoices/gst-public-token-test-123456');
    expect(pubInfoFinal.status).toBe(200);
    expect(pubInfoFinal.body.data.invoice.invoiceType).toBe('GST');

    // Without a mandatory signature asset snapshot, GST public PDF must fail cleanly rather than falling back to normal renderer
    const pubPdfMissingSig = await request(app).get('/api/public/invoices/gst-public-token-test-123456/pdf');
    expect(pubPdfMissingSig.status).toBe(400);
    expect(pubPdfMissingSig.body.error.code).toBe('SIGNATURE_REQUIRED');

    expect(DocumentGenerationService.generateBuffers).not.toHaveBeenCalled();
    expect(DocumentGenerationService.generateDocuments).not.toHaveBeenCalled();
  });
});
