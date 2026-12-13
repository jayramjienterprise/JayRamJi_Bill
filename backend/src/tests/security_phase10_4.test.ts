import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';

import app from '../app';
import { env } from '../config/env';
import { resetAllRateLimiters } from '../middleware/rateLimiter';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Product } from '../database/models/Product';
import { Asset } from '../database/models/Asset';
import { Invoice } from '../database/models/Invoice';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { Vendor } from '../database/models/Vendor';
import { Purchase } from '../database/models/Purchase';
import { PurchaseDraft } from '../database/models/PurchaseDraft';
import { VendorPayment } from '../database/models/VendorPayment';
import { IdempotencyKey } from '../database/models/IdempotencyKey';
import { AuditLog } from '../database/models/AuditLog';
import { GstNumberingService } from '../services/GstNumberingService';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { isAllowedTrustedAssetUrl, sanitizeDownloadFilename, fetchTrustedImageAsDataUri } from '../services/PdfSecurityHelper';
import { cloudinary, uploadBufferToCloudinary, buildAuthorizedCloudinaryDownloadUrl, isCloudinaryConfigured } from '../services/cloudinary';

const TEST_MONGO_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jayramji_bill_phase10_4_test';

const VALID_PNG_BUF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);
const VALID_JPEG_BUF = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z',
  'base64'
);

async function makeValidPdfBuffer(pages = 1): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([400, 400]);
  }
  return Buffer.from(await doc.save());
}

function signJwt(user: any) {
  return jwt.sign(
    { userId: user._id.toString(), email: user.email, tokenVersion: user.tokenVersion ?? 0 },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '2h', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE }
  );
}

