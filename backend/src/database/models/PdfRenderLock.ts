import mongoose, { Schema, Document } from 'mongoose';

export interface IPdfRenderLock extends Document {
  lockKey: string;
  ownerToken: string;
  workerPid: number;
  businessId: string;
  entityId: string;
  revisionNumber: number;
  leaseExpiresAt: Date;
  createdAt: Date;
}

const PdfRenderLockSchema = new Schema<IPdfRenderLock>(
  {
    lockKey: {
      type: String,
      required: true,
      unique: true,
    },
    ownerToken: {
      type: String,
      required: true,
    },
    workerPid: {
      type: Number,
      required: true,
    },
    businessId: {
      type: String,
      required: true,
    },
    entityId: {
      type: String,
      required: true,
    },
    revisionNumber: {
      type: Number,
      required: true,
      default: 1,
    },
    leaseExpiresAt: {
      type: Date,
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { versionKey: false }
);

PdfRenderLockSchema.index({ leaseExpiresAt: 1 }, { expireAfterSeconds: 0 });

export const PdfRenderLock =
  mongoose.models.PdfRenderLock ||
  mongoose.model<IPdfRenderLock>('PdfRenderLock', PdfRenderLockSchema);

export default PdfRenderLock;
