import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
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
import { env, validateProductionEnvironment, isSafeTestDatabaseUri } from '../config/env';
import { isOriginAllowed } from '../config/cors';
import { resetAllRateLimiters } from '../middleware/rateLimiter';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { AmcTechnician } from '../database/models/AmcTechnician';
import { AmcQuotation } from '../database/models/AmcQuotation';
import { CustomerAcEquipment } from '../database/models/CustomerAcEquipment';
import { PaymentAccount } from '../database/models/PaymentAccount';
import { PasswordResetToken } from '../database/models/PasswordResetToken';
import { InvoiceRenderService } from '../services/InvoiceRenderService';
import { AmcRenderService } from '../services/AmcRenderService';
import { resolveRenderAssetsToDataUris, sanitizeDownloadFilename } from '../services/PdfSecurityHelper';
import { emailService } from '../services/EmailService';
import { findLegacyTechnicianAccounts } from '../scripts/diagnose_legacy_technicians';

const TEST_MONGO_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jayramji_bill_test';

let ownerA: any;
let staffA: any;
let ownerB: any;
let bizA: any;
let bizB: any;
let customerA: any;
let customerB: any;
let equipmentA: any;
let quotationA: any;
let quotationB: any;
let tokenOwnerA: string;
let tokenStaffA: string;
let tokenOwnerB: string;

function signTestToken(user: any) {
  return jwt.sign(
    {
      userId: user._id.toString(),
      email: user.email,
      tokenVersion: user.tokenVersion ?? 0,
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: '1h',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
}

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const pwHash = await bcrypt.hash('StrongTestPassphrase2026!', 10);

  ownerA = await User.create({
    name: 'Owner Alpha',
    email: 'owner.alpha.sec10@example.com',
    phone: '9999000011',
    passwordHash: pwHash,
    status: 'ACTIVE',
  });
  staffA = await User.create({
    name: 'Staff Alpha',
    email: 'staff.alpha.sec10@example.com',
    phone: '9999000022',
    passwordHash: pwHash,
    status: 'ACTIVE',
  });
  ownerB = await User.create({
    name: 'Owner Beta',
    email: 'owner.beta.sec10@example.com',
    phone: '9999000033',
    passwordHash: pwHash,
    status: 'ACTIVE',
  });

  bizA = await Business.create({
    name: 'Alpha HVAC Co',
    displayName: 'Alpha HVAC Co',
    address: { line1: 'Line 1', city: 'Mundra', state: 'Gujarat', postalCode: '370421', country: 'India' },
    contact: { phone: '9999000011', email: 'owner.alpha.sec10@example.com' },
    status: 'ACTIVE',
  });
  bizB = await Business.create({
    name: 'Beta Cooling Co',
    displayName: 'Beta Cooling Co',
    address: { line1: 'Line 2', city: 'Bhuj', state: 'Gujarat', postalCode: '370001', country: 'India' },
    contact: { phone: '9999000033', email: 'owner.beta.sec10@example.com' },
    status: 'ACTIVE',
  });

  await BusinessMember.create([
    { businessId: bizA._id, userId: ownerA._id, role: 'OWNER', status: 'ACTIVE' },
    { businessId: bizA._id, userId: staffA._id, role: 'STAFF', status: 'ACTIVE' },
    { businessId: bizB._id, userId: ownerB._id, role: 'OWNER', status: 'ACTIVE' },
  ]);

  customerA = await Customer.create({
    businessId: bizA._id,
    name: 'Alpha Customer',
    contact: { phone: '9876500001' },
    address: { state: 'Gujarat' },
  });
  customerB = await Customer.create({
    businessId: bizB._id,
    name: 'Beta Customer',
    contact: { phone: '9876500002' },
    address: { state: 'Gujarat' },
  });

  equipmentA = await CustomerAcEquipment.create({
    businessId: bizA._id,
    customerId: customerA._id,
    acType: 'SPLIT',
    tonnage: '1.5 Ton',
    brand: 'Daikin',
    installationLocation: 'Room 1',
    status: 'OPERATIONAL',
    active: true,
  });

  quotationA = await AmcQuotation.create({
    businessId: bizA._id,
    quotationNumber: 'QT-SEC-0001',
    customerId: customerA._id,
    quotationType: 'NON_COMPREHENSIVE',
    quotationDate: new Date(),
    validUntil: new Date(Date.now() + 86400000 * 30),
    paymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
    items: [{ serialNumber: 1, description: 'Annual AC AMC', period: 'Annual', quantity: 1, unitPrice: 3000, amount: 3000 }],
    subtotal: 3000,
    discount: 0,
    taxAmount: 0,
    grandTotal: 3000,
    status: 'ACCEPTED',
    active: true,
  });

  quotationB = await AmcQuotation.create({
    businessId: bizB._id,
    quotationNumber: 'QT-SEC-B-0001',
    customerId: customerB._id,
    quotationType: 'NON_COMPREHENSIVE',
    quotationDate: new Date(),
    validUntil: new Date(Date.now() + 86400000 * 30),
    paymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
    items: [{ serialNumber: 1, description: 'Beta AC AMC', period: 'Annual', quantity: 1, unitPrice: 4000, amount: 4000 }],
    subtotal: 4000,
    discount: 0,
    taxAmount: 0,
    grandTotal: 4000,
    status: 'ACCEPTED',
    active: true,
  });

  tokenOwnerA = signTestToken(ownerA);
  tokenStaffA = signTestToken(staffA);
  tokenOwnerB = signTestToken(ownerB);
});

