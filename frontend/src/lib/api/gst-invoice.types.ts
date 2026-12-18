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
  uom?: string | null;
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

export interface GstInvoiceListSummary {
  totalInvoices: number;
  eligibleFinalizedCount: number;
  draftCount: number;
  cancelledCount: number;
  totalInvoiceValueMinor: number;
  totalGstChargedMinor: number;
  outstandingAmountMinor: number;
  excessPaidMinor: number;
}

export interface GstInvoiceListResponse {
  invoices: GstInvoice[];
  summary?: GstInvoiceListSummary;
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

export type GstAnalyticsScope = 'GST' | 'NORMAL' | 'ALL';

export interface GstAnalyticsQueryParams {
  preset?: string;
  from?: string;
  to?: string;
  groupBy?: string;
  financialYear?: string;
  supplyType?: GstSupplyType;
  paymentStatus?: GstPaymentStatus;
  paymentMode?: PaymentMethod;
  accountId?: string;
  customerId?: string;
  status?: GstInvoiceStatus | 'ALL';
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  basis?: 'ALL_TIME' | 'PERIOD';
  dueStatus?: 'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID';
  agingAsOf?: string;
  gstRateBps?: number;
  itemType?: 'PRODUCT' | 'SERVICE';
}

export type GstExportReportType =
  | 'overview'
  | 'sales-trend'
  | 'tax-breakdown'
  | 'gst-rates'
  | 'hsn-sac'
  | 'payment-modes'
  | 'payment-accounts'
  | 'customers'
  | 'products'
  | 'outstanding'
  | 'invoice-register';

export interface GstAnalyticsOverviewResponse {
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  dateRange: {
    from: string;
    to: string;
    preset: string;
    groupBy: string;
    isAllTime: boolean;
  };
  kpis: {
    taxableValueMinor: number;
    totalGstChargedMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    cessMinor: number;
    roundingMinor: number;
    invoiceValueMinor: number;
    invoiceCount: number;
    uniqueCustomerCount: number;
    averageInvoiceValueMinor: number;
    collectionsInPeriodMinor: number;
    paymentTransactionCount: number;
    cashflowToSalesRatioPercent: number | null;
    linkedPaidOnPeriodInvoicesMinor: number;
    dueOnPeriodInvoicesMinor: number;
    excessPaidOnPeriodInvoicesMinor: number;
    periodSettledRatePercent: number;
    allTimeOutstandingMinor: number;
    allTimeExcessPaidMinor: number;
    allTimeOutstandingInvoiceCount: number;
    allTimeExcessPaidInvoiceCount: number;
    allTimeTotalFinalizedCount: number;
    periodPaymentStatusCounts: {
      paid: number;
      partiallyPaid: number;
      unpaid: number;
    };
    allTimePaymentStatusBreakdown: {
      paidCount: number;
      partialCount: number;
      partialDueMinor: number;
      unpaidCount: number;
      unpaidDueMinor: number;
    };
    supplySplit: {
      intraStateCount: number;
      intraStateValueMinor: number;
      intraStateTaxMinor: number;
      interStateCount: number;
      interStateValueMinor: number;
      interStateTaxMinor: number;
    };
  };
  excludedRecords: {
    excludedDraftCount: number;
    excludedDraftValueMinor: number;
    excludedCancelledCount: number;
    excludedCancelledValueMinor: number;
  };
  exceptions: {
    reversedPaymentsSummary: {
      count: number;
      amountMinor: number;
    };
    cancelledWithPaymentsException: {
      count: number;
      invoices: Array<{
        invoiceId: string;
        invoiceNumber: string | null;
        paidAmountMinor: number;
      }>;
    };
  };
  comparison: {
    hasPreviousRange: boolean;
    hasPreviousData: boolean;
    prevInvoiceCount: number;
    prevTaxableValueMinor: number;
    prevTotalGstChargedMinor: number;
    prevInvoiceValueMinor: number;
    prevCollectionsMinor: number;
    invoiceValueGrowthPercent: number | null;
    taxableGrowthPercent: number | null;
    gstGrowthPercent: number | null;
    collectionsGrowthPercent: number | null;
    invoiceCountGrowthPercent: number | null;
  };
}

export interface GstSalesTrendPoint {
  period: string;
  dateLabel: string;
  invoiceCount: number;
  taxableValueMinor: number;
  gstChargedMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  roundingMinor: number;
  invoiceValueMinor: number;
  collectionsMinor: number;
  paymentCount: number;
}

export interface GstSalesTrendResponse {
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  dateRange: { from: string; to: string; preset: string; groupBy: string };
  series: GstSalesTrendPoint[];
}

export interface GstTaxBreakdownResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  summary: {
    invoiceCount: number;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    cessMinor: number;
    totalGstChargedMinor: number;
    roundingMinor: number;
    invoiceValueMinor: number;
  };
  componentShares: Array<{ component: string; amountMinor: number; sharePercent: number }>;
  bySupplyType: {
    INTRA_STATE: {
      invoiceCount: number;
      taxableValueMinor: number;
      cgstMinor: number;
      sgstMinor: number;
      igstMinor: number;
      totalTaxMinor: number;
      invoiceValueMinor: number;
    };
    INTER_STATE: {
      invoiceCount: number;
      taxableValueMinor: number;
      cgstMinor: number;
      sgstMinor: number;
      igstMinor: number;
      totalTaxMinor: number;
      invoiceValueMinor: number;
    };
  };
  byPlaceOfSupply: Array<{
    state: string;
    stateCode: string | null;
    supplyType: GstSupplyType;
    invoiceCount: number;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalTaxMinor: number;
    invoiceValueMinor: number;
  }>;
}

