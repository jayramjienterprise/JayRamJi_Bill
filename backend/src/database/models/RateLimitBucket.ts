import mongoose, { Schema, Document } from 'mongoose';

export interface IRateLimitBucket extends Document {
  keyHash: string;
  limiter: string;
  windowStartMs: number;
  count: number;
  expireAt: Date;
}

const RateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    keyHash: {
      type: String,
      required: true,
      unique: true,
    },
    limiter: {
      type: String,
      required: true,
      index: true,
    },
    windowStartMs: {
      type: Number,
      required: true,
    },
    count: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    expireAt: {
      type: Date,
      required: true,
    },
  },
  { versionKey: false }
);

RateLimitBucketSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket =
  mongoose.models.RateLimitBucket ||
  mongoose.model<IRateLimitBucket>('RateLimitBucket', RateLimitBucketSchema);

export default RateLimitBucket;
