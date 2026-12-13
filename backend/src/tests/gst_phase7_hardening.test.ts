import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { v2 as cloudinary } from 'cloudinary';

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
import { Asset } from '../database/models/Asset';
import { AuditLog } from '../database/models/AuditLog';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { IdempotencyKey } from '../database/models/IdempotencyKey';
import { InventoryTransaction } from '../database/models/InventoryTransaction';
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { Product } from '../database/models/Product';
import { UploadSession } from '../database/models/UploadSession';
import { User } from '../database/models/User';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { GstFinancialReconciliationService } from '../services/GstFinancialReconciliationService';
import { GstNumberingService } from '../services/GstNumberingService';
import { GstInvoiceService } from '../modules/gst-invoice/gst-invoice.service';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_phase7_test';

describe('Phase 7 — GST Payment Hardening, Fault Injection, Reconciliation & E2E Consistency', () => {
  let ownerToken: string;
  let staffToken: string;
  let otherBizToken: string;
  let ownerUser: any;
  let business: any;
  let otherBusiness: any;
  let customer: any;
  let productTracked: any;
  let bankAcc: any;
  let upiAcc: any;
  let cashAcc: any;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Promise.all([
      Invoice.syncIndexes(),
      InvoiceRevision.syncIndexes(),
      InvoiceSequence.syncIndexes(),
      Payment.syncIndexes(),
      IdempotencyKey.syncIndexes(),
      UploadSession.syncIndexes(),
      AuditLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } catch (_) {}
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    (DocumentGenerationService.generateGstBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from('mock-gst-png'),
      pdfBuffer: Buffer.from('%PDF-1.4 mock gst draft'),
      checksum: 'mock-draft-checksum',
      pageCount: 1,
    });
    (DocumentGenerationService.generateGstDocuments as jest.Mock).mockResolvedValue({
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
    });
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      BusinessMember.deleteMany({}),
      Customer.deleteMany({}),
      Product.deleteMany({}),
      InventoryTransaction.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      Payment.deleteMany({}),
      PaymentAccount.deleteMany({}),
      Asset.deleteMany({}),
      IdempotencyKey.deleteMany({}),
      UploadSession.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);

    ownerUser = await User.create({ email: 'owner7@jayramji.test', passwordHash: 'h', name: 'Owner 7', status: 'ACTIVE' });
    const staffUser = await User.create({ email: 'staff7@jayramji.test', passwordHash: 'h', name: 'Staff 7', status: 'ACTIVE' });
    const otherUser = await User.create({ email: 'other7@jayramji.test', passwordHash: 'h', name: 'Other 7', status: 'ACTIVE' });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      address: { line1: 'Shop 4, Mundra', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24GMKPM3060C1ZB' },
      bankDetails: {
        bankName: 'HDFC',
        accountHolderName: 'JAY RAMJI ENTERPRISE',
        accountNumber: '50200125203210',
        ifsc: 'HDFC0000579',
        branch: 'MUNDRA',
      },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-2627',
        gstNumberPadding: 4,
        defaultCurrency: 'INR',
        defaultPaymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
      status: 'ACTIVE',
    });

    otherBusiness = await Business.create({
      name: 'Other Tenant Ltd',
      address: { line1: 'Bhuj', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24ABCDE1234F1Z5' },
      status: 'ACTIVE',
    });

    await BusinessMember.create([
      { businessId: business._id, userId: ownerUser._id, role: 'OWNER', status: 'ACTIVE' },
      { businessId: business._id, userId: staffUser._id, role: 'STAFF', status: 'ACTIVE' },
      { businessId: otherBusiness._id, userId: otherUser._id, role: 'OWNER', status: 'ACTIVE' },
    ]);

    ownerToken = jwt.sign({ userId: ownerUser._id, email: ownerUser.email }, env.JWT_SECRET);
    staffToken = jwt.sign({ userId: staffUser._id, email: staffUser.email }, env.JWT_SECRET);
    otherBizToken = jwt.sign({ userId: otherUser._id, email: otherUser.email }, env.JWT_SECRET);

    await GstNumberingService.initializeSequence({
      businessId: business._id,
      prefix: 'JRE-2627',
      initialNextNumber: 3,
      padLength: 4,
    });

    customer = await Customer.create({
      businessId: business._id,
      name: 'Adani Power Mundra',
      address: { line1: 'Mundra SEZ', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAFCL9594C1ZB' },
      active: true,
    });

    productTracked = await Product.create({
      businessId: business._id,
      name: 'Inverter PCB Kit',
      type: 'PRODUCT',
      uom: 'Nos',
      defaultPriceMinor: 200000,
      currency: 'INR',
      stockQuantity: 25,
      active: true,
    });

    bankAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'SBI Receiving',
      displayName: 'SBI (1122)',
      type: 'BANK',
      bankName: 'SBI',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '11223344',
      ifsc: 'SBIN0001234',
      active: true,
    });

    upiAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'GPay Counter',
      displayName: 'GPay (jre@okaxis)',
      type: 'UPI',
      upiId: 'jre@okaxis',
      active: true,
    });

    cashAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'Shop Cash Box',
      displayName: 'Cash Drawer',
      type: 'CASH',
      active: true,
    });

    await Asset.create({
      businessId: business._id,
      type: 'STAMP',
      cloudinaryPublicId: 'stamp_p7',
      secureUrl: 'https://res.cloudinary.com/test/stamp_p7.png',
      active: true,
    });

    // Stub global.fetch for synthetic Cloudinary test asset URL so render service runs offline without network calls
    const realFetch = globalThis.fetch;
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const urlStr = typeof input === 'string' ? input : input?.toString?.() || '';
      if (urlStr.includes('res.cloudinary.com/test/')) {
        return new Response(tinyPng, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }) as any;
      }
      return realFetch(input, init);
    });
  });

  async function createSection29Draft() {
    const res = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-12-08',
        customerId: customer._id.toString(),
        paymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
        termsAndConditions: [
          'GOODS ONCE SOLD WILL NOT BE TAKEN BACK.',
          'INTEREST @ 18% P.A. WILL BE CHARGED IF THE BILL IS NOT PAID WITHIN THE DUE DATE.',
        ],
        items: [
          {
            description: 'Item 1 Inclusive',
            hsnSac: '841590',
            quantity: 2,
            enteredUnitPriceMinor: 118000, // ₹1,180 incl GST
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
          {
            productId: productTracked._id.toString(),
            type: 'PRODUCT',
            description: 'Item 2 Exclusive',
            hsnSac: '841590',
            quantity: 1,
            enteredUnitPriceMinor: 200000, // ₹2,000 excl GST
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            description: 'Item 3 Exclusive',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: 50000, // ₹500 excl GST
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(res.status).toBe(201);
    return res.body.data.invoice;
  }

  it('executes complete Section 29 E2E ₹5,310 -> ₹5,900 workflow with proof-later, role enforcement, revisions, reconciliation & zero inventory mutation', async () => {
    const draft = await createSection29Draft();
    expect(draft.totals.taxableAmountMinor).toBe(450000);
    expect(draft.totals.taxTotalMinor).toBe(81000);
    expect(draft.totals.grandTotalMinor).toBe(531000);

    // Next number preview = 4-digit JRE-2627-0003
    const nextRes = await request(app)
      .get('/api/gst-invoices/number/next')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(nextRes.status).toBe(200);
    expect(nextRes.body.data.nextNumber).toBe('JRE-2627-0003');

    // Finalize as UNPAID -> automatic Business.bankDetails (HDFC), stamp accepted, 0 payments
    const finRes = await request(app)
      .post(`/api/gst-invoices/${draft._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'UNPAID' });
    expect(finRes.status).toBe(200);
    const finalized = finRes.body.data.invoice;
    expect(finalized.invoiceNumber).toBe('JRE-2627-0003');
    expect(finalized.bankAccountSnapshot.accountNumber).toBe('50200125203210');
    expect(finalized.paymentSummary).toEqual({
      paidAmountMinor: 0,
      dueAmountMinor: 531000,
      status: 'UNPAID',
    });

    // Record ₹2,000 payment without immediate proof
    const pay1Res = await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        amountMinor: 200000,
        method: 'UPI',
        paymentAccountId: upiAcc._id.toString(),
        referenceNumber: 'UPI-2000-01',
      });
    expect(pay1Res.status).toBe(201);
    expect(pay1Res.body.data.paymentSummary).toEqual({
      paidAmountMinor: 200000,
      dueAmountMinor: 331000,
      status: 'PARTIALLY_PAID',
    });
    const pay1Id = pay1Res.body.data.payment._id;

    // Attach payment proof later via PATCH /:id/payments/:paymentId/proof
    const validProofPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const proofUploadRes = await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments/proof`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .attach('file', validProofPng, { filename: 'upi_screenshot.png', contentType: 'image/png' });
    expect(proofUploadRes.status).toBe(200);
    const uploadedProof = proofUploadRes.body.data.proof;

    const attachRes = await request(app)
      .patch(`/api/gst-invoices/${draft._id}/payments/${pay1Id}/proof`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        proof: uploadedProof,
      });
    expect(attachRes.status).toBe(200);
    expect(attachRes.body.data.payment.amountMinor).toBe(200000);
    expect(attachRes.body.data.payment.proof.secureUrl).toBe(uploadedProof.secureUrl);

    const proofAudit = await AuditLog.findOne({
      businessId: business._id,
      action: 'PAYMENT_PROOF_UPDATED',
      entityId: pay1Id,
    });
    expect(proofAudit).not.toBeNull();
    expect(await Payment.countDocuments({ businessId: business._id, invoiceId: draft._id })).toBe(1);

    // Edit finalized invoice: Item 3 from ₹500 -> ₹1,000 => Grand Total ₹5,900, Due ₹3,900
    const editRes = await request(app)
      .patch(`/api/gst-invoices/${draft._id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        expectedRevisionNumber: 1,
        items: [
          {
            description: 'Item 1 Inclusive',
            hsnSac: '841590',
            quantity: 2,
            enteredUnitPriceMinor: 118000,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
          {
            productId: productTracked._id.toString(),
            type: 'PRODUCT',
            description: 'Item 2 Exclusive',
            hsnSac: '841590',
            quantity: 1,
            enteredUnitPriceMinor: 200000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            description: 'Item 3 Exclusive',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: 100000, // ₹1,000 excl GST
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.revisionNumber).toBe(2);
    expect(editRes.body.data.invoice.invoiceNumber).toBe('JRE-2627-0003');
    expect(editRes.body.data.invoice.totals.grandTotalMinor).toBe(590000);
    expect(editRes.body.data.invoice.paymentSummary).toEqual({
      paidAmountMinor: 200000,
      dueAmountMinor: 390000,
      status: 'PARTIALLY_PAID',
    });

    // Verify Revision 1 remains immutable with ₹5,310 total
    const rev1 = await InvoiceRevision.findOne({ businessId: business._id, invoiceId: draft._id, revisionNumber: 1 });
    expect(rev1!.totals.grandTotalMinor).toBe(531000);

    // Verify PDF download targets Revision 2 cleanly
    const pdfRes = await request(app)
      .get(`/api/gst-invoices/${draft._id}/download?format=pdf`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['x-gst-revision-number']).toBe('2');

    // Record remaining ₹3,900 -> PAID
    const pay2Res = await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        amountMinor: 390000,
        method: 'BANK_TRANSFER',
        paymentAccountId: bankAcc._id.toString(),
        referenceNumber: 'NEFT-3900',
      });
    expect(pay2Res.status).toBe(201);
    expect(pay2Res.body.data.paymentSummary).toEqual({
      paidAmountMinor: 590000,
      dueAmountMinor: 0,
      status: 'PAID',
    });

    // STAFF is forbidden from reversing payments
    const staffReverse = await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments/${pay1Id}/reverse`)
      .set('Authorization', `Bearer ${staffToken}`)
      .set('x-business-id', business._id.toString())
      .send({ reason: 'Unauthorized attempt' });
    expect(staffReverse.status).toBe(403);

    // OWNER reverses first ₹2,000 payment -> Paid ₹3,900, Due ₹2,000, PARTIALLY_PAID
    const ownerReverse = await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments/${pay1Id}/reverse`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ reason: 'Wrong UPI reference' });
    expect(ownerReverse.status).toBe(200);
    expect(ownerReverse.body.data.paymentSummary).toEqual({
      paidAmountMinor: 390000,
      dueAmountMinor: 200000,
      status: 'PARTIALLY_PAID',
    });

    // Reversed payment retains proof intact
    const pay1Db = await Payment.findById(pay1Id);
    expect(pay1Db!.status).toBe('REVERSED');
    expect(pay1Db!.proof?.secureUrl).toBe(uploadedProof.secureUrl);

    // Read-only Financial Reconciliation verifies zero discrepancies
    const reconRes = await request(app)
      .get(`/api/gst-invoices/${draft._id}/reconciliation`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(reconRes.status).toBe(200);
    expect(reconRes.body.data.isReconciled).toBe(true);
    expect(reconRes.body.data.metrics.confirmedPaidMinor).toBe(390000);
    expect(reconRes.body.data.metrics.reversedPaymentCount).toBe(1);
    expect(reconRes.body.data.metrics.expectedDueMinor).toBe(200000);

    // Zero stock deductions across all operations
    const invTxCount = await InventoryTransaction.countDocuments({ businessId: business._id });
    expect(invTxCount).toBe(0);
    const refreshedProduct = await Product.findById(productTracked._id);
    expect(refreshedProduct!.stockQuantity).toBe(25);
  });

  it('prevents concurrent full-payment overpayment race and serializes partial concurrent payments', async () => {
    const draft = await createSection29Draft(); // 531000 paise
    await request(app)
      .post(`/api/gst-invoices/${draft._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'UNPAID' });

    // Race 1: Two simultaneous ₹5,310 full-payment POSTs WITHOUT idempotency keys
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/gst-invoices/${draft._id}/payments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ amountMinor: 531000, method: 'CASH', paymentAccountId: cashAcc._id.toString() }),
      request(app)
        .post(`/api/gst-invoices/${draft._id}/payments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ amountMinor: 531000, method: 'CASH', paymentAccountId: cashAcc._id.toString() }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 400]);
    const confirmedAfterFull = await Payment.find({ businessId: business._id, invoiceId: draft._id, status: 'CONFIRMED' });
    expect(confirmedAfterFull).toHaveLength(1);
    expect(confirmedAfterFull[0].amountMinor).toBe(531000);

    // Race 2: Reverse, then fire two valid concurrent partial payments (₹2,000 + ₹3,310) -> both succeed cleanly
    await request(app)
      .post(`/api/gst-invoices/${draft._id}/payments/${confirmedAfterFull[0]._id}/reverse`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ reason: 'Reset for partial race test' });

    const [pA, pB] = await Promise.all([
      request(app)
        .post(`/api/gst-invoices/${draft._id}/payments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ amountMinor: 200000, method: 'UPI', paymentAccountId: upiAcc._id.toString() }),
      request(app)
        .post(`/api/gst-invoices/${draft._id}/payments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ amountMinor: 331000, method: 'BANK_TRANSFER', paymentAccountId: bankAcc._id.toString() }),
    ]);
    expect(pA.status).toBe(201);
    expect(pB.status).toBe(201);

    const recon = await GstFinancialReconciliationService.reconcileGstInvoice(business._id.toString(), draft._id);
    expect(recon.isReconciled).toBe(true);
    expect(recon.metrics.confirmedPaidMinor).toBe(531000);
    expect(recon.metrics.expectedDueMinor).toBe(0);
    expect(recon.metrics.expectedPaymentStatus).toBe('PAID');
  });

  it('serializes simultaneous GST series configuration updates and concurrent finalizations with zero duplicate numbers', async () => {
    const drafts = await Promise.all([
      createSection29Draft(),
      createSection29Draft(),
      createSection29Draft(),
    ]);

    const [f1, cfgRes, f2, f3] = await Promise.all([
      request(app)
        .post(`/api/gst-invoices/${drafts[0]._id}/finalize`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({}),
      request(app)
        .patch('/api/business/gst-series')
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ gstPrefix: 'JRE-2728', nextNumber: 1, padLength: 4 }),
      request(app)
        .post(`/api/gst-invoices/${drafts[1]._id}/finalize`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({}),
      request(app)
        .post(`/api/gst-invoices/${drafts[2]._id}/finalize`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({}),
    ]);

    expect(cfgRes.status).toBe(200);
    expect([f1.status, f2.status, f3.status]).toEqual([200, 200, 200]);

    const allocatedNumbers = [
      f1.body.data.invoice.invoiceNumber,
      f2.body.data.invoice.invoiceNumber,
      f3.body.data.invoice.invoiceNumber,
    ];
    expect(new Set(allocatedNumbers).size).toBe(3);
    for (const num of allocatedNumbers) {
      expect(num).toMatch(/^(JRE-2627|JRE-2728)-\d{4}$/);
    }
  });

  it('executes controlled fault-injection tests across finalization, expired locks, PDF, proof upload, and concurrent edits', async () => {
    // 1. Failure BEFORE sequence allocation
    const d1 = await createSection29Draft();
    const spyAlloc1 = jest
      .spyOn(GstNumberingService, 'allocateNextNumber')
      .mockRejectedValueOnce(new Error('Simulated failure before sequence allocation'));
    const fail1 = await request(app)
      .post(`/api/gst-invoices/${d1._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(fail1.status).toBe(500);
    spyAlloc1.mockRestore();

    let seq = await InvoiceSequence.findOne({ businessId: business._id, key: 'GST_INVOICE' });
    expect(seq!.nextNumber).toBe(3);
    const ok1 = await request(app)
      .post(`/api/gst-invoices/${d1._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(ok1.status).toBe(200);
    expect(ok1.body.data.invoice.invoiceNumber).toBe('JRE-2627-0003');

    // 2. Failure AFTER sequence allocation BEFORE checkpoint persistence
    const d2 = await createSection29Draft();
    const spyCheckpoint = jest
      .spyOn(GstInvoiceService, 'persistFinalizationAllocationCheckpoint')
      .mockRejectedValueOnce(new Error('Simulated crash after allocateNextNumber before checkpoint'));
    const fail2 = await request(app)
      .post(`/api/gst-invoices/${d2._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(fail2.status).toBe(500);
    spyCheckpoint.mockRestore();

    // Documented gap: counter incremented to 5, retry succeeds cleanly with JRE-2627-0005 without duplicates
    const ok2 = await request(app)
      .post(`/api/gst-invoices/${d2._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(ok2.status).toBe(200);
    expect(ok2.body.data.invoice.invoiceNumber).toBe('JRE-2627-0005');

    // 3. Failure AFTER checkpoint persistence (during Payment.create) -> retry reuses checkpointed JRE-2627-0006
    const d3 = await createSection29Draft();
    const spyPay = jest
      .spyOn(Payment, 'create')
      .mockRejectedValueOnce(new Error('Simulated crash during initial payment creation'));
    const fail3 = await request(app)
      .post(`/api/gst-invoices/${d3._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'PAID', payment: { method: 'CASH', paymentAccountId: cashAcc._id.toString() } });
    expect(fail3.status).toBe(500);
    spyPay.mockRestore();

    const seqAfterCheckpointFail = await InvoiceSequence.findOne({ businessId: business._id, key: 'GST_INVOICE' });
    const counterBeforeRetry3 = seqAfterCheckpointFail!.nextNumber;
    const ok3 = await request(app)
      .post(`/api/gst-invoices/${d3._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'PAID', payment: { method: 'CASH', paymentAccountId: cashAcc._id.toString() } });
    expect(ok3.status).toBe(200);
    expect(ok3.body.data.invoice.invoiceNumber).toBe('JRE-2627-0006');
    expect((await InvoiceSequence.findOne({ businessId: business._id, key: 'GST_INVOICE' }))!.nextNumber).toBe(counterBeforeRetry3);

    // 4. Failure AFTER initial Payment creation (during InvoiceRevision.create) -> zero duplicate Payment
    const d4 = await createSection29Draft();
    const spyRev = jest
      .spyOn(InvoiceRevision, 'create')
      .mockRejectedValueOnce(new Error('Simulated crash during Revision 1 creation'));
    const fail4 = await request(app)
      .post(`/api/gst-invoices/${d4._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'PAID', payment: { method: 'CASH', paymentAccountId: cashAcc._id.toString() } });
    expect(fail4.status).toBe(500);
    spyRev.mockRestore();

    const ok4 = await request(app)
      .post(`/api/gst-invoices/${d4._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'PAID', payment: { method: 'CASH', paymentAccountId: cashAcc._id.toString() } });
    expect(ok4.status).toBe(200);
    expect(await Payment.countDocuments({ businessId: business._id, invoiceId: d4._id })).toBe(1);
    expect(await InvoiceRevision.countDocuments({ businessId: business._id, invoiceId: d4._id })).toBe(1);

    // 5. Failure DURING AuditLog creation after FINALIZED -> Phase 9 hardened audit logger must NOT crash/fail the valid financial finalization, and retry still sees 409 ALREADY_FINALIZED with zero duplicates
    const d5 = await createSection29Draft();
    const spyAudit = jest
      .spyOn(AuditLog, 'create')
      .mockRejectedValue(new Error('Simulated audit log write failure'));
    const fail5 = await request(app)
      .post(`/api/gst-invoices/${d5._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(fail5.status).toBe(200);
    expect(fail5.body.data.invoice.status).toBe('FINALIZED');
    spyAudit.mockRestore();

    const retry5 = await request(app)
      .post(`/api/gst-invoices/${d5._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(retry5.status).toBe(409);
    expect(retry5.body.error.code).toBe('GST_INVOICE_ALREADY_FINALIZED');

    // 6. Failure DURING PDF generation -> financial finalization intact, PDF retryable
    jest
      .spyOn(DocumentGenerationService, 'generateGstDocuments')
      .mockRejectedValueOnce(new Error('Simulated Chromium crash'));
    const pdfFail = await request(app)
      .get(`/api/gst-invoices/${d5._id}/download?format=pdf`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(pdfFail.status).toBe(500);
    const invPdfFailed = await Invoice.findById(d5._id);
    expect(invPdfFailed!.status).toBe('FINALIZED');
    expect(invPdfFailed!.document.pdf.status).toBe('FAILED');
    const pdfRetry = await request(app)
      .post(`/api/gst-invoices/${d5._id}/documents/pdf/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(pdfRetry.status).toBe(200);
    expect(pdfRetry.body.data.pdf.status).toBe('READY');

    // 7. Failure DURING Cloudinary proof upload -> explicit recoverable error (never fake mock-cloud outside test)
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const validPngHead = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const cloudSpy = jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(((_opts: any, cb: any) => {
      const Writable = require('stream').Writable;
      return new Writable({
        write(_chunk: any, _enc: any, next: any) {
          next();
        },
        final(done: any) {
          if (typeof cb === 'function') cb(new Error('Cloudinary timeout'), null);
          done();
        },
      });
    }) as any);
    try {
      const proofFail = await request(app)
        .post(`/api/gst-invoices/${d5._id}/payments/proof`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .attach('file', validPngHead, { filename: 'receipt.png', contentType: 'image/png' });
      expect(proofFail.status).toBe(502);
      expect(proofFail.body.error.code).toBe('UPLOAD_FAILED');
    } finally {
      cloudSpy.mockRestore();
      process.env.NODE_ENV = prevNodeEnv;
    }

    // 8. Concurrent finalized edits -> stale revision rejected without creating spurious revision
    const editOk = await request(app)
      .patch(`/api/gst-invoices/${d5._id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ expectedRevisionNumber: 1, notes: 'Rev 2 edit' });
    expect(editOk.status).toBe(200);
    const editStale = await request(app)
      .patch(`/api/gst-invoices/${d5._id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ expectedRevisionNumber: 1, notes: 'Stale overwrite attempt' });
    expect(editStale.status).toBe(409);
    expect(await InvoiceRevision.countDocuments({ businessId: business._id, invoiceId: d5._id })).toBe(2);

    // 9. Expired lock & stale worker fencing (Section 18)
    const d6 = await createSection29Draft();
    const expiredAt = new Date(Date.now() - 10_000);
    await Invoice.updateOne(
      { _id: d6._id },
      {
        $set: {
          finalizationOperation: {
            operationId: 'stale-worker-op',
            state: 'IN_PROGRESS',
            startedAt: new Date(Date.now() - 80_000),
            lockExpiresAt: expiredAt,
            allocatedInvoiceNumber: null,
          },
        },
      }
    );
    await expect(
      GstInvoiceService.assertFinalizationLockOwnership(business._id.toString(), d6._id.toString(), 'stale-worker-op')
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_FINALIZATION_LOCK_LOST' });
    await expect(
      GstInvoiceService.persistFinalizationAllocationCheckpoint(
        business._id.toString(),
        d6._id.toString(),
        'different-worker-op',
        'JRE-2627-9998'
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_FINALIZATION_LOCK_LOST' });

    // New worker takes over expired lock and finalizes cleanly
    const takeOver = await request(app)
      .post(`/api/gst-invoices/${d6._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(takeOver.status).toBe(200);
  });

  it('hardens Mobile QR Upload Sessions against cross-tenant invoiceId linking and concurrent duplicate uploads', async () => {
    const draftA = await createSection29Draft();

    // Cross-tenant invoiceId rejected on POST /api/upload-sessions
    const crossSession = await request(app)
      .post('/api/upload-sessions')
      .set('Authorization', `Bearer ${otherBizToken}`)
      .set('x-business-id', otherBusiness._id.toString())
      .send({ invoiceId: draftA._id.toString() });
    expect(crossSession.status).toBe(404);

    // Valid session for Business A GST invoice
    const createSess = await request(app)
      .post('/api/upload-sessions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceId: draftA._id.toString(),
        metadata: { invoiceNumber: 'JRE-2627-0003', amountMinor: 531000, method: 'UPI' },
      });
    expect(createSess.status).toBe(201);
    const { token: qrToken, sessionId } = createSess.body.data;

    // Concurrent mobile uploads on the same QR token -> atomic claim allows only one
    const pngBuf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const [up1, up2] = await Promise.all([
      request(app)
        .post(`/api/upload-sessions/public/${qrToken}/upload`)
        .attach('file', pngBuf, { filename: 'proof1.png', contentType: 'image/png' }),
      request(app)
        .post(`/api/upload-sessions/public/${qrToken}/upload`)
        .attach('file', pngBuf, { filename: 'proof2.png', contentType: 'image/png' }),
    ]);

    const upStatuses = [up1.status, up2.status].sort((a, b) => a - b);
    expect(upStatuses[0]).toBe(200);
    expect([400, 409]).toContain(upStatuses[1]);

    const pollRes = await request(app)
      .get(`/api/upload-sessions/${sessionId}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString());
    expect(pollRes.status).toBe(200);
    expect(pollRes.body.data.status).toBe('COMPLETED');
    expect(pollRes.body.data.proof.secureUrl).toBeTruthy();
  });

  it('detects financial reconciliation discrepancies read-only without mutating persisted documents', async () => {
    const draft = await createSection29Draft();
    await request(app)
      .post(`/api/gst-invoices/${draft._id}/finalize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({ paymentStatus: 'UNPAID' });

    // Inject artificial mismatch directly in test DB to verify read-only reconciliation flags it cleanly
    await Invoice.updateOne(
      { _id: draft._id },
      { $set: { 'paymentSummary.paidAmountMinor': 12345, 'paymentSummary.status': 'PARTIALLY_PAID' } }
    );

    const recon = await GstFinancialReconciliationService.reconcileGstInvoice(business._id.toString(), draft._id);
    expect(recon.isReconciled).toBe(false);
    expect(recon.discrepancies.some((d) => d.code === 'PAID_AMOUNT_MISMATCH')).toBe(true);
    expect(recon.discrepancies.some((d) => d.code === 'PAYMENT_STATUS_MISMATCH')).toBe(true);

    // Must not auto-repair DB
    const stillTampered = await Invoice.findById(draft._id);
    expect(stillTampered!.paymentSummary.paidAmountMinor).toBe(12345);
  });
});
