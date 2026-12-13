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
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { User } from '../database/models/User';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_payments_test';

describe('Phase 3 — GST Invoice Payments, Proofs, Overpayment & Concurrent Reconciliation', () => {
  let token: string;
  let user: any;
  let business: any;
  let customer: any;
  let bankAcc: any;
  let upiAcc: any;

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
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      Payment.deleteMany({}),
      PaymentAccount.deleteMany({}),
      Asset.deleteMany({}),
    ]);

    user = await User.create({ email: 'payments@jayramji.test', passwordHash: 'h', name: 'Owner', status: 'ACTIVE' });
    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      address: { line1: 'Plot 45', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24ABCDE1234F1Z5' },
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
    await BusinessMember.create({ businessId: business._id, userId: user._id, role: 'OWNER', status: 'ACTIVE' });
    token = jwt.sign({ userId: user._id, email: user.email }, env.JWT_SECRET);

    customer = await Customer.create({
      businessId: business._id,
      name: 'Buyer One',
      address: { line1: 'B1', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAACA1234C1Z1' },
      active: true,
    });

    bankAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'SBI Main',
      displayName: 'SBI Main',
      type: 'BANK',
      bankName: 'SBI',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '1234567890',
      maskedAccountNumber: 'XXXXXX7890',
      ifsc: 'SBIN0001234',
      active: true,
    });

    upiAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'GPay Biz',
      displayName: 'GPay (jre@okaxis)',
      type: 'UPI',
      upiId: 'jre@okaxis',
      active: true,
    });

    await Asset.create({
      businessId: business._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sig_pay',
      secureUrl: 'https://res.cloudinary.com/test/sig_pay.png',
      active: true,
    });
  });

  async function createAndFinalizeInvoice(unitPriceMinor = 450000) {
    const draftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-12',
        customerId: customer._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [
          {
            description: 'AC Overhaul',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: unitPriceMinor,
            gstRateBps: 1800,
          },
        ],
      });
    const invId = draftRes.body.data.invoice._id as string;

    const finRes = await request(app)
      .post(`/api/gst-invoices/${invId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(finRes.status).toBe(200);
    return finRes.body.data.invoice;
  }

  it('records partial/full payments, uploads proof, reverses payment, and computes UNPAID/PARTIALLY_PAID/PAID states', async () => {
    const finalized = await createAndFinalizeInvoice(450000); // Grand total ₹5,310 = 531000 paise
    const invId = finalized._id;

    // 1. Upload proof
    const validPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const proofRes = await request(app)
      .post(`/api/gst-invoices/${invId}/payments/proof`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .attach('file', validPng, {
        filename: 'upi_receipt.png',
        contentType: 'image/png',
      });
    expect(proofRes.status).toBe(200);
    expect(proofRes.body.data.proof.secureUrl).toBeTruthy();

    // 2. Partial payment via UPI (₹3,000 = 300000 paise)
    const partRes = await request(app)
      .post(`/api/gst-invoices/${invId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        amountMinor: 300000,
        method: 'UPI',
        paymentAccountId: upiAcc._id.toString(),
        referenceNumber: 'UTR-10001',
        proof: proofRes.body.data.proof,
      });
    expect(partRes.status).toBe(201);
    expect(partRes.body.data.paymentSummary).toEqual({
      paidAmountMinor: 300000,
      dueAmountMinor: 231000,
      status: 'PARTIALLY_PAID',
    });

    // 3. Overpayment rejected
    const overPay = await request(app)
      .post(`/api/gst-invoices/${invId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ amountMinor: 231001, method: 'CASH' });
    expect(overPay.status).toBe(400);
    expect(overPay.body.error.code).toBe('PAYMENT_EXCEEDS_DUE');

    // 4. Complete remaining payment (₹2,310 = 231000 paise) via BANK_TRANSFER
    const restRes = await request(app)
      .post(`/api/gst-invoices/${invId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        amountMinor: 231000,
        method: 'BANK_TRANSFER',
        paymentAccountId: bankAcc._id.toString(),
        referenceNumber: 'NEFT-20002',
      });
    expect(restRes.status).toBe(201);
    expect(restRes.body.data.paymentSummary).toEqual({
      paidAmountMinor: 531000,
      dueAmountMinor: 0,
      status: 'PAID',
    });

    // 5. List payments returns 2 confirmed payments
    const listPay = await request(app)
      .get(`/api/gst-invoices/${invId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(listPay.status).toBe(200);
    expect(listPay.body.data.payments).toHaveLength(2);

    // 6. Reverse second payment -> reverts to PARTIALLY_PAID
    const revPay = await request(app)
      .post(`/api/gst-invoices/${invId}/payments/${restRes.body.data.payment._id}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ reason: 'NEFT bounced' });
    expect(revPay.status).toBe(200);
    expect(revPay.body.data.paymentSummary).toEqual({
      paidAmountMinor: 300000,
      dueAmountMinor: 231000,
      status: 'PARTIALLY_PAID',
    });
  });

  it('preserves confirmed payments and emits overpayment warning when finalized edit lowers total below paid amount', async () => {
    const finalized = await createAndFinalizeInvoice(450000); // 531000 paise
    const invId = finalized._id;

    await request(app)
      .post(`/api/gst-invoices/${invId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ amountMinor: 400000, method: 'CASH' });

    const editDownRes = await request(app)
      .patch(`/api/gst-invoices/${invId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        expectedRevisionNumber: 1,
        items: [
          {
            description: 'Reduced Scope',
            hsnSac: '998719',
            quantity: 1,
            enteredUnitPriceMinor: 200000,
            gstRateBps: 1800,
          },
        ],
      });

    expect(editDownRes.status).toBe(200);
    expect(editDownRes.body.data.warning).toBeTruthy();
    expect(editDownRes.body.data.invoice.totals.grandTotalMinor).toBe(236000);
    expect(editDownRes.body.data.invoice.paymentSummary).toEqual({
      paidAmountMinor: 400000,
      dueAmountMinor: 0,
      status: 'PAID',
    });
  });

  it('maintains consistent paymentSummary during simultaneous payment recording and finalized invoice edit', async () => {
    const finalized = await createAndFinalizeInvoice(200000); // 236000 paise
    const invId = finalized._id;

    const [payRes, editRes] = await Promise.all([
      request(app)
        .post(`/api/gst-invoices/${invId}/payments`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString())
        .send({ amountMinor: 100000, method: 'CASH' }),
      request(app)
        .patch(`/api/gst-invoices/${invId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString())
        .send({
          expectedRevisionNumber: 1,
          items: [
            {
              description: 'Expanded AC Scope',
              hsnSac: '998719',
              quantity: 1,
              enteredUnitPriceMinor: 450000,
              gstRateBps: 1800,
            },
          ],
        }),
    ]);

    expect(payRes.status).toBe(201);
    expect(editRes.status).toBe(200);

    const latest = await Invoice.findById(invId);
    expect(latest!.totals.grandTotalMinor).toBe(531000);
    expect(latest!.paymentSummary.paidAmountMinor).toBe(100000);
    expect(latest!.paymentSummary.dueAmountMinor).toBe(431000);
    expect(latest!.paymentSummary.status).toBe('PARTIALLY_PAID');
  });
});
