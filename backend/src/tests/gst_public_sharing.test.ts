import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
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

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_public_share_test';
const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAECAIAAAA4WjmaAAAAG0lEQVR4nGNgGAWjYBSMglEwCkbBSIYBAQAA//8AAQABAe+a/wAAAABJRU5ErkJggg==';

describe('Phase 6 — GST Public Sharing, Token Revocation, Expiry & PNG Guards', () => {
  let tokenA: string;
  let tokenB: string;
  let businessA: any;
  let businessB: any;
  let customerA: any;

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
      PaymentAccount.deleteMany({}),
      Asset.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      IdempotencyKey.deleteMany({}),
      Payment.deleteMany({}),
    ]);

    const [userA, userB] = await Promise.all([
      User.create({ email: 'pub-a@example.com', passwordHash: 'h', name: 'Owner A', status: 'ACTIVE' }),
      User.create({ email: 'pub-b@example.com', passwordHash: 'h', name: 'Owner B', status: 'ACTIVE' }),
    ]);

    businessA = await Business.create({
      name: 'Jay Ramji Enterprise',
      address: { line1: 'Plot 1', city: 'Ankleshwar', state: 'Gujarat', stateCode: '24', postalCode: '393002', country: 'India' },
      taxProfile: { gstin: '24ABCDE1234F1Z5' },
      invoiceSettings: { gstPrefix: 'JRE 2627' },
      status: 'ACTIVE',
    });
    businessB = await Business.create({
      name: 'Other Tenant',
      address: { line1: 'Plot 2', city: 'Mumbai', state: 'Maharashtra', stateCode: '27', postalCode: '400001', country: 'India' },
      invoiceSettings: { gstPrefix: 'OTH' },
      status: 'ACTIVE',
    });

    await BusinessMember.create([
      { businessId: businessA._id, userId: userA._id, role: 'OWNER', status: 'ACTIVE' },
      { businessId: businessB._id, userId: userB._id, role: 'OWNER', status: 'ACTIVE' },
    ]);

    tokenA = jwt.sign({ userId: userA._id, email: userA.email }, env.JWT_SECRET);
    tokenB = jwt.sign({ userId: userB._id, email: userB.email }, env.JWT_SECRET);

    customerA = await Customer.create({
      businessId: businessA._id,
      name: 'Public Share Buyer',
      address: { city: 'Bharuch', state: 'Gujarat', stateCode: '24', country: 'India' },
      active: true,
    });

    const bankAccA = await PaymentAccount.create({
      businessId: businessA._id,
      name: 'SBI Current',
      displayName: 'SBI Current A/c',
      type: 'BANK',
      bankName: 'State Bank of India',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '123456789012',
      maskedAccountNumber: 'XXXXXXXX9012',
      ifsc: 'SBIN0001234',
      branch: 'Ankleshwar',
      active: true,
    });

    await Asset.create({
      businessId: businessA._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sig_pub',
      secureUrl: VALID_PNG_DATA_URI,
      active: true,
    });

    (globalThis as any).__testBankAccA = bankAccA._id.toString();
  });

  it('supports share token creation, unauthenticated read/PDF/PNG, revocation, expiry, and tenant isolation', async () => {
    const createDraftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerA._id.toString(),
        notes: 'Customer-facing note',
        items: [
          {
            description: 'Custom Gearbox Overhaul',
            hsnSac: '998719',
            uom: 'JOB',
            quantity: 1,
            enteredUnitPriceMinor: 500000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    const gstId = createDraftRes.body.data.invoice._id;

    const draftShareRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/share`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', 'share-draft-reject')
      .send({});
    expect(draftShareRes.status).toBe(400);
    expect(draftShareRes.body.error.code).toBe('INVOICE_NOT_EDITABLE');

    const finRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/finalize`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', 'share-fin-1')
      .send({ selectedBankAccountId: (globalThis as any).__testBankAccA });
    expect(finRes.status).toBe(200);

    const crossTenantShare = await request(app)
      .post(`/api/gst-invoices/${gstId}/share`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('x-business-id', businessB._id.toString())
      .set('Idempotency-Key', 'share-cross-tenant')
      .send({});
    expect(crossTenantShare.status).toBe(404);

    const shareRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/share`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', 'share-enable-1')
      .send({});
    expect(shareRes.status).toBe(200);
    const shareUrl: string = shareRes.body.data.shareUrl;
    const rawToken = shareUrl.split('/share/')[1];
    expect(rawToken).toBeTruthy();

    const dbInv = await Invoice.findById(gstId);
    expect(dbInv?.publicAccess.tokenHash).toBeTruthy();
    expect(dbInv?.publicAccess.tokenHash).not.toBe(rawToken);

    const pubJson = await request(app).get(`/api/public/invoices/${rawToken}`);
    expect(pubJson.status).toBe(200);
    expect(pubJson.body.data.invoice.invoiceType).toBe('GST');
    expect(pubJson.body.data.invoice.revisions).toBeUndefined();
    expect(pubJson.body.data.invoice.paymentProofs).toBeUndefined();
    expect(pubJson.body.data.invoice.document).toBeUndefined();

    const pubPdf = await request(app).get(`/api/public/invoices/${rawToken}/pdf`);
    expect(pubPdf.status).toBe(200);
    expect(pubPdf.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pubPdf.body).subarray(0, 5).toString()).toBe('%PDF-');

    const pubPng = await request(app).get(`/api/public/invoices/${rawToken}/png`);
    expect(pubPng.status).toBe(200);
    expect(pubPng.headers['content-type']).toContain('image/png');

    await Invoice.updateOne(
      { _id: gstId },
      { $set: { 'publicAccess.expiresAt': new Date(Date.now() - 60_000) } }
    );
    const expiredRes = await request(app).get(`/api/public/invoices/${rawToken}/pdf`);
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error.code).toBe('PUBLIC_LINK_EXPIRED');

    await Invoice.updateOne({ _id: gstId }, { $set: { 'publicAccess.expiresAt': null } });
    const revokeRes = await request(app)
      .delete(`/api/gst-invoices/${gstId}/share`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());
    expect(revokeRes.status).toBe(200);

    const revokedJson = await request(app).get(`/api/public/invoices/${rawToken}`);
    const revokedPdf = await request(app).get(`/api/public/invoices/${rawToken}/pdf`);
    expect(revokedJson.status).toBe(404);
    expect(revokedPdf.status).toBe(404);

    // Multi-page GST invoice must return 400 GST_MULTIPAGE_PNG_UNSUPPORTED for ?format=png and /png while PDF succeeds
    const multiItems = Array.from({ length: 24 }, (_, idx) => ({
      description: `Multi-page Item #${idx + 1} Heavy Fabrication Component`,
      hsnSac: '998719',
      uom: 'NOS',
      quantity: 1,
      enteredUnitPriceMinor: 50000,
      gstRateBps: 1800,
      priceIncludesGst: false,
    }));
    const multiDraftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerA._id.toString(),
        items: multiItems,
      });
    const multiId = multiDraftRes.body.data.invoice._id;
    await request(app)
      .post(`/api/gst-invoices/${multiId}/finalize`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString())
      .set('Idempotency-Key', 'share-fin-multi')
      .send({ selectedBankAccountId: (globalThis as any).__testBankAccA });

    const multiPngRes = await request(app)
      .get(`/api/gst-invoices/${multiId}/download?format=png`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-business-id', businessA._id.toString());
    expect(multiPngRes.status).toBe(400);
    expect(multiPngRes.body.error.code).toBe('GST_MULTIPAGE_PNG_UNSUPPORTED');
  }, 60000);
});
