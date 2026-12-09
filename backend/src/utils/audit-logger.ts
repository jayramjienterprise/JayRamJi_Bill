import mongoose, { ClientSession } from 'mongoose';
import { AuditLog } from '../database/models/AuditLog';

export interface RecordAuditLogInput {
  businessId: string | mongoose.Types.ObjectId;
  actorId: string | mongoose.Types.ObjectId;
  action: string;
  entity: 'INVOICE' | 'PAYMENT' | 'SHARE_LINK' | 'BUSINESS';
  entityId: string | mongoose.Types.ObjectId;
  eventKey?: string | null;
  previousState?: any;
  newState?: any;
  metadata?: any;
  timestamp?: Date;
}

/**
 * Persists an AuditLog entry either atomically inside an active MongoDB transaction (`session`)
 * or idempotently (deduplicated via `eventKey`) in standalone environments.
 * Never rolls back an already-committed standalone financial write if standalone audit insertion fails;
 * logs a structured `[AUDIT_LOG_RECOVERY_REQUIRED]` record for diagnostic recovery.
 */
export async function recordAuditLogSafely(
  entry: RecordAuditLogInput,
  session?: ClientSession | null
): Promise<{ recorded: boolean; deduplicated: boolean }> {
  const payload = {
    businessId: entry.businessId,
    actorId: entry.actorId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    eventKey: entry.eventKey ? String(entry.eventKey).trim() : null,
    previousState: entry.previousState ?? null,
    newState: entry.newState ?? null,
    metadata: entry.metadata ?? null,
    timestamp: entry.timestamp || new Date(),
  };

  if (session) {
    try {
      await AuditLog.create([payload], { session });
      return { recorded: true, deduplicated: false };
    } catch (err: any) {
      if (err?.code === 11000 && payload.eventKey) {
        return { recorded: true, deduplicated: true };
      }
      throw err;
    }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await AuditLog.create(payload);
      return { recorded: true, deduplicated: false };
    } catch (err: any) {
      if (err?.code === 11000 && payload.eventKey) {
        return { recorded: true, deduplicated: true };
      }
      if (attempt === 1) {
        console.error(
          JSON.stringify({
            tag: 'AUDIT_LOG_RECOVERY_REQUIRED',
            businessId: String(payload.businessId),
            entity: payload.entity,
            entityId: String(payload.entityId),
            action: payload.action,
            eventKey: payload.eventKey,
            error: err?.message || String(err),
            timestamp: new Date().toISOString(),
          })
        );
        return { recorded: false, deduplicated: false };
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  return { recorded: false, deduplicated: false };
}
