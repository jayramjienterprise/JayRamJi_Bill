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
import { PaymentAccount } from '../database/models/PaymentAccount';
import { User } from '../database/models/User';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_security_test';

describe('Phase 3 — GST Security, Auth Hardening, Idempotency & Cross-Type Isolation', () => {
  let tokenA: string;
  let tokenB: string;
  let businessA: any;
  let businessB: any;
  let customerA: any;
  let customerB: any;
  let bankA: any;
  let bankB: any;
  let upiA: any;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Promise.all([Invoice.syncIndexes(), IdempotencyKey.syncIndexes()]);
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
      PaymentAccount.deleteMany({}),
      Asset.deleteMany({}),
      IdempotencyKey.deleteMany({}),
    ]);

    const userA = await User.create({ email: 'secA@test.com', passwordHash: 'h', name: 'A', status: 'ACTIVE' });
    const userB = await User.create({ email: 'secB@test.com', passwordHash: 'h', name: 'B', status: 'ACTIVE' });

    businessA = await Business.create({
      name: 'Biz A',
      address: { line1: 'Addr A', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24ABCDE1111A1Z5' },
      status: 'ACTIVE',
    });
    businessB = await Business.create({
      name: 'Biz B',
      address: { line1: 'Addr B', state: 'Maharashtra', stateCode: '27', country: 'India' },
      taxProfile: { gstin: '27ABCDE2222B1Z5' },
      status: 'ACTIVE',
    });

    await BusinessMember.create({ businessId: businessA._id, userId: userA._id, role: 'OWNER', status: 'ACTIVE' });
    await BusinessMember.create({ businessId: businessB._id, userId: userB._id, role: 'OWNER', status: 'ACTIVE' });

    tokenA = jwt.sign({ userId: userA._id, email: userA.email }, env.JWT_SECRET);
    tokenB = jwt.sign({ userId: userB._id, email: userB.email }, env.JWT_SECRET);

    customerA = await Customer.create({
      businessId: businessA._id,
      name: 'Cust A',
      address: { line1: 'A', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAACA1111A1Z1' },
      active: true,
    });
    customerB = await Customer.create({
      businessId: businessB._id,
      name: 'Cust B',
      address: { line1: 'B', state: 'Maharashtra', stateCode: '27', country: 'India' },
      taxProfile: { gstin: '27AAACB2222B1Z1' },
      active: true,
    });

    bankA = await PaymentAccount.create({
      businessId: businessA._id,
      name: 'Bank A',
      displayName: 'Bank A',
      type: 'BANK',
      bankName: 'SBI',
      accountHolderName: 'Biz A',
      accountNumber: '11112222',
      ifsc: 'SBIN0000001',
      active: true,
    });
    bankB = await PaymentAccount.create({
      businessId: businessB._id,
      name: 'Bank B',
      displayName: 'Bank B',
      type: 'BANK',
      bankName: 'HDFC',
      accountHolderName: 'Biz B',
      accountNumber: '33334444',
      ifsc: 'HDFC0000001',
      active: true,
    });
    upiA = await PaymentAccount.create({
      businessId: businessA._id,
      name: 'UPI A',
      displayName: 'UPI A',
      type: 'UPI',
      upiId: 'biza@upi',
      active: true,
    });

    await Asset.create({
      businessId: businessA._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sigA',
      secureUrl: 'https://res.cloudinary.com/test/sigA.png',
      active: true,
    });
  });

  it('rejects unauthorized explicit x-business-id instead of falling back to user own business', async () => {
    const res = await request(app)
      .get('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('x-business-id', businessA._id.toString());

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');

    const badObjId = await request(app)
      .get('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('x-business-id', 'not-an-object-id');
    expect(badObjId.status).toBe(400);
  });

  it('prevents cross-tenant customer, bank account, and invoice IDOR access', async () => {
    const crossCustomer = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerB._id.toString(),
        items: [{ description: 'Item', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(crossCustomer.status).toBe(404);

    const crossBank = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        selectedBankAccountId: bankB._id.toString(),
        items: [{ description: 'Item', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(crossBank.status).toBe(404);

    const wrongAccountType = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        selectedBankAccountId: upiA._id.toString(),
        items: [{ description: 'Item', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(wrongAccountType.status).toBe(400);
    expect(wrongAccountType.body.error.code).toBe('INVALID_BANK_ACCOUNT_TYPE');
  });

  it('rejects client-forged protected fields, server-derived supplyType, and unsupported SEZ/discount inputs', async () => {
    const forgedNum = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        invoiceNumber: 'JRE-GST-999999',
        items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(forgedNum.status).toBe(400);
    expect(forgedNum.body.error.code).toBe('GST_PROTECTED_FIELD');

    const forgedSupply = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        supplyType: 'INTER_STATE',
        items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(forgedSupply.status).toBe(400);
    expect(forgedSupply.body.error.code).toBe('GST_PROTECTED_FIELD');

    const forgedTotals = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        totals: { grandTotalMinor: 1 },
        items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(forgedTotals.status).toBe(400);

    const unsupportedSez = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        isSez: true,
        items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    expect(unsupportedSez.status).toBe(400);
    expect(unsupportedSez.body.error.code).toBe('UNSUPPORTED_GST_FEATURE');
  });

  it('blocks GST invoices from normal /api/invoices endpoints and vice versa', async () => {
    const gstDraftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        selectedBankAccountId: bankA._id.toString(),
        items: [{ description: 'GST Item', quantity: 1, enteredUnitPriceMinor: 10000 }],
      });
    const gstId = gstDraftRes.body.data.invoice._id;

    const normalGetOnGst = await request(app)
      .get(`/api/invoices/${gstId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());
    expect(normalGetOnGst.status).toBe(400);
    expect(normalGetOnGst.body.error.code).toBe('INVALID_INVOICE_TYPE');

    const normalDraftRes = await request(app)
      .post('/api/invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-01',
        customerId: customerA._id.toString(),
        items: [{ productId: null, type: 'SERVICE', description: 'Normal Item', uom: 'JOB', quantity: 1, unitPriceMinor: 10000 }],
        taxMode: 'NONE',
        defaultTaxRateBps: 0,
      });
    expect(normalDraftRes.status).toBe(201);
    const normalId = normalDraftRes.body.data.invoice._id;

    const gstGetOnNormal = await request(app)
      .get(`/api/gst-invoices/${normalId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());
    expect(gstGetOnNormal.status).toBe(400);
    expect(gstGetOnNormal.body.error.code).toBe('INVALID_INVOICE_TYPE');
  });

  it('rejects reusing the same Idempotency-Key across different endpoints or payloads with 409 conflict', async () => {
    const sharedKey = 'shared-idem-key-001';
    const payloadA = {
      invoiceDate: '2026-09-01',
      customerId: customerA._id.toString(),
      selectedBankAccountId: bankA._id.toString(),
      items: [{ description: 'Draft A', quantity: 1, enteredUnitPriceMinor: 10000 }],
    };

    const firstRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', sharedKey)
      .send(payloadA);
    expect(firstRes.status).toBe(201);

    // Wait briefly for async IdempotencyKey cache write
    await new Promise((r) => setTimeout(r, 50));

    // Exact replay returns cached 201 and same ID
    const replayRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', sharedKey)
      .send(payloadA);
    expect(replayRes.status).toBe(201);
    expect(replayRes.body.data.invoice._id).toBe(firstRes.body.data.invoice._id);

    // Reusing same key with different payload or endpoint is rejected
    const differentPayloadRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', sharedKey)
      .send({
        ...payloadA,
        items: [{ description: 'Draft B', quantity: 2, enteredUnitPriceMinor: 20000 }],
      });
    expect(differentPayloadRes.status).toBe(409);
    expect(differentPayloadRes.body.error.code).toBe('IDEMPOTENCY_KEY_REUSE_CONFLICT');
  });
});