afterEach(() => {
  resetAllRateLimiters();
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('Phase 10.2 — Security Hardening Regression Suite', () => {
  describe('1. Credentials, Relay & Production Config Fail-Closed (CRIT-01, HIGH-05, MED-03)', () => {
    it('contains zero hardcoded Gmail credentials or relay fallback secrets in frontend relay route', () => {
      const relayPath = path.resolve(__dirname, '../../../frontend/src/app/api/send-email/route.ts');
      const source = fs.readFileSync(relayPath, 'utf-8');
      expect(source).not.toContain('priymavani001');
      expect(source).not.toContain('jre_internal_email_secret_key_2026');
      expect(source).toContain('rejectUnauthorized: true');
      expect(source).toContain('timingSafeEqual');
    });

    it('rejects weak, missing, or insecure production JWT/FRONTEND_URL/relay settings cleanly', () => {
      const badReport = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/prod',
        JWT_SECRET: 'development_jwt_signing_secret_key_1234567890',
        FRONTEND_URL: 'http://localhost:3000',
        EMAIL_RELAY_URL: 'https://invoice.jayramjienterprise.in/api/send-email',
        INTERNAL_EMAIL_SECRET: 'development_jwt_signing_secret_key_1234567890',
      });
      expect(badReport.ok).toBe(false);
      expect(badReport.errors.length).toBeGreaterThanOrEqual(3);

      const goodReport = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/prod',
        JWT_SECRET: 'A_Very_Strong_Random_JWT_Secret_Over_32_Chars_2026!',
        FRONTEND_URL: 'https://invoice.jayramjienterprise.in',
        EMAIL_RELAY_URL: 'https://invoice.jayramjienterprise.in/api/send-email',
        INTERNAL_EMAIL_SECRET: 'Completely_Independent_Relay_Secret_Over_32_Chars_99!',
        CLOUDINARY_CLOUD_NAME: 'demo',
        CLOUDINARY_API_KEY: 'key',
        CLOUDINARY_API_SECRET: 'secret',
      });
      expect(goodReport.ok).toBe(true);
    });

    it('validates test database URIs strictly and prevents reset-url logging', async () => {
      expect(isSafeTestDatabaseUri('mongodb://127.0.0.1:27017/jayramji_bill_test')).toBe(true);
      expect(isSafeTestDatabaseUri('mongodb://127.0.0.1:27017/jayramji_bill')).toBe(false);
      expect(isSafeTestDatabaseUri('mongodb+srv://user:pw@cluster.mongodb.net/jayramji_bill_test')).toBe(false);

      const transporterSpy = jest.spyOn(emailService as any, 'getTransporter').mockReturnValue(null);
      const logSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const sent = await emailService.sendPasswordResetEmail(
        'owner.alpha.sec10@example.com',
        'https://invoice.jayramjienterprise.in/reset-password?token=SECRET_RESET_123',
        'Owner'
      );
      expect(sent).toBe(false);
      const loggedOutput = logSpy.mock.calls.flat().join(' ');
      expect(loggedOutput).not.toContain('SECRET_RESET_123');
      logSpy.mockRestore();
      transporterSpy.mockRestore();
    });
  });

  describe('2. AMC Technician Account Security & Isolation (CRIT-02)', () => {
    it('creates business-owned operational technicians without User login or Tech@123 password and blocks STAFF/escalation', async () => {
      // STAFF forbidden
      const staffAttempt = await request(app)
        .post('/api/amc/technicians')
        .set('Authorization', `Bearer ${tokenStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Unauthorized Tech', phone: '9876543211' });
      expect(staffAttempt.status).toBe(403);

      // Privileged role mass assignment rejected
      const escalateAttempt = await request(app)
        .post('/api/amc/technicians')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Fake Admin Tech', role: 'OWNER' });
      expect(escalateAttempt.status).toBe(403);

      // Creating technician matching existing Owner B email must NOT link or mutate Owner B
      const userCountBefore = await User.countDocuments();
      const memberCountBefore = await BusinessMember.countDocuments({ businessId: bizA._id });
      const createRes = await request(app)
        .post('/api/amc/technicians')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          name: 'Ramesh HVAC Tech',
          phone: '9898989898',
          email: ownerB.email,
          specialization: 'Split & VRF',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data.hasLoginAccess).toBe(false);
      expect(createRes.body.data.source).toBe('TECHNICIAN_PROFILE');
      expect(await User.countDocuments()).toBe(userCountBefore);
      expect(await BusinessMember.countDocuments({ businessId: bizA._id })).toBe(memberCountBefore);

      // Owner B's phone must remain untouched
      const reloadedOwnerB = await User.findById(ownerB._id);
      expect(reloadedOwnerB?.phone).toBe('9999000033');
    });

    it('isolates BusinessMember technician updates from global User identity and blocks cross-tenant assignment', async () => {
      const originalPhone = staffA.phone;
      const updateRes = await request(app)
        .patch(`/api/amc/technicians/${staffA._id}`)
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Business Scoped Display Name', phone: '9111222333' });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.name).toBe('Business Scoped Display Name');

      // Global User remains unmodified
      const globalStaff = await User.findById(staffA._id);
      expect(globalStaff?.name).toBe('Staff Alpha');
      expect(globalStaff?.phone).toBe(originalPhone);

      // Create visit in Business A cannot assign Business B user/technician
      const contractRes = await request(app)
        .post('/api/amc/contracts')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: customerA._id.toString(),
          contractType: 'NON_COMPREHENSIVE',
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 86400000 * 365).toISOString(),
          coveredUnits: [{ acEquipmentId: equipmentA._id.toString() }],
          financials: { contractAmount: 2500, discount: 0, taxAmount: 0, finalAmount: 2500, paidAmount: 0 },
          activationTrigger: 'ADMIN_APPROVAL',
        });
      expect(contractRes.status).toBe(201);

      const visitRes = await request(app)
        .post('/api/amc/visits')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          contractId: contractRes.body.data._id,
          acEquipmentId: equipmentA._id.toString(),
          serviceType: 'BREAKDOWN_REPAIR',
          technicianId: ownerB._id.toString(),
        });
      expect(visitRes.status).toBe(404);
    });

    it('supports explicit invitation acceptance only with compliant password and detects legacy accounts read-only', async () => {
      const tech = await AmcTechnician.create({
        businessId: bizA._id,
        name: 'Invited Field Tech',
        email: 'invited.tech.sec10@example.com',
        phone: '9000011111',
        active: true,
      });

      const rawInviteToken = crypto.randomBytes(32).toString('hex');
      tech.inviteStatus = 'INVITED';
      tech.inviteTokenHash = crypto.createHash('sha256').update(rawInviteToken).digest('hex');
      tech.inviteExpiresAt = new Date(Date.now() + 3600000);
      await tech.save();

      // Reject weak password (< 15 chars)
      const weakAccept = await request(app).post('/api/auth/accept-invitation').send({
        token: rawInviteToken,
        password: 'Tech@123',
      });
      expect(weakAccept.status).toBe(400);

      // Accept with strong 15+ char password
      const okAccept = await request(app).post('/api/auth/accept-invitation').send({
        token: rawInviteToken,
        password: 'InvitedTechStrongPass2026!',
      });
      expect(okAccept.status).toBe(200);

      const createdUser = await User.findOne({ email: 'invited.tech.sec10@example.com' });
      expect(createdUser).toBeTruthy();
      const member = await BusinessMember.findOne({ businessId: bizA._id, userId: createdUser!._id });
      expect(member?.role).toBe('STAFF');

      // Verify read-only legacy diagnostic detects synthetic @jayramji.local / Tech@123 cleanly without mutating DB
      const legacyUser = await User.create({
        name: 'Legacy Synthetic Tech',
        email: 'tech.legacy@jayramji.local',
        passwordHash: await bcrypt.hash('Tech@123', 10),
        status: 'ACTIVE',
      });
      await BusinessMember.create({ businessId: bizA._id, userId: legacyUser._id, role: 'STAFF', status: 'ACTIVE' });

      const findings = await findLegacyTechnicianAccounts();
      expect(findings.some((f) => f.userId === String(legacyUser._id) && f.reasons.includes('LEGACY_SHARED_DEFAULT_PASSWORD_HASH'))).toBe(true);
    });
  });

  describe('3. AMC Quotation & Multi-Tenant Isolation (HIGH-04)', () => {
    it('prevents cross-tenant quotation conversion and cross-business equipment binding', async () => {
      const crossContractRes = await request(app)
        .post('/api/amc/contracts')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({
          customerId: customerA._id.toString(),
          quotationId: quotationB._id.toString(),
          contractType: 'NON_COMPREHENSIVE',
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 86400000 * 365).toISOString(),
          coveredUnits: [{ acEquipmentId: equipmentA._id.toString() }],
          financials: { contractAmount: 4000, discount: 0, taxAmount: 0, finalAmount: 4000, paidAmount: 0 },
          activationTrigger: 'ADMIN_APPROVAL',
        });
      expect(crossContractRes.status).toBe(404);

      // Verify Business B quotation was NOT mutated
      const reloadedB = await AmcQuotation.findById(quotationB._id);
      expect(reloadedB?.status).toBe('ACCEPTED');
      expect(reloadedB?.convertedContractId).toBeNull();

      // Business A quotation rejected if update tried by Business B
      const crossPatch = await request(app)
        .patch(`/api/amc/quotations/${quotationA._id}`)
        .set('Authorization', `Bearer ${tokenOwnerB}`)
        .set('x-business-id', bizB._id.toString())
        .send({ paymentTerms: 'HIJACKED' });
      expect(crossPatch.status).toBe(404);
    });
  });

  describe('4. RBAC Role Enforcement Across Sensitive Endpoints (HIGH-02)', () => {
    it('blocks STAFF from privileged payment account, condition, vendor, purchase payment & AMC admin mutations', async () => {
      const payAcctRes = await request(app)
        .post('/api/payment-accounts')
        .set('Authorization', `Bearer ${tokenStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Rogue Cash', type: 'CASH' });
      expect(payAcctRes.status).toBe(403);

      const condRes = await request(app)
        .post('/api/conditions')
        .set('Authorization', `Bearer ${tokenStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ text: 'Unauthorized condition' });
      expect(condRes.status).toBe(403);

      const vendorRes = await request(app)
        .post('/api/vendors')
        .set('Authorization', `Bearer ${tokenStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Unauthorized Vendor' });
      expect(vendorRes.status).toBe(403);

      const planRes = await request(app)
        .post('/api/amc/plans')
        .set('Authorization', `Bearer ${tokenStaffA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Staff Plan', planType: 'NON_COMPREHENSIVE', durationMonths: 12 });
      expect(planRes.status).toBe(403);

      // OWNER succeeds on PaymentAccount creation
      const ownerPayAcct = await request(app)
        .post('/api/payment-accounts')
        .set('Authorization', `Bearer ${tokenOwnerA}`)
        .set('x-business-id', bizA._id.toString())
        .send({ name: 'Owner Cash', type: 'CASH' });
      expect(ownerPayAcct.status).toBe(201);
      expect(await PaymentAccount.countDocuments({ businessId: bizA._id })).toBe(1);
    });
  });

  describe('5. JWT Hardening, Session Invalidation, Password Policy & Hash Exclusion (MED-02, LOW-01, LOW-02)', () => {
    it('excludes passwordHash from default User queries & JSON serialization', async () => {
      const fetched = await User.findById(ownerA._id);
      expect((fetched as any).passwordHash).toBeUndefined();
      const serialized = JSON.stringify(fetched);
      expect(serialized).not.toContain('passwordHash');
    });

    it('enforces 15-char min, 72-byte max, and common-password blocklist on registration', async () => {
      const shortRes = await request(app).post('/api/auth/register').send({
        name: 'Short Pw',
        email: 'short.sec10@example.com',
        password: 'ShortPass123!',
      });
      expect(shortRes.status).toBe(400);

      const commonRes = await request(app).post('/api/auth/register').send({
        name: 'Common Pw',
        email: 'common.sec10@example.com',
        password: 'password1234567',
      });
      expect(commonRes.status).toBe(400);

      const longBytesRes = await request(app).post('/api/auth/register').send({
        name: 'Too Long Pw',
        email: 'long.sec10@example.com',
        password: 'A'.repeat(73),
      });
      expect(longBytesRes.status).toBe(400);
    });

    it('rejects alg=none, wrong issuer, and pre-reset tokens immediately after password reset', async () => {
      // alg=none unsigned JWT
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ userId: ownerA._id.toString(), email: ownerA.email })).toString('base64url');
      const noneRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${header}.${payload}.`);
      expect(noneRes.status).toBe(401);

      // Wrong issuer
      const badIssuerToken = jwt.sign(
        { userId: ownerA._id.toString(), email: ownerA.email, tokenVersion: ownerA.tokenVersion ?? 0 },
        env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '1h', issuer: 'evil-issuer', audience: env.JWT_AUDIENCE }
      );
      const issRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${badIssuerToken}`);
      expect(issRes.status).toBe(401);

      // Dedicated user for password reset tokenVersion invalidation test
      const victim = await User.create({
        name: 'Session Victim',
        email: 'session.victim.sec10@example.com',
        passwordHash: await bcrypt.hash('OldVictimPassphrase2026!', 10),
        status: 'ACTIVE',
      });
      const oldSessionToken = signTestToken(victim);

      // Token works before password reset
      const preReset = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${oldSessionToken}`);
      expect(preReset.status).toBe(200);

      const rawReset = crypto.randomBytes(32).toString('hex');
      await PasswordResetToken.create({
        userId: victim._id,
        tokenHash: crypto.createHash('sha256').update(rawReset).digest('hex'),
        expiresAt: new Date(Date.now() + 600000),
      });

      const resetRes = await request(app).post('/api/auth/reset-password').send({
        token: rawReset,
        password: 'NewVictimPassphrase2026!',
        confirmPassword: 'NewVictimPassphrase2026!',
      });
      expect(resetRes.status).toBe(200);

      // Old token MUST be invalidated immediately
      const postReset = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${oldSessionToken}`);
      expect(postReset.status).toBe(401);
      expect(postReset.body.error.code).toBe('SESSION_INVALIDATED');
    });
  });

  describe('6. CORS, CSRF, Security Headers & Rate Limiting (HIGH-01 & CSRF)', () => {
    it('enforces strict CORS origins, security headers, cookie CSRF guard, and login rate limit', async () => {
      expect(isOriginAllowed('https://evil.vercel.app')).toBe(false);

      // Untrusted origin receives no Access-Control-Allow-Origin
      const badCors = await request(app)
        .get('/api/health')
        .set('Origin', 'https://attacker.vercel.app');
      expect(badCors.headers['access-control-allow-origin']).toBeUndefined();
      expect(badCors.headers['x-content-type-options']).toBe('nosniff');
      expect(badCors.headers['x-frame-options']).toBe('DENY');
      expect(badCors.headers['referrer-policy']).toBe('no-referrer');
      expect(badCors.headers['x-powered-by']).toBeUndefined();

      // Cookie-authenticated mutation missing Origin -> 403 CSRF_ORIGIN_REQUIRED
      const missingOriginCsrf = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `token=${tokenOwnerA}`)
        .set('Content-Type', 'application/json')
        .send({});
      expect(missingOriginCsrf.status).toBe(403);
      expect(missingOriginCsrf.body.error.code).toBe('CSRF_ORIGIN_REQUIRED');

      // Cookie-authenticated mutation from untrusted origin -> 403 CSRF_ORIGIN_FORBIDDEN
      const evilOriginCsrf = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `token=${tokenOwnerA}`)
        .set('Origin', 'https://evil-site.com')
        .set('Content-Type', 'application/json')
        .send({});
      expect(evilOriginCsrf.status).toBe(403);
      expect(evilOriginCsrf.body.error.code).toBe('CSRF_ORIGIN_FORBIDDEN');

      // Cookie-authenticated mutation from trusted origin WITH JSON / X-Requested-With -> 200
      const okOriginCsrf = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `token=${tokenOwnerA}`)
        .set('Origin', 'http://localhost:3000')
        .set('X-Requested-With', 'JayRamJi-Web')
        .send({});
      expect(okOriginCsrf.status).toBe(200);

      // Login rate limiting (>10 rapid failures -> 429)
      for (let i = 0; i < 10; i++) {
        const res = await request(app).post('/api/auth/login').send({
          email: 'ratelimit.target@example.com',
          password: 'WrongPasswordAttempt123!',
        });
        expect(res.status).toBe(401);
      }
      const throttled = await request(app).post('/api/auth/login').send({
        email: 'ratelimit.target@example.com',
        password: 'WrongPasswordAttempt123!',
      });
      expect(throttled.status).toBe(429);
      expect(throttled.headers['retry-after']).toBeDefined();
    });
  });

  describe('7. PDF/HTML Escaping & SSRF Prevention (CRIT-03 & HIGH-03)', () => {
    it('escapes HTML injection payloads and blocks untrusted SSRF URLs in Normal/AMC renderers & assets', async () => {
      const normalHtml = InvoiceRenderService.render({
        invoice: {
          id: '1',
          invoiceNumber: 'INV-<script>alert(1)</script>',
          invoiceDate: new Date(),
          amountInWords: 'One Hundred <img src=x onerror=alert(2)>',
          paymentTerms: 'NET 15',
          notes: null,
        },
        business: {
          name: 'Safe <b>Biz</b>',
          legalName: null,
          address: { line1: 'Line 1', country: 'India' },
          contact: {},
          invoiceTitle: 'TAX INVOICE',
        },
        customer: { name: 'Evil "<script>alert(3)</script>' },
        items: [{ serialNumber: 1, description: '<svg onload=alert(4)>AC Service', uom: 'JOB', quantity: 1, unitPrice: 100, amount: 100 }],
        totals: { subtotal: 100, discount: 0, taxableAmount: 100, taxes: [], taxTotal: 0, rounding: 0, grandTotal: 100, currency: 'INR' },
        assets: {
          logo: { secureUrl: 'http://169.254.169.254/latest/meta-data' },
          signature: { secureUrl: 'file:///etc/passwd' },
        },
      });
      expect(normalHtml).not.toContain('<script>');
      expect(normalHtml).not.toContain('<svg ');
      expect(normalHtml).not.toContain('169.254.169.254');
      expect(normalHtml).not.toContain('file:///etc/passwd');

      const amcHtml = AmcRenderService.render({
        quotation: {
          id: '2',
          quotationNumber: 'QT-<script>alert(1)</script>',
          quotationDate: new Date(),
          paymentTerms: 'NET 15',
        },
        business: { name: 'Biz <script>', legalName: null, address: { line1: 'Line' }, contact: {} },
        customer: { name: 'Cust <img src=x onerror=alert(1)>' },
        items: [{ serialNumber: 1, description: '<b>Item</b>', quantity: 1, unitPrice: 100, amount: 100 }],
        totals: { subtotal: 100, grandTotal: 100 },
        assets: { logo: { secureUrl: 'https://evil.example.com/steal.png' } },
      });
      expect(amcHtml).not.toContain('<script>');
      expect(amcHtml).not.toContain('evil.example.com');

      const amcContractHtml = AmcRenderService.renderContract({
        contract: {
          id: '3',
          contractNumber: 'AMC-<script>alert(1)</script>',
          contractType: 'NON_COMPREHENSIVE',
          startDate: new Date(),
          endDate: new Date(),
          status: 'ACTIVE',
          paymentStatus: 'UNPAID',
          coveredUnits: [{ brand: '<b>LG</b>', tonnage: '1.5', serial: '<script>', location: 'Hall' }],
          financials: { contractAmount: 1000, discount: 0, taxAmount: 0, finalAmount: 1000, paidAmount: 0 },
          planSnapshot: { durationMonths: 12, entitlements: [], termsAndConditions: ['<script>bad</script>'] },
        },
        business: { name: 'Safe <script>', legalName: null, address: { line1: 'Line' }, contact: {} },
        customer: { name: 'Cust <img src=x onerror=alert(9)>' },
        assets: { signature: { secureUrl: 'file:///etc/passwd' } },
      });
      expect(amcContractHtml).not.toContain('<script>');
      expect(amcContractHtml).not.toContain('file:///etc/passwd');

      await expect(
        resolveRenderAssetsToDataUris({
          logo: { secureUrl: 'http://169.254.169.254/latest/meta-data' },
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'UNTRUSTED_ASSET_URL' });

      expect(sanitizeDownloadFilename('../../secret"\r\n.pdf', 'fallback.pdf')).toBe('secret_.pdf');
    });
  });
});
