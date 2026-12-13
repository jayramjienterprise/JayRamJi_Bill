import mongoose, { Schema, Document } from 'mongoose';

export interface ITwoFactorChallenge extends Document {
  challengeHash: string;
  userId: mongoose.Types.ObjectId;
  attempts: number;
  maxAttempts: number;
  consumedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

const TwoFactorChallengeSchema = new Schema<ITwoFactorChallenge>(
  {
    challengeHash: {
      type: String,
      required: true,
      unique: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
      min: 1,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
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

TwoFactorChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const TwoFactorChallenge =
  mongoose.models.TwoFactorChallenge ||
  mongoose.model<ITwoFactorChallenge>('TwoFactorChallenge', TwoFactorChallengeSchema);

export default TwoFactorChallenge;
