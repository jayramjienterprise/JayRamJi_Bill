import crypto from 'crypto';
import { connectDatabase, disconnectDatabase } from '../database/db';
import { Asset } from '../database/models/Asset';
import { Payment } from '../database/models/Payment';
import Purchase from '../database/models/Purchase';
import { PurchaseDraft } from '../database/models/PurchaseDraft';
import { UploadSession } from '../database/models/UploadSession';
import { Invoice } from '../database/models/Invoice';
import {
  cloudinary,
  isCloudinaryConfigured,
  parseCloudinaryDeliveryInfo,
  uploadBufferToCloudinary,
} from '../services/cloudinary';

/**
 * Phase 10.5 — Controlled Legacy Public Cloudinary Asset Inventory & Migration Utility.
 *
 * Default behavior is STRICT READ-ONLY `--dry-run`.
 * Executing live migration requires BOTH `--execute` AND `--confirm` CLI flags,
 * plus verified Cloudinary & MongoDB backups taken beforehand.
 *
 * Original legacy `upload` objects in Cloudinary are NEVER automatically deleted;
 * removal requires an explicit post-verification owner cleanup window.
 */
async function main() {
  const args = new Set(process.argv.slice(2));
  const shouldExecute = args.has('--execute') && args.has('--confirm');
  const dryRun = !shouldExecute;

  await connectDatabase();

  try {
    const [legacyAssets, legacySessions, legacyPayments, legacyPurchases, legacyDrafts, legacyInvoices] =
      await Promise.all([
        Asset.find({
          type: { $in: ['STAMP', 'SIGNATURE', 'OTHER'] },
          deliveryType: { $ne: 'authenticated' },
          secureUrl: { $regex: '^https://res\\.cloudinary\\.com/', $options: 'i' },
        })
          .select('_id businessId type secureUrl cloudinaryPublicId deliveryType sha256')
          .lean(),
        UploadSession.countDocuments({
          deliveryType: { $ne: 'authenticated' },
          'uploadedProof.secureUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/upload/', $options: 'i' },
        }),
        Payment.countDocuments({
          'proof.secureUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/upload/', $options: 'i' },
        }),
        Purchase.countDocuments({
          'billAttachments.secureUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/upload/', $options: 'i' },
        }),
        PurchaseDraft.countDocuments({
          'originalFile.fileUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/(image|raw)/upload/', $options: 'i' },
        }),
        Invoice.countDocuments({
          $or: [
            { 'document.pdf.secureUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/upload/', $options: 'i' } },
            { 'document.snapshot.secureUrl': { $regex: '^https://res\\.cloudinary\\.com/.*/upload/', $options: 'i' } },
          ],
        }),
      ]);

    console.log(
      JSON.stringify(
        {
          mode: dryRun ? 'DRY_RUN' : 'EXECUTE',
          cloudinaryConfigured: isCloudinaryConfigured,
          counts: {
            nonLogoBrandAssetsToMigrate: legacyAssets.length,
            uploadSessionsWithPublicProofs: legacySessions,
            paymentsWithPublicProofs: legacyPayments,
            purchasesWithPublicAttachments: legacyPurchases,
            scannerDraftsWithPublicSources: legacyDrafts,
            invoicesWithPublicDocuments: legacyInvoices,
          },
        },
        null,
        2
      )
    );

    if (dryRun) {
      console.log('DRY_RUN complete. Zero database records or Cloudinary assets modified.');
      return;
    }

    if (!isCloudinaryConfigured) {
      throw new Error('Cannot execute legacy Cloudinary migration without Cloudinary credentials configured.');
    }

    let migratedCount = 0;
    let failedCount = 0;

    for (const asset of legacyAssets) {
      try {
        const parsed = parseCloudinaryDeliveryInfo(asset.secureUrl, {
          publicId: asset.cloudinaryPublicId,
        });
        if (!parsed || parsed.deliveryType === 'authenticated') continue;

        const resp = await fetch(asset.secureUrl, { method: 'GET', redirect: 'error' });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} downloading legacy public asset`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        const sourceSha = crypto.createHash('sha256').update(buf).digest('hex');

        const uploaded = await uploadBufferToCloudinary(buf, {
          folder: `businesses/${asset.businessId}/assets/${String(asset.type).toLowerCase()}`,
          public_id: `migrated_${asset._id.toString()}`,
          resource_type: parsed.resourceType,
          deliveryType: 'authenticated',
          format: parsed.format,
        });

        if (uploaded.delivery_type !== 'authenticated') {
          throw new Error('Destination asset did not confirm authenticated delivery');
        }

        // Preserve original legacy public copy for rollback safety; update DB reference idempotently
        await Asset.updateOne(
          { _id: asset._id, deliveryType: { $ne: 'authenticated' } },
          {
            $set: {
              cloudinaryPublicId: uploaded.public_id,
              secureUrl: uploaded.secure_url,
              deliveryType: 'authenticated',
              resourceType: parsed.resourceType,
              sha256: asset.sha256 || sourceSha,
            },
          }
        );

        migratedCount += 1;
      } catch (err: any) {
        failedCount += 1;
        console.error(
          JSON.stringify({
            tag: 'LEGACY_MIGRATION_ASSET_ERROR',
            assetId: asset._id.toString(),
            error: err?.message || String(err),
          })
        );
      }
    }

    console.log(
      JSON.stringify(
        {
          mode: 'EXECUTE_COMPLETE',
          migratedAssets: migratedCount,
          failedAssets: failedCount,
          cloudinaryConfigured: Boolean(cloudinary),
        },
        null,
        2
      )
    );
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error('Migration script failed:', err?.message || err);
  process.exit(1);
});
