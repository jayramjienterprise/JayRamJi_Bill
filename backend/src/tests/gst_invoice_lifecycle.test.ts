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
import { AuditLog } from '../database/models/AuditLog';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { User } from '../database/models/User';
import { GstNumberingService } from '../services/GstNumberingService';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_lifecycle_test';

describe('Phase 3 — GST Invoice Lifecycle, Snapshots, Revisions & ₹5,310 E2E', () => {
  let token: string;
  let user: any;
  let business: any;
  let customerIntra: any;
  let customerInter: any;
  let bankAcc: any;
  let bankAcc2: any;
  let sigAsset: any;
  let logoAsset: any;
  let stampAsset: any;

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
      AuditLog.deleteMany({}),
    ]);

    user = await User.create({
      email: 'lifecycle@jayramji.test',
      passwordHash: 'h',
      name: 'Jay Owner',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      legalName: 'Jay Ramji Enterprise',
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

    await BusinessMember.create({ businessId: business._id, userId: user._id, role: 'OWNER', status: 'ACTIVE' });
    token = jwt.sign({ userId: user._id, email: user.email }, env.JWT_SECRET);

    await GstNumberingService.initializeSequence({
      businessId: business._id,
      prefix: 'JRE-GST',
      initialNextNumber: 3,
    });

    customerIntra = await Customer.create({
      businessId: business._id,
      name: 'Adani Mundra Power',
      address: { line1: 'Mundra SEZ Road', city: 'Mundra', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAACA1234C1Z1' },
      active: true,
    });

    customerInter = await Customer.create({
      businessId: business._id,
      name: 'Pune Tech Pvt Ltd',
      address: { line1: 'Baner Road', city: 'Pune', state: 'Maharashtra', stateCode: '27', country: 'India' },
      taxProfile: { gstin: '27AAACP5678D1Z2' },
      active: true,
    });

    bankAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'HDFC Business',
      displayName: 'HDFC Current',
      type: 'BANK',
      bankName: 'HDFC Bank',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '50200012345678',
      maskedAccountNumber: 'XXXXXXXXXX5678',
      ifsc: 'HDFC0001234',
      branch: 'Gandhidham',
      active: true,
    });

    bankAcc2 = await PaymentAccount.create({
      businessId: business._id,
      name: 'ICICI Business',
      displayName: 'ICICI Current',
      type: 'BANK',
      bankName: 'ICICI Bank',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '60100088889999',
      maskedAccountNumber: 'XXXXXXXXXX9999',
      ifsc: 'ICIC0000111',
      branch: 'Bhuj',
      active: true,
    });

    logoAsset = await Asset.create({
      businessId: business._id,
      type: 'LOGO',
      cloudinaryPublicId: 'logo_v1',
      secureUrl: 'https://res.cloudinary.com/test/logo_v1.png',
      active: true,
    });
    stampAsset = await Asset.create({
      businessId: business._id,
      type: 'STAMP',
      cloudinaryPublicId: 'stamp_v1',
      secureUrl: 'https://res.cloudinary.com/test/stamp_v1.png',
      active: true,
    });
    sigAsset = await Asset.create({
      businessId: business._id,
      type: 'SIGNATURE',
      cloudinaryPublicId: 'sig_v1',
      secureUrl: 'https://res.cloudinary.com/test/sig_v1.png',
      active: true,
    });
  });

  it('executes complete ₹5,310 intra-state E2E workflow: draft -> finalize -> edit -> revision history -> payment -> cancel', async () => {
    // 1. Create Draft (₹4,500 + 18% GST = ₹5,310)
    const createRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        dueDate: '2026-09-25',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [
          {
            type: 'SERVICE',
            description: '2 Ton Split AC Annual Overhaul',
            hsnSac: '998719',
            uom: 'Nos',
            quantity: 1,
            enteredUnitPriceMinor: 450000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
        paymentTerms: 'Net 15 Days',
        notes: 'Initial draft notes',
      });

    expect(createRes.status).toBe(201);
    const draft = createRes.body.data.invoice;
    expect(draft.status).toBe('DRAFT');
    expect(draft.invoiceNumber).toBeNull();
    expect(draft.supplyType).toBe('INTRA_STATE');
    expect(draft.financialYear).toBe('2026-27');
    expect(draft.totals.taxableAmountMinor).toBe(450000);
    expect(draft.totals.taxTotalMinor).toBe(81000);
    expect(draft.totals.grandTotalMinor).toBe(531000);

    // 2. Finalize -> allocates JRE-GST-000003 and creates Revision 1
    const finalizeRes = await request(app)
      .post(`/api/gst-invoices/${draft._id}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    expect(finalizeRes.status).toBe(200);
    const finalized = finalizeRes.body.data.invoice;
    expect(finalized.status).toBe('FINALIZED');
    expect(finalized.invoiceNumber).toBe('JRE-GST-0003');
    expect(finalized.revisionNumber).toBe(1);
    expect(finalized.document.pdf.status).toBe('NOT_GENERATED');
    expect(finalized.businessSnapshot.tagline).toBe('YOUR SATISFACTION, OUR SUCCESS.');
    expect(finalized.bankAccountSnapshot.ifsc).toBe('HDFC0001234');
    expect(finalized.assetSnapshot.signature.cloudinaryPublicId).toBe('sig_v1');

    // 3. Mutate master business/customer/bank/assets and verify historical snapshot remains frozen
    await Business.updateOne({ _id: business._id }, { $set: { tagline: 'CHANGED TAGLINE', name: 'Renamed Corp' } });
    await PaymentAccount.updateOne({ _id: bankAcc._id }, { $set: { active: false, ifsc: 'CHANGED001' } });
    await Asset.updateOne({ _id: logoAsset._id }, { $set: { active: false } });
    await Asset.updateOne({ _id: stampAsset._id }, { $set: { active: false } });
    await Asset.updateOne({ _id: sigAsset._id }, { $set: { active: false } });

    const preEditCheck = await request(app)
      .get(`/api/gst-invoices/${draft._id}/preview`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(preEditCheck.status).toBe(200);
    expect(preEditCheck.body.data.preview.business.tagline).toBe('YOUR SATISFACTION, OUR SUCCESS.');
    expect(preEditCheck.body.data.preview.bankDetails.ifsc).toBe('HDFC0001234');
    expect(preEditCheck.body.data.preview.assets.signature.cloudinaryPublicId).toBe('sig_v1');

    // 4. Edit finalized invoice with expectedRevisionNumber (add 2nd item, update bank to bankAcc2)
    const editRes = await request(app)
      .patch(`/api/gst-invoices/${draft._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        expectedRevisionNumber: 1,
        selectedBankAccountId: bankAcc2._id.toString(),
        revisionReason: 'Added spare capacitor',
        items: [
          {
            type: 'SERVICE',
            description: '2 Ton Split AC Annual Overhaul',
            hsnSac: '998719',
            uom: 'Nos',
            quantity: 1,
            enteredUnitPriceMinor: 450000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            type: 'PRODUCT',
            description: 'Running Capacitor 50uF',
            hsnSac: '85322500',
            uom: 'Nos',
            quantity: 1,
            enteredUnitPriceMinor: 118000,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
        ],
      });

    expect(editRes.status).toBe(200);
    expect(editRes.body.data.revisionNumber).toBe(2);
    expect(editRes.body.data.invoice.invoiceNumber).toBe('JRE-GST-0003'); // Number unchanged
    expect(editRes.body.data.invoice.totals.grandTotalMinor).toBe(649000); // 5310 + 1180
    expect(editRes.body.data.invoice.bankAccountSnapshot.ifsc).toBe('ICIC0000111');
    // Business/Asset snapshots still historical
    expect(editRes.body.data.invoice.businessSnapshot.tagline).toBe('YOUR SATISFACTION, OUR SUCCESS.');

    // Stale expectedRevisionNumber is rejected with 409
    const staleEditRes = await request(app)
      .patch(`/api/gst-invoices/${draft._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ expectedRevisionNumber: 1, notes: 'Stale write' });
    expect(staleEditRes.status).toBe(409);
    expect(staleEditRes.body.error.code).toBe('REVISION_CONFLICT');

    // Cross-financial-year edit is blocked
    const crossFyRes = await request(app)
      .patch(`/api/gst-invoices/${draft._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ invoiceDate: '2027-04-05', dueDate: '2027-04-20' });
    expect(crossFyRes.status).toBe(400);
    expect(crossFyRes.body.error.code).toBe('GST_FINANCIAL_YEAR_LOCKED');

    // 5. Revisions contain 2 (EDITED) and 1 (FINALIZED)
    const revRes = await request(app)
      .get(`/api/gst-invoices/${draft._id}/revisions`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.revisions).toHaveLength(2);
    expect(revRes.body.data.revisions[0].revisionNumber).toBe(2);
    expect(revRes.body.data.revisions[0].action).toBe('EDITED');
    expect(revRes.body.data.revisions[1].revisionNumber).toBe(1);
    expect(revRes.body.data.revisions[1].action).toBe('FINALIZED');

    // 6. Cancel finalized invoice creates revision 3 CANCELLED
    const cancelRes = await request(app)
      .post(`/api/gst-invoices/${draft._id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ reason: 'Order cancelled by buyer' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.invoice.status).toBe('CANCELLED');

    const postCancelEdit = await request(app)
      .patch(`/api/gst-invoices/${draft._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ notes: 'Should fail' });
    expect(postCancelEdit.status).toBe(400);
  });

  it('blocks financial edits once finalized GST invoice is marked issued or reported', async () => {
    const createRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerInter._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: 'Item', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800 }],
      });
    const invId = createRes.body.data.invoice._id;

    await request(app)
      .post(`/api/gst-invoices/${invId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    await Invoice.updateOne(
      { _id: invId },
      { $set: { 'issuance.isReported': true, 'issuance.reportedAt': new Date() } }
    );

    const restrictedRes = await request(app)
      .patch(`/api/gst-invoices/${invId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        items: [{ description: 'Changed Item', quantity: 2, enteredUnitPriceMinor: 100000, gstRateBps: 1800 }],
      });
    expect(restrictedRes.status).toBe(409);
    expect(restrictedRes.body.error.code).toBe('GST_INVOICE_ISSUED_OR_REPORTED');

    // Non-financial notes update still succeeds cleanly
    const notesOnlyRes = await request(app)
      .patch(`/api/gst-invoices/${invId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ notes: 'PO reference updated' });
    expect(notesOnlyRes.status).toBe(200);
  });

  it('does not consume GST sequence numbers when finalization preconditions fail, supports stamp-only/signature-only/both, and supports draft delete', async () => {
    // 1. Neither signature nor stamp active -> precondition failure
    await Asset.updateOne({ _id: sigAsset._id }, { $set: { active: false } });
    await Asset.updateOne({ _id: stampAsset._id }, { $set: { active: false } });

    const draftRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: 'Service', quantity: 1, enteredUnitPriceMinor: 100000 }],
      });
    const draftId = draftRes.body.data.invoice._id;

    const failFinalize = await request(app)
      .post(`/api/gst-invoices/${draftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(failFinalize.status).toBe(400);
    expect(failFinalize.body.error.code).toBe('SIGNATURE_ASSET_REQUIRED');

    // Sequence MUST still start at 3!
    const nextRes = await request(app)
      .get('/api/gst-invoices/number/next')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(nextRes.body.data.nextNumber).toBe('JRE-GST-0003');

    // 2. Stamp-only active (no separate signature) -> finalizes cleanly and preserves original STAMP snapshot
    await Asset.updateOne({ _id: stampAsset._id }, { $set: { active: true } });
    const stampOnlyWs = await request(app)
      .get('/api/gst-invoices/workspace-context')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(stampOnlyWs.status).toBe(200);
    expect(stampOnlyWs.body.data.assets.authorizedSignatureReady).toBe(true);
    expect(stampOnlyWs.body.data.assets.stamp.cloudinaryPublicId).toBe('stamp_v1');
    expect(stampOnlyWs.body.data.assets.signature).toBeNull();

    const okFinalize = await request(app)
      .post(`/api/gst-invoices/${draftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(okFinalize.status).toBe(200);
    expect(okFinalize.body.data.invoice.invoiceNumber).toBe('JRE-GST-0003');
    expect(okFinalize.body.data.invoice.assetSnapshot.stamp.cloudinaryPublicId).toBe('stamp_v1');
    expect(okFinalize.body.data.invoice.assetSnapshot.signature).toBeNull();

    // 3. Re-enable signature while stamp disabled (Signature-only) and verify both-active snapshot
    await Asset.updateOne({ _id: stampAsset._id }, { $set: { active: false } });
    await Asset.updateOne({ _id: sigAsset._id }, { $set: { active: true } });
    const sigOnlyDraft = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: 'Signature Only', quantity: 1, enteredUnitPriceMinor: 50000 }],
      });
    const sigOnlyFin = await request(app)
      .post(`/api/gst-invoices/${sigOnlyDraft.body.data.invoice._id}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});
    expect(sigOnlyFin.status).toBe(200);
    expect(sigOnlyFin.body.data.invoice.invoiceNumber).toBe('JRE-GST-0004');
    expect(sigOnlyFin.body.data.invoice.assetSnapshot.signature.cloudinaryPublicId).toBe('sig_v1');
    expect(sigOnlyFin.body.data.invoice.assetSnapshot.stamp).toBeNull();
    await Asset.updateOne({ _id: stampAsset._id }, { $set: { active: true } });

    // Delete finalized invoice must fail
    const delFinalized = await request(app)
      .delete(`/api/gst-invoices/${draftId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(delFinalized.status).toBe(400);

    // Draft delete works and leaves sequence untouched
    const draft2 = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: 'Draft 2', quantity: 1, enteredUnitPriceMinor: 50000 }],
      });
    const delDraft2 = await request(app)
      .delete(`/api/gst-invoices/${draft2.body.data.invoice._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(delDraft2.status).toBe(200);

    const nextAfterDelete = await request(app)
      .get('/api/gst-invoices/number/next')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(nextAfterDelete.body.data.nextNumber).toBe('JRE-GST-0005');
  });

  it('supports editable custom GST invoice numbers with availability checks and duplicate conflict protection', async () => {
    // Save draft with custom preferredInvoiceNumber
    const customDraft = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        customInvoiceNumber: 'JRE-2627-000099',
        paymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
        termsAndConditions: [
          'GOODS ONCE SOLD WILL NOT BE TAKEN BACK.',
          'INTEREST @ 18% P.A. WILL BE CHARGED IF THE BILL IS NOT PAID WITHIN THE DUE DATE.',
        ],
        items: [{ description: 'Custom Num Work', quantity: 1, enteredUnitPriceMinor: 100000 }],
      });
    expect(customDraft.status).toBe(201);
    const customDraftId = customDraft.body.data.invoice._id;
    expect(customDraft.body.data.invoice.invoiceNumber).toBeNull();
    expect(customDraft.body.data.invoice.gstMetadata.preferredInvoiceNumber).toBe('JRE-2627-000099');

    // Availability check returns true before finalization
    const availBefore = await request(app)
      .get('/api/gst-invoices/number/check?invoiceNumber=JRE-2627-000099')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(availBefore.status).toBe(200);
    expect(availBefore.body.data.available).toBe(true);

    // Preview exposes preferred custom invoice number
    const previewBefore = await request(app)
      .get(`/api/gst-invoices/${customDraftId}/preview`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(previewBefore.status).toBe(200);
    expect(previewBefore.body.data.preview.invoice.invoiceNumber).toBe('JRE-2627-000099');

    // Finalize assigns the custom number cleanly
    const finCustom = await request(app)
      .post(`/api/gst-invoices/${customDraftId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ customInvoiceNumber: 'JRE-2627-000099' });
    expect(finCustom.status).toBe(200);
    expect(finCustom.body.data.invoice.invoiceNumber).toBe('JRE-2627-000099');

    // Availability check returns false after finalization
    const availAfter = await request(app)
      .get('/api/gst-invoices/number/check?invoiceNumber=JRE-2627-000099')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(availAfter.status).toBe(200);
    expect(availAfter.body.data.available).toBe(false);

    // Attempting to finalize a second draft with the already-used custom number fails with 409
    const dupDraft = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-09-10',
        customerId: customerIntra._id.toString(),
        selectedBankAccountId: bankAcc._id.toString(),
        items: [{ description: 'Dup Check', quantity: 1, enteredUnitPriceMinor: 50000 }],
      });
    const dupFin = await request(app)
      .post(`/api/gst-invoices/${dupDraft.body.data.invoice._id}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({ customInvoiceNumber: 'JRE-2627-000099' });
    expect(dupFin.status).toBe(409);
    expect(dupFin.body.error.code).toBe('INVOICE_NUMBER_ALREADY_EXISTS');
  });
});