let ownerA: any;
let adminA: any;
let staffA: any;
let ownerB: any;
let bizA: any;
let bizB: any;
let custA: any;
let prodA: any;
let vendorA: any;
let upiAcctA: any;
let tokOwnerA: string;
let tokAdminA: string;
let tokStaffA: string;
let tokOwnerB: string;

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const pwHash = await bcrypt.hash('Phase10_4_Upload_Security_2026!', 10);
  [ownerA, adminA, staffA, ownerB] = await User.create([
    { name: 'Owner A', email: 'owner.a.10_4@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Admin A', email: 'admin.a.10_4@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Staff A', email: 'staff.a.10_4@example.com', passwordHash: pwHash, status: 'ACTIVE' },
    { name: 'Owner B', email: 'owner.b.10_4@example.com', passwordHash: pwHash, status: 'ACTIVE' },
  ]);

  [bizA, bizB] = await Business.create([
    {
      name: 'Jay Ramji Enterprise A',
      displayName: 'Jay Ramji Enterprise A',
      address: { line1: 'Line A', city: 'Mundra', state: 'Gujarat', stateCode: '24', postalCode: '370421', country: 'India' },
      contact: { phone: '9876500010', email: 'owner.a.10_4@example.com' },
      taxProfile: { gstin: '24AAHFJ8971B1Z3', stateCode: '24' },
      bankDetails: { bankName: 'HDFC Bank', accountHolderName: 'Jay Ramji A', accountNumber: '50200011223344', ifsc: 'HDFC0001234', branch: 'Mundra' },
      invoiceSettings: { prefix: 'JRE', gstPrefix: 'JRE-2627', gstNumberDigits: 4 },
      status: 'ACTIVE',
    },
    {
      name: 'Other HVAC B',
      displayName: 'Other HVAC B',
      address: { line1: 'Line B', city: 'Bhuj', state: 'Gujarat', stateCode: '24', postalCode: '370001', country: 'India' },
      contact: { phone: '9876500020', email: 'owner.b.10_4@example.com' },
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

  custA = await Customer.create({
    businessId: bizA._id,
    name: 'Shree Ganesh Cooling',
    contact: { phone: '9800011111' },
    address: { line1: 'A1', state: 'Gujarat', stateCode: '24' },
    active: true,
  });

  prodA = await Product.create({
    businessId: bizA._id,
    name: 'Split AC Jet Service',
    type: 'SERVICE',
    uom: 'JOB',
    hsnCode: '998714',
    defaultPriceMinor: 100000,
    defaultGstRateBps: 1800,
    currency: 'INR',
    active: true,
  });

  vendorA = await Vendor.create({
    businessId: bizA._id,
    vendorCode: 'VEN-104',
    name: 'CoolMart Parts',
    isActive: true,
  });

  upiAcctA = await PaymentAccount.create({
    businessId: bizA._id,
    name: 'GPay A',
    displayName: 'GPay A - a@okhdfc',
    type: 'UPI',
    upiId: 'a@okhdfc',
    active: true,
  });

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

describe('Phase 10.4 — Secure File Uploads, Private Storage, Public Sharing & QR Security', () => {
  describe('1. HIGH-06 — Multipart Limits, Signature Validation, Image Bounds & PDF Safety', () => {
    it('rejects disallowed extensions (.exe, .svg), MIME-vs-magic mismatches, corrupted images/PDFs, encrypted PDFs, oversized uploads, and excessive multipart fields', async () => {
      // Disallowed executable & SVG
      const exeRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'STAMP')
        .attach('file', Buffer.from('MZ\x90\x00'), { filename: 'payload.exe', contentType: 'application/x-msdownload' });
      expect(exeRes.status).toBe(400);

      const svgRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'LOGO')
        .attach('file', Buffer.from('<svg onload="alert(1)"></svg>'), { filename: 'logo.svg', contentType: 'image/svg+xml' });
      expect(svgRes.status).toBe(400);

      // MIME / extension mismatch (PNG bytes declared as JPEG)
      const mismatchRes = await request(app)
        .post('/api/upload-sessions/direct-upload')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('file', VALID_PNG_BUF, { filename: 'fake.jpg', contentType: 'image/jpeg' });
      expect(mismatchRes.status).toBe(400);

      // Corrupted image bytes with valid PNG header
      const corruptImg = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0x11, 0x22]);
      const corruptImgRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'STAMP')
        .attach('file', corruptImg, { filename: 'broken.png', contentType: 'image/png' });
      expect(corruptImgRes.status).toBe(400);
      expect(corruptImgRes.body.error.code).toBe('CORRUPTED_IMAGE');

      // Malformed PDF missing Pages / Catalog returns 400 CORRUPTED_PDF cleanly (never 500)
      const badPdfRes = await request(app)
        .post('/api/upload-sessions/direct-upload')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('file', Buffer.from('%PDF-1.4\nnot-a-valid-catalog'), { filename: 'broken.pdf', contentType: 'application/pdf' });
      expect(badPdfRes.status).toBe(400);
      expect(badPdfRes.body.error.code).toBe('CORRUPTED_PDF');

      // Encrypted PDF fixture rejected with 400
      const encryptedPdfStub = Buffer.from(
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[]>>endobj\ntrailer<</Root 1 0 R/Encrypt 3 0 R>>\n%%EOF\n'
      );
      const encPdfRes = await request(app)
        .post('/api/upload-sessions/direct-upload')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('file', encryptedPdfStub, { filename: 'locked.pdf', contentType: 'application/pdf' });
      expect(encPdfRes.status).toBe(400);

      // Oversized asset > 5 MB rejected at Multer boundary with 413 FILE_TOO_LARGE
      const bigPngHeader = Buffer.concat([VALID_PNG_BUF, Buffer.alloc(5 * 1024 * 1024 + 1024)]);
      const bigRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'STAMP')
        .attach('file', bigPngHeader, { filename: 'huge.png', contentType: 'image/png' });
      expect(bigRes.status).toBe(413);
      expect(bigRes.body.error.code).toBe('FILE_TOO_LARGE');

      // Excessive image pixel dimensions (>8192px) rejected cleanly
      const hugeDimPng = await sharp({
        create: { width: 9000, height: 10, channels: 3, background: { r: 255, g: 255, b: 255 } },
      })
        .png()
        .toBuffer();
      const dimRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'STAMP')
        .attach('file', hugeDimPng, { filename: 'wide.png', contentType: 'image/png' });
      expect(dimRes.status).toBe(400);
      expect(dimRes.body.error.code).toBe('IMAGE_DIMENSIONS_EXCEEDED');

      // Excessive multipart fields (>10 fields on /api/assets) rejected with 400 MULTIPART_LIMIT_EXCEEDED
      let reqBuilder = request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      for (let i = 0; i < 12; i++) {
        reqBuilder = reqBuilder.field(`extra_${i}`, 'v');
      }
      const tooManyFieldsRes = await reqBuilder
        .field('type', 'LOGO')
        .attach('file', VALID_PNG_BUF, { filename: 'ok.png', contentType: 'image/png' });
      expect(tooManyFieldsRes.status).toBe(400);
      expect(tooManyFieldsRes.body.error.code).toBe('MULTIPART_LIMIT_EXCEEDED');

      // Unsafe filename sanitized on upload and stored cleanly
      const safeNameRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'STAMP')
        .attach('file', VALID_PNG_BUF, { filename: '..\\..\\evil..name.png', contentType: 'image/png' });
      expect(safeNameRes.status).toBe(201);
      expect(safeNameRes.body.data.asset.sanitizedFilename).not.toContain('..');
      expect(safeNameRes.body.data.asset.deliveryType).toBe('authenticated');
    });
  });

  describe('2. Private Storage Classification, File Ownership & Authorized Retrieval (/api/files)', () => {
    it('classifies LOGO as public and STAMP/SIGNATURE/proofs/attachments as authenticated, blocking cross-business /api/files access', async () => {
      const logoRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'LOGO')
        .attach('file', VALID_PNG_BUF, { filename: 'logo.png', contentType: 'image/png' });
      expect(logoRes.status).toBe(201);
      expect(logoRes.body.data.asset.deliveryType).toBe('upload');

      const sigRes = await request(app)
        .post('/api/assets')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .field('type', 'SIGNATURE')
        .attach('file', VALID_PNG_BUF, { filename: 'signature.png', contentType: 'image/png' });
      expect(sigRes.status).toBe(201);
      expect(sigRes.body.data.asset.deliveryType).toBe('authenticated');
      const sigAssetId = sigRes.body.data.asset._id;

      // Cross-tenant GET /api/files/assets/:assetId rejected with 404
      const crossAsset = await request(app)
        .get(`/api/files/assets/${sigAssetId}`)
        .set('Authorization', `Bearer ${tokOwnerB}`)
        .set('x-business-id', bizB._id.toString());
      expect(crossAsset.status).toBe(404);

      // Unauthenticated GET /api/files/assets/:assetId rejected with 401
      const unauthAsset = await request(app).get(`/api/files/assets/${sigAssetId}`);
      expect(unauthAsset.status).toBe(401);

      // Same-business authorized retrieval returns 200 with strict private security headers
      const dataBackedAsset = await Asset.create({
        businessId: bizA._id,
        type: 'SIGNATURE',
        cloudinaryPublicId: `businesses/${bizA._id}/assets/sig/data_backed_${Date.now()}`,
        secureUrl: `data:image/png;base64,${VALID_PNG_BUF.toString('base64')}`,
        deliveryType: 'authenticated',
        resourceType: 'image',
        mimeType: 'image/png',
        sanitizedFilename: 'auth_sig.png',
        active: true,
      });
      const authAssetRes = await request(app)
        .get(`/api/files/assets/${dataBackedAsset._id}`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(authAssetRes.status).toBe(200);
      expect(authAssetRes.headers['cache-control']).toContain('private');
      expect(authAssetRes.headers['cache-control']).toContain('no-store');
      expect(authAssetRes.headers['x-content-type-options']).toBe('nosniff');
      expect(authAssetRes.headers['referrer-policy']).toBe('no-referrer');
      await Asset.deleteOne({ _id: dataBackedAsset._id });

      // Audit logs emitted for asset upload
      expect(await AuditLog.countDocuments({ businessId: bizA._id, action: 'ASSET_UPLOADED', entityId: sigAssetId })).toBe(1);
    });
  });

  describe('3. Payment Proof Ownership, Association Enforcement & Non-Mutation of Balances', () => {
    it('blocks unbacked URLs, cross-invoice proofs, already-consumed proof replay, and preserves payment amounts when attaching proof', async () => {
      const createInv = async () => {
        const c = await request(app)
          .post('/api/gst-invoices')
          .set('Authorization', `Bearer ${tokOwnerA}`)
          .set('x-business-id', bizA._id.toString())
          .send({
            customerId: custA._id.toString(),
            invoiceDate: '2026-06-15',
            placeOfSupply: { state: 'Gujarat', stateCode: '24' },
            items: [{ productId: prodA._id.toString(), type: 'SERVICE', description: 'Service', hsnSac: '998714', uom: 'JOB', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800, priceIncludesGst: false }],
          });
        const id = c.body.data.invoice._id;
        await request(app).post(`/api/gst-invoices/${id}/finalize`).set('Authorization', `Bearer ${tokOwnerA}`).set('x-business-id', bizA._id.toString()).send({});
        return id;
      };

      const inv1 = await createInv();
      const inv2 = await createInv();

      // Upload proof specifically for inv1
      const upInv1 = await request(app)
        .post(`/api/gst-invoices/${inv1}/payments/proof`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('file', VALID_PNG_BUF, { filename: 'inv1_proof.png', contentType: 'image/png' });
      expect(upInv1.status).toBe(200);
      const proof1 = upInv1.body.data.proof;

      // Raw unbacked URL rejected even on res.cloudinary.com
      const unbackedPay = await request(app)
        .post(`/api/gst-invoices/${inv1}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          amountMinor: 50000,
          method: 'UPI',
          paymentAccountId: upiAcctA._id.toString(),
          proof: {
            publicId: `businesses/${bizA._id}/invoices/${inv1}/payments/forged`,
            secureUrl: `https://res.cloudinary.com/demo/image/authenticated/v1/businesses/${bizA._id}/invoices/${inv1}/payments/forged.png`,
            format: 'png',
            fileType: 'image/png',
          },
        });
      expect(unbackedPay.status).toBe(400);
      expect(unbackedPay.body.error.code).toBe('UNVERIFIED_PROOF_OWNERSHIP');

      // Inv1 proof cannot be attached to Inv2
      const wrongInvPay = await request(app)
        .post(`/api/gst-invoices/${inv2}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          amountMinor: 50000,
          method: 'UPI',
          paymentAccountId: upiAcctA._id.toString(),
          proof: proof1,
        });
      expect(wrongInvPay.status).toBe(403);
      expect(wrongInvPay.body.error.code).toBe('PROOF_INVOICE_MISMATCH');

      // Valid payment without proof, then attach proof later -> verify amounts unchanged & replay onto Payment 2 blocked
      const pay1Res = await request(app)
        .post(`/api/gst-invoices/${inv1}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amountMinor: 50000, method: 'UPI', paymentAccountId: upiAcctA._id.toString() });
      expect(pay1Res.status).toBe(201);
      const pay1Id = pay1Res.body.data.payment._id;

      const attachRes = await request(app)
        .patch(`/api/gst-invoices/${inv1}/payments/${pay1Id}/proof`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ proof: proof1 });
      expect(attachRes.status).toBe(200);
      expect(attachRes.body.data.payment.amountMinor).toBe(50000);
      const inv1After = await Invoice.findById(inv1);
      expect(inv1After?.paymentSummary.paidAmountMinor).toBe(50000);

      // Re-using same proof on a second payment for inv1 blocked with 409 PROOF_ALREADY_ATTACHED
      const replayProofPay = await request(app)
        .post(`/api/gst-invoices/${inv1}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amountMinor: 10000, method: 'UPI', paymentAccountId: upiAcctA._id.toString(), proof: proof1 });
      expect(replayProofPay.status).toBe(409);
      expect(replayProofPay.body.error.code).toBe('PROOF_ALREADY_ATTACHED');
    });
  });

  describe('4. Mobile QR Upload Session Hardening & Host Header Safety', () => {
    it('generates QR URL strictly from configured FRONTEND_URL, strips customer PII on public view, and isolates upload-session access', async () => {
      const createRes = await request(app)
        .post('/api/upload-sessions')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Host', 'attacker-phishing.evil.com')
        .send({ metadata: { invoiceNumber: 'JRE-2627-0005', amountMinor: 50000, method: 'UPI' } });
      expect(createRes.status).toBe(201);
      expect(createRes.body.data.uploadUrl).toContain(env.FRONTEND_URL);
      expect(createRes.body.data.uploadUrl).not.toContain('attacker-phishing.evil.com');
      expect(createRes.body.data.uploadUrl).not.toContain(tokStaffA);

      const rawToken = createRes.body.data.token;
      const pubGet = await request(app).get(`/api/upload-sessions/public/${rawToken}`);
      expect(pubGet.status).toBe(200);
      expect(pubGet.body.data.customerPhone).toBeUndefined();
      expect(pubGet.body.data.gstin).toBeUndefined();

      // Upload valid JPEG via public QR token
      const pubUp = await request(app)
        .post(`/api/upload-sessions/public/${rawToken}/upload`)
        .attach('file', VALID_JPEG_BUF, { filename: 'mobile_qr.jpg', contentType: 'image/jpeg' });
      expect(pubUp.status).toBe(200);

      // Replay blocked
      const pubReplay = await request(app)
        .post(`/api/upload-sessions/public/${rawToken}/upload`)
        .attach('file', VALID_JPEG_BUF, { filename: 'mobile_qr.jpg', contentType: 'image/jpeg' });
      expect(pubReplay.status).toBe(400);

      // Cross-tenant proof stream rejected
      const crossProof = await request(app)
        .get(`/api/files/upload-sessions/${createRes.body.data.sessionId}/proof`)
        .set('Authorization', `Bearer ${tokOwnerB}`)
        .set('x-business-id', bizB._id.toString());
      expect(crossProof.status).toBe(404);

      // Public upload rate limiter blocks excessive attempts per IP+token (21st returns 429)
      let hitRateLimit = false;
      for (let i = 0; i < 22; i++) {
        const rlRes = await request(app).post(`/api/upload-sessions/public/${rawToken}/upload`);
        if (rlRes.status === 429) {
          hitRateLimit = true;
          break;
        }
      }
      expect(hitRateLimit).toBe(true);
    });
  });

  describe('5. Public Invoice Sharing, Token Revocation, Asset Proxy & Bounded PDF Queue (HIGH-03)', () => {
    it('routes authenticated assets on shared invoices through tokenized public proxy, revokes cleanly, never leaks payment proofs, and exposes bounded queue stats', async () => {
      // Upload DATA_URI-backed authenticated asset or mock authenticated asset
      const authStamp = await Asset.create({
        businessId: bizA._id,
        type: 'STAMP',
        cloudinaryPublicId: `businesses/${bizA._id}/assets/stamp/priv_stamp`,
        secureUrl: `https://res.cloudinary.com/demo/image/authenticated/v1/businesses/${bizA._id}/assets/stamp/priv_stamp.png`,
        deliveryType: 'authenticated',
        resourceType: 'image',
        active: true,
      });

      const draftRes = await request(app)
        .post('/api/gst-invoices')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: custA._id.toString(),
          invoiceDate: '2026-06-15',
          placeOfSupply: { state: 'Gujarat', stateCode: '24' },
          items: [{ productId: prodA._id.toString(), type: 'SERVICE', description: 'Service', hsnSac: '998714', uom: 'JOB', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800, priceIncludesGst: false }],
        });
      const invId = draftRes.body.data.invoice._id;
      await request(app).post(`/api/gst-invoices/${invId}/finalize`).set('Authorization', `Bearer ${tokOwnerA}`).set('x-business-id', bizA._id.toString()).send({});

      const shareRes = await request(app)
        .post(`/api/gst-invoices/${invId}/share`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', `share-104-${Date.now()}`)
        .send({});
      expect(shareRes.status).toBe(200);
      const token = shareRes.body.data.token;

      const pubRes = await request(app).get(`/api/public/invoices/${token}`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.data.invoice.assets.stamp.secureUrl).toBe(`/api/public/invoices/${token}/asset/stamp`);
      expect(pubRes.body.data.invoice.assets.stamp.cloudinaryPublicId).toBeNull();
      expect(pubRes.body.data.invoice.paymentProofs).toBeUndefined();

      // Revoke share link -> both invoice and asset proxy immediately return 404
      await request(app)
        .delete(`/api/gst-invoices/${invId}/share`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());

      const afterRevokeAsset = await request(app).get(`/api/public/invoices/${token}/asset/stamp`);
      expect(afterRevokeAsset.status).toBe(404);
      const afterRevokeInv = await request(app).get(`/api/public/invoices/${token}`);
      expect(afterRevokeInv.status).toBe(404);

      // SSRF & filename & PDF queue bound assertions
      expect(isAllowedTrustedAssetUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
      expect(isAllowedTrustedAssetUrl('file:///etc/passwd')).toBe(false);
      await expect(fetchTrustedImageAsDataUri('http://169.254.169.254/latest/meta-data/', 'stamp')).rejects.toMatchObject({
        errorCode: 'UNTRUSTED_ASSET_URL',
      });
      expect(sanitizeDownloadFilename('../../bad\r\nheader.pdf', 'fallback.pdf')).toBe('bad_header.pdf');
      const queueStats = DocumentGenerationService.getPdfQueueStats();
      expect(queueStats.maxConcurrent).toBeLessThanOrEqual(2);
      expect(queueStats.maxQueued).toBeLessThanOrEqual(20);
      await Asset.deleteOne({ _id: authStamp._id });
    });
  });

  describe('6. Financial Consistency Carry-Forward (Vendor Payment Atomicity & Legacy Idempotency)', () => {
    it('rolls back Purchase balance cleanly if VendorPayment creation fails mid-flight and blocks legacy actorless IdempotencyKey replay', async () => {
      const validPdf = await makeValidPdfBuffer(1);
      const purRes = await request(app)
        .post('/api/purchases')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          purchaseType: 'ORDERED_PURCHASE',
          vendorId: vendorA._id.toString(),
          vendorInvoiceNumber: 'VPAY-ATOMIC-1',
          items: [{ productId: prodA._id.toString(), orderedQuantity: 2, unitPurchasePrice: 1500 }],
        });
      expect(purRes.status).toBe(201);
      const purId = purRes.body.data.purchase._id;

      // Purchase attachment PDF succeeds and stores authenticated metadata
      const attRes = await request(app)
        .post(`/api/purchases/${purId}/attachments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('attachment', validPdf, { filename: 'bill_doc.pdf', contentType: 'application/pdf' });
      expect(attRes.status).toBe(200);
      expect(attRes.body.data.attachment.deliveryType).toBe('authenticated');

      // Cross-business purchase draft retrieval blocked
      const crossDraft = await PurchaseDraft.create({
        businessId: bizB._id,
        createdBy: ownerB._id,
        draftNumber: 'DRF-104-B',
        originalFile: {
          fileName: 'b.pdf',
          fileSize: 500,
          mimeType: 'application/pdf',
          fileUrl: `https://res.cloudinary.com/mock-cloud/raw/authenticated/v1/businesses/${bizB._id}/purchase-drafts/b.pdf`,
          publicId: `businesses/${bizB._id}/purchase-drafts/b.pdf`,
          pageCount: 1,
          previewImages: [],
        },
        status: 'DRAFT_READY',
        rawExtraction: {
          supplier: { name: { value: 'B', confidence: 1, status: 'EXTRACTED' }, gstin: { value: null, confidence: 0, status: 'MISSING' }, pan: { value: null, confidence: 0, status: 'MISSING' }, address: { value: null, confidence: 0, status: 'MISSING' }, city: { value: null, confidence: 0, status: 'MISSING' }, state: { value: null, confidence: 0, status: 'MISSING' }, stateCode: { value: null, confidence: 0, status: 'MISSING' }, pincode: { value: null, confidence: 0, status: 'MISSING' }, phone: { value: null, confidence: 0, status: 'MISSING' }, email: { value: null, confidence: 0, status: 'MISSING' } },
          invoice: { invoiceNumber: { value: 'INV-B', confidence: 1, status: 'EXTRACTED' }, invoiceDate: { value: null, confidence: 0, status: 'MISSING' }, dueDate: { value: null, confidence: 0, status: 'MISSING' }, poNumber: { value: null, confidence: 0, status: 'MISSING' }, ewayBillNumber: { value: null, confidence: 0, status: 'MISSING' }, placeOfSupply: { value: null, confidence: 0, status: 'MISSING' }, isReverseCharge: { value: false, confidence: 1, status: 'EXTRACTED' } },
          items: [],
          summary: { subtotal: { value: 0, confidence: 0, status: 'MISSING' }, totalDiscount: { value: 0, confidence: 0, status: 'MISSING' }, taxableAmount: { value: 0, confidence: 0, status: 'MISSING' }, cgstAmount: { value: 0, confidence: 0, status: 'MISSING' }, sgstAmount: { value: 0, confidence: 0, status: 'MISSING' }, igstAmount: { value: 0, confidence: 0, status: 'MISSING' }, cessAmount: { value: 0, confidence: 0, status: 'MISSING' }, totalTax: { value: 0, confidence: 0, status: 'MISSING' }, roundOff: { value: 0, confidence: 0, status: 'MISSING' }, grandTotal: { value: 0, confidence: 0, status: 'MISSING' }, amountPaid: { value: 0, confidence: 0, status: 'MISSING' }, balanceDue: { value: 0, confidence: 0, status: 'MISSING' } },
          payment: { paymentMode: { value: null, confidence: 0, status: 'MISSING' }, bankName: { value: null, confidence: 0, status: 'MISSING' }, bankAccountNumber: { value: null, confidence: 0, status: 'MISSING' }, bankIfsc: { value: null, confidence: 0, status: 'MISSING' }, upiId: { value: null, confidence: 0, status: 'MISSING' }, transactionReference: { value: null, confidence: 0, status: 'MISSING' } },
          additional: { notes: { value: null, confidence: 0, status: 'MISSING' }, termsAndConditions: { value: null, confidence: 0, status: 'MISSING' }, vehicleNumber: { value: null, confidence: 0, status: 'MISSING' } },
        },
        extraction: {
          supplier: { name: { value: 'B', confidence: 1, status: 'EXTRACTED' }, gstin: { value: null, confidence: 0, status: 'MISSING' }, pan: { value: null, confidence: 0, status: 'MISSING' }, address: { value: null, confidence: 0, status: 'MISSING' }, city: { value: null, confidence: 0, status: 'MISSING' }, state: { value: null, confidence: 0, status: 'MISSING' }, stateCode: { value: null, confidence: 0, status: 'MISSING' }, pincode: { value: null, confidence: 0, status: 'MISSING' }, phone: { value: null, confidence: 0, status: 'MISSING' }, email: { value: null, confidence: 0, status: 'MISSING' } },
          invoice: { invoiceNumber: { value: 'INV-B', confidence: 1, status: 'EXTRACTED' }, invoiceDate: { value: null, confidence: 0, status: 'MISSING' }, dueDate: { value: null, confidence: 0, status: 'MISSING' }, poNumber: { value: null, confidence: 0, status: 'MISSING' }, ewayBillNumber: { value: null, confidence: 0, status: 'MISSING' }, placeOfSupply: { value: null, confidence: 0, status: 'MISSING' }, isReverseCharge: { value: false, confidence: 1, status: 'EXTRACTED' } },
          items: [],
          summary: { subtotal: { value: 0, confidence: 0, status: 'MISSING' }, totalDiscount: { value: 0, confidence: 0, status: 'MISSING' }, taxableAmount: { value: 0, confidence: 0, status: 'MISSING' }, cgstAmount: { value: 0, confidence: 0, status: 'MISSING' }, sgstAmount: { value: 0, confidence: 0, status: 'MISSING' }, igstAmount: { value: 0, confidence: 0, status: 'MISSING' }, cessAmount: { value: 0, confidence: 0, status: 'MISSING' }, totalTax: { value: 0, confidence: 0, status: 'MISSING' }, roundOff: { value: 0, confidence: 0, status: 'MISSING' }, grandTotal: { value: 0, confidence: 0, status: 'MISSING' }, amountPaid: { value: 0, confidence: 0, status: 'MISSING' }, balanceDue: { value: 0, confidence: 0, status: 'MISSING' } },
          payment: { paymentMode: { value: null, confidence: 0, status: 'MISSING' }, bankName: { value: null, confidence: 0, status: 'MISSING' }, bankAccountNumber: { value: null, confidence: 0, status: 'MISSING' }, bankIfsc: { value: null, confidence: 0, status: 'MISSING' }, upiId: { value: null, confidence: 0, status: 'MISSING' }, transactionReference: { value: null, confidence: 0, status: 'MISSING' } },
          additional: { notes: { value: null, confidence: 0, status: 'MISSING' }, termsAndConditions: { value: null, confidence: 0, status: 'MISSING' }, vehicleNumber: { value: null, confidence: 0, status: 'MISSING' } },
        },
      });
      const crossDraftFile = await request(app)
        .get(`/api/files/purchases/scanner-drafts/${crossDraft._id}/source`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString());
      expect(crossDraftFile.status).toBe(404);

      // Inject controlled failure on VendorPayment.create -> Purchase paidAmount must roll back cleanly to 0
      const vpaySpy = jest.spyOn(VendorPayment, 'create').mockRejectedValueOnce(new Error('Simulated VendorPayment crash'));
      const failedVpay = await request(app)
        .post(`/api/purchases/${purId}/payments`)
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ amount: 1500, paymentMethod: 'UPI' });
      expect(failedVpay.status).toBe(500);
      vpaySpy.mockRestore();

      const rolledBackPur = await Purchase.findById(purId);
      expect(rolledBackPur?.paidAmount).toBe(0);
      expect(rolledBackPur?.outstandingAmount).toBe(3000);
      expect(rolledBackPur?.paymentStatus).toBe('UNPAID');

      // Purchase scanner also rejects encrypted PDFs before AI processing
      const encryptedPdfStub = Buffer.from(
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[]>>endobj\ntrailer<</Root 1 0 R/Encrypt 3 0 R>>\n%%EOF\n'
      );
      const scannerEncRes = await request(app)
        .post('/api/purchases/scanner/draft')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .attach('file', encryptedPdfStub, { filename: 'locked_bill.pdf', contentType: 'application/pdf' });
      expect([400, 422]).toContain(scannerEncRes.status);

      // Legacy IdempotencyKey without actorId/actorRole rejected against replay
      const legacyKey = `legacy-no-actor-${Date.now()}`;
      const bodyPayload = { amount: 1000, paymentMethod: 'UPI' };
      const reqHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ method: 'POST', path: `/purchases/${purId}/payments`, body: { amount: 1000, paymentMethod: 'UPI' } }))
        .digest('hex');
      await IdempotencyKey.create({
        key: legacyKey,
        businessId: bizA._id,
        actorId: null,
        actorRole: null,
        method: 'POST',
        path: `/purchases/${purId}/payments`,
        requestHash: reqHash,
        responseStatus: 201,
        responseBody: { success: true, cached: true },
      });

      const replayLegacy = await request(app)
        .post(`/api/purchases/${purId}/payments`)
        .set('Authorization', `Bearer ${tokAdminA}`)
        .set('x-business-id', bizA._id.toString())
        .set('Idempotency-Key', legacyKey)
        .send(bodyPayload);
      expect(replayLegacy.status).toBe(409);
      expect(replayLegacy.body.error.code).toBe('IDEMPOTENCY_ACTOR_MISMATCH');
    });
  });

  describe('7. Live Cloudinary Authenticated Storage Verification (Gated on RUN_REAL_CLOUDINARY_E2E=true)', () => {
    it('enforces real 401 unauthorized vs 200 signed delivery and expiration when live Cloudinary verification is enabled', async () => {
      if (process.env.RUN_REAL_CLOUDINARY_E2E !== 'true' || !isCloudinaryConfigured) {
        return;
      }

      const prevNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      process.env.FORCE_REAL_CLOUDINARY = 'true';
      try {
        const up = await uploadBufferToCloudinary(VALID_PNG_BUF, {
          folder: `businesses/${bizA._id}/phase10_4_test`,
          public_id: `live_auth_${Date.now()}`,
          resource_type: 'image',
          deliveryType: 'authenticated',
          format: 'png',
        });
        expect(up.delivery_type).toBe('authenticated');

        const unauthRes = await fetch(up.secure_url);
        expect(unauthRes.status).toBe(401);

        const signedUrl = buildAuthorizedCloudinaryDownloadUrl({
          publicId: up.public_id,
          resourceType: 'image',
          format: up.format || 'png',
          deliveryType: 'authenticated',
          expiresInSeconds: 60,
        });
        expect(signedUrl).toBeTruthy();
        const authRes = await fetch(signedUrl!);
        expect(authRes.status).toBe(200);

        const expiredUrl = buildAuthorizedCloudinaryDownloadUrl({
          publicId: up.public_id,
          resourceType: 'image',
          format: up.format || 'png',
          deliveryType: 'authenticated',
          expiresInSeconds: -120,
        });
        expect(expiredUrl).toBeTruthy();
        expect(expiredUrl!).toContain('expires_at=');
        // buildAuthorizedCloudinaryDownloadUrl clamps TTL to min 30s, so check URL signature expiry directly
        const rawExpired = cloudinary.utils.private_download_url(up.public_id, up.format || 'png', {
          resource_type: 'image',
          type: 'authenticated',
          expires_at: Math.floor(Date.now() / 1000) - 60,
        });
        const expRes = await fetch(rawExpired);
        expect([400, 401, 403]).toContain(expRes.status);

        await cloudinary.uploader.destroy(up.public_id, { resource_type: 'image', type: 'authenticated' });
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        delete process.env.FORCE_REAL_CLOUDINARY;
      }
    }, 20000);
  });
});
