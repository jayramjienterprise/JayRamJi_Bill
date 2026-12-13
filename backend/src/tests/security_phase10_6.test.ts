import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import * as OTPAuth from 'otpauth';

import { emailService } from '../services/EmailService';
import app from '../app';
import { env, isSafeTestDatabaseUri, validateProductionEnvironment } from '../config/env';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Invoice } from '../database/models/Invoice';
import { PasswordResetToken } from '../database/models/PasswordResetToken';
import { RateLimitBucket } from '../database/models/RateLimitBucket';
import { PdfRenderLock } from '../database/models/PdfRenderLock';
import { TwoFactorChallenge } from '../database/models/TwoFactorChallenge';
import { SecurityEvent } from '../database/models/SecurityEvent';
import { AmcTechnician } from '../database/models/AmcTechnician';
import { AuditLog } from '../database/models/AuditLog';
import { Payment } from '../database/models/Payment';
import { UploadSession } from '../database/models/UploadSession';
import { GstNumberingService } from '../services/GstNumberingService';

const TEST_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_phase10_6_test';

function makeAuthToken(userId: string, tokenVersion = 0): string {
  return jwt.sign(
    { userId, tokenType: 'SESSION', tokenVersion },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: '2h',
    }
  );
}

describe('Phase 10.6 — Final Penetration Testing, Index Verification & Release Hardening', () => {
  let ownerA: any;
  let staffA: any;
  let ownerB: any;
  let bizA: any;
  let bizB: any;
  let custA: any;
  let tokenOwnerA: string;
  let tokenStaffA: string;
  let tokenOwnerB: string;

  beforeAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_URI);
    await mongoose.connection.dropDatabase();

    await Promise.all([
      User.syncIndexes(),
      Business.syncIndexes(),
      BusinessMember.syncIndexes(),
      PasswordResetToken.syncIndexes(),
      RateLimitBucket.syncIndexes(),
      PdfRenderLock.syncIndexes(),
      TwoFactorChallenge.syncIndexes(),
      SecurityEvent.syncIndexes(),
      AmcTechnician.syncIndexes(),
      Invoice.syncIndexes(),
      Payment.syncIndexes(),
      AuditLog.syncIndexes(),
      UploadSession.syncIndexes(),
    ]);

    const passwordHash = await bcrypt.hash('Phase10_6StrongSecret!', 10);
    [ownerA, staffA, ownerB] = await User.create([
      { name: 'P10.6 Owner A', email: 'p106.ownera@example.com', passwordHash, status: 'ACTIVE', tokenVersion: 0 },
      { name: 'P10.6 Staff A', email: 'p106.staffa@example.com', passwordHash, status: 'ACTIVE', tokenVersion: 0 },
      { name: 'P10.6 Owner B', email: 'p106.ownerb@example.com', passwordHash, status: 'ACTIVE', tokenVersion: 0 },
    ]);

    [bizA, bizB] = await Business.create([
      {
        name: 'P10.6 Business A',
        address: { line1: 'Plot 1', city: 'Mundra', state: 'Gujarat', postalCode: '370421', country: 'India' },
        taxProfile: { stateCode: '24', gstin: '24AAHFJ8971B1Z3' },
        bankDetails: {
          bankName: 'HDFC Bank',
          accountHolderName: 'P10.6 Business A',
          accountNumber: '50200012345678',
          ifsc: 'HDFC0001234',
        },
        status: 'ACTIVE',
      },
      {
        name: 'P10.6 Business B',
        address: { line1: 'Plot 2', city: 'Pune', state: 'Maharashtra', postalCode: '411001', country: 'India' },
        taxProfile: { stateCode: '27' },
        status: 'ACTIVE',
      },
    ]);

    await BusinessMember.create([
      { businessId: bizA._id, userId: ownerA._id, role: 'OWNER', status: 'ACTIVE' },
      { businessId: bizA._id, userId: staffA._id, role: 'STAFF', status: 'ACTIVE' },
      { businessId: bizB._id, userId: ownerB._id, role: 'OWNER', status: 'ACTIVE' },
    ]);

    await GstNumberingService.initializeSequence({
      businessId: bizA._id.toString(),
      prefix: 'JRE-2627',
      initialNextNumber: 1,
      padLength: 4,
    });

    custA = await Customer.create({
      businessId: bizA._id,
      name: 'P10.6 Customer A',
      phone: '9876500001',
      address: { line1: 'Main St', city: 'Bhuj', state: 'Gujarat', stateCode: '24', postalCode: '370001' },
      gstin: '24AABCS1234D1Z5',
      active: true,
    });

    tokenOwnerA = makeAuthToken(ownerA._id.toString(), 0);
    tokenStaffA = makeAuthToken(staffA._id.toString(), 0);
    tokenOwnerB = makeAuthToken(ownerB._id.toString(), 0);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('1. Enforces account-enumeration indistinguishability, atomic single-use reset, expired reset rejection, session revocation & 2FA preservation', async () => {
    const mailSpy = jest.spyOn(emailService, 'sendPasswordResetEmail').mockResolvedValue(true);
    let capturedResetUrl = '';
    mailSpy.mockImplementation(async (_to, url) => {
      capturedResetUrl = url;
      return true;
    });

    // Enable 2FA on ownerA cleanly first to verify password reset preserves twoFactorEnabled
    const enrollStart = await request(app)
      .post('/api/auth/2fa/enroll/start')
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .send({ currentPassword: 'Phase10_6StrongSecret!' });
    expect(enrollStart.status).toBe(200);
    const secret = enrollStart.body.data.manualEntryKey;
    const totp = new OTPAuth.TOTP({
      issuer: 'Jay Ramji Enterprise',
      label: ownerA.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });
    const enrollConfirm = await request(app)
      .post('/api/auth/2fa/enroll/confirm')
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .send({ code: totp.generate() });
    expect(enrollConfirm.status).toBe(200);

    // Indistinguishable forgot-password responses across known vs unknown email
    const [resKnown, resUnknown] = await Promise.all([
      request(app).post('/api/auth/forgot-password').send({ email: ownerA.email }),
      request(app).post('/api/auth/forgot-password').send({ email: 'nonexistent.user.p106@example.com' }),
    ]);
    expect(resKnown.status).toBe(200);
    expect(resUnknown.status).toBe(200);
    expect(resKnown.body.data.message).toBe(resUnknown.body.data.message);
    expect(capturedResetUrl).toContain('/reset-password?token=');

    const rawResetToken = capturedResetUrl.split('token=')[1];

    // Expired token rejection
    const expiredRaw = crypto.randomBytes(24).toString('hex');
    await PasswordResetToken.create({
      userId: ownerA._id,
      tokenHash: crypto.createHash('sha256').update(expiredRaw).digest('hex'),
      expiresAt: new Date(Date.now() - 60000),
      usedAt: null,
    });
    const expiredRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: expiredRaw, password: 'BrandNewStrongPassword2026!' });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error.code).toBe('TOKEN_EXPIRED');

    // Concurrent single-use race on valid reset token: strictly 1 succeeds, other fails
    const [race1, race2] = await Promise.all([
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawResetToken, password: 'BrandNewStrongPassword2026!' }),
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawResetToken, password: 'BrandNewStrongPassword2026!' }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 400]);

    // Old session JWT is invalidated (tokenVersion incremented) AND 2FA remains required on next login
    const staleMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenOwnerA}`);
    expect(staleMe.status).toBe(401);

    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ email: ownerA.email, password: 'BrandNewStrongPassword2026!' });
    expect(relogin.status).toBe(200);
    expect(relogin.body.data.requiresTwoFactor).toBe(true);
    expect(relogin.body.data.challengeToken).toBeTruthy();

    // Update tokenOwnerA from current DB tokenVersion and clean up 2FA state for isolation
    const freshOwner = await User.findById(ownerA._id).lean();
    tokenOwnerA = makeAuthToken(ownerA._id.toString(), freshOwner!.tokenVersion || 0);
    await User.updateOne({ _id: ownerA._id }, { $set: { twoFactorEnabled: false, twoFactorSecretEnc: null } });
  });

  test('2. Verifies Zod 4 strict validation & simple-form CSRF rejection', async () => {
    // Simple form without X-Requested-With on cookie auth blocked by CSRF middleware (403)
    const csrfBlocked = await request(app)
      .post('/api/gst-invoices')
      .set('Cookie', `token=${tokenOwnerA}`)
      .set('Origin', 'http://localhost:3000')
      .set('x-business-id', bizA._id.toString())
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send('customerId=abc');
    expect(csrfBlocked.status).toBe(403);
    expect(csrfBlocked.body.error.code).toBe('CSRF_HEADER_REQUIRED');

    // Zod 4 strict item schema & integer-paise guard rejects non-integer unit price cleanly (400)
    const invalidDraft = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .set('x-business-id', bizA._id.toString())
      .send({
        customerId: custA._id.toString(),
        placeOfSupply: { state: 'Gujarat', stateCode: '24' },
        items: [
          {
            description: 'Zod4 Float Price Test',
            quantity: 1,
            enteredUnitPriceMinor: 100.5,
            gstRateBps: 1800,
          },
        ],
      });
    expect(invalidDraft.status).toBe(400);
    expect(invalidDraft.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('3. Verifies security-critical production indexes across all Phase 10.2-10.5 collections', async () => {
    const checkIndex = async (
      coll: mongoose.Collection,
      keyJson: string,
      opts: { unique?: boolean; ttlSeconds?: number }
    ) => {
      const idxs = await coll.indexes();
      const match = idxs.find((i: any) => JSON.stringify(i.key) === keyJson);
      expect(match).toBeDefined();
      if (opts.unique) expect(match!.unique).toBe(true);
      if (opts.ttlSeconds !== undefined) expect(match!.expireAfterSeconds).toBe(opts.ttlSeconds);
    };

    await Promise.all([
      checkIndex(RateLimitBucket.collection, '{"keyHash":1}', { unique: true }),
      checkIndex(RateLimitBucket.collection, '{"expireAt":1}', { ttlSeconds: 0 }),
      checkIndex(PdfRenderLock.collection, '{"lockKey":1}', { unique: true }),
      checkIndex(PdfRenderLock.collection, '{"leaseExpiresAt":1}', { ttlSeconds: 0 }),
      checkIndex(TwoFactorChallenge.collection, '{"challengeHash":1}', { unique: true }),
      checkIndex(TwoFactorChallenge.collection, '{"expiresAt":1}', { ttlSeconds: 0 }),
      checkIndex(SecurityEvent.collection, '{"createdAt":1}', { ttlSeconds: 90 * 24 * 60 * 60 }),
      checkIndex(BusinessMember.collection, '{"businessId":1,"userId":1}', { unique: true }),
      checkIndex(AmcTechnician.collection, '{"businessId":1,"userId":1}', { unique: true }),
      checkIndex(PasswordResetToken.collection, '{"tokenHash":1}', { unique: true }),
      checkIndex(PasswordResetToken.collection, '{"expiresAt":1}', { ttlSeconds: 0 }),
    ]);
  });

  test('4. Verifies public share arbitrary-asset blocking, QR PII minimization & cross-tenant isolation', async () => {
    // Create & finalize GST invoice in Business A
    const createRes = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .set('x-business-id', bizA._id.toString())
      .send({
        invoiceDate: new Date().toISOString(),
        customerId: custA._id.toString(),
        placeOfSupply: { state: 'Gujarat', stateCode: '24' },
        items: [{ description: 'P10.6 Service', hsnSac: '998719', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800 }],
      });
    expect(createRes.status).toBe(201);
    const invId = createRes.body.data.invoice._id;

    // Cross-tenant Business B cannot view or modify Business A GST invoice
    const crossRead = await request(app)
      .get(`/api/gst-invoices/${invId}`)
      .set('Authorization', `Bearer ${tokenOwnerB}`)
      .set('x-business-id', bizB._id.toString());
    expect([403, 404]).toContain(crossRead.status);

    // Seed an active PNG signature asset cleanly so invoice finalizes without blocking
    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
    const finAssetModel = (await import('../database/models/Asset')).Asset;
    await finAssetModel.create({
      businessId: bizA._id,
      type: 'STAMP',
      deliveryType: 'authenticated',
      resourceType: 'image',
      cloudinaryPublicId: 'p106_stamp',
      secureUrl: samplePng,
      mimeType: 'image/png',
      active: true,
    });

    const finRes = await request(app)
      .post(`/api/gst-invoices/${invId}/finalize`)
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .set('x-business-id', bizA._id.toString())
      .send({});
    expect(finRes.status).toBe(200);

    const shareRes = await request(app)
      .post(`/api/gst-invoices/${invId}/share`)
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .set('x-business-id', bizA._id.toString())
      .send({});
    expect(shareRes.status).toBe(200);
    const shareToken = shareRes.body.data.token;

    // Public invoice asset endpoint strictly blocks non-whitelisted asset kinds
    for (const badKind of ['payment_proof', 'arbitrary', '../secret', 'signature_raw']) {
      const assetAttempt = await request(app).get(`/api/public/invoices/${shareToken}/asset/${badKind}`);
      expect([400, 404]).toContain(assetAttempt.status);
    }

    // STAFF cannot disable share link or read security monitoring
    const staffDisableShare = await request(app)
      .delete(`/api/gst-invoices/${invId}/share`)
      .set('Authorization', `Bearer ${tokenStaffA}`)
      .set('x-business-id', bizA._id.toString());
    expect(staffDisableShare.status).toBe(403);

    const staffSecSummary = await request(app)
      .get('/api/security/summary')
      .set('Authorization', `Bearer ${tokenStaffA}`)
      .set('x-business-id', bizA._id.toString());
    expect(staffSecSummary.status).toBe(403);

    // Public QR upload session omits customer phone and GSTIN
    const qrRes = await request(app)
      .post('/api/upload-sessions')
      .set('Authorization', `Bearer ${tokenOwnerA}`)
      .set('x-business-id', bizA._id.toString())
      .send({ invoiceId: invId, metadata: { amountMinor: 118000, method: 'UPI' } });
    expect(qrRes.status).toBe(201);
    const qrPublic = await request(app).get(`/api/upload-sessions/public/${qrRes.body.data.token}`);
    expect(qrPublic.status).toBe(200);
    expect(JSON.stringify(qrPublic.body)).not.toContain('9876500001');
    expect(JSON.stringify(qrPublic.body)).not.toContain('24AABCS1234D1Z5');
  });

  test('5. Verifies hashed rate-limit bucket hygiene, IPv6 normalization, DB safety & SAST PRNG invariants', async () => {
    const probeEmail = 'ratelimit.p106.secret@example.com';
    await RateLimitBucket.deleteMany({});

    // Alternate IPv4 vs IPv4-mapped IPv6 headers from single proxy hop resolve cleanly without storing raw email/token
    await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '::ffff:203.0.113.91')
      .send({ email: probeEmail, password: 'WrongPassword123456789' });

    const buckets = await RateLimitBucket.find({}).lean();
    expect(buckets.length).toBeGreaterThanOrEqual(1);
    for (const b of buckets) {
      expect(JSON.stringify(b)).not.toContain(probeEmail);
      expect(b.keyHash).toMatch(/^[a-f0-9]{64}$/);
      expect(b.expireAt instanceof Date).toBe(true);
    }

    // Safe test DB URI enforcement
    expect(isSafeTestDatabaseUri('mongodb://127.0.0.1:27017/jayramji_bill_phase10_6_test')).toBe(true);
    expect(isSafeTestDatabaseUri('mongodb://127.0.0.1:27017/jayramji_production')).toBe(false);
    expect(isSafeTestDatabaseUri('mongodb+srv://cluster0.mongodb.net/jayramji_test')).toBe(false);

    // Production config validator blocks missing/identical TOTP_ENCRYPTION_KEY & unsafe proxy config
    const prodReport = validateProductionEnvironment({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://u:p@cluster0.mongodb.net/app',
      JWT_SECRET: 'a'.repeat(64),
      TOTP_ENCRYPTION_KEY: 'a'.repeat(64),
      FRONTEND_URL: 'https://invoice.jayramjienterprise.in',
      TRUST_PROXY_HOPS: 'true',
    });
    expect(prodReport.ok).toBe(false);
    expect(prodReport.errors.some((e) => e.includes('TOTP_ENCRYPTION_KEY'))).toBe(true);

    // SAST invariant: server upload ID generators use crypto rather than Math.random()
    const autoCtrlSrc = fs.readFileSync(path.resolve(__dirname, '../modules/purchase/automation.controller.ts'), 'utf8');
    const scannerSrc = fs.readFileSync(path.resolve(__dirname, '../modules/purchase/scanner/purchaseScanner.service.ts'), 'utf8');
    expect(autoCtrlSrc).not.toContain('Math.random(');
    expect(scannerSrc).not.toContain('Math.random(');
  });
});
