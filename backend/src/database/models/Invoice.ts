import mongoose, { Schema, Document } from 'mongoose';
import { deriveIndianFinancialYear } from '../../utils/financialYear';

export type InvoiceType = 'NORMAL' | 'GST';
export type SupplyType = 'INTRA_STATE' | 'INTER_STATE';

function isSafeNonNegativeInteger(val: unknown): boolean {
  return typeof val === 'number' && Number.isFinite(val) && Number.isSafeInteger(val) && val >= 0;
}

function isSafeInteger(val: unknown): boolean {
  return typeof val === 'number' && Number.isFinite(val) && Number.isSafeInteger(val);
}

function isOptionalSafeNonNegativeInteger(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  return isSafeNonNegativeInteger(val);
}

export interface IGstSummaryItem {
  gstRateBps: number;
  taxableAmountMinor: number;
  cgstRateBps: number;
  cgstAmountMinor: number;
  sgstRateBps: number;
  sgstAmountMinor: number;
  igstRateBps: number;
  igstAmountMinor: number;
  totalTaxMinor: number;
  netAmountMinor: number;
}

export interface IInvoiceItem {
  productId: mongoose.Types.ObjectId | null;
  type: 'SERVICE' | 'PRODUCT';
  description: string;
  uom: string;
  quantity: number;
  unitPriceMinor: number;
  taxableAmountMinor: number;
  taxes: Array<{
    type: string;
    rateBps: number;
    amountMinor: number;
  }>;
  taxAmountMinor: number;
  lineTotalMinor: number;
  section?: 'ITEM' | 'LABOUR' | 'PART';
  // GST-specific item fields (optional for NORMAL invoices)
  hsnSac?: string | null;
  gstRateBps?: number | null;
  priceIncludesGst?: boolean;
  enteredUnitPriceMinor?: number | null;
}

export interface IInvoice extends Document {
  businessId: mongoose.Types.ObjectId;
  invoiceType: InvoiceType;
  invoiceNumber: string | null;
  invoiceDate: Date;
  dueDate?: Date | null;
  financialYear?: string | null;
  status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
  currency: 'INR';
  customerId: mongoose.Types.ObjectId | null;
  customerSnapshot: Record<string, any>;
  businessSnapshot: Record<string, any>;
  assetSnapshot: Record<string, any>;
  placeOfSupply?: {
    state?: string | null;
    stateCode?: string | null;
  } | null;
  supplyType?: SupplyType | null;
  selectedBankAccountId?: mongoose.Types.ObjectId | null;
  bankAccountSnapshot?: {
    paymentAccountId?: mongoose.Types.ObjectId | null;
    bankName?: string | null;
    accountHolderName?: string | null;
    accountNumber?: string | null;
    ifsc?: string | null;
    branch?: string | null;
  } | null;
  gstMetadata?: {
    totalTaxInWords?: string | null;
    preferredInvoiceNumber?: string | null;
  } | null;
  issuance?: {
    isIssued?: boolean;
    issuedAt?: Date | null;
    isReported?: boolean;
    reportedAt?: Date | null;
  } | null;
  finalizationOperation?: {
    operationId?: string | null;
    state?: 'NONE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
    allocatedInvoiceNumber?: string | null;
    startedAt?: Date | null;
    lockExpiresAt?: Date | null;
    completedAt?: Date | null;
    errorMessage?: string | null;
  } | null;
  paymentOperation?: {
    operationId?: string | null;
    startedAt?: Date | null;
    lockExpiresAt?: Date | null;
  } | null;
  taxMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE';
  defaultTaxRateBps: number;
  discount: {
    type: 'NONE' | 'FIXED' | 'PERCENTAGE';
    value: number;
  };
  items: IInvoiceItem[];
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxableAmountMinor: number;
    taxes: Array<{
      type: string;
      rateBps: number;
      amountMinor: number;
    }>;
    taxTotalMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    currency: 'INR';
    gstSummary?: IGstSummaryItem[];
  };
  amountInWords: string;
  paymentTerms: string | null;
  termsAndConditions: string[];
  notes: string | null;
  draftPaymentDetails?: any;
  paymentSummary: {
    paidAmountMinor: number;
    dueAmountMinor: number;
    status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  };
  publicAccess: {
    enabled: boolean;
    tokenHash: string | null;
    createdAt: Date | null;
    expiresAt: Date | null;
  };
  document: {
    snapshot: {
      status: 'NOT_GENERATED' | 'GENERATING' | 'READY' | 'FAILED';
      provider: string;
      publicId: string | null;
      secureUrl: string | null;
      format: string;
      width: number | null;
      height: number | null;
      generatedAt: Date | null;
      checksum: string | null;
      errorMessage?: string | null;
      lastAttemptedAt?: Date | null;
      retryCount?: number;
    };
    pdf: {
      status: 'NOT_GENERATED' | 'GENERATING' | 'READY' | 'FAILED';
      provider: string;
      storageKey: string | null;
      secureUrl: string | null;
      revisionNumber?: number | null;
      templateVersion?: string | null;
      generatedAt: Date | null;
      checksum: string | null;
      errorMessage?: string | null;
      lastAttemptedAt?: Date | null;
      retryCount?: number;
    };
    history?: Array<{
      revisionNumber: number;
      templateVersion: string;
      storageKey?: string | null;
      secureUrl?: string | null;
      checksum?: string | null;
      generatedAt: Date;
    }>;
  };
  createdBy: mongoose.Types.ObjectId;
  finalizedBy: mongoose.Types.ObjectId | null;
  cancelledBy: mongoose.Types.ObjectId | null;
  cancellationReason: string | null;
  finalizedAt: Date | null;
  cancelledAt: Date | null;
  revisionNumber: number;
  createdAt: Date;
  updatedAt: Date;
}

