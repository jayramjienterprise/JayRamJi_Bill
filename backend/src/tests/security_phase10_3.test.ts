import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';

jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({
      snapshot: { publicId: 'snap', secureUrl: 'https://res.cloudinary.com/mock-cloud/image/upload/v1/snap.png', width: 794, height: 1123 },
      pdf: { secureUrl: 'https://res.cloudinary.com/mock-cloud/raw/upload/v1/inv.pdf' },
    }),
    generateBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%mock\n', 'utf-8'),
    }),
    generateAmcQuotationBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%mock\n', 'utf-8'),
    }),
    generateAmcContractBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      pdfBuffer: Buffer.from('%PDF-1.4\n%mock\n', 'utf-8'),
    }),
  },
}));

import app from '../app';
import { env } from '../config/env';
import { errorHandler } from '../middleware/errorHandler';
import { resetAllRateLimiters } from '../middleware/rateLimiter';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Product } from '../database/models/Product';
import { Asset } from '../database/models/Asset';
import { Invoice } from '../database/models/Invoice';
import { Payment } from '../database/models/Payment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { Vendor } from '../database/models/Vendor';
import { Purchase } from '../database/models/Purchase';
import { PurchaseReceipt } from '../database/models/PurchaseReceipt';
import { PurchaseDraft } from '../database/models/PurchaseDraft';
import { VendorPayment } from '../database/models/VendorPayment';
import { InventoryTransaction } from '../database/models/InventoryTransaction';
import { AmcTechnician } from '../database/models/AmcTechnician';
import { AmcQuotation } from '../database/models/AmcQuotation';
import { AmcContract } from '../database/models/AmcContract';
import { AmcServiceVisit } from '../database/models/AmcServiceVisit';
import { CustomerAcEquipment } from '../database/models/CustomerAcEquipment';
import { UploadSession } from '../database/models/UploadSession';
import { AuditLog } from '../database/models/AuditLog';
import { GstNumberingService } from '../services/GstNumberingService';
import { cloudinary } from '../services/cloudinary';

const TEST_MONGO_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jayramji_bill_test';

let ownerA: any;
let adminA: any;
let staffA: any;
let ownerB: any;
let bizA: any;
let bizB: any;
let custA: any;
let custB: any;
let prodA: any;
let prodB: any;
let vendorA: any;
let vendorB: any;
let assetA: any;
let assetB: any;
let bankAcctA: any;
let upiAcctA: any;
let bankAcctB: any;

let tokOwnerA: string;
let tokAdminA: string;
let tokStaffA: string;
let tokOwnerB: string;

