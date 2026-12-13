import mongoose, { Schema, Document } from 'mongoose';

export type SecurityEventSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type SecurityEventCategory =
  | 'AUTH'
  | 'TWO_FACTOR'
  | 'TENANCY'
  | 'RATE_LIMIT'
  | 'UPLOAD'
  | 'FINANCIAL'
  | 'PDF'
  | 'SYSTEM';

export interface ISecurityEvent extends Document {
  businessId?: mongoose.Types.ObjectId | null;
  actorId?: mongoose.Types.ObjectId | null;
  actorRole?: string | null;
  category: SecurityEventCategory;
  eventType: string;
  severity: SecurityEventSeverity;
  clientIpHash?: string | null;
  correlationId?: string | null;
  path?: string | null;
  method?: string | null;
  statusCode?: number | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
  isAlertTriggered: boolean;
  createdAt: Date;
}

const SecurityEventSchema = new Schema<ISecurityEvent>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', default: null, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorRole: { type: String, default: null },
    category: {
      type: String,
      required: true,
      enum: ['AUTH', 'TWO_FACTOR', 'TENANCY', 'RATE_LIMIT', 'UPLOAD', 'FINANCIAL', 'PDF', 'SYSTEM'],
      index: true,
    },
    eventType: { type: String, required: true, trim: true, index: true },
    severity: {
      type: String,
      required: true,
      enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'INFO',
      index: true,
    },
    clientIpHash: { type: String, default: null },
    correlationId: { type: String, default: null },
    path: { type: String, default: null },
    method: { type: String, default: null },
    statusCode: { type: Number, default: null },
    summary: { type: String, required: true, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed, default: null },
    isAlertTriggered: { type: Boolean, default: false, index: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

SecurityEventSchema.index({ businessId: 1, createdAt: -1 });
SecurityEventSchema.index({ eventType: 1, createdAt: -1 });
SecurityEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const SecurityEvent =
  mongoose.models.SecurityEvent ||
  mongoose.model<ISecurityEvent>('SecurityEvent', SecurityEventSchema);

export default SecurityEvent;
