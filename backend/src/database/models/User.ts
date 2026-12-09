import { Schema, model, Document } from 'mongoose';

export interface IUser extends Document {
  name: string;
  email: string;
  phone: string | null;
  passwordHash: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  tokenVersion: number;
  passwordChangedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { 
      type: String, 
      required: true, 
      trim: true 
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
      trim: true 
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
      default: null 
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc: unknown, ret: Record<string, any>) => {
        delete ret.passwordHash;
        return ret;
      },
    },
    toObject: {
      transform: (_doc: unknown, ret: Record<string, any>) => {
        delete ret.passwordHash;
        return ret;
      },
    },
  }
);

export const User = model<IUser>('User', UserSchema);
export default User;
