import { Schema, model, Document, Types } from 'mongoose';

export interface IAmcTechnician extends Document {
  businessId: Types.ObjectId;
  name: string;
  phone: string | null;
  email: string | null;
  specialization: string | null;
  active: boolean;
  userId: Types.ObjectId | null;
  inviteStatus: 'NONE' | 'INVITED' | 'ACCEPTED';
  inviteTokenHash: string | null;
  inviteExpiresAt: Date | null;
  invitedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const AmcTechnicianSchema = new Schema<IAmcTechnician>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      default: null,
      trim: true,
    },
    email: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    specialization: {
      type: String,
      default: null,
      trim: true,
    },
    active: {
      type: Boolean,
      default: true,
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    inviteStatus: {
      type: String,
      enum: ['NONE', 'INVITED', 'ACCEPTED'],
      default: 'NONE',
      required: true,
    },
    inviteTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    inviteExpiresAt: {
      type: Date,
      default: null,
    },
    invitedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'amc_technicians',
  }
);

AmcTechnicianSchema.index({ businessId: 1, active: 1 });
AmcTechnicianSchema.index(
  { businessId: 1, userId: 1 },
  {
    unique: true,
    partialFilterExpression: { userId: { $type: 'objectId' } },
  }
);
AmcTechnicianSchema.index(
  { inviteTokenHash: 1 },
  {
    partialFilterExpression: { inviteTokenHash: { $type: 'string' } },
  }
);

export const AmcTechnician = model<IAmcTechnician>('AmcTechnician', AmcTechnicianSchema);
export default AmcTechnician;
