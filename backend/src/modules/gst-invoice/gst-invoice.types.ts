import { IGstSummaryItem, SupplyType } from '../../database/models/Invoice';

export interface GstInvoiceItemInput {
  productId?: string | null;
  type?: 'PRODUCT' | 'SERVICE';
  description: string;
  hsnSac?: string | null;
  uom?: string;
  quantity?: number;
  enteredUnitPriceMinor: number;
  gstRateBps?: number;
  priceIncludesGst?: boolean;
  section?: 'ITEM' | 'LABOUR' | 'PART';
}

export interface GstPlaceOfSupplyInput {
  state?: string | null;
  stateCode?: string | null;
}

export interface GstDraftPaymentInput {
  amountMinor?: number;
  method?: 'CASH' | 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'CHEQUE';
  paymentAccountId?: string | null;
  referenceNumber?: string | null;
  paidAt?: string | Date | null;
  notes?: string | null;
  proof?: {
    publicId?: string | null;
    secureUrl?: string;
    format?: string | null;
    fileType?: string | null;
    uploadedAt?: string | Date | null;
  } | null;
}

export interface GstCustomerSnapshotInput {
  name?: string | null;
  contact?: {
    phone?: string | null;
    email?: string | null;
  };
  address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    stateCode?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  taxProfile?: {
    gstin?: string | null;
    pan?: string | null;
  };
}

export interface CreateGstInvoiceInput {
  invoiceDate: string | Date;
  dueDate?: string | Date | null;
  customerId?: string | null;
  customerSnapshot?: GstCustomerSnapshotInput | null;
  placeOfSupply?: GstPlaceOfSupplyInput | null;
  selectedBankAccountId?: string | null;
  items: GstInvoiceItemInput[];
  paymentTerms?: string | null;
  termsAndConditions?: string[];
  notes?: string | null;
  customInvoiceNumber?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  payment?: GstDraftPaymentInput | null;
}

export interface UpdateGstInvoiceInput {
  invoiceDate?: string | Date;
  dueDate?: string | Date | null;
  customerId?: string | null;
  customerSnapshot?: GstCustomerSnapshotInput | null;
  placeOfSupply?: GstPlaceOfSupplyInput | null;
  selectedBankAccountId?: string | null;
  items?: GstInvoiceItemInput[];
  paymentTerms?: string | null;
  termsAndConditions?: string[];
  notes?: string | null;
  customInvoiceNumber?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  payment?: GstDraftPaymentInput | null;
  revisionReason?: string;
  expectedRevisionNumber?: number;
}

export interface FinalizeGstInvoiceInput {
  customInvoiceNumber?: string | null;
  selectedBankAccountId?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  payment?: GstDraftPaymentInput | null;
}

export interface GstBankSnapshotDto {
  paymentAccountId: string | null;
  bankName: string | null;
  accountHolderName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  branch: string | null;
}

export interface GstPreviewDto {
  invoice: {
    id: string;
    invoiceType: 'GST';
    invoiceNumber: string | null;
    invoiceDate: Date;
    dueDate: Date | null;
    financialYear: string | null;
    status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
    supplyType: SupplyType;
    placeOfSupply: {
      state: string | null;
      stateCode: string | null;
    };
    revisionNumber: number;
    amountInWords: string;
    totalTaxInWords: string | null;
    paymentTerms: string | null;
    termsAndConditions: string[];
    notes: string | null;
    finalizedAt: Date | null;
    cancelledAt: Date | null;
    cancellationReason: string | null;
  };
  business: Record<string, any>;
  customer: Record<string, any>;
  bankDetails: GstBankSnapshotDto | null;
  assets: {
    logo: Record<string, any> | null;
    stamp: Record<string, any> | null;
    signature: Record<string, any> | null;
  };
  items: Array<{
    serialNumber: number;
    description: string;
    hsnSac: string | null;
    uom?: string | null;
    quantity: number;
    enteredUnitPriceMinor: number;
    unitPriceMinor: number;
    gstRateBps: number;
    priceIncludesGst: boolean;
    taxableAmountMinor: number;
    cgstRateBps: number;
    cgstAmountMinor: number;
    sgstRateBps: number;
    sgstAmountMinor: number;
    igstRateBps: number;
    igstAmountMinor: number;
    taxAmountMinor: number;
    lineTotalMinor: number;
  }>;
  gstSummary: IGstSummaryItem[];
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxableAmountMinor: number;
    cgstTotalMinor: number;
    sgstTotalMinor: number;
    igstTotalMinor: number;
    taxTotalMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    currency: 'INR';
    taxes?: Array<{
      type: 'CGST' | 'SGST' | 'IGST';
      rateBps: number;
      amountMinor: number;
    }>;
  };
  paymentSummary: {
    paidAmountMinor: number;
    dueAmountMinor: number;
    status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  };
  renderContract: {
    pdfAvailable: boolean;
    message: string;
  };
}
