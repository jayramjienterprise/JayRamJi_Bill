import { Schema, model, Document, Types } from 'mongoose';

export interface IAsset extends Document {
  businessId: Types.ObjectId;
  type: 'LOGO' | 'STAMP' | 'SIGNATURE' | 'OTHER';
  cloudinaryPublicId: string;
  secureUrl: string;
  deliveryType?: 'upload' | 'authenticated';
  resourceType?: 'image' | 'raw';
  purpose?: 'BRANDING_LOGO' | 'BRANDING_STAMP' | 'BRANDING_SIGNATURE' | 'PAYMENT_QR' | 'PAYMENT_PROOF' | 'PURCHASE_ATTACHMENT' | 'PURCHASE_SCANNER' | 'OTHER';
  mimeType?: string | null;
  sizeBytes?: number | null;
  sanitizedFilename?: string | null;
  sha256?: string | null;
  uploadedBy?: Types.ObjectId | null;
  parentEntityType?: 'BUSINESS' | 'PAYMENT_ACCOUNT' | 'INVOICE' | 'PAYMENT' | 'PURCHASE' | 'PURCHASE_DRAFT' | null;
  parentEntityId?: Types.ObjectId | null;
  status?: 'ACTIVE' | 'REVOKED' | 'ARCHIVED';
  format: string | null;
  width: number | null;
  height: number | null;
  version: number | null;
  active: boolean;
  includesSignature?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const AssetSchema = new Schema<IAsset>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      index: true,
    },
    type: {
      type: String,
      required: true,
      enum: ['LOGO', 'STAMP', 'SIGNATURE', 'OTHER'],
    },
    cloudinaryPublicId: {
      type: String,
      required: true,
    },
    secureUrl: {
      type: String,
      required: true,
    },
    deliveryType: {
      type: String,
      enum: ['upload', 'authenticated'],
      default: 'upload',
    },
    resourceType: {
      type: String,
      enum: ['image', 'raw'],
      default: 'image',
    },
    purpose: {
      type: String,
      enum: [
        'BRANDING_LOGO',
        'BRANDING_STAMP',
        'BRANDING_SIGNATURE',
        'PAYMENT_QR',
        'PAYMENT_PROOF',
        'PURCHASE_ATTACHMENT',
        'PURCHASE_SCANNER',
        'OTHER',
      ],
      default: 'OTHER',
    },
    mimeType: {
      type: String,
      default: null,
    },
    sizeBytes: {
      type: Number,
      default: null,
    },
    sanitizedFilename: {
      type: String,
      default: null,
    },
    sha256: {
      type: String,
      default: null,
    },
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    parentEntityType: {
      type: String,
      enum: ['BUSINESS', 'PAYMENT_ACCOUNT', 'INVOICE', 'PAYMENT', 'PURCHASE', 'PURCHASE_DRAFT', null],
      default: null,
    },
    parentEntityId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'REVOKED', 'ARCHIVED'],
      default: 'ACTIVE',
    },
    format: {
      type: String,
      default: null,
    },
    width: {
      type: Number,
      default: null,
    },
    height: {
      type: Number,
      default: null,
    },
    version: {
      type: Number,
      default: null,
    },
    active: {
      type: Boolean,
      required: true,
      default: true,
      index: true,
    },
    includesSignature: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    collection: 'assets',
    toJSON: {
      virtuals: true,
      transform: (_, ret) => {
        ret.id = ret._id?.toString();
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  }
);

// Indexes specified in MODELS.md
AssetSchema.index({ businessId: 1, type: 1, active: 1 });
AssetSchema.index({ businessId: 1, active: 1 });

export const Asset = model<IAsset>('Asset', AssetSchema);