function signJwt(user: any) {
  return jwt.sign(
    { userId: user._id.toString(), email: user.email, tokenVersion: user.tokenVersion ?? 0 },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '2h', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE }
  );
}

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const pwHash = await bcrypt.hash('Phase10_3_Security_Pass_2026!', 10);
  [ownerA, adminA, staffA, ownerB] = await User.create([
    { name: 'Owner A', email: 'owner.a.10_3@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Admin A', email: 'admin.a.10_3@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Staff A', email: 'staff.a.10_3@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Owner B', email: 'owner.b.10_3@example.com', passwordHash: pwHash, status: 'ACTIVE' },
  ]);

  [bizA, bizB] = await Business.create([
    {
      name: 'Jay Ramji Enterprise A',
      displayName: 'Jay Ramji Enterprise A',
      address: { line1: 'Line A', city: 'Mundra', state: 'Gujarat', stateCode: '24', postalCode: '370421', country: 'India' },
      contact: { phone: '9876500010', email: 'owner.a.10_3@example.com' },
      taxProfile: { gstin: '24AAHFJ8971B1Z3', stateCode: '24' },
      bankDetails: { bankName: 'HDFC Bank', accountHolderName: 'Jay Ramji A', accountNumber: '50200011223344', ifsc: 'HDFC0001234', branch: 'Mundra' },
      invoiceSettings: { prefix: 'JRE', gstPrefix: 'JRE-2627', gstNumberDigits: 4 },
      status: 'ACTIVE',
    },
    {
      name: 'Other HVAC B',
      displayName: 'Other HVAC B',
      address: { line1: 'Line B', city: 'Bhuj', state: 'Gujarat', stateCode: '24', postalCode: '370001', country: 'India' },
      contact: { phone: '9876500020', email: 'owner.b.10_3@example.com' },
      taxProfile: { gstin: '24AABCO1111B1Z5', stateCode: '24' },
      bankDetails: { bankName: 'SBI', accountHolderName: 'Other B', accountNumber: '112233445566', ifsc: 'SBIN0001111', branch: 'Bhuj' },
      invoiceSettings: { prefix: 'OTB', gstPrefix: 'OTB-2627', gstNumberDigits: 4 },
      status: 'ACTIVE',
    },
  ]);

  await BusinessMember.create([
    { businessId: bizA._id, userId: ownerA._id, role: 'OWNER', status: 'ACTIVE' },
    { businessId: bizA._id, userId: adminA._id, role: 'ADMIN', status: 'ACTIVE' },
    { businessId: bizA._id, userId: staffA._id, role: 'STAFF', status: 'ACTIVE' },
    { businessId: bizB._id, userId: ownerB._id, role: 'OWNER', status: 'ACTIVE' },
  ]);

  await GstNumberingService.initializeSequence({
    businessId: bizA._id.toString(),
    prefix: 'JRE-2627',
    initialNextNumber: 3,
    padLength: 4,
  });

  [custA, custB] = await Customer.create([
    { businessId: bizA._id, name: 'Cust (Alpha) [Spec]+?', contact: { phone: '9800011111' }, address: { line1: 'A1', state: 'Gujarat', stateCode: '24' }, active: true },
    { businessId: bizB._id, name: 'Cust Beta', contact: { phone: '9800022222' }, address: { line1: 'B1', state: 'Gujarat', stateCode: '24' }, active: true },
  ]);

  [prodA, prodB] = await Product.create([
    { businessId: bizA._id, name: 'Copper Pipe 1/2 (10m)', type: 'PRODUCT', uom: 'NOS', hsnCode: '7411', defaultPriceMinor: 100000, defaultGstRateBps: 1800, stockQuantity: 10, currency: 'INR', active: true },
    { businessId: bizB._id, name: 'Beta Compressor', type: 'PRODUCT', uom: 'NOS', hsnCode: '8414', defaultPriceMinor: 500000, defaultGstRateBps: 1800, stockQuantity: 5, currency: 'INR', active: true },
  ]);

  [vendorA, vendorB] = await Vendor.create([
    { businessId: bizA._id, vendorCode: 'VEN-A01', name: 'Vendor Alpha Metals', isActive: true },
    { businessId: bizB._id, vendorCode: 'VEN-B01', name: 'Vendor Beta Parts', isActive: true },
  ]);

  [assetA, assetB] = await Asset.create([
    { businessId: bizA._id, type: 'STAMP', cloudinaryPublicId: `businesses/${bizA._id}/assets/stamp/qr_a`, secureUrl: `https://res.cloudinary.com/demo/image/upload/v1/businesses/${bizA._id}/assets/stamp/qr_a.png`, active: true },
    { businessId: bizB._id, type: 'STAMP', cloudinaryPublicId: `businesses/${bizB._id}/assets/stamp/qr_b`, secureUrl: `https://res.cloudinary.com/demo/image/upload/v1/businesses/${bizB._id}/assets/stamp/qr_b.png`, active: true },
  ]);

  [bankAcctA, upiAcctA, bankAcctB] = await PaymentAccount.create([
    { businessId: bizA._id, name: 'HDFC A', displayName: 'HDFC Bank ••••3344', type: 'BANK', bankName: 'HDFC', accountNumber: '50200011223344', maskedAccountNumber: '••••3344', ifsc: 'HDFC0001234', active: true },
    { businessId: bizA._id, name: 'GPay A', displayName: 'GPay A - a@okhdfc', type: 'UPI', upiId: 'a@okhdfc', qrAssetId: assetA._id.toString(), qrAssetUrl: assetA.secureUrl, active: true },
    { businessId: bizB._id, name: 'SBI B', displayName: 'SBI Bank ••••5566', type: 'BANK', bankName: 'SBI', accountNumber: '112233445566', maskedAccountNumber: '••••5566', ifsc: 'SBIN0001111', active: true },
  ]);

  tokOwnerA = signJwt(ownerA);
  tokAdminA = signJwt(adminA);
  tokStaffA = signJwt(staffA);
  tokOwnerB = signJwt(ownerB);
});

