import crypto from 'crypto';
import mongoose from 'mongoose';
import { PdfRenderLock } from '../database/models/PdfRenderLock';

/**
 * Acquires a lease-backed distributed render lock in MongoDB (`PdfRenderLock`).
 * Prevents multiple backend workers from running concurrent Chromium renders for the exact same document revision.
 */
export async function acquireDistributedRenderLock(params: {
  lockKey: string;
  businessId: string;
  entityId: string;
  revisionNumber?: number;
  leaseMs?: number;
}): Promise<{ acquired: boolean; ownerToken: string | null }> {
  if (mongoose.connection.readyState !== 1) {
    return { acquired: true, ownerToken: 'local-fallback' };
  }
  const ownerToken = crypto.randomUUID();
  const now = new Date();
  const leaseMs = Math.max(5000, params.leaseMs ?? 35000);
  const leaseExpiresAt = new Date(now.getTime() + leaseMs);

  // Evict expired leases if TTL monitor has not yet swept them
  await PdfRenderLock.deleteOne({
    lockKey: params.lockKey,
    leaseExpiresAt: { $lte: now },
  }).catch(() => {});

  try {
    await PdfRenderLock.create({
      lockKey: params.lockKey,
      ownerToken,
      workerPid: process.pid,
      businessId: params.businessId,
      entityId: params.entityId,
      revisionNumber: params.revisionNumber ?? 1,
      leaseExpiresAt,
    });
    return { acquired: true, ownerToken };
  } catch (err: any) {
    if (err?.code === 11000) {
      return { acquired: false, ownerToken: null };
    }
    throw err;
  }
}

/**
 * Verifies the caller still holds an unexpired fencing token before writing rendered PDF artifacts.
 */
export async function verifyDistributedRenderLockOwnership(
  lockKey: string,
  ownerToken: string | null
): Promise<boolean> {
  if (!ownerToken) return false;
  if (ownerToken === 'local-fallback' || mongoose.connection.readyState !== 1) return true;
  const exists = await PdfRenderLock.exists({
    lockKey,
    ownerToken,
    leaseExpiresAt: { $gt: new Date() },
  });
  return Boolean(exists);
}

/**
 * Releases a distributed render lock only if owned by the active `ownerToken`.
 */
export async function releaseDistributedRenderLock(
  lockKey: string,
  ownerToken: string | null
): Promise<void> {
  if (!ownerToken || ownerToken === 'local-fallback' || mongoose.connection.readyState !== 1) return;
  await PdfRenderLock.deleteOne({ lockKey, ownerToken }).catch(() => {});
}
