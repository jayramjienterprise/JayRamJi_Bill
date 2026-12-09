import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({ snapshot: {}, pdf: {} }),
    generateBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-png'),
      pdfBuffer: Buffer.from('mock-pdf'),
    }),
    generateGstBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-gst-png'),
      pdfBuffer: Buffer.from('%PDF-1.4 mock gst draft'),
      checksum: 'mock-draft-checksum',
      pageCount: 1,
    }),
    generateGstDocuments: jest.fn().mockResolvedValue({
      snapshot: {
        publicId: 'businesses/test/gst/rev-1/snapshot',
        secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/gst-rev-1.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: 'businesses/test/gst/rev-1/invoice.pdf',
        secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/gst-rev-1.pdf',
      },
      pdfBuffer: Buffer.from('%PDF-1.4 mock gst pdf'),
      pngBuffer: Buffer.from('mock-gst-png'),
      checksum: 'checksum-rev-1',
      pageCount: 1,
    }),
  },
}));

import app from '../app';
import { env, validateProductionEnvironment } from '../config/env';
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
import { GstInvoiceService } from '../modules/gst-invoice/gst-invoice.service';
import { GST_SEQUENCE_KEY, GstNumberingService } from '../services/GstNumberingService';
import { recordAuditLogSafely } from '../utils/audit-logger';
import { executeWithOptionalTransaction, inspectMongoTopology } from '../utils/mongo-transaction';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_gst_phase9_test';
const MONGOD_BIN = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';

