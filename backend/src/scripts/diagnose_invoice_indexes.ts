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
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence } from '../database/models/InvoiceSequence';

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

    // 1. Inspect existing indexes
    const invoiceIndexes = await Invoice.collection.indexes();
    const sequenceIndexes = await InvoiceSequence.collection.indexes();

    console.log('\n📋 Existing Invoice indexes:');
    for (const idx of invoiceIndexes) {
      console.log(`  - ${idx.name}: key=${JSON.stringify(idx.key)} unique=${Boolean(idx.unique)} partial=${JSON.stringify(idx.partialFilterExpression || null)}`);
    }

    console.log('\n📋 Existing InvoiceSequence indexes:');
    for (const idx of sequenceIndexes) {
      console.log(`  - ${idx.name}: key=${JSON.stringify(idx.key)} unique=${Boolean(idx.unique)}`);
    }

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

    // 3. Detect duplicate assigned invoice numbers per business
    const dupInvoiceNumbers = await Invoice.aggregate([
      { $match: { invoiceNumber: { $type: 'string', $ne: '' } } },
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

    // 4. Detect empty/whitespace invoice numbers
    const emptyNumbers = await Invoice.find({
      $or: [{ invoiceNumber: '' }, { invoiceNumber: /^\s*$/ }],
    })
      .select('_id businessId invoiceNumber status invoiceType')
      .lean();
    console.log(`\n⚠️ Empty/whitespace invoiceNumber documents: ${emptyNumbers.length}`);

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
  } finally {
    await mongoose.disconnect();
  }
}

runDiagnostics().catch((err) => {
  console.error('❌ Diagnostic execution failed:', err.message);
  process.exitCode = 1;
});
