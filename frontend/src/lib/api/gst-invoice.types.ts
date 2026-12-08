import type {
  ChequeDetails,
  InvoiceRevision,
  PaymentAccountSnapshot,
  PaymentMethod,
  PaymentProof,
  PaymentRecord,
} from './types';

export type GstInvoiceStatus = 'DRAFT' | 'FINALIZED' | 'CANCELLED';
export type GstPaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type GstSortField = 'createdAt' | 'invoiceDate' | 'invoiceNumber' | 'grandTotalMinor';
export type SortDirection = 'asc' | 'desc';

export interface GstTaxComponent {
  type: 'CGST' | 'SGST' | 'IGST' | string;
  rateBps: number;
  amountMinor: number;
}

export interface GstSummaryRow {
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

export interface GstInvoiceItem {
  productId: string | null;
  type: 'SERVICE' | 'PRODUCT';
  description: string;
  hsnSac: string | null;
  uom: string;
  quantity: number;
  enteredUnitPriceMinor?: number | null;
  unitPriceMinor: number;
  gstRateBps?: number | null;
  priceIncludesGst?: boolean;
  taxableAmountMinor: number;
  taxes: GstTaxComponent[];
  taxAmountMinor: number;
  lineTotalMinor: number;
  section?: 'ITEM' | 'LABOUR' | 'PART';
}

export interface GstPlaceOfSupply {
  state?: string | null;
  stateCode?: string | null;
}

export interface GstCustomerSnapshot {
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

export interface GstBusinessSnapshot {
  name?: string | null;
  legalName?: string | null;
  displayName?: string | null;
  tagline?: string | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    displayAddress?: string | null;
    city?: string | null;
    state?: string | null;
    stateCode?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  contact?: {
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  };
  timezone?: string;
  taxProfile?: {
    gstin?: string | null;
    pan?: string | null;
    taxRegistrationType?: string | null;
  };
  invoiceTitle?: string | null;
  paymentTerms?: string | null;
}

export interface GstBankAccountSnapshot {
  paymentAccountId?: string | null;
  bankName?: string | null;
  accountHolderName?: string | null;
  accountNumber?: string | null;
  ifsc?: string | null;
  branch?: string | null;
}

export interface GstAssetRef {
  assetId?: string;
  cloudinaryPublicId?: string | null;
  secureUrl?: string | null;
}

export interface GstAssetSnapshot {
  logo?: GstAssetRef | null;
  stamp?: GstAssetRef | null;
  signature?: GstAssetRef | null;
}

export interface GstInvoiceTotals {
  subtotalMinor: number;
  discountMinor: number;
  taxableAmountMinor: number;
  taxes: GstTaxComponent[];
  taxTotalMinor: number;
  roundingMinor: number;
  grandTotalMinor: number;
  currency: 'INR';
  gstSummary?: GstSummaryRow[];
}

export interface GstPaymentSummary {
  paidAmountMinor: number;
  dueAmountMinor: number;
  status: GstPaymentStatus;
}

export interface GstIssuanceMetadata {
  isIssued?: boolean;
  issuedAt?: string | null;
  isReported?: boolean;
  reportedAt?: string | null;
}

export interface GstDocumentHistoryEntry {
  revisionNumber: number;
  templateVersion: string;
  storageKey?: string | null;
  secureUrl?: string | null;
  checksum?: string | null;
  generatedAt: string;
}

export interface GstDocumentStatus {
  snapshot?: {
    status: 'NOT_GENERATED' | 'GENERATING' | 'READY' | 'FAILED';
    secureUrl?: string | null;
    errorMessage?: string | null;
    generatedAt?: string | null;
    checksum?: string | null;
  };
  pdf?: {
    status: 'NOT_GENERATED' | 'GENERATING' | 'READY' | 'FAILED';
    secureUrl?: string | null;
    storageKey?: string | null;
    revisionNumber?: number | null;
    templateVersion?: string | null;
    errorMessage?: string | null;
    generatedAt?: string | null;
    checksum?: string | null;
  };
  history?: GstDocumentHistoryEntry[];
}

export interface GstPublicAccessInfo {
  enabled: boolean;
  createdAt?: string | null;
  expiresAt?: string | null;
}

export interface GstInvoice {
  _id: string;
  id?: string;
  businessId: string;
  invoiceType: 'GST';
  invoiceNumber: string | null;
  invoiceDate: string;
  dueDate?: string | null;
  financialYear?: string | null;
  status: GstInvoiceStatus;
  currency: 'INR';
  customerId: string | null;
  customerSnapshot: GstCustomerSnapshot;
  businessSnapshot?: GstBusinessSnapshot;
  assetSnapshot?: GstAssetSnapshot;
  placeOfSupply?: GstPlaceOfSupply | null;
  supplyType?: GstSupplyType | null;
  selectedBankAccountId?: string | null;
  bankAccountSnapshot?: GstBankAccountSnapshot | null;
  gstMetadata?: {
    totalTaxInWords?: string | null;
    preferredInvoiceNumber?: string | null;
  } | null;
  items: GstInvoiceItem[];
  totals?: GstInvoiceTotals;
  amountInWords?: string;
  paymentTerms?: string | null;
  termsAndConditions?: string[];
  notes?: string | null;
  draftPaymentDetails?: Record<string, unknown> | null;
  paymentSummary?: GstPaymentSummary;
  issuance?: GstIssuanceMetadata | null;
  document?: GstDocumentStatus;
  publicAccess?: GstPublicAccessInfo | null;
  createdBy: string;
  finalizedBy?: string | null;
  cancelledBy?: string | null;
  cancellationReason?: string | null;
  finalizedAt?: string | null;
  cancelledAt?: string | null;
  revisionNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface GstPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface GstInvoiceListResponse {
  invoices: GstInvoice[];
  pagination: GstPagination;
}

export interface GstInvoiceListParams {
  search?: string;
  status?: GstInvoiceStatus;
  paymentStatus?: GstPaymentStatus;
  supplyType?: GstSupplyType;
  financialYear?: string;
  customerId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sortBy?: GstSortField;
  sortOrder?: SortDirection;
}

export interface GstNextNumberResponse {
  nextNumber: string;
  sequenceNumber: number;
  prefix: string;
  padLength?: number;
  isInitialized: boolean;
}

export interface GstWorkspaceContextResponse {
  nextNumber: string | null;
  sequenceNumber: number | null;
  prefix: string | null;
  isInitialized: boolean;
  error: string | null;
  bankDetails: GstBankAccountSnapshot | null;
  bankDetailsComplete: boolean;
  missingBankFields: string[];
  assets: {
    logo: GstAssetRef | null;
    stamp: GstAssetRef | null;
    signature: GstAssetRef | null;
    authorizedSignatureReady: boolean;
  };
}

export interface UpdateGstSeriesPayload {
  gstPrefix: string;
  nextNumber: number;
  padLength?: number;
}

export interface UpdateGstSeriesResponse {
  prefix: string;
  nextNumber: number;
  padLength: number;
  nextInvoiceNumber: string;
}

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

export interface GstDraftPaymentInput {
  amountMinor?: number;
  method?: PaymentMethod;
  paymentAccountId?: string | null;
  referenceNumber?: string | null;
  paidAt?: string | null;
  notes?: string | null;
  proof?: PaymentProof | null;
}

export interface CalculateGstPreviewPayload {
  customerId?: string | null;
  placeOfSupply?: GstPlaceOfSupply | null;
  items: GstInvoiceItemInput[];
}

export interface CalculateGstPreviewResponse {
  supplyType: GstSupplyType;
  placeOfSupply: {
    state: string;
    stateCode: string;
  };
  items: GstInvoiceItem[];
  totals: GstInvoiceTotals;
  amountInWords: string;
  gstMetadata: {
    totalTaxInWords: string;
  };
}

export interface CreateGstInvoicePayload {
  invoiceDate: string;
  dueDate?: string | null;
  customerId?: string | null;
  customerSnapshot?: GstCustomerSnapshot | null;
  placeOfSupply?: GstPlaceOfSupply | null;
  selectedBankAccountId?: string | null;
  items: GstInvoiceItemInput[];
  paymentTerms?: string | null;
  termsAndConditions?: string[];
  notes?: string | null;
  customInvoiceNumber?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  payment?: GstDraftPaymentInput | null;
}

export interface UpdateGstInvoicePayload {
  invoiceDate?: string;
  dueDate?: string | null;
  customerId?: string | null;
  customerSnapshot?: GstCustomerSnapshot | null;
  placeOfSupply?: GstPlaceOfSupply | null;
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

export interface FinalizeGstInvoicePayload {
  customInvoiceNumber?: string | null;
  selectedBankAccountId?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  payment?: GstDraftPaymentInput | null;
}

export interface RecordGstPaymentPayload {
  amountMinor: number;
  method: PaymentMethod;
  paymentAccountId?: string | null;
  referenceNumber?: string | null;
  chequeDetails?: ChequeDetails;
  proof?: PaymentProof | null;
  paidAt?: string | null;
  notes?: string | null;
}

export interface GstPreviewDto {
  invoice: {
    id: string;
    invoiceType: 'GST';
    invoiceNumber: string | null;
    invoiceDate: string;
    dueDate: string | null;
    financialYear: string | null;
    status: GstInvoiceStatus;
    supplyType: GstSupplyType;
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
    finalizedAt: string | null;
    cancelledAt: string | null;
    cancellationReason: string | null;
  };
  business: GstBusinessSnapshot;
  customer: GstCustomerSnapshot;
  bankDetails: GstBankAccountSnapshot | null;
  assets: GstAssetSnapshot;
  items: Array<{
    serialNumber: number;
    description: string;
    hsnSac: string | null;
    uom: string;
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
  gstSummary: GstSummaryRow[];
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
    taxes?: GstTaxComponent[];
  };
  paymentSummary: GstPaymentSummary;
  renderContract: {
    pdfAvailable: boolean;
    message: string;
  };
}

export type GstInvoiceRevision = InvoiceRevision;
export type GstPaymentRecord = PaymentRecord & {
  paymentAccountSnapshot?: PaymentAccountSnapshot | null;
};

export interface GstShareLinkResponse {
  shareUrl: string;
  token?: string;
  expiresAt: string | null;
  createdAt?: string | null;
}

export interface GstRetryPdfResponse {
  document: GstDocumentStatus;
  pdf: GstDocumentStatus['pdf'];
  snapshot: GstDocumentStatus['snapshot'];
  revisionNumber: number;
  checksum: string;
}

export interface GstPublicInvoicePayload {
  id: string;
  invoiceType: 'GST';
  invoiceNumber: string | null;
  invoiceDate: string;
  dueDate?: string | null;
  financialYear?: string | null;
  status: GstInvoiceStatus;
  supplyType: GstSupplyType;
  placeOfSupply: {
    state: string | null;
    stateCode: string | null;
  };
  business: GstBusinessSnapshot;
  customer: GstCustomerSnapshot;
  bankDetails: GstBankAccountSnapshot | null;
  items: GstPreviewDto['items'];
  gstSummary: GstSummaryRow[];
  totals: GstPreviewDto['totals'];
  amountInWords: string;
  totalTaxInWords: string | null;
  paymentTerms: string | null;
  termsAndConditions: string[];
  notes: string | null;
  assets: GstAssetSnapshot;
  paymentSummary: GstPaymentSummary;
  pdfUrl: string;
  snapshotUrl?: string;
  currency: 'INR';
  preview: GstPreviewDto;
}