const GstSummaryItemSchema = new Schema<IGstSummaryItem>(
  {
    gstRateBps: {
      type: Number,
      required: true,
      validate: {
        validator: (v: number) => isSafeNonNegativeInteger(v) && v <= 10000,
        message: 'gstRateBps must be an integer between 0 and 10000',
      },
    },
    taxableAmountMinor: {
      type: Number,
      required: true,
      validate: { validator: isSafeNonNegativeInteger, message: 'taxableAmountMinor must be a non-negative integer' },
    },
    cgstRateBps: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'cgstRateBps must be a non-negative integer' },
    },
    cgstAmountMinor: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'cgstAmountMinor must be a non-negative integer' },
    },
    sgstRateBps: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'sgstRateBps must be a non-negative integer' },
    },
    sgstAmountMinor: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'sgstAmountMinor must be a non-negative integer' },
    },
    igstRateBps: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'igstRateBps must be a non-negative integer' },
    },
    igstAmountMinor: {
      type: Number,
      default: 0,
      validate: { validator: isSafeNonNegativeInteger, message: 'igstAmountMinor must be a non-negative integer' },
    },
    totalTaxMinor: {
      type: Number,
      required: true,
      validate: { validator: isSafeNonNegativeInteger, message: 'totalTaxMinor must be a non-negative integer' },
    },
    netAmountMinor: {
      type: Number,
      required: true,
      validate: { validator: isSafeNonNegativeInteger, message: 'netAmountMinor must be a non-negative integer' },
    },
  },
  { _id: false }
);