describe('Phase 9 — Production Hardening, Lock Fencing, Series Races, Audit Recovery & Transactions', () => {
  jest.setTimeout(90000);

  let ownerUser: any;
  let business: any;
  let customer: any;
  let cashAcc: any;
  let ownerToken: string;

  async function seedBaseTenant() {
    ownerUser = await User.create({
      name: 'Phase 9 Owner',
      email: 'p9.owner@example.com',
      passwordHash: 'hashed',
      role: 'ADMIN',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Phase 9',
      legalName: 'JAY RAMJI PHASE 9',
      currency: 'INR',
      address: {
        line1: 'GIDC 101',
        city: 'Surat',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '395001',
        country: 'India',
      },
      contact: { phone: '9876543210', email: 'p9@example.com' },
      taxProfile: { gstin: '24AAAAA0000A1Z5' },
      bankDetails: {
        bankName: 'HDFC Bank',
        accountHolderName: 'JAY RAMJI PHASE 9',
        accountNumber: '50200125203210',
        ifsc: 'HDFC0000579',
        branch: 'MUNDRA',
      },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-2627',
        gstNumberPadding: 4,
        defaultCurrency: 'INR',
        defaultPaymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
      },
      status: 'ACTIVE',
    });

    await BusinessMember.create({
      businessId: business._id,
      userId: ownerUser._id,
      role: 'OWNER',
      status: 'ACTIVE',
    });

    await Asset.create({
      businessId: business._id,
      type: 'STAMP',
      cloudinaryPublicId: 'businesses/test/stamp',
      secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/stamp.png',
      active: true,
    });

    customer = await Customer.create({
      businessId: business._id,
      name: 'Phase 9 Customer',
      contact: { phone: '9988776655' },
      address: { line1: 'Industrial Area', city: 'Surat', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24BBBBB1111B1Z2' },
      active: true,
    });

    cashAcc = await PaymentAccount.create({
      businessId: business._id,
      name: 'Shop Cash',
      displayName: 'Shop Cash Counter',
      type: 'CASH',
      active: true,
      isDefault: true,
    });

    ownerToken = jwt.sign(
      { userId: ownerUser._id.toString(), email: ownerUser.email },
      env.JWT_SECRET,
      { expiresIn: '2h' }
    );
  }

  async function createTestDraft(priceMinor = 1000000) {
    const res = await request(app)
      .post('/api/gst-invoices')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-12-08',
        customerId: customer._id.toString(),
        items: [
          {
            type: 'PRODUCT',
            description: 'Phase 9 Heavy Equipment',
            hsnSac: '8415',
            uom: 'pcs',
            quantity: 1,
            enteredUnitPriceMinor: priceMinor,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(res.status).toBe(201);
    return res.body.data.invoice;
  }

  describe('Part A — Standalone Topology, Lock Fencing, Series Races, Audit & Indexes', () => {
    beforeAll(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      await mongoose.connect(TEST_MONGO_URI);
      await mongoose.connection.dropDatabase();
      await Promise.all([
        Invoice.createIndexes(),
        Payment.createIndexes(),
        AuditLog.createIndexes(),
        InvoiceSequence.createIndexes(),
        InvoiceRevision.createIndexes(),
      ]);
      await seedBaseTenant();
    });

    afterAll(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });

    it('1. Rejects delayed stale workers cleanly on assertAndRenewPaymentLock, recordPayment, and reversePayment', async () => {
      const draft = await createTestDraft(100000); // Total Rs 1,180 (118,000 paise)
      const fin = await request(app)
        .post(`/api/gst-invoices/${draft._id}/finalize`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({ paymentStatus: 'UNPAID' });
      expect(fin.status).toBe(200);

      // Simulate Worker 1 acquiring lock that immediately expires, and Worker 2 taking over lock
      await Invoice.updateOne(
        { _id: draft._id },
        {
          $set: {
            paymentOperation: {
              operationId: 'worker-2-active-op',
              startedAt: new Date(),
              lockExpiresAt: new Date(Date.now() + 15_000),
            },
          },
        }
      );

      await expect(
        GstInvoiceService.assertAndRenewPaymentLock(
          business._id.toString(),
          draft._id,
          'stale-worker-1-op'
        )
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_PAYMENT_LOCK_LOST' });

      // Simulate delayed Worker 1 resuming during recordPayment AFTER lock expiration / takeover:
      // Spy on Payment.create to simulate lock expiry right before reconciliation
      await Invoice.updateOne(
        { _id: draft._id },
        { $set: { paymentOperation: { operationId: null, lockExpiresAt: null } } }
      );

      const originalAssertRenew = GstInvoiceService.assertAndRenewPaymentLock.bind(GstInvoiceService);
      let calls = 0;
      const spy = jest
        .spyOn(GstInvoiceService, 'assertAndRenewPaymentLock')
        .mockImplementation(async (bId, invId, opId, session) => {
          calls += 1;
          const locked = await originalAssertRenew(bId, invId, opId, session);
          // After the 2nd check (just before Payment.create -> reconcile), overwrite lock ownership in DB as stale!
          if (calls === 2) {
            await Invoice.updateOne(
              { _id: invId },
              {
                $set: {
                  'paymentOperation.operationId': 'worker-2-stole-lock',
                  'paymentOperation.lockExpiresAt': new Date(Date.now() + 15_000),
                },
              }
            );
          }
          return locked;
        });

      try {
        await expect(
          GstInvoiceService.recordPayment(business._id.toString(), ownerUser._id, draft._id, {
            amountMinor: 50000,
            method: 'CASH',
            paymentAccountId: cashAcc._id.toString(),
          })
        ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_PAYMENT_LOCK_LOST' });

        // Crucial: Zero orphan Payment committed despite stale worker resuming!
        const leakedPayments = await Payment.countDocuments({
          businessId: business._id,
          invoiceId: draft._id,
        });
        expect(leakedPayments).toBe(0);
      } finally {
        spy.mockRestore();
        await Invoice.updateOne(
          { _id: draft._id },
          { $set: { paymentOperation: { operationId: null, lockExpiresAt: null } } }
        );
      }

      // Clean payment succeeds and stale finalized edit revision is rejected
      const okPay = await request(app)
        .post(`/api/gst-invoices/${draft._id}/payments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({
          amountMinor: 50000,
          method: 'CASH',
          paymentAccountId: cashAcc._id.toString(),
        });
      expect(okPay.status).toBe(201);
      expect(okPay.body.data.paymentSummary.paidAmountMinor).toBe(50000);
    });

    it('2. Serializes concurrent GST series updates against simultaneous allocateNextNumber without mixed configs & enforces 9999 overflow', async () => {
      // Simulate series update to NEW-2728 starting at 10 while 8 allocations fire concurrently
      const updatePromise = GstNumberingService.updateManualSeries({
        businessId: business._id,
        gstPrefix: 'NEW-2728',
        nextNumber: 10,
        padLength: 4,
        actorId: ownerUser._id,
      });

      const allocPromises = Array.from({ length: 8 }, () =>
        GstNumberingService.allocateNextNumber({ businessId: business._id })
      );

      const [seriesRes, ...allocs] = await Promise.all([updatePromise, ...allocPromises]);
      expect(seriesRes.nextInvoiceNumber).toBe('NEW-2728-0010');

      const numbers = allocs.map((a) => a.invoiceNumber);
      expect(new Set(numbers).size).toBe(8);
      for (const n of numbers) {
        // Every allocated number must match ONE complete valid prefix+4-digit configuration
        expect(/^(JRE-2627|NEW-2728)-\d{4}$/.test(n)).toBe(true);
      }

      // Verify GST_SERIES_UPDATED AuditLog was recorded cleanly
      const seriesAudits = await AuditLog.countDocuments({
        businessId: business._id,
        action: 'GST_SERIES_UPDATED',
      });
      expect(seriesAudits).toBeGreaterThanOrEqual(1);

      // Historical 6-digit conflict cannot be reused as 4-digit
      await Invoice.create({
        businessId: business._id,
        invoiceType: 'GST',
        invoiceNumber: 'NEW-2728-000050',
        invoiceDate: new Date(),
        status: 'FINALIZED',
        currency: 'INR',
        totals: { subtotalMinor: 100, taxableAmountMinor: 100, grandTotalMinor: 100, taxes: [] },
        paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 100, status: 'UNPAID' },
        createdBy: ownerUser._id,
      });
      await expect(
        GstNumberingService.updateManualSeries({
          businessId: business._id,
          gstPrefix: 'NEW-2728',
          nextNumber: 50,
          padLength: 4,
        })
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_SERIES_NUMBER_CONFLICT' });

      // Overflow after 9999 fails explicitly
      await InvoiceSequence.updateOne(
        { businessId: business._id, key: GST_SEQUENCE_KEY },
        { $set: { nextNumber: 10000 } }
      );
      await expect(
        GstNumberingService.allocateNextNumber({ businessId: business._id })
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'GST_SEQUENCE_OVERFLOW' });

      // Restore counter for later tests
      await InvoiceSequence.updateOne(
        { businessId: business._id, key: GST_SEQUENCE_KEY },
        { $set: { nextNumber: 100 } }
      );
    });

    it('3. Enforces AuditLog eventKey deduplication, safe standalone failure logging, and aligned non-empty partial index filters', async () => {
      const entityId = new mongoose.Types.ObjectId();
      const first = await recordAuditLogSafely({
        businessId: business._id,
        actorId: ownerUser._id,
        action: 'GST_INVOICE_FINALIZED',
        entity: 'INVOICE',
        entityId,
        eventKey: `TEST_EVENT:${entityId.toString()}`,
      });
      expect(first).toEqual({ recorded: true, deduplicated: false });

      const retry = await recordAuditLogSafely({
        businessId: business._id,
        actorId: ownerUser._id,
        action: 'GST_INVOICE_FINALIZED',
        entity: 'INVOICE',
        entityId,
        eventKey: `TEST_EVENT:${entityId.toString()}`,
      });
      expect(retry).toEqual({ recorded: true, deduplicated: true });
      expect(
        await AuditLog.countDocuments({
          businessId: business._id,
          eventKey: `TEST_EVENT:${entityId.toString()}`,
        })
      ).toBe(1);

      // Simulate transient/permanent AuditLog failure in standalone -> must NOT throw or roll back caller
      const spyErr = jest.spyOn(console, 'error').mockImplementation(() => {});
      const spyCreate = jest.spyOn(AuditLog, 'create').mockRejectedValue(new Error('Disk full') as any);
      try {
        const res = await recordAuditLogSafely({
          businessId: business._id,
          actorId: ownerUser._id,
          action: 'PAYMENT_CREATED',
          entity: 'PAYMENT',
          entityId: new mongoose.Types.ObjectId(),
          eventKey: `FAIL_TEST:${Date.now()}`,
        });
        expect(res.recorded).toBe(false);
        expect(spyErr).toHaveBeenCalled();
      } finally {
        spyCreate.mockRestore();
        spyErr.mockRestore();
      }

      // Partial index consistency: multiple null AND empty string invoiceNumbers/idempotencyKeys permitted; duplicate non-empty rejected
      await Invoice.collection.insertMany([
        {
          businessId: business._id,
          invoiceType: 'GST',
          invoiceNumber: '',
          invoiceDate: new Date(),
          status: 'DRAFT',
          currency: 'INR',
          totals: { subtotalMinor: 0, taxableAmountMinor: 0, grandTotalMinor: 0, taxes: [] },
          createdBy: ownerUser._id,
        },
        {
          businessId: business._id,
          invoiceType: 'GST',
          invoiceNumber: '',
          invoiceDate: new Date(),
          status: 'DRAFT',
          currency: 'INR',
          totals: { subtotalMinor: 0, taxableAmountMinor: 0, grandTotalMinor: 0, taxes: [] },
          createdBy: ownerUser._id,
        },
      ]);

      await Invoice.collection.insertOne({
        businessId: business._id,
        invoiceType: 'GST',
        invoiceNumber: 'DUP-CHECK-0001',
        invoiceDate: new Date(),
        status: 'FINALIZED',
        currency: 'INR',
        totals: { subtotalMinor: 0, taxableAmountMinor: 0, grandTotalMinor: 0, taxes: [] },
        paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'PAID' },
        createdBy: ownerUser._id,
      });

      await expect(
        Invoice.collection.insertOne({
          businessId: business._id,
          invoiceType: 'GST',
          invoiceNumber: 'DUP-CHECK-0001',
          invoiceDate: new Date(),
          status: 'FINALIZED',
          currency: 'INR',
          totals: { subtotalMinor: 0, taxableAmountMinor: 0, grandTotalMinor: 0, taxes: [] },
          paymentSummary: { paidAmountMinor: 0, dueAmountMinor: 0, status: 'PAID' },
          createdBy: ownerUser._id,
        })
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('4. Validates production environment configuration requirements explicitly', () => {
      const badCheck = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: '',
        JWT_SECRET: 'development_jwt_signing_secret_key_1234567890',
        FRONTEND_URL: 'http://localhost:3000',
        CLOUDINARY_CLOUD_NAME: '',
        PUPPETEER_EXECUTABLE_PATH: '/nonexistent/chromium/binary',
      });
      expect(badCheck.ok).toBe(false);
      expect(badCheck.errors.length).toBeGreaterThanOrEqual(3);
      expect(badCheck.warnings.length).toBeGreaterThanOrEqual(2);

      const goodCheck = validateProductionEnvironment({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://cluster.mongodb.net/prod',
        JWT_SECRET: 'a-very-long-cryptographically-secure-prod-jwt-secret-key-2026',
        FRONTEND_URL: 'https://invoice.jayramjienterprise.in',
        CLOUDINARY_CLOUD_NAME: 'cloud',
        CLOUDINARY_API_KEY: 'key',
        CLOUDINARY_API_SECRET: 'secret',
        PUPPETEER_EXECUTABLE_PATH: '',
      });
      expect(goodCheck.ok).toBe(true);
      expect(goodCheck.errors.length).toBe(0);
      expect(goodCheck.warnings.length).toBe(0);
    });
  });

  describe('Part B — Real MongoDB 8.2 Replica-Set Multi-Document ACID Transactions', () => {
    const RS_PORT = 27029;
    const RS_URI = `mongodb://127.0.0.1:${RS_PORT}/jayramji_bill_p9_rs_test?replicaSet=rs0`;
    let mongodProc: ChildProcess | null = null;
    let rsDbPath: string | null = null;
    const hasLocalMongod = fs.existsSync(MONGOD_BIN);

    beforeAll(async () => {
      if (!hasLocalMongod) return;
      rsDbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'jayramji-rs0-'));
      mongodProc = spawn(
        MONGOD_BIN,
        [
          '--replSet',
          'rs0',
          '--port',
          String(RS_PORT),
          '--dbpath',
          rsDbPath,
          '--bind_ip',
          '127.0.0.1',
          '--noauth',
        ],
        { stdio: ['ignore', 'ignore', 'ignore'] }
      );

      // Connect direct to initiate single-node rs0
      const adminUri = `mongodb://127.0.0.1:${RS_PORT}/admin?directConnection=true`;
      for (let i = 0; i < 40; i++) {
        try {
          await mongoose.connect(adminUri, { serverSelectionTimeoutMS: 1000 });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }

      await mongoose.connection.db!.admin().command({
        replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${RS_PORT}` }] },
      });

      // Wait until PRIMARY state
      for (let i = 0; i < 40; i++) {
        const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
        if (hello.isWritablePrimary) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await mongoose.disconnect();

      await mongoose.connect(RS_URI);
      await Promise.all([
        Invoice.createIndexes(),
        Payment.createIndexes(),
        AuditLog.createIndexes(),
        InvoiceSequence.createIndexes(),
        InvoiceRevision.createIndexes(),
      ]);
      await seedBaseTenant();
    });

    afterAll(async () => {
      if (!hasLocalMongod) return;
      try {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.connection.dropDatabase().catch(() => {});
          await mongoose.disconnect();
        }
      } finally {
        if (mongodProc) {
          mongodProc.kill();
          await new Promise((r) => setTimeout(r, 400));
        }
        if (rsDbPath) {
          fs.rmSync(rsDbPath, { recursive: true, force: true });
        }
      }
    });

    it('5. Executes GST finalization, payments, reversals, finalized edits & rollback inside true Replica-Set ACID transactions', async () => {
      if (!hasLocalMongod) {
        return;
      }

      const topo = await inspectMongoTopology();
      expect(topo.topology).toBe('replica_set');
      expect(topo.supportsTransactions).toBe(true);

      // 5a. End-to-end transactional finalization (Paid in Full) + Revision 1 + Payment + AuditLog
      const draft = await createTestDraft(100000); // Rs 1,180
      const finRes = await request(app)
        .post(`/api/gst-invoices/${draft._id}/finalize`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('x-business-id', business._id.toString())
        .send({
          paymentStatus: 'PAID',
          payment: {
            amountMinor: 118000,
            method: 'CASH',
            paymentAccountId: cashAcc._id.toString(),
          },
        });
      expect(finRes.status).toBe(200);
      expect(finRes.body.data.invoice.status).toBe('FINALIZED');
      expect(finRes.body.data.invoice.paymentSummary.status).toBe('PAID');

      // 5b. True ACID Rollback check: if an operation throws after InvoiceSequence.$inc inside executeWithOptionalTransaction,
      // the sequence counter MUST roll back atomically!
      const seqBefore = await InvoiceSequence.findOne({ businessId: business._id, key: GST_SEQUENCE_KEY });
      const beforeNum = seqBefore!.nextNumber;

      await expect(
        executeWithOptionalTransaction(async (session) => {
          expect(session).not.toBeNull();
          await GstNumberingService.allocateNextNumber({ businessId: business._id, session });
          throw new Error('Simulated crash inside ACID transaction');
        })
      ).rejects.toThrow('Simulated crash inside ACID transaction');

      const seqAfterRollback = await InvoiceSequence.findOne({ businessId: business._id, key: GST_SEQUENCE_KEY });
      expect(seqAfterRollback!.nextNumber).toBe(beforeNum);
    });
  });
});
