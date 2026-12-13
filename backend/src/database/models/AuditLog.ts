import mongoose, { Schema, Document } from 'mongoose';

export type AuditEntityType =
  | 'INVOICE'
  | 'PAYMENT'
  | 'SHARE_LINK'
  | 'BUSINESS'
  | 'PURCHASE'
  | 'VENDOR_PAYMENT'
  | 'INVENTORY'
  | 'AMC'
  | 'ASSET';

export interface IAuditLog extends Document {
  businessId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  action: string;
  entity: AuditEntityType;
  entityId: mongoose.Types.ObjectId;
  eventKey?: string | null;
  previousState: any;
  newState: any;
  metadata: any;
  timestamp: Date;
}

const AuditLogSchema = new Schema<IAuditLog>({
  businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  action: { type: String, required: true },
  entity: {
    type: String,
    required: true,
    enum: ['INVOICE', 'PAYMENT', 'SHARE_LINK', 'BUSINESS', 'PURCHASE', 'VENDOR_PAYMENT', 'INVENTORY', 'AMC', 'ASSET'],
    index: true,
  },
  entityId: { type: Schema.Types.ObjectId, required: true, index: true },
  eventKey: { type: String, default: null, trim: true },
  previousState: { type: Schema.Types.Mixed, default: null },
  newState: { type: Schema.Types.Mixed, default: null },
  metadata: { type: Schema.Types.Mixed, default: null },
  timestamp: { type: Date, default: Date.now, index: true },
});

AuditLogSchema.index({ businessId: 1, timestamp: -1 });
AuditLogSchema.index({ entity: 1, entityId: 1, timestamp: -1 });
AuditLogSchema.index(
  { businessId: 1, eventKey: 1 },
  {
    unique: true,
    partialFilterExpression: { eventKey: { $type: 'string', $gt: '' } },
  }
);

export const AuditLog = mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);
export default AuditLog;