const InvoiceItemSchema = new Schema<IInvoiceItem>({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
  type: { type: String, required: true, enum: ['SERVICE', 'PRODUCT'] },
  description: { type: String, required: true },
  uom: { type: String, required: true },
  quantity: {
    type: Number,
    required: true,
    validate: {
      validator: (v: number) => typeof v === 'number' && Number.isFinite(v) && v > 0,
      message: 'quantity must be a finite positive number',
    },
  },
  unitPriceMinor: {
    type: Number,
    required: true,
    validate: { validator: isSafeNonNegativeInteger, message: 'unitPriceMinor must be a non-negative integer' },
  },
  taxableAmountMinor: {
    type: Number,
    required: true,
    validate: { validator: isSafeNonNegativeInteger, message: 'taxableAmountMinor must be a non-negative integer' },
  },
  taxes: [
    {
      type: { type: String, required: true, trim: true },
      rateBps: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'tax rateBps must be a non-negative integer' },
      },
      amountMinor: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'tax amountMinor must be a non-negative integer' },
      },
    },
  ],
  taxAmountMinor: {
    type: Number,
    default: 0,
    validate: { validator: isSafeNonNegativeInteger, message: 'taxAmountMinor must be a non-negative integer' },
  },
  lineTotalMinor: {
    type: Number,
    required: true,
    validate: { validator: isSafeNonNegativeInteger, message: 'lineTotalMinor must be a non-negative integer' },
  },
  section: { type: String, enum: ['ITEM', 'LABOUR', 'PART'], default: 'ITEM' },
  // GST-specific item fields
  hsnSac: { type: String, default: null, trim: true },
  gstRateBps: {
    type: Number,
    validate: {
      validator: (v: number | null | undefined) =>
        v === null || v === undefined || (isSafeNonNegativeInteger(v) && v <= 10000),
      message: 'gstRateBps must be an integer between 0 and 10000',
    },
  },
  priceIncludesGst: { type: Boolean },
  enteredUnitPriceMinor: {
    type: Number,
    validate: {
      validator: isOptionalSafeNonNegativeInteger,
      message: 'enteredUnitPriceMinor must be a non-negative integer',
    },
  },
});