export interface GstRateBreakdownResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  totals: {
    taxableValueMinor: number;
    totalTaxMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    note: string;
  };
  rates: Array<{
    gstRateBps: number;
    gstRatePercent: number;
    rateLabel: string;
    invoiceCount: number;
    lineItemCount: number;
    totalQuantity: number;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalTaxMinor: number;
    grossAmountMinor: number;
    taxableSharePercent: number;
  }>;
}

export interface GstHsnSacReportResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  summary: {
    distinctGroupCount: number;
    totalTaxableValueMinor: number;
    totalTaxMinor: number;
    missingHsnLineCount: number;
    missingHsnTaxableMinor: number;
  };
  entries: Array<{
    hsnSac: string | null;
    hsnSacDisplay: string;
    isMissingHsnSac: boolean;
    uom?: string | null;
    gstRateBps: number;
    gstRatePercent: number;
    itemTypes: string[];
    sampleDescriptions: string[];
    invoiceCount: number;
    lineItemCount: number;
    totalQuantity: number;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalTaxMinor: number;
    grossAmountMinor: number;
  }>;
  pagination: GstPagination;
}

export interface GstPaymentTrendResponse {
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  dateRange: { from: string; to: string; preset: string; groupBy: string };
  series: Array<{
    period: string;
    dateLabel: string;
    totalReceivedMinor: number;
    paymentCount: number;
    cashMinor: number;
    upiMinor: number;
    qrCodeMinor: number;
    bankTransferMinor: number;
    chequeMinor: number;
  }>;
}

export interface GstPaymentModesResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  totalReceivedMinor: number;
  totalTransactions: number;
  highestValueMode: {
    method: PaymentMethod;
    label: string;
    transactionCount: number;
    amountMinor: number;
    sharePercent: number;
    transactionSharePercent: number;
  } | null;
  mostFrequentMode: {
    method: PaymentMethod;
    label: string;
    transactionCount: number;
    amountMinor: number;
    sharePercent: number;
    transactionSharePercent: number;
  } | null;
  modes: Array<{
    method: PaymentMethod;
    label: string;
    transactionCount: number;
    amountMinor: number;
    sharePercent: number;
    transactionSharePercent: number;
  }>;
}

export interface GstPaymentAccountsResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  totalReceivedMinor: number;
  accounts: Array<{
    accountId: string | null;
    isCashCounter: boolean;
    accountName: string;
    type: string;
    maskedIdentifier: string | null;
    isActive: boolean;
    isArchived: boolean;
    paymentCount: number;
    amountReceivedMinor: number;
    methodsUsed: PaymentMethod[];
    sharePercent: number;
  }>;
}

export interface GstCustomerReportResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  customers: Array<{
    customerKey: string;
    customerId: string | null;
    customerName: string;
    phone: string | null;
    gstin: string | null;
    invoiceCount: number;
    taxableValueMinor: number;
    totalGstMinor: number;
    invoiceValueMinor: number;
    invoiceLinkedPaidMinor: number;
    periodDueMinor: number;
    collectionsInPeriodMinor: number;
    paymentCountInPeriod: number;
    allTimeOutstandingMinor: number;
    allTimeExcessPaidMinor: number;
    averageInvoiceValueMinor: number;
  }>;
  pagination: GstPagination;
}

