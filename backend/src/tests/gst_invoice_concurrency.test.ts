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
import { User } from '../database/models/User';
import { GstNumberingService } from '../services/GstNumberingService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_concurrency_test';

describe('Phase 3 — GST Concurrency, Lock Safety & Failure Recovery', () => {
  let token: string;
  let user: any;
  let business: any;
  let customer: any;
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
      InvoiceSequence.syncIndexes(),
      Payment.syncIndexes(),
      IdempotencyKey.syncIndexes(),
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
      IdempotencyKey.deleteMany({}),
    ]);

    user = await User.create({ email: 'concurrency@jayramji.test', passwordHash: 'h', name: 'Owner', status: 'ACTIVE' });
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

    await GstNumberingService.initializeSequence({ businessId: business._id, prefix: 'JRE-GST', initialNextNumber: 3 });

    customer = await Customer.create({
      businessId: business._id,
      name: 'Buyer One',
      address: { line1: 'B1', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAACA1234C1Z1' },
      active: true,
    });

    bankAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'SBI Bank',
      displayName: 'SBI Bank',
      type: 'BANK',
      bankName: 'SBI',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '1122334455',
      ifsc: 'SBIN0001234',
      active: true,
    });

    await Asset.create({
      businessId: business._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sig_conc',
      secureUrl: 'https://res.cloudinary.com/test/sig_conc.png',
      active: true,
    });
  });

  async function createSampleDraft(label = 'Service Item', extra: Record<string, any> = {}) {
    const res = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-12',
        customerId: customer._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: label, quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800 }],
        ...extra,
      });
    expect(res.status).toBe(201);
    return res.body.data.invoice._id as string;
  }

  it('1. handles 10 simultaneous finalize requests to the same draft with the SAME idempotency key', async () => {
    const draftId = await createSampleDraft('Same Key Concurrent');
    const idemKey = 'concurrent-same-key-01';

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/gst-invoices/${draftId}/finalize`)
          .set('Authorization', `Bearer ${token}`)
          .set('x-business-id', business._id.toString())
          .set('Idempotency-Key', idemKey)
          .send({})
      )
    );

    const successes = responses.filter((r) => r.status === 200);
    expect(successes.length).toBeGreaterThanOrEqual(1);
    const inv = await Invoice.findById(draftId);
    expect(inv!.status).toBe('FINALIZED');
    expect(inv!.invoiceNumber).toBe('JRE-GST-000003');

    const revisions = await InvoiceRevision.find({ invoiceId: draftId });
    expect(revisions).toHaveLength(1);

    const nextPreview = await GstNumberingService.peekNextNumber({ businessId: business._id });
    expect(nextPreview.invoiceNumber).toBe('JRE-GST-000004');
  });

  it('2. handles 10 simultaneous finalize requests to the same draft with DIFFERENT idempotency keys', async () => {
    const draftId = await createSampleDraft('Different Key Concurrent');

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post(`/api/gst-invoices/${draftId}/finalize`)
          .set('Authorization', `Bearer ${token}`)
          .set('x-business-id', business._id.toString())
          .set('Idempotency-Key', `diff-key-${idx}`)
          .send({})
      )
    );

    const successes = responses.filter((r) => r.status === 200);
    const conflicts = responses.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(9);

    const inv = await Invoice.findById(draftId);
    expect(inv!.invoiceNumber).toBe('JRE-GST-000003');
    const revisions = await InvoiceRevision.find({ invoiceId: draftId });
    expect(revisions).toHaveLength(1);

    const nextPreview = await GstNumberingService.peekNextNumber({ businessId: business._id });
    expect(nextPreview.invoiceNumber).toBe('JRE-GST-000004');
  });

  it('3. handles 20 simultaneous finalize requests to 20 DIFFERENT drafts without duplicates or gaps', async () => {
    const draftIds = await Promise.all(
      Array.from({ length: 20 }, (_, i) => createSampleDraft(`Parallel Draft ${i + 1}`))
    );

    const responses = await Promise.all(
      draftIds.map((id) =>
        request(app)
          .post(`/api/gst-invoices/${id}/finalize`)
          .set('Authorization', `Bearer ${token}`)
          .set('x-business-id', business._id.toString())
          .send({})
      )
    );

    expect(responses.every((r) => r.status === 200)).toBe(true);
    const numbers = responses.map((r) => r.body.data.invoice.invoiceNumber).sort();
    expect(new Set(numbers).size).toBe(20);
    expect(numbers[0]).toBe('JRE-GST-000003');
    expect(numbers[19]).toBe('JRE-GST-000022');
  });

  it('4. handles simultaneous finalize and delete on the same draft safely', async () => {
    const draftId = await createSampleDraft('Race Finalize vs Delete');

    const [finRes, delRes] = await Promise.all([
      request(app)
        .post(`/api/gst-invoices/${draftId}/finalize`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString())
        .send({}),
      request(app)
        .delete(`/api/gst-invoices/${draftId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString()),
    ]);

    expect([finRes.status, delRes.status].sort()).not.toEqual([200, 200]);
    if (finRes.status === 200) {
      expect([400, 404, 409]).toContain(delRes.status);
      const exists = await Invoice.findById(draftId);
      expect(exists!.status).toBe('FINALIZED');
    } else {
      expect(delRes.status).toBe(200);
      expect([404, 409]).toContain(finRes.status);
    }
  });

  it('5. handles simultaneous finalized edits on the same invoice with optimistic revision locking', async () => {
    const draftId = await createSampleDraft('Optimistic Edit');
    await request(app)
      .post(`/api/gst-invoices/${draftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    const [edit1, edit2] = await Promise.all([
      request(app)
        .patch(`/api/gst-invoices/${draftId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString())
        .send({ expectedRevisionNumber: 1, notes: 'Edit A' }),
      request(app)
        .patch(`/api/gst-invoices/${draftId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('x-business-id', business._id.toString())
        .send({ expectedRevisionNumber: 1, notes: 'Edit B' }),
    ]);

    const statuses = [edit1.status, edit2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const revisions = await InvoiceRevision.find({ invoiceId: draftId });
    expect(revisions).toHaveLength(2);
  });

  it('6. recovers cleanly from mid-finalization crash after number & payment persistence without duplicate numbers, payments, or revisions', async () => {
    const draftId = await createSampleDraft('Crash Recovery Invoice', {
      paymentStatus: 'PAID',
      payment: { method: 'CASH' },
    });

    // Simulate crash during Revision 1 creation right after number allocation + Payment creation
    const revCreateSpy = jest
      .spyOn(InvoiceRevision, 'create')
      .mockRejectedValueOnce(new Error('Simulated transient DB crash before status flip') as never);

    const firstAttempt = await request(app)
      .post(`/api/gst-invoices/${draftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    expect(firstAttempt.status).toBe(500);
    expect(revCreateSpy).toHaveBeenCalledTimes(1);

    // Check intermediate state: number JRE-GST-000003 checkpointed & Payment created, draft unlocked as FAILED
    const interrupted = await Invoice.findById(draftId);
    expect(interrupted!.status).toBe('DRAFT');
    expect(interrupted!.finalizationOperation?.state).toBe('FAILED');
    expect(interrupted!.finalizationOperation?.allocatedInvoiceNumber).toBe('JRE-GST-000003');
    expect(await Payment.countDocuments({ invoiceId: draftId, status: 'CONFIRMED' })).toBe(1);

    revCreateSpy.mockRestore();

    // Retry finalization -> reuses checkpointed JRE-GST-000003, does NOT duplicate payment, creates Revision 1, flips FINALIZED
    const retryRes = await request(app)
      .post(`/api/gst-invoices/${draftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.invoice.status).toBe('FINALIZED');
    expect(retryRes.body.data.invoice.invoiceNumber).toBe('JRE-GST-000003');
    expect(retryRes.body.data.invoice.paymentSummary.status).toBe('PAID');
    expect(retryRes.body.data.invoice.paymentSummary.paidAmountMinor).toBe(118000);

    expect(await Payment.countDocuments({ invoiceId: draftId, status: 'CONFIRMED' })).toBe(1);
    expect(await InvoiceRevision.countDocuments({ invoiceId: draftId })).toBe(1);

    // Verify next invoice still consumes JRE-GST-000004 (no number wasted!)
    const nextPreview = await GstNumberingService.peekNextNumber({ businessId: business._id });
    expect(nextPreview.invoiceNumber).toBe('JRE-GST-000004');
  });
});
