/**
 * Read-Only Diagnostic Script for Invoice & Sequence Indexes
 *
 * Usage:
 *   npx ts-node backend/src/scripts/diagnose_invoice_indexes.ts
 *
 * Safety:
 * - Strictly read-only (performs zero writes, updates, or index drops/creates).
 * - Never prints database credentials or raw MONGODB_URI.
 */
import mongoose from 'mongoose';
import { env } from '../config/env';
import { AuditLog } from '../database/models/AuditLog';
import { IdempotencyKey } from '../database/models/IdempotencyKey';
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Payment } from '../database/models/Payment';
import { UploadSession } from '../database/models/UploadSession';
import { AmcTechnician } from '../database/models/AmcTechnician';
import { Asset } from '../database/models/Asset';
import { BusinessMember } from '../database/models/BusinessMember';
import { PasswordResetToken } from '../database/models/PasswordResetToken';
import { PdfRenderLock } from '../database/models/PdfRenderLock';
import { RateLimitBucket } from '../database/models/RateLimitBucket';
import { SecurityEvent } from '../database/models/SecurityEvent';
import { TwoFactorChallenge } from '../database/models/TwoFactorChallenge';

async function runDiagnostics(): Promise<void> {
  if (!env.MONGODB_URI) {
    console.error('❌ MONGODB_URI is not configured.');
    process.exitCode = 1;
    return;
  }

  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      serverSelectionTimeoutMS: 10000,
    });

    console.log('🔍 Connected (read-only diagnostics mode).');

    // 1. Inspect existing indexes across all Phase 7 billing collections
    const safeGetIndexes = async (coll: mongoose.Collection) => {
      try {
        return await coll.indexes();
      } catch (err: any) {
        if (err?.code === 26 || /ns does not exist/i.test(err?.message || '')) {
          return [];
        }
        throw err;
      }
    };

    const [
      invoiceIndexes,
      sequenceIndexes,
      paymentIndexes,
      revisionIndexes,
      idempotencyIndexes,
      uploadSessionIndexes,
      auditLogIndexes,
      rateLimitIndexes,
      pdfRenderLockIndexes,
      twoFactorChallengeIndexes,
      securityEventIndexes,
      amcTechnicianIndexes,
      assetIndexes,
      businessMemberIndexes,
      passwordResetIndexes,
    ] = await Promise.all([
      safeGetIndexes(Invoice.collection),
      safeGetIndexes(InvoiceSequence.collection),
      safeGetIndexes(Payment.collection),
      safeGetIndexes(InvoiceRevision.collection),
      safeGetIndexes(IdempotencyKey.collection),
      safeGetIndexes(UploadSession.collection),
      safeGetIndexes(AuditLog.collection),
      safeGetIndexes(RateLimitBucket.collection),
      safeGetIndexes(PdfRenderLock.collection),
      safeGetIndexes(TwoFactorChallenge.collection),
      safeGetIndexes(SecurityEvent.collection),
      safeGetIndexes(AmcTechnician.collection),
      safeGetIndexes(Asset.collection),
      safeGetIndexes(BusinessMember.collection),
      safeGetIndexes(PasswordResetToken.collection),
    ]);

    const printIndexes = (label: string, indexes: any[]) => {
      console.log(`\n📋 Existing ${label} indexes (${indexes.length}):`);
      for (const idx of indexes) {
        console.log(
          `  - ${idx.name}: key=${JSON.stringify(idx.key)} unique=${Boolean(idx.unique)} partial=${JSON.stringify(idx.partialFilterExpression || null)} ttl=${idx.expireAfterSeconds ?? 'none'}`
        );
      }
    };

    printIndexes('Invoice', invoiceIndexes);
    printIndexes('InvoiceSequence', sequenceIndexes);
    printIndexes('Payment', paymentIndexes);
    printIndexes('InvoiceRevision', revisionIndexes);
    printIndexes('IdempotencyKey', idempotencyIndexes);
    printIndexes('UploadSession', uploadSessionIndexes);
    printIndexes('AuditLog', auditLogIndexes);
    printIndexes('RateLimitBucket', rateLimitIndexes);
    printIndexes('PdfRenderLock', pdfRenderLockIndexes);
    printIndexes('TwoFactorChallenge', twoFactorChallengeIndexes);
    printIndexes('SecurityEvent', securityEventIndexes);
    printIndexes('AmcTechnician', amcTechnicianIndexes);
    printIndexes('Asset', assetIndexes);
    printIndexes('BusinessMember', businessMemberIndexes);
    printIndexes('PasswordResetToken', passwordResetIndexes);

    const warnMissingSecurityIndex = (
      indexes: any[],
      keyJson: string,
      opts: { unique?: boolean; ttl?: boolean; label: string }
    ) => {
      const idx = indexes.find((i) => JSON.stringify(i.key) === keyJson);
      if (!idx) {
        console.warn(`⚠️ Missing required index on ${opts.label}: ${keyJson}`);
        return;
      }
      if (opts.unique && !idx.unique) {
        console.warn(`⚠️ Expected unique index on ${opts.label}: ${keyJson}`);
      }
      if (opts.ttl && idx.expireAfterSeconds === undefined) {
        console.warn(`⚠️ Expected TTL expireAfterSeconds on ${opts.label}: ${keyJson}`);
      }
    };

    warnMissingSecurityIndex(rateLimitIndexes, '{"keyHash":1}', { unique: true, label: 'RateLimitBucket' });
    warnMissingSecurityIndex(rateLimitIndexes, '{"expireAt":1}', { ttl: true, label: 'RateLimitBucket' });
    warnMissingSecurityIndex(pdfRenderLockIndexes, '{"lockKey":1}', { unique: true, label: 'PdfRenderLock' });
    warnMissingSecurityIndex(pdfRenderLockIndexes, '{"leaseExpiresAt":1}', { ttl: true, label: 'PdfRenderLock' });
    warnMissingSecurityIndex(twoFactorChallengeIndexes, '{"challengeHash":1}', { unique: true, label: 'TwoFactorChallenge' });
    warnMissingSecurityIndex(twoFactorChallengeIndexes, '{"expiresAt":1}', { ttl: true, label: 'TwoFactorChallenge' });
    warnMissingSecurityIndex(securityEventIndexes, '{"createdAt":1}', { ttl: true, label: 'SecurityEvent' });
    warnMissingSecurityIndex(businessMemberIndexes, '{"businessId":1,"userId":1}', { unique: true, label: 'BusinessMember' });
    warnMissingSecurityIndex(passwordResetIndexes, '{"tokenHash":1}', { unique: true, label: 'PasswordResetToken' });
    warnMissingSecurityIndex(passwordResetIndexes, '{"expiresAt":1}', { ttl: true, label: 'PasswordResetToken' });

    // 2. Check legacy vs typed counts
    const [totalInvoices, legacyWithoutType, normalCount, gstCount] = await Promise.all([
      Invoice.countDocuments({}),
      Invoice.countDocuments({ invoiceType: { $exists: false } }),
      Invoice.countDocuments({ invoiceType: 'NORMAL' }),
      Invoice.countDocuments({ invoiceType: 'GST' }),
    ]);
    console.log(
      `\n📊 Invoice counts: total=${totalInvoices}, legacyWithoutType=${legacyWithoutType}, normal=${normalCount}, gst=${gstCount}`
    );

    // 3. Detect duplicate assigned invoice numbers per business (strictly aligned with schema partial filter { $type: 'string', $gt: '' })
    const dupInvoiceNumbers = await Invoice.aggregate([
      { $match: { invoiceNumber: { $type: 'string', $gt: '' } } },
      {
        $group: {
          _id: { businessId: '$businessId', invoiceNumber: '$invoiceNumber' },
          count: { $sum: 1 },
          ids: { $push: '$_id' },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]);

    console.log(`\n⚠️ Duplicate (businessId, invoiceNumber) groups: ${dupInvoiceNumbers.length}`);
    for (const dup of dupInvoiceNumbers) {
      console.log(
        `  - businessId=${dup._id.businessId} invoiceNumber=${dup._id.invoiceNumber} count=${dup.count} ids=${dup.ids.join(',')}`
      );
    }

    // 4. Detect empty/whitespace invoice numbers & empty payment idempotency keys
    const [emptyNumbers, emptyIdemKeys] = await Promise.all([
      Invoice.find({
        $or: [{ invoiceNumber: '' }, { invoiceNumber: /^\s*$/ }],
      })
        .select('_id businessId invoiceNumber status invoiceType')
        .lean(),
      Payment.find({
        $or: [{ idempotencyKey: '' }, { idempotencyKey: /^\s*$/ }],
      })
        .select('_id businessId invoiceId idempotencyKey status')
        .lean(),
    ]);
    console.log(`\n⚠️ Empty/whitespace invoiceNumber documents: ${emptyNumbers.length}`);
    console.log(`⚠️ Empty/whitespace Payment idempotencyKey documents: ${emptyIdemKeys.length}`);

    // Verify partialFilterExpression consistency on existing unique indexes
    const checkPartialFilterMismatch = (
      indexes: any[],
      keyJson: string,
      expectedFilterJson: string,
      label: string
    ) => {
      const idx = indexes.find((i) => JSON.stringify(i.key) === keyJson);
      if (idx) {
        const actual = JSON.stringify(idx.partialFilterExpression || null);
        if (actual !== expectedFilterJson) {
          console.log(
            `⚠️ ${label} index (${idx.name}) partialFilterExpression=${actual} differs from expected=${expectedFilterJson}`
          );
        }
      }
    };
    checkPartialFilterMismatch(
      invoiceIndexes,
      '{"businessId":1,"invoiceNumber":1}',
      '{"invoiceNumber":{"$type":"string","$gt":""}}',
      'Invoice'
    );
    checkPartialFilterMismatch(
      paymentIndexes,
      '{"businessId":1,"invoiceId":1,"idempotencyKey":1}',
      '{"idempotencyKey":{"$type":"string","$gt":""}}',
      'Payment'
    );
    checkPartialFilterMismatch(
      auditLogIndexes,
      '{"businessId":1,"eventKey":1}',
      '{"eventKey":{"$type":"string","$gt":""}}',
      'AuditLog'
    );

    // 5. Detect duplicate InvoiceSequence counter keys
    const dupSequences = await InvoiceSequence.aggregate([
      {
        $group: {
          _id: { businessId: '$businessId', key: '$key' },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]);
    console.log(`\n⚠️ Duplicate InvoiceSequence (businessId, key) groups: ${dupSequences.length}`);

    // 6. Detect duplicate Payment idempotency keys, duplicate InvoiceRevisions, duplicate IdempotencyKeys, duplicate AuditLog eventKeys
    const [dupPaymentIdem, dupRevisions, dupIdemKeys, dupUploadTokens, dupAuditEventKeys] = await Promise.all([
      Payment.aggregate([
        { $match: { idempotencyKey: { $type: 'string', $gt: '' } } },
        {
          $group: {
            _id: { businessId: '$businessId', invoiceId: '$invoiceId', idempotencyKey: '$idempotencyKey' },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
      ]),
      InvoiceRevision.aggregate([
        {
          $group: {
            _id: { businessId: '$businessId', invoiceId: '$invoiceId', revisionNumber: '$revisionNumber' },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
      ]),
      IdempotencyKey.aggregate([
        { $group: { _id: { key: '$key', businessId: '$businessId' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
      UploadSession.aggregate([
        { $group: { _id: { tokenHash: '$tokenHash' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
      AuditLog.aggregate([
        { $match: { eventKey: { $type: 'string', $gt: '' } } },
        { $group: { _id: { businessId: '$businessId', eventKey: '$eventKey' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
    ]);

    console.log(`⚠️ Duplicate Payment (businessId, invoiceId, idempotencyKey) groups: ${dupPaymentIdem.length}`);
    console.log(`⚠️ Duplicate InvoiceRevision (businessId, invoiceId, revisionNumber) groups: ${dupRevisions.length}`);
    console.log(`⚠️ Duplicate IdempotencyKey (key, businessId) groups: ${dupIdemKeys.length}`);
    console.log(`⚠️ Duplicate UploadSession tokenHash groups: ${dupUploadTokens.length}`);
    console.log(`⚠️ Duplicate AuditLog (businessId, eventKey) groups: ${dupAuditEventKeys.length}`);

    // 7. Read-Only Audit Log Completeness Check (non-mutating)
    const [missingFinalizedAudits, missingEditedAudits, missingPaymentCreatedAudits, missingPaymentReversedAudits] =
      await Promise.all([
        Invoice.aggregate([
          { $match: { invoiceType: 'GST', status: { $in: ['FINALIZED', 'CANCELLED'] }, finalizedAt: { $ne: null } } },
          {
            $lookup: {
              from: 'auditlogs',
              let: { invId: '$_id', bizId: '$businessId' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ['$businessId', '$$bizId'] },
                        { $eq: ['$entityId', '$$invId'] },
                        { $eq: ['$action', 'GST_INVOICE_FINALIZED'] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
              ],
              as: 'audits',
            },
          },
          { $match: { audits: { $size: 0 } } },
          { $project: { _id: 1, invoiceNumber: 1 } },
        ]),
        Invoice.aggregate([
          { $match: { invoiceType: 'GST', status: 'FINALIZED', revisionNumber: { $gt: 1 } } },
          {
            $lookup: {
              from: 'auditlogs',
              let: { invId: '$_id', bizId: '$businessId' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ['$businessId', '$$bizId'] },
                        { $eq: ['$entityId', '$$invId'] },
                        { $eq: ['$action', 'GST_INVOICE_UPDATED'] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
              ],
              as: 'audits',
            },
          },
          { $match: { audits: { $size: 0 } } },
          { $project: { _id: 1, invoiceNumber: 1, revisionNumber: 1 } },
        ]),
        Payment.aggregate([
          {
            $lookup: {
              from: 'invoices',
              localField: 'invoiceId',
              foreignField: '_id',
              pipeline: [{ $project: { invoiceType: 1 } }],
              as: 'inv',
            },
          },
          { $unwind: '$inv' },
          { $match: { 'inv.invoiceType': 'GST' } },
          {
            $lookup: {
              from: 'auditlogs',
              let: { payId: '$_id', bizId: '$businessId' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ['$businessId', '$$bizId'] },
                        { $eq: ['$entityId', '$$payId'] },
                        { $eq: ['$action', 'PAYMENT_CREATED'] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
              ],
              as: 'audits',
            },
          },
          { $match: { audits: { $size: 0 } } },
          { $project: { _id: 1, invoiceId: 1 } },
        ]),
        Payment.aggregate([
          { $match: { status: 'REVERSED' } },
          {
            $lookup: {
              from: 'invoices',
              localField: 'invoiceId',
              foreignField: '_id',
              pipeline: [{ $project: { invoiceType: 1 } }],
              as: 'inv',
            },
          },
          { $unwind: '$inv' },
          { $match: { 'inv.invoiceType': 'GST' } },
          {
            $lookup: {
              from: 'auditlogs',
              let: { payId: '$_id', bizId: '$businessId' },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ['$businessId', '$$bizId'] },
                        { $eq: ['$entityId', '$$payId'] },
                        { $eq: ['$action', 'PAYMENT_REVERSED'] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
              ],
              as: 'audits',
            },
          },
          { $match: { audits: { $size: 0 } } },
          { $project: { _id: 1, invoiceId: 1 } },
        ]),
      ]);

    console.log(`\n📝 Audit Log Completeness Diagnostics (read-only):`);
    console.log(`  - Finalized GST invoices missing GST_INVOICE_FINALIZED audit: ${missingFinalizedAudits.length}`);
    console.log(`  - Edited GST invoices (rev > 1) missing GST_INVOICE_UPDATED audit: ${missingEditedAudits.length}`);
    console.log(`  - GST payments missing PAYMENT_CREATED audit: ${missingPaymentCreatedAudits.length}`);
    console.log(`  - Reversed GST payments missing PAYMENT_REVERSED audit: ${missingPaymentReversedAudits.length}`);
  } finally {
    await mongoose.disconnect();
  }
}

runDiagnostics().catch((err) => {
  console.error('❌ Diagnostic execution failed:', err.message);
  process.exitCode = 1;
});