export interface GstProductReportResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  products: Array<{
    productId: string | null;
    description: string;
    type: 'PRODUCT' | 'SERVICE';
    uom?: string | null;
    hsnSac: string | null;
    gstRateBps: number;
    gstRatePercent: number;
    invoiceCount: number;
    lineItemCount: number;
    quantitySold: number;
    taxableValueMinor: number;
    totalTaxMinor: number;
    grossAmountMinor: number;
    averageTaxableRateMinor: number;
  }>;
  pagination: GstPagination;
}

export type GstAgingBucketKey =
  | 'CURRENT_NOT_DUE'
  | 'OVERDUE_1_15'
  | 'OVERDUE_16_30'
  | 'OVERDUE_31_60'
  | 'OVERDUE_61_90'
  | 'OVERDUE_90_PLUS'
  | 'DUE_DATE_NOT_AVAILABLE';

export interface GstOutstandingReportResponse {
  currency: 'INR';
  basis: 'ALL_TIME' | 'PERIOD';
  agingAsOf: string;
  dateRange: { from: string; to: string; preset: string };
  summary: {
    totalOutstandingMinor: number;
    outstandingInvoiceCount: number;
    totalExcessPaidMinor: number;
    excessPaidInvoiceCount: number;
  };
  agingBuckets: Array<{
    bucket: GstAgingBucketKey;
    label: string;
    invoiceCount: number;
    dueAmountMinor: number;
  }>;
  items: Array<{
    invoiceId: string;
    invoiceNumber: string | null;
    invoiceDate: string;
    invoiceDateIst: string;
    dueDate: string | null;
    dueDateIst: string | null;
    dueDateSource: 'DUE_DATE' | 'PAYMENT_TERMS' | 'NOT_AVAILABLE';
    daysOverdue: number | null;
    agingBucket: GstAgingBucketKey;
    financialYear: string | null;
    supplyType: GstSupplyType;
    customerId: string | null;
    customerName: string;
    customerPhone: string | null;
    customerGstin: string | null;
    paymentTerms: string | null;
    taxableValueMinor: number;
    totalTaxMinor: number;
    grandTotalMinor: number;
    paidAmountMinor: number;
    dueAmountMinor: number;
    excessPaidMinor: number;
    paymentStatus: GstPaymentStatus;
  }>;
  pagination: GstPagination;
}

export interface GstInvoiceRegisterResponse {
  currency: 'INR';
  dateRange: { from: string; to: string; preset: string };
  totalsSummary: {
    finalizedCount: number;
    draftCount: number;
    cancelledCount: number;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalTaxMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    paidAmountMinor: number;
    dueAmountMinor: number;
    excessPaidMinor: number;
  };
  rows: Array<{
    invoiceId: string;
    invoiceNumber: string | null;
    invoiceDate: string;
    invoiceDateIst: string;
    dueDate: string | null;
    dueDateIst: string | null;
    status: GstInvoiceStatus;
    financialYear: string | null;
    customerId: string | null;
    customerName: string;
    customerGstin: string | null;
    placeOfSupplyState: string | null;
    placeOfSupplyStateCode: string | null;
    supplyType: GstSupplyType;
    taxableValueMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalTaxMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    paidAmountMinor: number;
    dueAmountMinor: number;
    excessPaidMinor: number;
    paymentStatus: GstPaymentStatus;
    paymentModesUsed: string[];
  }>;
  pagination: GstPagination;
}

export interface GstReconciliationSummaryResponse {
  inspectedCount: number;
  reconciledCount: number;
  discrepancyCount: number;
  discrepancies: Array<{
    invoiceId: string;
    invoiceNumber: string | null;
    status: GstInvoiceStatus;
    isReconciled: boolean;
    discrepancies: Array<{
      code: string;
      field: string;
      expected: number | string;
      actual: number | string;
      message: string;
    }>;
  }>;
  cancelledWithPaymentsCount: number;
  cancelledWithPayments: Array<{
    invoiceId: string;
    invoiceNumber: string | null;
    paidAmountMinor: number;
  }>;
  reversedPaymentsSummary: {
    count: number;
    amountMinor: number;
  };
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