const InvoiceSchema = new Schema<IInvoice>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
    invoiceType: {
      type: String,
      required: true,
      enum: ['NORMAL', 'GST'],
      default: 'NORMAL',
    },
    invoiceNumber: { type: String, default: null, trim: true },
    invoiceDate: { type: Date, required: true },
    dueDate: { type: Date, default: null },
    financialYear: { type: String, default: null, trim: true },
    status: { type: String, required: true, enum: ['DRAFT', 'FINALIZED', 'CANCELLED'], default: 'DRAFT' },
    currency: { type: String, required: true, enum: ['INR'], default: 'INR' },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    customerSnapshot: { type: Schema.Types.Mixed, default: {} },
    businessSnapshot: { type: Schema.Types.Mixed, default: {} },
    assetSnapshot: { type: Schema.Types.Mixed, default: {} },
    placeOfSupply: {
      type: new Schema(
        {
          state: { type: String, default: null, trim: true },
          stateCode: { type: String, default: null, trim: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    supplyType: {
      type: String,
      enum: ['INTRA_STATE', 'INTER_STATE'],
      default: undefined,
    },
    selectedBankAccountId: { type: Schema.Types.ObjectId, ref: 'PaymentAccount', default: null },
    bankAccountSnapshot: {
      type: new Schema(
        {
          paymentAccountId: { type: Schema.Types.ObjectId, ref: 'PaymentAccount', default: null },
          bankName: { type: String, default: null, trim: true },
          accountHolderName: { type: String, default: null, trim: true },
          accountNumber: { type: String, default: null, trim: true },
          ifsc: { type: String, default: null, trim: true },
          branch: { type: String, default: null, trim: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    gstMetadata: {
      type: new Schema(
        {
          totalTaxInWords: { type: String, default: null },
          preferredInvoiceNumber: { type: String, default: null, trim: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    issuance: {
      type: new Schema(
        {
          isIssued: { type: Boolean, default: false },
          issuedAt: { type: Date, default: null },
          isReported: { type: Boolean, default: false },
          reportedAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
    finalizationOperation: {
      type: new Schema(
        {
          operationId: { type: String, default: null },
          state: {
            type: String,
            enum: ['NONE', 'IN_PROGRESS', 'COMPLETED', 'FAILED'],
            default: 'NONE',
          },
          allocatedInvoiceNumber: { type: String, default: null },
          startedAt: { type: Date, default: null },
          lockExpiresAt: { type: Date, default: null },
          completedAt: { type: Date, default: null },
          errorMessage: { type: String, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
    paymentOperation: {
      type: new Schema(
        {
          operationId: { type: String, default: null },
          startedAt: { type: Date, default: null },
          lockExpiresAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
    taxMode: { type: String, required: true, enum: ['NONE', 'EXCLUSIVE', 'INCLUSIVE'], default: 'NONE' },
    defaultTaxRateBps: { type: Number, default: 0 },
    discount: {
      type: { type: String, enum: ['NONE', 'FIXED', 'PERCENTAGE'], default: 'NONE' },
      value: { type: Number, default: 0 },
    },
    items: [InvoiceItemSchema],
    totals: {
      subtotalMinor: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'subtotalMinor must be a non-negative integer' },
      },
      discountMinor: {
        type: Number,
        default: 0,
        validate: { validator: isSafeNonNegativeInteger, message: 'discountMinor must be a non-negative integer' },
      },
      taxableAmountMinor: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'taxableAmountMinor must be a non-negative integer' },
      },
      taxes: [
        {
          type: { type: String, required: true, trim: true },
          rateBps: {
            type: Number,
            required: true,
            validate: { validator: isSafeNonNegativeInteger, message: 'totals tax rateBps must be a non-negative integer' },
          },
          amountMinor: {
            type: Number,
            required: true,
            validate: { validator: isSafeNonNegativeInteger, message: 'totals tax amountMinor must be a non-negative integer' },
          },
        },
      ],
      taxTotalMinor: {
        type: Number,
        default: 0,
        validate: { validator: isSafeNonNegativeInteger, message: 'taxTotalMinor must be a non-negative integer' },
      },
      roundingMinor: {
        type: Number,
        default: 0,
        validate: { validator: isSafeInteger, message: 'roundingMinor must be a finite integer' },
      },
      grandTotalMinor: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'grandTotalMinor must be a non-negative integer' },
      },
      currency: { type: String, default: 'INR' },
      gstSummary: { type: [GstSummaryItemSchema], default: undefined },
    },
    amountInWords: { type: String, default: '' },
    paymentTerms: { type: String, default: null },
    termsAndConditions: { type: [String], default: [] },
    notes: { type: String, default: null },
    draftPaymentDetails: { type: Schema.Types.Mixed, default: null },
    paymentSummary: {
      paidAmountMinor: {
        type: Number,
        default: 0,
        validate: { validator: isSafeNonNegativeInteger, message: 'paidAmountMinor must be a non-negative integer' },
      },
      dueAmountMinor: {
        type: Number,
        required: true,
        validate: { validator: isSafeNonNegativeInteger, message: 'dueAmountMinor must be a non-negative integer' },
      },
      status: { type: String, enum: ['UNPAID', 'PARTIALLY_PAID', 'PAID'], default: 'UNPAID' },
    },
    publicAccess: {
      enabled: { type: Boolean, default: false },
      tokenHash: { type: String, default: null },
      createdAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
    },
    document: {
      snapshot: {
        status: { type: String, default: 'NOT_GENERATED', enum: ['NOT_GENERATED', 'GENERATING', 'READY', 'FAILED'] },
        provider: { type: String, default: 'CLOUDINARY' },
        publicId: { type: String, default: null },
        secureUrl: { type: String, default: null },
        format: { type: String, default: 'png' },
        width: { type: Number, default: null },
        height: { type: Number, default: null },
        generatedAt: { type: Date, default: null },
        checksum: { type: String, default: null },
        errorMessage: { type: String, default: null },
        lastAttemptedAt: { type: Date, default: null },
        retryCount: { type: Number, default: 0 },
      },
      pdf: {
        status: { type: String, default: 'NOT_GENERATED', enum: ['NOT_GENERATED', 'GENERATING', 'READY', 'FAILED'] },
        provider: { type: String, default: 'CLOUDINARY' },
        storageKey: { type: String, default: null },
        secureUrl: { type: String, default: null },
        revisionNumber: { type: Number, default: null },
        templateVersion: { type: String, default: null },
        generatedAt: { type: Date, default: null },
        checksum: { type: String, default: null },
        errorMessage: { type: String, default: null },
        lastAttemptedAt: { type: Date, default: null },
        retryCount: { type: Number, default: 0 },
      },
      history: {
        type: [
          new Schema(
            {
              revisionNumber: { type: Number, required: true },
              templateVersion: { type: String, required: true },
              storageKey: { type: String, default: null },
              secureUrl: { type: String, default: null },
              checksum: { type: String, default: null },
              generatedAt: { type: Date, required: true },
            },
            { _id: false }
          ),
        ],
        default: undefined,
      },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    finalizedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancellationReason: { type: String, default: null },
    finalizedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    revisionNumber: { type: Number, default: 1 },
  },
  { timestamps: true }
);

// Track initial invoiceType for legacy documents loaded from MongoDB
InvoiceSchema.post('init', function (doc: any) {
  doc.$locals = doc.$locals || {};
  doc.$locals.initialInvoiceType = doc.get('invoiceType') || 'NORMAL';
});

// Apply GST-specific defaults & normalize empty invoiceNumber before validation
InvoiceSchema.pre('validate', function (next) {
  if (typeof this.invoiceNumber === 'string' && this.invoiceNumber.trim() === '') {
    this.invoiceNumber = null;
  }

  if (this.invoiceType === 'GST') {
    if (this.invoiceDate && !isNaN(new Date(this.invoiceDate).getTime()) && !this.financialYear) {
      this.financialYear = deriveIndianFinancialYear(this.invoiceDate);
    }

    if (Array.isArray(this.items)) {
      for (const item of this.items) {
        if (item.quantity === undefined || item.quantity === null) {
          item.quantity = 1;
        }
        // Preserve explicit 0; default only when undefined/null
        if (item.gstRateBps === undefined || item.gstRateBps === null) {
          item.gstRateBps = 1800;
        }
        if (item.priceIncludesGst === undefined || item.priceIncludesGst === null) {
          item.priceIncludesGst = false;
        }
        if (item.hsnSac === undefined) {
          item.hsnSac = null;
        }
      }
    }
  }

  next();
});

// Enforce invoiceType immutability after creation
InvoiceSchema.pre('save', function (next) {
  if (!this.isNew) {
    const initialType = (this.$locals && this.$locals.initialInvoiceType) || 'NORMAL';
    if (this.invoiceType !== initialType) {
      return next(new Error('invoiceType is immutable and cannot be changed after invoice creation'));
    }
  }
  next();
});

function rejectInvoiceTypeMutation(this: any, next: (err?: Error) => void) {
  const update = this.getUpdate ? this.getUpdate() : null;
  if (update) {
    const hasTopLevel = Object.prototype.hasOwnProperty.call(update, 'invoiceType');
    const hasSet = update.$set && Object.prototype.hasOwnProperty.call(update.$set, 'invoiceType');
    const hasUnset = update.$unset && Object.prototype.hasOwnProperty.call(update.$unset, 'invoiceType');
    if (hasTopLevel || hasSet || hasUnset) {
      return next(new Error('invoiceType is immutable and cannot be modified via update'));
    }
  }
  next();
}

InvoiceSchema.pre('findOneAndUpdate', rejectInvoiceTypeMutation);
InvoiceSchema.pre('updateOne', rejectInvoiceTypeMutation);
InvoiceSchema.pre('updateMany', rejectInvoiceTypeMutation);

// Primary query indexes
InvoiceSchema.index({ businessId: 1, createdAt: -1 });
InvoiceSchema.index({ businessId: 1, status: 1 });
InvoiceSchema.index({ businessId: 1, customerId: 1 });
InvoiceSchema.index({ businessId: 1, invoiceType: 1, invoiceDate: -1, createdAt: -1 });
InvoiceSchema.index({ businessId: 1, invoiceType: 1, status: 1, invoiceDate: -1 });
InvoiceSchema.index({ businessId: 1, invoiceType: 1, status: 1, 'paymentSummary.dueAmountMinor': 1 });
InvoiceSchema.index(
  { businessId: 1, invoiceNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { invoiceNumber: { $type: 'string', $gt: '' } },
  }
);

export const Invoice = mongoose.models.Invoice || mongoose.model<IInvoice>('Invoice', InvoiceSchema);
export default Invoice;
