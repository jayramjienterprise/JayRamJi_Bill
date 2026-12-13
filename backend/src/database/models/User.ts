import { Schema, model, Document } from 'mongoose';

export interface IRecoveryCodeEntry {
  codeHash: string;
  usedAt: Date | null;
}

export interface IUser extends Document {
  name: string;
  email: string;
  phone: string | null;
  passwordHash: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  tokenVersion: number;
  passwordChangedAt: Date | null;
  lastLoginAt: Date | null;
  lastSensitiveAuthAt: Date | null;
  twoFactorEnabled: boolean;
  twoFactorEnrolledAt: Date | null;
  twoFactorSecretEnc: string | null;
  twoFactorPendingSecretEnc: string | null;
  twoFactorPendingExpiresAt: Date | null;
  twoFactorLastVerifiedStep: number | null;
  twoFactorRecoveryCodes: IRecoveryCodeEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const RecoveryCodeSubSchema = new Schema<IRecoveryCodeEntry>(
  {
    codeHash: { type: String, required: true },
    usedAt: { type: Date, default: null },
  },
  { _id: false }
);

const stripSensitiveUserFields = (_doc: unknown, ret: Record<string, any>) => {
  delete ret.passwordHash;
  delete ret.twoFactorSecretEnc;
  delete ret.twoFactorPendingSecretEnc;
  delete ret.twoFactorPendingExpiresAt;
  delete ret.twoFactorLastVerifiedStep;
  delete ret.twoFactorRecoveryCodes;
  return ret;
};

const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      default: null,
      trim: true,
    },
    passwordHash: {
      type: String,
      default: null,
      select: false,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUSPENDED'],
      default: 'ACTIVE',
      required: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    lastSensitiveAuthAt: {
      type: Date,
      default: null,
    },
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    twoFactorEnrolledAt: {
      type: Date,
      default: null,
    },
    twoFactorSecretEnc: {
      type: String,
      default: null,
      select: false,
    },
    twoFactorPendingSecretEnc: {
      type: String,
      default: null,
      select: false,
    },
    twoFactorPendingExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    twoFactorLastVerifiedStep: {
      type: Number,
      default: null,
      select: false,
    },
    twoFactorRecoveryCodes: {
      type: [RecoveryCodeSubSchema],
      default: [],
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: stripSensitiveUserFields,
    },
    toObject: {
      transform: stripSensitiveUserFields,
    },
  }
);

export const User = model<IUser>('User', UserSchema);
export default User;
