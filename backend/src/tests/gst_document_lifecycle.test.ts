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
import { DocumentGenerationService } from '../services/DocumentGenerationService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_doc_lifecycle_test';
const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAECAIAAAA4WjmaAAAAG0lEQVR4nGNgGAWjYBSMglEwCkbBSIYBAQAA//8AAQABAe+a/wAAAABJRU5ErkJggg==';
const ALT_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasPreQAAAABJRU5ErkJggg==';

describe('Phase 6 — GST PDF Caching, Revision History, Snapshot Immutability & Retry', () => {
  let token: string;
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
    jest.restoreAllMocks();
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

    const user = await User.create({
      email: 'phase6-lifecycle@example.com',
      passwordHash: 'hash',
      name: 'Lifecycle Admin',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      tagline: 'All Type Of Fabrication & Industrial Maintenance Works',
      address: {
        line1: 'Plot 12, GIDC',
        city: 'Ankleshwar',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '393002',
        country: 'India',
      },
      contact: { phone: '9876543210', email: 'info@jre.test' },
      taxProfile: { gstin: '24ABCDE1234F1Z5' },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE 2627',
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

    customer = await Customer.create({
      businessId: business._id,
      name: 'Historical Customer One',
      address: { city: 'Surat', state: 'Gujarat', stateCode: '24', postalCode: '395003', country: 'India' },
      taxProfile: { gstin: '24AAACB1234D1Z8' },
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
      branch: 'GIDC Ankleshwar',
      active: true,
    });

    await Asset.create([
      {
        businessId: business._id,
        type: 'LOGO',
        cloudinaryPublicId: 'logo_v1',
        secureUrl: VALID_PNG_DATA_URI,
        active: true,
      },
      {
        businessId: business._id,
        type: 'SIGNATURE',
        cloudinaryPublicId: 'sig_v1',
        secureUrl: VALID_PNG_DATA_URI,
        active: true,
      },
    ]);

  });

  it('caches Revision 1 PDF, preserves history across finalized edit & asset/master changes, and retries from FAILED cleanly', async () => {
    const genSpy = jest.spyOn(DocumentGenerationService, 'generateGstDocuments');

    const seriesRes = await request(app)
      .patch('/api/business/gst-series')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ gstPrefix: 'JRE 2627', nextNumber: 3, padLength: 4 });
    expect(seriesRes.status).toBe(200);

    const createRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customer._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [
          {
            description: 'MS Fabrication Work',
            hsnSac: '998719',
            uom: 'NOS',
            quantity: 2,
            enteredUnitPriceMinor: 100000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(createRes.status).toBe(201);
    const gstId = createRes.body.data.invoice._id;

    const finRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .set('Idempotency-Key', 'phase6-fin-1')
      .send({});
    expect(finRes.status).toBe(200);
    expect(finRes.body.data.invoice.invoiceNumber).toBe('JRE 2627-0003');
    expect(genSpy).toHaveBeenCalledTimes(0);

    const dl1 = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(dl1.status).toBe(200);
    expect(dl1.headers['content-disposition']).toContain('JRE 2627-0003.pdf');
    expect(dl1.headers['x-gst-revision-number']).toBe('1');
    expect(Buffer.from(dl1.body).subarray(0, 5).toString()).toBe('%PDF-');
    expect(genSpy).toHaveBeenCalledTimes(1);

    const invAfterRev1 = await Invoice.findById(gstId);
    expect(invAfterRev1?.document.pdf.status).toBe('READY');
    expect(invAfterRev1?.document.pdf.revisionNumber).toBe(1);
    expect(invAfterRev1?.document.history?.length).toBe(1);
    const rev1Checksum = invAfterRev1?.document.pdf.checksum;

    // Mutate master records; cached Rev 1 download and historical snapshots must remain intact
    await Business.updateOne({ _id: business._id }, { $set: { name: 'Mutated Future Name' } });
    await Customer.updateOne({ _id: customer._id }, { $set: { name: 'Mutated Customer Name' } });
    await PaymentAccount.updateOne({ _id: bankAcc._id }, { $set: { ifsc: 'HDFC0009999' } });
    await Asset.updateMany(
      { businessId: business._id, type: 'SIGNATURE' },
      { $set: { secureUrl: ALT_PNG_DATA_URI } }
    );

    const dl2 = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(dl2.status).toBe(200);
    expect(genSpy).toHaveBeenCalledTimes(1);

    const editRes = await request(app)
      .patch(`/api/gst-invoices/${gstId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .set('Idempotency-Key', 'phase6-edit-1')
      .send({
        expectedRevisionNumber: 1,
        revisionReason: 'Updated unit price',
        items: [
          {
            description: 'MS Fabrication Work Revised',
            hsnSac: '998719',
            uom: 'NOS',
            quantity: 3,
            enteredUnitPriceMinor: 120000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.revisionNumber).toBe(2);

    const invAfterEdit = await Invoice.findById(gstId);
    expect(invAfterEdit?.document.pdf.status).toBe('NOT_GENERATED');
    expect(invAfterEdit?.document.history?.length).toBe(1);
    expect(invAfterEdit?.document.history?.[0].checksum).toBe(rev1Checksum);

    const dl3 = await request(app)
      .get(`/api/gst-invoices/${gstId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(dl3.status).toBe(200);
    expect(dl3.headers['x-gst-revision-number']).toBe('2');
    expect(genSpy).toHaveBeenCalledTimes(2);

    const invAfterRev2 = await Invoice.findById(gstId);
    expect(invAfterRev2?.document.pdf.status).toBe('READY');
    expect(invAfterRev2?.document.pdf.revisionNumber).toBe(2);
    expect(invAfterRev2?.document.history?.length).toBe(2);
    expect(invAfterRev2?.document.pdf.checksum).not.toBe(rev1Checksum);
    expect(invAfterRev2?.businessSnapshot?.name).toBe('Jay Ramji Enterprise');
    expect(invAfterRev2?.customerSnapshot?.name).toBe('Historical Customer One');
    expect(invAfterRev2?.bankAccountSnapshot?.ifsc).toBe('SBIN0001234');

    await Invoice.updateOne(
      { _id: gstId },
      { $set: { 'document.pdf.status': 'FAILED', 'document.pdf.errorMessage': 'Simulated transient failure' } }
    );
    const revCountBefore = await InvoiceRevision.countDocuments({ invoiceId: gstId });
    const seqBefore = await InvoiceSequence.findOne({ businessId: business._id, key: /^GST/ });

    const retryRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/documents/pdf/retry`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.pdf.status).toBe('READY');
    expect(retryRes.body.data.revisionNumber).toBe(2);

    const revCountAfter = await InvoiceRevision.countDocuments({ invoiceId: gstId });
    const seqAfter = await InvoiceSequence.findOne({ businessId: business._id, key: /^GST/ });
    expect(revCountAfter).toBe(revCountBefore);
    expect(seqAfter?.seq).toBe(seqBefore?.seq);
  }, 60000);
});
