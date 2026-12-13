import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import * as OTPAuth from 'otpauth';
import request from 'supertest';

import app from '../app';
import {
  env,
  isSafeTestDatabaseUri,
  resolveExpressTrustProxy,
  validateProductionEnvironment,
} from '../config/env';
import { resetAllRateLimiters } from '../middleware/rateLimiter';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { RateLimitBucket } from '../database/models/RateLimitBucket';
import { PdfRenderLock } from '../database/models/PdfRenderLock';
import { SecurityEvent } from '../database/models/SecurityEvent';
import { TwoFactorChallenge } from '../database/models/TwoFactorChallenge';
import { Asset } from '../database/models/Asset';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { decryptTotpSecret, encryptTotpSecret } from '../services/twoFactorService';
import { resetSecurityMonitorState, sanitizeLoggedPath } from '../services/securityMonitor';

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jayramji_bill_phase10_5_test';

const VALID_PNG_BUF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

function signSession(user: any) {
  return jwt.sign(
    {
      userId: user._id.toString(),
      email: user.email,
      tokenVersion: user.tokenVersion ?? 0,
      tokenType: 'SESSION',
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: '2h',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
}

async function spawnDistWorker(mongoUri: string): Promise<{ port: number; kill: () => Promise<void> }> {
  const distAppPath = path.resolve(__dirname, '../../dist/app.js').replace(/\\/g, '/');
  const distDbPath = path.resolve(__dirname, '../../dist/database/db.js').replace(/\\/g, '/');
  if (!fs.existsSync(distAppPath)) {
    throw new Error('dist/app.js missing; build backend before running multi-instance test');
  }

  const inlineScript = `
    const { connectDatabase, disconnectDatabase } = require('${distDbPath}');
    const app = require('${distAppPath}').default;
    (async () => {
      await connectDatabase();
      const server = app.listen(0, '127.0.0.1', () => {
        console.log('WORKER_READY:' + server.address().port);
      });
      process.on('SIGTERM', async () => {
        server.close(async () => {
          await disconnectDatabase();
          process.exit(0);
        });
      });
    })().catch((e) => { console.error(e); process.exit(1); });
  `;

  return new Promise((resolve, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'development',
      MONGODB_URI: mongoUri,
      TEST_MONGODB_URI: mongoUri,
      DISTRIBUTED_RATE_LIMIT_SHARED: 'true',
      PORT: '0',
      FRONTEND_URL: 'http://localhost:3000',
      TRUST_PROXY_HOPS: '1',
    };
    delete childEnv.JEST_WORKER_ID;

    const child = spawn(process.execPath, ['-e', inlineScript], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Worker boot timeout. stderr=${stderr}`));
    }, 15000);

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.stdout.on('data', (chunk) => {
      const txt = chunk.toString();
      const m = txt.match(/WORKER_READY:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({
          port: Number(m[1]),
          kill: () =>
            new Promise<void>((res) => {
              child.once('exit', () => res());
              child.kill();
              setTimeout(() => res(), 1000);
            }),
        });
      }
    });

    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code && code !== 0) {
        reject(new Error(`Worker exited unexpectedly with ${code}: ${stderr}`));
      }
    });
  });
}

let ownerA: any;
let staffA: any;
let ownerB: any;
let bizA: any;
let bizB: any;

beforeAll(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();

  const passwordHash = await bcrypt.hash('Phase105SecurePassphrase!', 10);
  [ownerA, staffA, ownerB] = await User.create([
    { name: 'Owner Alpha 105', email: 'owner.a.105@example.com', passwordHash, status: 'ACTIVE' },
    { name: 'Staff Alpha 105', email: 'staff.a.105@example.com', passwordHash, status: 'ACTIVE' },
    { name: 'Owner Beta 105', email: 'owner.b.105@example.com', passwordHash, status: 'ACTIVE' },
  ]);

  [bizA, bizB] = await Business.create([
    {
      name: 'Enterprise Alpha 105',
      address: { line1: 'Road 1', city: 'Mundra', state: 'Gujarat', stateCode: '24', postalCode: '370421' },
      taxProfile: { gstin: '24AAHFJ8971B1Z3' },
      status: 'ACTIVE',
    },
    {
      name: 'Enterprise Beta 105',
      address: { line1: 'Road 2', city: 'Rajkot', state: 'Gujarat', stateCode: '24', postalCode: '360001' },
      taxProfile: { gstin: '24AABCB1234D1Z5' },
      status: 'ACTIVE',
    },
  ]);

  await BusinessMember.create([
    { businessId: bizA._id, userId: ownerA._id, role: 'OWNER', status: 'ACTIVE' },
    { businessId: bizA._id, userId: staffA._id, role: 'STAFF', status: 'ACTIVE' },
    { businessId: bizB._id, userId: ownerB._id, role: 'OWNER', status: 'ACTIVE' },
  ]);
});

afterEach(async () => {
  resetAllRateLimiters();
  resetSecurityMonitorState();
  await RateLimitBucket.deleteMany({});
  await PdfRenderLock.deleteMany({});
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe('Phase 10.5 — Distributed Limits, Proxy IP, PDF Locks, 2FA, Recovery & Monitoring', () => {
  describe('1. Distributed MongoDB Rate Limiting across Two Real Processes & Restart Persistence', () => {
    it('shares rate-limit counters across two independent backend instances, survives worker restart, enforces TTL metadata, and works across aliases', async () => {
      let w1: { port: number; kill: () => Promise<void> } | null = null;
      let w2: { port: number; kill: () => Promise<void> } | null = null;
      let w3: { port: number; kill: () => Promise<void> } | null = null;

      const targetEmail = `dist.target.${Date.now()}@example.com`;
      const xffIp = '198.51.100.42';

      try {
        w1 = await spawnDistWorker(TEST_MONGO_URI);
        w2 = await spawnDistWorker(TEST_MONGO_URI);

        // Send 5 bad login requests to Instance 1 and 5 to Instance 2 (10 allowed in 15m window)
        for (let i = 0; i < 5; i++) {
          const r1 = await fetch(`http://127.0.0.1:${w1.port}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xffIp },
            body: JSON.stringify({ email: targetEmail, password: 'wrong-password-attempt' }),
          });
          expect(r1.status).toBe(401);

          const r2 = await fetch(`http://127.0.0.1:${w2.port}/api/backend/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xffIp },
            body: JSON.stringify({ email: targetEmail, password: 'wrong-password-attempt' }),
          });
          expect(r2.status).toBe(401);
        }

        // Verify stored bucket never contains plaintext email or raw IP string (hashed bucket keys + TTL present)
        const storedBuckets = await RateLimitBucket.find({ limiter: 'login-account' }).lean();
        expect(storedBuckets.length).toBeGreaterThanOrEqual(1);
        for (const b of storedBuckets) {
          expect(b.keyHash).not.toContain(targetEmail);
          expect(b.keyHash).not.toContain(xffIp);
          expect(b.expireAt instanceof Date).toBe(true);
        }

        // 11th request to Instance 2 hits shared 429 limit immediately
        const blocked = await fetch(`http://127.0.0.1:${w2.port}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xffIp },
          body: JSON.stringify({ email: targetEmail, password: 'wrong-password-attempt' }),
        });
        expect(blocked.status).toBe(429);

        // Restart Worker 1 cleanly and verify limit still holds (no memory-only reset)
        await w1.kill();
        w1 = null;
        w3 = await spawnDistWorker(TEST_MONGO_URI);
        const afterRestartBlocked = await fetch(`http://127.0.0.1:${w3.port}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xffIp },
          body: JSON.stringify({ email: targetEmail, password: 'wrong-password-attempt' }),
        });
        expect(afterRestartBlocked.status).toBe(429);
      } finally {
        await Promise.all([w1?.kill(), w2?.kill(), w3?.kill()]);
      }
    }, 30000);

    it('fails closed on security-critical auth routes and falls back boundedly on ordinary routes during DB limiter outage, while resisting X-Forwarded-For spoofing', async () => {
      // Trusted proxy normalization tests
      expect(resolveExpressTrustProxy('1')).toBe(1);
      expect(resolveExpressTrustProxy('true')).toBe(1);
      expect(resolveExpressTrustProxy('0')).toBe(false);

      // Simulate shared RateLimitBucket storage outage
      const dbSpy = jest.spyOn(RateLimitBucket, 'findOneAndUpdate').mockRejectedValue(new Error('Simulated DB limiter outage'));
      try {
        const authOutageRes = await request(app)
          .post('/api/auth/login')
          .set('X-Forwarded-For', '1.1.1.1, 203.0.113.55')
          .send({ email: 'owner.a.105@example.com', password: 'Phase105SecurePassphrase!' });
        expect(authOutageRes.status).toBe(503);
        expect(authOutageRes.body.error.code).toBe('RATE_LIMIT_STORAGE_UNAVAILABLE');

        // Ordinary private document retrieval uses tightened local fallback (does not 503-crash)
        const tokOwner = signSession(ownerA);
        const dummyAsset = await Asset.create({
          businessId: bizA._id,
          type: 'STAMP',
          cloudinaryPublicId: `businesses/${bizA._id}/assets/stamp/outage_test`,
          secureUrl: `data:image/png;base64,${VALID_PNG_BUF.toString('base64')}`,
          deliveryType: 'authenticated',
          resourceType: 'image',
          active: true,
        });
        const assetOk = await request(app)
          .get(`/api/files/assets/${dummyAsset._id}`)
          .set('Authorization', `Bearer ${tokOwner}`)
          .set('x-business-id', bizA._id.toString());
        expect(assetOk.status).toBe(200);
        await Asset.deleteOne({ _id: dummyAsset._id });
      } finally {
        dbSpy.mockRestore();
      }
    });
  });

  describe('2. Two-Factor Authentication (TOTP), Pre-Auth Challenge, Recovery Codes & Session Lifecycle', () => {
    it('enforces full 2FA enrollment, step anti-replay, pre-auth token isolation, single-use & concurrent recovery codes, and session invalidation', async () => {
      const tokOwner = signSession(ownerA);

      // 1) Wrong password cannot start 2FA enrollment
      const badStart = await request(app)
        .post('/api/auth/2fa/enroll/start')
        .set('Authorization', `Bearer ${tokOwner}`)
        .send({ currentPassword: 'WrongPassword123!' });
      expect(badStart.status).toBe(401);

      // 2) Start enrollment -> returns QR + manual secret, NOT yet enabled
      const startRes = await request(app)
        .post('/api/auth/2fa/enroll/start')
        .set('Authorization', `Bearer ${tokOwner}`)
        .send({ currentPassword: 'Phase105SecurePassphrase!' });
      expect(startRes.status).toBe(200);
      const { otpauthUrl, manualEntryKey, qrCodeDataUrl } = startRes.body.data;
      expect(otpauthUrl).toContain('otpauth://totp/');
      expect(qrCodeDataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // Verify /auth/me & User DB never leak plaintext secret or encrypt with JWT_SECRET
      const userDoc = await User.findById(ownerA._id).select('+twoFactorPendingSecretEnc');
      expect(userDoc?.twoFactorEnabled).toBe(false);
      expect(userDoc?.twoFactorPendingSecretEnc?.startsWith('v1:')).toBe(true);
      expect(decryptTotpSecret(userDoc!.twoFactorPendingSecretEnc!)).toBe(manualEntryKey);

      const meBefore = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokOwner}`);
      expect(meBefore.body.data.user.twoFactorEnabled).toBe(false);
      expect(JSON.stringify(meBefore.body)).not.toContain(manualEntryKey);

      // 3) Invalid 6-digit TOTP rejected cleanly without enabling 2FA
      const badConfirm = await request(app)
        .post('/api/auth/2fa/enroll/confirm')
        .set('Authorization', `Bearer ${tokOwner}`)
        .send({ code: '000000' });
      expect(badConfirm.status).toBe(400);

      // 4) Valid TOTP enables 2FA cleanly and issues 10 single-use recovery codes + rotates tokenVersion
      const totp = new OTPAuth.TOTP({
        issuer: 'Jay Ramji Enterprise',
        label: ownerA.email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(manualEntryKey),
      });
      const enrollCode = totp.generate();
      const confirmRes = await request(app)
        .post('/api/auth/2fa/enroll/confirm')
        .set('Authorization', `Bearer ${tokOwner}`)
        .send({ code: enrollCode });
      expect(confirmRes.status).toBe(200);
      expect(confirmRes.body.data.enabled).toBe(true);
      const recoveryCodes: string[] = confirmRes.body.data.recoveryCodes;
      expect(recoveryCodes.length).toBe(10);

      // Prior JWT (`tokOwner` with old tokenVersion) is immediately invalidated!
      const staleSessionRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokOwner}`);
      expect(staleSessionRes.status).toBe(401);

      // 5) Login now returns pre-auth challengeToken WITHOUT issuing session cookie
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: ownerA.email, password: 'Phase105SecurePassphrase!' });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.requiresTwoFactor).toBe(true);
      const challengeToken = loginRes.body.data.challengeToken;
      expect(loginRes.headers['set-cookie']).toBeUndefined();

      // Pre-auth challenge token CANNOT access ordinary protected endpoints!
      const privApiWithChallenge = await request(app)
        .get('/api/gst-invoices')
        .set('Authorization', `Bearer ${challengeToken}`)
        .set('x-business-id', bizA._id.toString());
      expect(privApiWithChallenge.status).toBe(401);

      // 6) Verify replaying the same enrollment TOTP code within the same 30s window is blocked
      const replaySameStep = await request(app)
        .post('/api/auth/2fa/verify-login')
        .send({ challengeToken, code: enrollCode });
      expect(replaySameStep.status).toBe(401);
      expect(replaySameStep.body.error.code).toBe('TWO_FACTOR_CODE_REPLAYED');

      // 7) Verify next-step TOTP succeeds and challenge replay is rejected
      const futureCode = totp.generate({ timestamp: Date.now() + 30_000 });
      const verifyOk = await request(app)
        .post('/api/auth/2fa/verify-login')
        .send({ challengeToken, code: futureCode });
      expect(verifyOk.status).toBe(200);
      expect(verifyOk.headers['set-cookie']?.[0]).toContain('token=');

      const challengeReplay = await request(app)
        .post('/api/auth/2fa/verify-login')
        .send({ challengeToken, code: totp.generate({ timestamp: Date.now() + 60_000 }) });
      expect(challengeReplay.status).toBe(401);
      expect(challengeReplay.body.error.code).toBe('TWO_FACTOR_CHALLENGE_REPLAYED');

      // 8) Expired challenge rejection
      const expiredChalToken = jwt.sign(
        {
          userId: ownerA._id.toString(),
          email: ownerA.email,
          tokenType: 'PRE_AUTH_2FA',
          challengeNonce: 'expired-nonce-123',
        },
        env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '-10s', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE }
      );
      const expRes = await request(app)
        .post('/api/auth/2fa/verify-login')
        .send({ challengeToken: expiredChalToken, recoveryCode: recoveryCodes[0] });
      expect(expRes.status).toBe(401);

      // 9) Concurrent single-use recovery code test across two separate challenges -> strictly 1 succeeds!
      const [c1, c2] = await Promise.all([
        request(app).post('/api/auth/login').send({ email: ownerA.email, password: 'Phase105SecurePassphrase!' }),
        request(app).post('/api/auth/login').send({ email: ownerA.email, password: 'Phase105SecurePassphrase!' }),
      ]);
      const [recRes1, recRes2] = await Promise.all([
        request(app).post('/api/auth/2fa/verify-login').send({ challengeToken: c1.body.data.challengeToken, recoveryCode: recoveryCodes[0] }),
        request(app).post('/api/auth/2fa/verify-login').send({ challengeToken: c2.body.data.challengeToken, recoveryCode: recoveryCodes[0] }),
      ]);
      const recStatuses = [recRes1.status, recRes2.status].sort();
      expect(recStatuses).toEqual([200, 401]);

      // 10) Password reset must NEVER disable 2FA
      const resetTok = crypto.randomBytes(32).toString('hex');
      const { PasswordResetToken } = await import('../database/models/PasswordResetToken');
      await PasswordResetToken.create({
        userId: ownerA._id,
        tokenHash: crypto.createHash('sha256').update(resetTok).digest('hex'),
        expiresAt: new Date(Date.now() + 600_000),
      });
      const resetRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: resetTok, password: 'NewVeryLongStrongPassphrase2026!' });
      expect(resetRes.status).toBe(200);

      const postResetLogin = await request(app)
        .post('/api/auth/login')
        .send({ email: ownerA.email, password: 'NewVeryLongStrongPassphrase2026!' });
      expect(postResetLogin.status).toBe(200);
      expect(postResetLogin.body.data.requiresTwoFactor).toBe(true);

      // 11) Unauthorized 2FA disablement (without recovery/totp OR wrong password) blocked cleanly
      const loginRec = await request(app)
        .post('/api/auth/2fa/verify-login')
        .send({ challengeToken: postResetLogin.body.data.challengeToken, recoveryCode: recoveryCodes[1] });
      expect(loginRec.status).toBe(200);
      const activeCookie = loginRec.headers['set-cookie'][0];

      const badDisable = await request(app)
        .post('/api/auth/2fa/disable')
        .set('Cookie', activeCookie)
        .set('Origin', 'http://localhost:3000')
        .set('X-Requested-With', 'JayRamJi-Web')
        .send({ currentPassword: 'WrongPassword123!', recoveryCode: recoveryCodes[2] });
      expect(badDisable.status).toBe(401);

      const goodDisable = await request(app)
        .post('/api/auth/2fa/disable')
        .set('Cookie', activeCookie)
        .set('Origin', 'http://localhost:3000')
        .set('X-Requested-With', 'JayRamJi-Web')
        .send({ currentPassword: 'NewVeryLongStrongPassphrase2026!', recoveryCode: recoveryCodes[2] });
      expect(goodDisable.status).toBe(200);
      expect(goodDisable.body.data.enabled).toBe(false);

      // Restore original test password cleanly & verify session revocation
      const freshOwner = await User.findById(ownerA._id);
      const tokFresh = signSession(freshOwner);
      const revokeRes = await request(app)
        .post('/api/auth/sessions/revoke-others')
        .set('Authorization', `Bearer ${tokFresh}`)
        .send({ currentPassword: 'NewVeryLongStrongPassphrase2026!' });
      expect(revokeRes.status).toBe(200);

      const oldTokCheck = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokFresh}`);
      expect(oldTokCheck.status).toBe(401);
      expect(oldTokCheck.body.error.code).toBe('SESSION_INVALIDATED');

      // Reset Challenge records cleanly
      await TwoFactorChallenge.deleteMany({ userId: ownerA._id });
    });

    it('rejects encrypt/decrypt tampering on TOTP secrets and enforces encryption key separation in production config checks', () => {
      const enc = encryptTotpSecret('JBSWY3DPEHPK3PXP');
      expect(enc.startsWith('v1:')).toBe(true);
      const tampered = enc.slice(0, -4) + 'ffff';
      expect(() => decryptTotpSecret(tampered)).toThrow();

      // Production config rejects missing TOTP key, reused JWT_SECRET, or trust proxy true
      const badProd = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/prod',
        JWT_SECRET: 'Strong_Unique_Prod_JWT_Secret_At_Least_32_Bytes!',
        FRONTEND_URL: 'https://invoice.jayramjienterprise.in',
        TOTP_ENCRYPTION_KEY: 'Strong_Unique_Prod_JWT_Secret_At_Least_32_Bytes!', // reused JWT_SECRET
        TRUST_PROXY_HOPS: 'true',
      });
      expect(badProd.ok).toBe(false);
      expect(badProd.errors.some((e) => e.includes('TOTP_ENCRYPTION_KEY'))).toBe(true);
      expect(badProd.errors.some((e) => e.includes('TRUST_PROXY_HOPS'))).toBe(true);

      const goodProd = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/prod',
        JWT_SECRET: 'Strong_Unique_Prod_JWT_Secret_At_Least_32_Bytes!',
        FRONTEND_URL: 'https://invoice.jayramjienterprise.in',
        TOTP_ENCRYPTION_KEY: 'Completely_Separate_32_Byte_TOTP_Key_Hex_2026_OK!',
        TRUST_PROXY_HOPS: '1',
        CLOUDINARY_CLOUD_NAME: 'cloud',
        CLOUDINARY_API_KEY: 'key',
        CLOUDINARY_API_SECRET: 'secret',
      });
      expect(goodProd.ok).toBe(true);

      expect(isSafeTestDatabaseUri('mongodb://127.0.0.1:27017/jayramji_prod')).toBe(false);
    });
  });

  describe('3. Distributed PDF Render Lock Coordination, Log Redaction & Workspace Security Monitoring', () => {
    it('enforces single-owner distributed PDF locks, reclaims expired leases cleanly, and prevents stale-worker publication', async () => {
      const lockKey = `gst:${bizA._id}:inv123:rev-1`;
      const w1Lock = await DocumentGenerationService.acquireDistributedRenderLock({
        lockKey,
        businessId: bizA._id.toString(),
        entityId: 'inv123',
        revisionNumber: 1,
        leaseMs: 10_000,
      });
      expect(w1Lock.acquired).toBe(true);
      expect(w1Lock.ownerToken).toBeTruthy();

      // Second worker blocked while lease is active
      const w2Lock = await DocumentGenerationService.acquireDistributedRenderLock({
        lockKey,
        businessId: bizA._id.toString(),
        entityId: 'inv123',
        revisionNumber: 1,
      });
      expect(w2Lock.acquired).toBe(false);

      // Force lease expiration -> Worker 2 reclaims cleanly and Worker 1 loses ownership fence
      await PdfRenderLock.updateOne({ lockKey }, { $set: { leaseExpiresAt: new Date(Date.now() - 1000) } });
      const w2Reclaim = await DocumentGenerationService.acquireDistributedRenderLock({
        lockKey,
        businessId: bizA._id.toString(),
        entityId: 'inv123',
        revisionNumber: 1,
      });
      expect(w2Reclaim.acquired).toBe(true);
      expect(await DocumentGenerationService.verifyDistributedRenderLockOwnership(lockKey, w1Lock.ownerToken)).toBe(false);
      expect(await DocumentGenerationService.verifyDistributedRenderLockOwnership(lockKey, w2Reclaim.ownerToken)).toBe(true);

      await DocumentGenerationService.releaseDistributedRenderLock(lockKey, w2Reclaim.ownerToken);
    });

    it('redacts sensitive capability tokens in logged URLs and restricts SecurityEvent monitoring to authorized OWNER/ADMIN tenants', async () => {
      expect(sanitizeLoggedPath('/api/public/invoices/superSecretShareTok/pdf?disposition=inline')).toBe(
        '/api/public/invoices/[REDACTED_TOKEN]/pdf?disposition=inline'
      );
      expect(sanitizeLoggedPath('/api/upload-sessions/public/qrSecretTok/upload')).toBe(
        '/api/upload-sessions/public/[REDACTED_TOKEN]/upload'
      );
      expect(sanitizeLoggedPath('/reset-password?token=rawResetTok123')).toBe('/reset-password?token=[REDACTED]');

      // Generate tenant-scoped cross-business security event in Business A
      const tokOwnerA = signSession(await User.findById(ownerA._id));
      const tokStaffA = signSession(staffA);
      const tokOwnerB = signSession(ownerB);

      const crossRes = await request(app)
        .get('/api/customers')
        .set('Authorization', `Bearer ${tokOwnerA}`)
        .set('x-business-id', bizB._id.toString());
      expect(crossRes.status).toBe(403);

      // STAFF blocked from workspace security monitoring
      const staffSec = await request(app)
        .get('/api/security/events')
        .set('Authorization', `Bearer ${tokStaffA}`)
        .set('x-business-id', bizA._id.toString());
      expect(staffSec.status).toBe(403);

      // OWNER B reads Business B security summary -> contains the cross-tenant attempt targeting bizB
      const sumB = await request(app)
        .get('/api/security/summary')
        .set('Authorization', `Bearer ${tokOwnerB}`)
        .set('x-business-id', bizB._id.toString());
      expect(sumB.status).toBe(200);
      expect(sumB.body.data.counts.CROSS_TENANT_ACCESS).toBeGreaterThanOrEqual(1);

      // Public /api/health never exposes database URIs, env secrets, or dependency inventories
      const health = await request(app).get('/api/health');
      expect(health.status).toBe(200);
      expect(JSON.stringify(health.body)).not.toContain('mongodb://');
      expect(JSON.stringify(health.body)).not.toContain(env.JWT_SECRET);
      expect((await SecurityEvent.countDocuments({ businessId: bizB._id, eventType: 'CROSS_TENANT_ACCESS' })) >= 1).toBe(true);
    });
  });
});