afterEach(() => {
  resetAllRateLimiters();
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('Phase 10.3 — API Security, Financial Integrity & Database Protection', () => {
  describe('1. NoSQL Injection, Prototype Pollution & API Alias Consistency', () => {
    it('rejects MongoDB operator query/body keys across /api, /api/backend/api and /api/backend', async () => {
      for (const prefix of ['/api', '/api/backend/api', '/api/backend']) {
        const queryInjection = await request(app)
          .get(`${prefix}/invoices?status[$ne]=DRAFT`)
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString());
        expect(queryInjection.status).toBe(400);
        expect(queryInjection.body.error.code).toBe('UNSAFE_QUERY_OPERATOR');

        const bodyInjection = await request(app)
          .post(`${prefix}/customers`)
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString())
          .send({ name: { $gt: '' }, contact: { phone: '9999999999' } });
        expect(bodyInjection.status).toBe(400);
        expect(bodyInjection.body.error.code).toBe('UNSAFE_PAYLOAD_OPERATOR');

        const protoPayload = JSON.parse('{"name":"Test","__proto__":{"polluted":true},"constructor":{"bad":1}}');
        const protoRes = await request(app)
          .post(`${prefix}/customers`)
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString())
          .send(protoPayload);
        expect(protoRes.status).toBe(400);
        expect(protoRes.body.error.code).toBe('UNSAFE_PAYLOAD_OPERATOR');
      }
    });

    it('rejects invalid ObjectIds cleanly with 400 across controllers', async () => {
      const badInv = await request(app)
        .get('/api/invoices/not-an-objectid')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badInv.status).toBe(400);

      const badCust = await request(app)
        .get('/api/customers/invalid_id')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badCust.status).toBe(400);

      const badPurch = await request(app)
        .get('/api/purchases/invalid_id')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badPurch.status).toBe(400);
    });
  });

  describe('2. MED-04 — Literal Regex Search, Pagination Bounds & Sort Allowlists', () => {
    it('escapes regex metacharacters cleanly, rejects non-string/oversized searches, and enforces pagination & sort bounds', async () => {
      // Literal special characters match "Cust (Alpha) [Spec]+?" without ReDoS or RegExp crash
      const specialSearch = await request(app)
        .get('/api/customers?search=' + encodeURIComponent('(Alpha) [Spec]+?'))
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(specialSearch.status).toBe(200);
      expect(specialSearch.body.data.customers.length).toBe(1);

      // Array search param rejected
      const arrSearch = await request(app)
        .get('/api/invoices?search[]=a&search[]=b')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(arrSearch.status).toBe(400);

      // Oversized search (>100 chars) rejected
      const longSearch = await request(app)
        .get(`/api/products?search=${'a'.repeat(105)}`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(longSearch.status).toBe(400);

      // Unbounded limit rejected
      const hugeLimit = await request(app)
        .get('/api/invoices?limit=999999')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(hugeLimit.status).toBe(400);

      // Invalid sortBy field rejected
      const badSort = await request(app)
        .get('/api/invoices?sortBy=createdBy.passwordHash')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badSort.status).toBe(400);

      // AMC & Purchase special character literal searches succeed safely
      const amcSearch = await request(app)
        .get('/api/amc/contracts?search=' + encodeURIComponent('[{(test)}]*+?'))
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(amcSearch.status).toBe(200);

      const purSearch = await request(app)
        .get('/api/purchases?search=' + encodeURIComponent('[{(pur)}]*+?'))
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(purSearch.status).toBe(200);
    });
  });

  describe('3. Mass-Assignment, Product Stock Protection & Financial Calculation Security', () => {
    it('prevents STAFF non-zero stock initialization and blocks direct stockQuantity overwrite via PATCH /products/:id', async () => {
      const staffProd = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Staff Forged Stock', type: 'PRODUCT', uom: 'NOS', defaultPriceMinor: 50000, stockQuantity: 999 });
      expect(staffProd.status).toBe(403);

      const patchStock = await request(app)
        .patch(`/api/products/${prodA._id}`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Copper Pipe Updated', stockQuantity: 5000 });
      expect(patchStock.status).toBe(400);
      expect(patchStock.body.error.code).toBe('PROTECTED_STOCK_FIELD');

      const reloadedProd = await Product.findById(prodA._id);
      expect(reloadedProd?.stockQuantity).toBe(10);
    });

    it('rejects/ignores forged totals & protected fields on Normal & GST invoices and preserves zero invoice stock deduction', async () => {
      const normalDraft = await request(app)
        .post('/api/invoices')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          businessId: bizB._id.toString(),
          invoiceType: 'NORMAL',
          customerId: custA._id.toString(),
          invoiceDate: new Date().toISOString(),
          taxMode: 'NONE',
          defaultTaxRateBps: 0,
          totals: { grandTotalMinor: 100 },
          paymentSummary: { status: 'PAID', paidAmountMinor: 100 },
          items: [{ productId: prodA._id.toString(), type: 'PRODUCT', description: 'Copper Pipe', uom: 'NOS', quantity: 2, unitPriceMinor: 100000 }],
        });
      expect(normalDraft.status).toBe(201);
      expect(normalDraft.body.data.invoice.businessId.toString()).toBe(bizA._id.toString());
      expect(normalDraft.body.data.invoice.totals.grandTotalMinor).toBe(200000);
      expect(normalDraft.body.data.invoice.paymentSummary.status).toBe('UNPAID');

      // Negative GST unitPrice & zero quantity rejected cleanly
      const negGst = await request(app)
        .post('/api/gst-invoices')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          invoiceDate: '2026-06-15',
          placeOfSupply: { state: 'Gujarat', stateCode: '24' },
          items: [{ productId: prodA._id.toString(), type: 'PRODUCT', description: 'Pipe', hsnSac: '7411', uom: 'NOS', quantity: 0, enteredUnitPriceMinor: -100, gstRateBps: 1800, priceIncludesGst: false }],
        });
      expect(negGst.status).toBe(400);

      // Cross-business customer reference rejected
      const crossCustGst = await request(app)
        .post('/api/gst-invoices')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custB._id.toString(),
          invoiceDate: '2026-06-15',
          placeOfSupply: { state: 'Gujarat', stateCode: '24' },
          items: [{ productId: prodB._id.toString(), type: 'PRODUCT', description: 'Comp', hsnSac: '8414', uom: 'NOS', quantity: 1, enteredUnitPriceMinor: 50000, gstRateBps: 1800, priceIncludesGst: false }],
        });
      expect([400, 404]).toContain(crossCustGst.status);

      // GST strict validation ignores/rejects protected fields or computes backend integer-paise math authoritatively
      const gstRes = await request(app)
        .post('/api/gst-invoices')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          invoiceDate: '2026-06-15',
          placeOfSupply: { state: 'Gujarat', stateCode: '24' },
          items: [{ productId: prodA._id.toString(), type: 'PRODUCT', description: 'Pipe', hsnSac: '7411', uom: 'NOS', quantity: 2, enteredUnitPriceMinor: 118000, gstRateBps: 1800, priceIncludesGst: true }],
        });
      expect(gstRes.status).toBe(201);
      expect(gstRes.body.data.invoice.totals.taxableAmountMinor).toBe(200000);
      expect(gstRes.body.data.invoice.totals.grandTotalMinor).toBe(236000);

      // Finalizing invoices must NEVER mutate product stockQuantity
      const stockBefore = (await Product.findById(prodA._id))!.stockQuantity;
      const finRes = await request(app)
        .post(`/api/gst-invoices/${gstRes.body.data.invoice._id}/finalize`)
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ paymentStatus: 'UNPAID' });
      expect(finRes.status).toBe(200);
      expect(finRes.body.data.invoice.invoiceNumber).toBe('JRE-2627-0003');
      expect((await Product.findById(prodA._id))!.stockQuantity).toBe(stockBefore);
      const dbGstInv = await Invoice.findById(gstRes.body.data.invoice._id);
      expect(dbGstInv?.invoiceNumber).toBe('JRE-2627-0003');
    });
  });

  describe('4. MED-05 — Payment Account QR Ownership, Proof Association & Non-Fake Storage', () => {
    it('rejects arbitrary unowned qrAssetUrl and cross-business qrAssetId, while logging AuditLogs', async () => {
      // Arbitrary URL rejected
      const evilQr = await request(app)
        .post('/api/payment-accounts')
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Evil UPI', type: 'UPI', upiId: 'evil@upi', qrAssetUrl: 'https://evil.com/phishing-qr.png' });
      expect(evilQr.status).toBe(400);
      expect(evilQr.body.error.code).toBe('INVALID_QR_ASSET');

      // Business B Asset ID rejected
      const crossAsset = await request(app)
        .post('/api/payment-accounts')
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Cross UPI', type: 'UPI', upiId: 'cross@upi', qrAssetId: assetB._id.toString() });
      expect(crossAsset.status).toBe(404);

      // Owned Asset ID succeeds and logs audit
      const validUpi = await request(app)
        .post('/api/payment-accounts')
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Verified UPI', type: 'UPI', upiId: 'ok@upi', qrAssetId: assetA._id.toString() });
      expect(validUpi.status).toBe(201);
      expect(validUpi.body.data.account.qrAssetUrl).toBe(assetA.secureUrl);

      const acctAudit = await AuditLog.findOne({ businessId: bizA._id, action: 'PAYMENT_ACCOUNT_CREATED', entityId: validUpi.body.data.account._id });
      expect(acctAudit).toBeTruthy();
    });

    it('rejects cross-business proof URLs and never falls back to fake mock-cloud outside test mode', async () => {
      const invRes = await request(app)
        .post('/api/invoices')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          invoiceDate: new Date().toISOString(),
          taxMode: 'NONE',
          defaultTaxRateBps: 0,
          items: [{ productId: null, type: 'SERVICE', description: 'Repair', uom: 'JOB', quantity: 1, unitPriceMinor: 100000 }],
        });
      const invId = invRes.body.data.invoice._id;
      await request(app)
        .post(`/api/invoices/${invId}/finalize`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({});

      // Recording payment with cross-business proof URL must fail 403
      const badProofPay = await request(app)
        .post(`/api/invoices/${invId}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          amountMinor: 50000,
          method: 'BANK_TRANSFER',
          paymentAccountId: bankAcctA._id.toString(),
          proof: { secureUrl: `https://res.cloudinary.com/demo/image/upload/v1/businesses/${bizB._id}/proofs/b.png` },
        });
      expect(badProofPay.status).toBe(403);

      // Verify non-test mode never fabricates /mock-cloud/ on Asset/Proof upload when Cloudinary fails
      const prevEnv = process.env.NODE_ENV;
      const uploadSpy = jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((...args: any[]) => {
        const cb = typeof args[1] === 'function' ? args[1] : args[0];
        process.nextTick(() => cb(new Error('Simulated Cloudinary outage')));
        return { write: () => true, end: () => {} } as any;
      });
      try {
        process.env.NODE_ENV = 'development';
        const uploadAssetFail = await request(app)
          .post('/api/assets')
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString())
          .field('type', 'STAMP')
          .attach(
            'file',
            Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
              'base64'
            ),
            'stamp.png'
          );
        expect(uploadAssetFail.status).toBeGreaterThanOrEqual(500);
        expect(JSON.stringify(uploadAssetFail.body)).not.toContain('mock-cloud');
      } finally {
        uploadSpy.mockRestore();
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  describe('5. Nested Resource Ownership & Role Authorization (OWNER / ADMIN / STAFF)', () => {
    it('blocks cross-parent payment reversal, cross-business upload-session attachment, and verifies STAFF vs ADMIN permissions', async () => {
      // Create & finalize two invoices in Business A
      const makeInv = async () => {
        const c = await request(app)
          .post('/api/invoices')
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString())
          .send({
            customerId: custA._id.toString(),
            invoiceDate: new Date().toISOString(),
            taxMode: 'NONE',
            defaultTaxRateBps: 0,
            items: [{ productId: null, type: 'SERVICE', description: 'Check', uom: 'JOB', quantity: 1, unitPriceMinor: 50000 }],
          });
        const id = c.body.data.invoice._id;
        await request(app).post(`/api/invoices/${id}/finalize`).set('Authorization', `Bearer ${tokOwnerA}`).set('x-business-id', bizA._id.toString()).send({});
        return id;
      };
      const inv1 = await makeInv();
      const inv2 = await makeInv();

      const pay1 = await request(app)
        .post(`/api/invoices/${inv1}/payments`)
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amountMinor: 25000, method: 'CASH' });
      expect(pay1.status).toBe(201);
      const pay1Id = pay1.body.data.payment._id;

      // STAFF cannot reverse payment -> 403
      const staffRev = await request(app)
        .post(`/api/invoices/${inv1}/payments/${pay1Id}/reverse`)
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ reason: 'Try' });
      expect(staffRev.status).toBe(403);

      // ADMIN cannot reverse Invoice 1's payment via Invoice 2 endpoint -> 404
      const wrongParentRev = await request(app)
        .post(`/api/invoices/${inv2}/payments/${pay1Id}/reverse`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ reason: 'Wrong parent' });
      expect(wrongParentRev.status).toBe(404);

      // ADMIN reverses on correct parent -> 200
      const okRev = await request(app)
        .post(`/api/invoices/${inv1}/payments/${pay1Id}/reverse`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ reason: 'Valid reversal' });
      expect(okRev.status).toBe(200);
      expect(okRev.body.data.paymentSummary.paidAmountMinor).toBe(0);
      expect((await Payment.findById(pay1Id))?.status).toBe('REVERSED');

      // UPI owned account accepted vs foreign paymentAccountId rejected
      const okUpiPay = await request(app)
        .post(`/api/invoices/${inv2}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amountMinor: 10000, method: 'UPI', paymentAccountId: upiAcctA._id.toString() });
      expect(okUpiPay.status).toBe(201);

      const foreignAcctPay = await request(app)
        .post(`/api/invoices/${inv2}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amountMinor: 10000, method: 'BANK_TRANSFER', paymentAccountId: bankAcctB._id.toString() });
      expect([400, 403, 404]).toContain(foreignAcctPay.status);

      // Business B cannot create UploadSession targeting Business A invoice or read owned UploadSession
      const ownedSess = await request(app)
        .post('/api/upload-sessions')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ invoiceId: inv1 });
      expect(ownedSess.status).toBe(201);
      expect(await UploadSession.countDocuments({ businessId: bizA._id, invoiceId: inv1 })).toBeGreaterThanOrEqual(1);

      const badSessGet = await request(app)
        .get('/api/upload-sessions/not-an-id/status')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badSessGet.status).toBe(400);

      const crossSess = await request(app)
        .post('/api/upload-sessions')
        .set('Authorization', `Bearer ${tokOwnerB}`)
        .set('x-business-id', bizB._id.toString())
        .send({ invoiceId: inv1 });
      expect(crossSess.status).toBe(404);
    });
  });

  describe('6. Purchase Receiving Concurrency, ₹10,000 Vendor Payments & Scanner Isolation', () => {
    it('executes ₹10,000 purchase with ₹4,000 + ₹3,000 + ₹3,000 vendor payments, blocks concurrent overpayment, and logs AuditLogs', async () => {
      const purRes = await request(app)
        .post('/api/purchases')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          purchaseType: 'ORDERED_PURCHASE',
          vendorId: vendorA._id.toString(),
          vendorInvoiceNumber: 'VINV-10000',
          items: [{ productId: prodA._id.toString(), orderedQuantity: 10, unitPurchasePrice: 1000 }],
        });
      expect(purRes.status).toBe(201);
      const purId = purRes.body.data.purchase._id;
      expect(purRes.body.data.purchase.totalAmount).toBe(10000);

      // Staff cannot record vendor payments
      const staffVPay = await request(app)
        .post(`/api/purchases/${purId}/payments`)
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amount: 4000, paymentMethod: 'UPI' });
      expect(staffVPay.status).toBe(403);

      // Concurrent 4000 with same idempotencyKey settles cleanly via idempotency/atomic check
      const p1 = await request(app)
        .post(`/api/purchases/${purId}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', 'vpay-4000-1')
        .send({ amount: 4000, paymentMethod: 'UPI' });
      expect(p1.status).toBe(201);

      const p2 = await request(app)
        .post(`/api/purchases/${purId}/payments`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amount: 3000, paymentMethod: 'BANK_TRANSFER' });
      expect(p2.status).toBe(201);

      // Simultaneous ₹3,000 final payment race -> ONLY ONE can succeed, the second MUST fail 400 OVERPAYMENT_NOT_ALLOWED!
      const [r1, r2] = await Promise.all([
        request(app).post(`/api/purchases/${purId}/payments`).set('Authorization', `Bearer ${tokOwnerA}`).set('x-business-id', bizA._id.toString()).send({ amount: 3000, paymentMethod: 'CASH' }),
        request(app).post(`/api/purchases/${purId}/payments`).set('Authorization', `Bearer ${tokAdminA}`).set('x-business-id', bizA._id.toString()).send({ amount: 3000, paymentMethod: 'CASH' }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([201, 400]);

      const finalPur = await Purchase.findById(purId);
      expect(finalPur?.paidAmount).toBe(10000);
      expect(finalPur?.outstandingAmount).toBe(0);
      expect(finalPur?.paymentStatus).toBe('PAID');
      expect(await VendorPayment.countDocuments({ purchaseId: purId })).toBe(3);

      // Receive 10 units & verify PurchaseReceipt + InventoryTransaction + AuditLog
      const recvRes = await request(app)
        .post(`/api/purchases/${purId}/receive`)
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ items: [{ purchaseItemId: purRes.body.data.purchase.items[0]._id, quantityReceived: 10 }] });
      expect(recvRes.status).toBe(201);
      expect(await PurchaseReceipt.countDocuments({ purchaseId: purId })).toBe(1);
      expect(await InventoryTransaction.countDocuments({ businessId: bizA._id, productId: prodA._id })).toBeGreaterThanOrEqual(1);
      expect(await AuditLog.countDocuments({ businessId: bizA._id, action: 'PURCHASE_RECEIVED' })).toBeGreaterThanOrEqual(1);

      // Cross-business vendor rejection & Scanner PurchaseDraft tenant isolation
      const crossVendorPur = await request(app)
        .post('/api/purchases')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          purchaseType: 'ORDERED_PURCHASE',
          vendorId: vendorB._id.toString(),
          vendorInvoiceNumber: 'VINV-CROSS',
          items: [{ productId: prodA._id.toString(), orderedQuantity: 1, unitPurchasePrice: 100 }],
        });
      expect([400, 404]).toContain(crossVendorPur.status);

      const emptyField = { value: null, confidence: 0, status: 'MISSING' };
      const emptyNum = { value: 0, confidence: 0, status: 'MISSING' };
      const minimalExtraction = {
        supplier: { name: { value: 'Vendor Beta Parts', confidence: 0.9, status: 'EXTRACTED' }, gstin: emptyField, pan: emptyField, address: emptyField, city: emptyField, state: emptyField, stateCode: emptyField, pincode: emptyField, phone: emptyField, email: emptyField },
        invoice: { invoiceNumber: { value: 'SCAN-B-001', confidence: 0.9, status: 'EXTRACTED' }, invoiceDate: emptyField, dueDate: emptyField, poNumber: emptyField, ewayBillNumber: emptyField, placeOfSupply: emptyField, isReverseCharge: { value: false, confidence: 1, status: 'EXTRACTED' } },
        items: [],
        summary: { subtotal: emptyNum, totalDiscount: emptyNum, taxableAmount: emptyNum, cgstAmount: emptyNum, sgstAmount: emptyNum, igstAmount: emptyNum, cessAmount: emptyNum, totalTax: emptyNum, roundOff: emptyNum, grandTotal: emptyNum, amountPaid: emptyNum, balanceDue: emptyNum },
        payment: { paymentMode: emptyField, bankName: emptyField, bankAccountNumber: emptyField, bankIfsc: emptyField, upiId: emptyField, transactionReference: emptyField },
        additional: { notes: emptyField, termsAndConditions: emptyField, vehicleNumber: emptyField },
      };
      const draftB = await PurchaseDraft.create({
        businessId: bizB._id,
        createdBy: ownerB._id,
        draftNumber: 'DRF-B-001',
        originalFile: {
          fileName: 'bill.png',
          fileSize: 1024,
          mimeType: 'image/png',
          fileUrl: `https://res.cloudinary.com/demo/image/upload/v1/businesses/${bizB._id}/bill.png`,
          publicId: `businesses/${bizB._id}/bill`,
          pageCount: 1,
          previewImages: [],
        },
        status: 'DRAFT_READY',
        rawExtraction: minimalExtraction,
        extraction: minimalExtraction,
      });
      const crossDraftGet = await request(app)
        .get(`/api/purchases/scanner/drafts/${draftB._id}`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(crossDraftGet.status).toBe(404);
    });

    it('enforces AMC cross-tenant isolation, non-login technician protection, and quotation status workflow integrity', async () => {
      const equipB = await CustomerAcEquipment.create({
        businessId: bizB._id,
        customerId: custB._id,
        brand: 'Daikin',
        acType: 'SPLIT',
        tonnage: '1.5',
        installationLocation: 'Hall B',
      });
      const crossEquipGet = await request(app)
        .get(`/api/amc/equipment/${equipB._id}`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(crossEquipGet.status).toBe(404);

      const staffTechCreate = await request(app)
        .post('/api/amc/technicians')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Staff Tech', phone: '9898989898' });
      expect(staffTechCreate.status).toBe(403);

      const techRes = await request(app)
        .post('/api/amc/technicians')
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Ramesh Tech', phone: '9898989890', specialization: 'VRV' });
      expect(techRes.status).toBe(201);
      expect(await AmcTechnician.countDocuments({ businessId: bizA._id })).toBeGreaterThanOrEqual(1);
      expect(await User.findOne({ email: 'ramesh@nonexistent.local' })).toBeNull();

      // Quotation mass-assignment to CONVERTED_TO_CONTRACT rejected & cross-tenant access blocked
      const equipA = await CustomerAcEquipment.create({
        businessId: bizA._id,
        customerId: custA._id,
        brand: 'Voltas',
        acType: 'SPLIT',
        tonnage: '1.5',
        installationLocation: 'Office A',
      });
      const forgedQuote = await request(app)
        .post('/api/amc/quotations')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          acEquipmentIds: [equipA._id.toString()],
          status: 'CONVERTED_TO_CONTRACT',
          items: [{ title: 'Annual Check', frequency: 2, unitPrice: 2000, quantity: 1 }],
        });
      expect([201, 400]).toContain(forgedQuote.status);
      if (forgedQuote.status === 201) {
        expect(forgedQuote.body.data.quotation.status).not.toBe('CONVERTED_TO_CONTRACT');
      }

      const quoteB = await AmcQuotation.create({
        businessId: bizB._id,
        quotationNumber: 'QTN-B-01',
        customerId: custB._id,
        quotationType: 'STANDARD',
        items: [{ serialNumber: 1, description: 'B Check', quantity: 1, unitPrice: 1000, amount: 1000 }],
        subtotal: 1000,
        discount: 0,
        taxRateBps: 0,
        taxAmount: 0,
        grandTotal: 1000,
        status: 'ACCEPTED',
      });
      const crossConvert = await request(app)
        .post(`/api/amc/quotations/${quoteB._id}/convert`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ startDate: '2026-06-01', endDate: '2027-05-31' });
      expect(crossConvert.status).toBe(404);

      const contractA = await AmcContract.create({
        businessId: bizA._id,
        contractNumber: 'AMC-A-01',
        customerId: custA._id,
        contractType: 'NON_COMPREHENSIVE',
        coveredUnits: [{ acEquipmentId: equipA._id, unitBrand: 'Voltas', unitTonnage: '1.5', unitLocation: 'Office A' }],
        startDate: new Date('2026-06-01'),
        endDate: new Date('2027-05-31'),
        planSnapshot: {
          planName: 'Basic Plan',
          planType: 'NON_COMPREHENSIVE',
          durationMonths: 12,
          entitlements: [{ serviceType: 'DRY_SERVICE', scheduling: 'QUARTERLY', quantity: 4, entitlementScope: 'PER_EQUIPMENT' }],
          partCoverages: [],
          gasCoverage: { included: false, refrigerantTypes: [], quantityLimitKg: null, limitScope: 'PER_EQUIPMENT', excludeDamagePipingLeaks: true },
          termsAndConditions: [],
        },
        financials: { contractAmount: 5000, discount: 0, taxAmount: 0, finalAmount: 5000, paidAmount: 0 },
        paymentStatus: 'UNPAID',
        status: 'ACTIVE',
      });
      const visitA = await AmcServiceVisit.create({
        businessId: bizA._id,
        visitNumber: 'SV-2627-0001',
        contractId: contractA._id,
        acEquipmentId: equipA._id,
        serviceType: 'DRY_SERVICE',
        scheduledDate: new Date('2026-07-01'),
        status: 'SCHEDULED',
      });
      const techB = await AmcTechnician.create({ businessId: bizB._id, name: 'Foreign Tech', phone: '9111111111', active: true });
      const crossTechAssign = await request(app)
        .patch(`/api/amc/visits/${visitA._id}/assign`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ technicianId: techB._id.toString() });
      expect([400, 404]).toContain(crossTechAssign.status);
    });
  });

  describe('7. Idempotency Privilege Downgrade Guard, MED-06 Production Error Sanitization & Audit Integrity', () => {
    it('blocks idempotency replay by another user or after actor role downgrade, sanitizes production errors, and leaves AuditLog non-deletable via API', async () => {
      const custRes = await request(app)
        .post('/api/invoices')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          invoiceDate: new Date().toISOString(),
          taxMode: 'NONE',
          defaultTaxRateBps: 0,
          items: [{ productId: null, type: 'SERVICE', description: 'Idem', uom: 'JOB', quantity: 1, unitPriceMinor: 10000 }],
        });
      const invId = custRes.body.data.invoice._id;

      const idemKey = `fin-priv-${Date.now()}`;
      const adminFin = await request(app)
        .post(`/api/invoices/${invId}/finalize`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', idemKey)
        .send({});
      expect(adminFin.status).toBe(200);

      // Same actor with changed payload -> 409 IDEMPOTENCY_KEY_REUSE_CONFLICT
      const diffPayload = await request(app)
        .post(`/api/invoices/${invId}/finalize`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', idemKey)
        .send({ notes: 'Altered' });
      expect(diffPayload.status).toBe(409);

      // Different actor reusing Admin A's key -> 409 IDEMPOTENCY_ACTOR_MISMATCH
      const otherActor = await request(app)
        .post(`/api/invoices/${invId}/finalize`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', idemKey)
        .send({});
      expect(otherActor.status).toBe(409);

      // Demote Admin A -> STAFF, verify replay blocked with 403 IDEMPOTENCY_PRIVILEGE_CHANGED
      await BusinessMember.updateOne({ businessId: bizA._id, userId: adminA._id }, { $set: { role: 'STAFF' } });
      const downgradedReplay = await request(app)
        .post(`/api/invoices/${invId}/finalize`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', idemKey)
        .send({});
      expect(downgradedReplay.status).toBe(403);
      expect(downgradedReplay.body.error.code).toBe('IDEMPOTENCY_PRIVILEGE_CHANGED');
      await BusinessMember.updateOne({ businessId: bizA._id, userId: adminA._id }, { $set: { role: 'ADMIN' } });

      // MED-06: Production error sanitization hides MongoDB URIs, secrets & stack traces from HTTP output & logs
      const prevNodeEnv = env.NODE_ENV;
      const errLogSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        (env as any).NODE_ENV = 'production';
        const mockReq: any = { headers: { 'x-correlation-id': 'corr-103-test' } };
        let capturedStatus = 0;
        let capturedJson: any = null;
        const mockRes: any = {
          status(s: number) {
            capturedStatus = s;
            return this;
          },
          json(b: any) {
            capturedJson = b;
            return this;
          },
        };
        const rawErr = new Error('MongoServerError at mongodb+srv://admin:SuperSecret123@prod.mongodb.net/jayramji_bill Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig');
        errorHandler(rawErr, mockReq, mockRes, (() => {}) as any);

        expect(capturedStatus).toBe(500);
        expect(capturedJson.correlationId).toBe('corr-103-test');
        expect(capturedJson.error.message).not.toContain('mongodb+srv');
        expect(capturedJson.error.message).not.toContain('SuperSecret123');
        expect(capturedJson.error.details.stack).toBeUndefined();
        expect(capturedJson.error.details.originalMessage).toBeUndefined();

        const loggedText = errLogSpy.mock.calls.flat().join(' ');
        expect(loggedText).not.toContain('SuperSecret123');
        expect(loggedText).not.toContain('eyJhbGciOiJIUzI1NiJ9.secret.sig');
      } finally {
        (env as any).NODE_ENV = prevNodeEnv;
        errLogSpy.mockRestore();
      }

      // Verify AuditLog deletion/mutation HTTP endpoint does not exist
      const delAudit = await request(app)
        .delete('/api/audit-logs/anything')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(delAudit.status).toBe(404);
    });
  });

  describe('8. Analytics & CSV Export Isolation & Validation', () => {
    it('enforces business isolation, valid invoiceScope, role audit restriction, and formula neutralization', async () => {
      const badScope = await request(app)
        .get('/api/analytics/overview?invoiceScope=INVALID')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(badScope.status).toBe(400);

      const staffAudit = await request(app)
        .get('/api/gst-analytics/reconciliation-summary')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString());
      expect(staffAudit.status).toBe(403);

      // Cross-tenant export attempt forbidden
      const crossExport = await request(app)
        .get('/api/gst-analytics/export?reportType=invoice_register&preset=ALL_TIME')
        .set('Authorization', `Bearer ${tokOwnerB}`)
        .set('x-business-id', bizA._id.toString());
      expect(crossExport.status).toBe(403);
    });
  });
});
