import crypto from 'crypto';
import { Types } from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import { Asset } from '../../database/models/Asset';
import { AuditLog } from '../../database/models/AuditLog';
import { Business, IBusiness } from '../../database/models/Business';
import { Customer, ICustomer } from '../../database/models/Customer';
import { IInvoice, Invoice, SupplyType } from '../../database/models/Invoice';
import { InvoiceRevision } from '../../database/models/InvoiceRevision';
import { Payment } from '../../database/models/Payment';
import { PaymentAccount } from '../../database/models/PaymentAccount';
import { Product } from '../../database/models/Product';
import { AppError } from '../../middleware/errorHandler';
import { isCloudinaryConfigured } from '../../services/cloudinary';
import {
  CalculatedGstInvoiceItem,
  GstCalculationItemInput,
  GstCalculationResult,
  GstInvoiceCalculationService,
} from '../../services/GstInvoiceCalculationService';
import { GstNumberingService } from '../../services/GstNumberingService';
import { deriveIndianFinancialYear } from '../../utils/financialYear';
import {
  CreateGstInvoiceInput,
  FinalizeGstInvoiceInput,
  GstBankSnapshotDto,
  GstCustomerSnapshotInput,
  GstDraftPaymentInput,
  GstInvoiceItemInput,
  GstPlaceOfSupplyInput,
  GstPreviewDto,
  UpdateGstInvoiceInput,
} from './gst-invoice.types';
import {
  INDIAN_GSTIN_REGEX,
  STATE_CODE_REGEX,
  assertNoProtectedOrUnsupportedFields,
} from './gst-invoice.validation';

export const INDIAN_STATE_CODE_MAP: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Pre-Reorganization)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

const STATE_NAME_TO_CODE_MAP: Record<string, string> = Object.entries(INDIAN_STATE_CODE_MAP).reduce(
  (acc, [code, name]) => {
    acc[name.toLowerCase()] = code;
    return acc;
  },
  {} as Record<string, string>
);
STATE_NAME_TO_CODE_MAP['nct of delhi'] = '07';
STATE_NAME_TO_CODE_MAP['new delhi'] = '07';
STATE_NAME_TO_CODE_MAP['orissa'] = '21';
STATE_NAME_TO_CODE_MAP['pondicherry'] = '34';
STATE_NAME_TO_CODE_MAP['andhra pradesh'] = '37';
STATE_NAME_TO_CODE_MAP['jammu and kashmir'] = '01';

const LOCK_TTL_MS = 60_000;

function normalizeStateCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!STATE_CODE_REGEX.test(trimmed)) {
    throw new AppError(`Invalid GST state code "${trimmed}"`, 400, 'INVALID_STATE_CODE');
  }
  if (!INDIAN_STATE_CODE_MAP[trimmed]) {
    throw new AppError(
      `Unsupported domestic GST state code "${trimmed}". Only Indian domestic state/UT codes (01-38) are supported.`,
      400,
      'UNSUPPORTED_STATE_CODE'
    );
  }
  return trimmed;
}

function lookupStateCodeByName(rawState?: string | null): string | null {
  if (!rawState || typeof rawState !== 'string') return null;
  const normalized = rawState.trim().toLowerCase().replace(/\s+/g, ' ');
  return STATE_NAME_TO_CODE_MAP[normalized] || null;
}

function normalizeGstin(rawGstin?: string | null, contextLabel = 'Business'): string | null {
  if (!rawGstin || typeof rawGstin !== 'string') return null;
  const normalized = rawGstin.trim().toUpperCase();
  if (!normalized) return null;
  if (!INDIAN_GSTIN_REGEX.test(normalized)) {
    throw new AppError(`${contextLabel} GSTIN "${normalized}" is not a valid 15-character Indian GSTIN`, 400, 'INVALID_GSTIN');
  }
  return normalized;
}

function buildBusinessSnapshot(business: IBusiness, supplierStateCode: string, supplierGstin: string | null, paymentTerms: string | null) {
  return {
    name: business.name,
    legalName: business.legalName || null,
    displayName: business.displayName || null,
    tagline: business.tagline || null,
    address: {
      line1: business.address?.line1 || null,
      line2: business.address?.line2 || null,
      displayAddress: business.address?.displayAddress || null,
      city: business.address?.city || null,
      state: business.address?.state || INDIAN_STATE_CODE_MAP[supplierStateCode] || null,
      stateCode: supplierStateCode,
      postalCode: business.address?.postalCode || null,
      country: business.address?.country || 'India',
    },
    contact: business.contact ? {
      phone: business.contact.phone || null,
      email: business.contact.email || null,
      website: business.contact.website || null,
    } : { phone: null, email: null, website: null },
    timezone: business.timezone || 'Asia/Kolkata',
    taxProfile: {
      gstin: supplierGstin,
      pan: business.taxProfile?.pan || null,
      taxRegistrationType: business.taxProfile?.taxRegistrationType || null,
    },
    invoiceTitle: business.invoiceSettings?.invoiceTitle || 'TAX INVOICE',
    paymentTerms: paymentTerms ?? business.invoiceSettings?.defaultPaymentTerms ?? null,
  };
}

function buildCustomerSnapshot(customer: ICustomer | null, posStateCode: string | null, posStateName: string | null) {
  if (!customer) {
    return {
      name: 'Walk-in / Unregistered Customer',
      contact: { phone: null, email: null },
      address: {
        line1: null,
        line2: null,
        city: null,
        state: posStateName,
        stateCode: posStateCode,
        postalCode: null,
        country: 'India',
      },
      taxProfile: { gstin: null, pan: null },
    };
  }

  return {
    name: customer.name,
    contact: {
      phone: customer.contact?.phone || null,
      email: customer.contact?.email || null,
    },
    address: {
      line1: customer.address?.line1 || null,
      line2: customer.address?.line2 || null,
      city: customer.address?.city || null,
      state: customer.address?.state || posStateName || null,
      stateCode: customer.address?.stateCode || (customer.taxProfile?.gstin ? customer.taxProfile.gstin.slice(0, 2) : null) || posStateCode || null,
      postalCode: customer.address?.postalCode || null,
      country: customer.address?.country || 'India',
    },
    taxProfile: {
      gstin: customer.taxProfile?.gstin ? customer.taxProfile.gstin.trim().toUpperCase() : null,
      pan: customer.taxProfile?.pan || null,
    },
  };
}

function mergeCustomerSnapshotOverride(
  baseSnapshot: Record<string, any>,
  override?: GstCustomerSnapshotInput | null
): Record<string, any> {
  if (!override) {
    return baseSnapshot;
  }

  const nextStateCode =
    override.address?.stateCode !== undefined
      ? normalizeStateCode(override.address.stateCode)
      : baseSnapshot.address?.stateCode || null;

  const nextGstin =
    override.taxProfile?.gstin !== undefined
      ? normalizeGstin(override.taxProfile.gstin, 'Customer')
      : baseSnapshot.taxProfile?.gstin || null;

  if (nextStateCode && nextGstin && nextStateCode !== nextGstin.slice(0, 2)) {
    throw new AppError(
      `Customer address stateCode (${nextStateCode}) conflicts with customer GSTIN state prefix (${nextGstin.slice(0, 2)})`,
      400,
      'CUSTOMER_STATE_CODE_MISMATCH'
    );
  }

  return {
    name: override.name?.trim() || baseSnapshot.name || 'Customer',
    contact: {
      phone:
        override.contact?.phone !== undefined
          ? override.contact.phone?.trim() || null
          : baseSnapshot.contact?.phone || null,
      email:
        override.contact?.email !== undefined
          ? override.contact.email?.trim() || null
          : baseSnapshot.contact?.email || null,
    },
    address: {
      line1:
        override.address?.line1 !== undefined
          ? override.address.line1?.trim() || null
          : baseSnapshot.address?.line1 || null,
      line2:
        override.address?.line2 !== undefined
          ? override.address.line2?.trim() || null
          : baseSnapshot.address?.line2 || null,
      city:
        override.address?.city !== undefined
          ? override.address.city?.trim() || null
          : baseSnapshot.address?.city || null,
      state:
        override.address?.state !== undefined
          ? override.address.state?.trim() || null
          : baseSnapshot.address?.state || null,
      stateCode: nextStateCode,
      postalCode:
        override.address?.postalCode !== undefined
          ? override.address.postalCode?.trim() || null
          : baseSnapshot.address?.postalCode || null,
      country:
        override.address?.country !== undefined
          ? override.address.country?.trim() || 'India'
          : baseSnapshot.address?.country || 'India',
    },
    taxProfile: {
      gstin: nextGstin,
      pan:
        override.taxProfile?.pan !== undefined
          ? override.taxProfile.pan?.trim().toUpperCase() || null
          : baseSnapshot.taxProfile?.pan || null,
    },
  };
}

async function resolveSupplierContext(
  businessId: string,
  requireGstin: boolean
): Promise<{
  business: IBusiness;
  supplierStateCode: string;
  supplierGstin: string | null;
}> {
  const business = await Business.findOne({ _id: businessId, status: 'ACTIVE' });
  if (!business) {
    throw new AppError('Active business workspace not found', 404, 'NOT_FOUND');
  }

  const supplierGstin = normalizeGstin(business.taxProfile?.gstin, 'Supplier');
  if (requireGstin && !supplierGstin) {
    throw new AppError(
      'Business GSTIN must be configured before finalizing a GST invoice',
      400,
      'SUPPLIER_GSTIN_REQUIRED'
    );
  }

  const configuredStateCode = normalizeStateCode(business.address?.stateCode);
  const gstinStateCode = supplierGstin ? normalizeStateCode(supplierGstin.slice(0, 2)) : null;
  const fallbackStateByName = lookupStateCodeByName(business.address?.state);

  if (configuredStateCode && gstinStateCode && configuredStateCode !== gstinStateCode) {
    throw new AppError(
      `Business address stateCode (${configuredStateCode}) conflicts with business GSTIN state prefix (${gstinStateCode})`,
      400,
      'SUPPLIER_STATE_CODE_MISMATCH'
    );
  }

  const supplierStateCode = configuredStateCode || gstinStateCode || fallbackStateByName;
  if (!supplierStateCode) {
    throw new AppError(
      'Business address stateCode or valid supplier GSTIN is required to determine GST supply type',
      400,
      'SUPPLIER_STATE_REQUIRED'
    );
  }

  return { business, supplierStateCode, supplierGstin };
}

async function resolveCustomerAndSupplyContext(params: {
  businessId: string;
  supplierStateCode: string;
  customerId?: string | null;
  explicitPlaceOfSupply?: GstPlaceOfSupplyInput | null;
  requireCustomer: boolean;
}): Promise<{
  customer: ICustomer | null;
  placeOfSupply: { state: string; stateCode: string };
  supplyType: SupplyType;
  customerSnapshot: Record<string, any>;
}> {
  const { businessId, supplierStateCode, customerId, explicitPlaceOfSupply, requireCustomer } = params;

  let customer: ICustomer | null = null;
  if (customerId) {
    customer = await Customer.findOne({ _id: customerId, businessId, active: true });
    if (!customer) {
      throw new AppError('Active customer profile not found in this business scope', 404, 'INVALID_CUSTOMER');
    }
  } else if (requireCustomer) {
    throw new AppError('Customer is required to finalize a GST invoice', 400, 'CUSTOMER_REQUIRED');
  }

  let customerGstinStateCode: string | null = null;
  let customerConfiguredStateCode: string | null = null;

  if (customer) {
    const custGstin = normalizeGstin(customer.taxProfile?.gstin, 'Customer');
    customerGstinStateCode = custGstin ? normalizeStateCode(custGstin.slice(0, 2)) : null;
    customerConfiguredStateCode = normalizeStateCode(customer.address?.stateCode);

    if (customerConfiguredStateCode && customerGstinStateCode && customerConfiguredStateCode !== customerGstinStateCode) {
      throw new AppError(
        `Customer address stateCode (${customerConfiguredStateCode}) conflicts with customer GSTIN state prefix (${customerGstinStateCode})`,
        400,
        'CUSTOMER_STATE_CODE_MISMATCH'
      );
    }
  }

  const explicitCode = explicitPlaceOfSupply?.stateCode ? normalizeStateCode(explicitPlaceOfSupply.stateCode) : null;
  const explicitByName = explicitPlaceOfSupply?.state ? lookupStateCodeByName(explicitPlaceOfSupply.state) : null;
  if (explicitPlaceOfSupply?.state && !explicitCode && !explicitByName) {
    throw new AppError(
      `Unrecognized domestic state "${explicitPlaceOfSupply.state}" in placeOfSupply without valid 2-digit stateCode`,
      400,
      'INVALID_PLACE_OF_SUPPLY'
    );
  }
  if (explicitCode && explicitByName && explicitCode !== explicitByName) {
    throw new AppError(
      `placeOfSupply state "${explicitPlaceOfSupply?.state}" does not match stateCode "${explicitCode}"`,
      400,
      'PLACE_OF_SUPPLY_MISMATCH'
    );
  }

  const customerByName = customer?.address?.state ? lookupStateCodeByName(customer.address.state) : null;
  const resolvedPosCode =
    explicitCode ||
    explicitByName ||
    customerConfiguredStateCode ||
    customerGstinStateCode ||
    customerByName;

  if (!resolvedPosCode) {
    throw new AppError(
      'Place of supply stateCode (or customer stateCode / GSTIN) is required to determine INTRA_STATE vs INTER_STATE GST',
      400,
      'PLACE_OF_SUPPLY_REQUIRED'
    );
  }

  const resolvedPosState =
    (explicitPlaceOfSupply?.state && explicitPlaceOfSupply.state.trim()) ||
    (!explicitCode && customer?.address?.state ? customer.address.state.trim() : null) ||
    INDIAN_STATE_CODE_MAP[resolvedPosCode];

  const supplyType: SupplyType = resolvedPosCode === supplierStateCode ? 'INTRA_STATE' : 'INTER_STATE';
  const customerSnapshot = buildCustomerSnapshot(customer, resolvedPosCode, resolvedPosState);

  return {
    customer,
    placeOfSupply: {
      state: resolvedPosState,
      stateCode: resolvedPosCode,
    },
    supplyType,
    customerSnapshot,
  };
}

async function resolveBankSnapshot(
  businessId: string,
  selectedBankAccountId?: string | null,
  requireSelection = false
): Promise<{
  selectedBankAccountId: Types.ObjectId | null;
  bankAccountSnapshot: GstBankSnapshotDto | null;
}> {
  if (!selectedBankAccountId) {
    if (requireSelection) {
      throw new AppError('A receiving bank account must be selected to finalize a GST invoice', 400, 'BANK_ACCOUNT_REQUIRED');
    }
    return { selectedBankAccountId: null, bankAccountSnapshot: null };
  }

  const bankAcc = await PaymentAccount.findOne({
    _id: selectedBankAccountId,
    businessId,
    deletedAt: null,
  });

  if (!bankAcc) {
    throw new AppError('Selected bank account not found or belongs to another business', 404, 'BANK_ACCOUNT_NOT_FOUND');
  }
  if (!bankAcc.active) {
    throw new AppError('Selected bank account is inactive', 400, 'INACTIVE_BANK_ACCOUNT');
  }
  if (bankAcc.type !== 'BANK') {
    throw new AppError('Selected GST invoice receiving account must have type BANK', 400, 'INVALID_BANK_ACCOUNT_TYPE');
  }

  const snapshot: GstBankSnapshotDto = {
    paymentAccountId: bankAcc._id.toString(),
    bankName: bankAcc.bankName || bankAcc.name || null,
    accountHolderName: bankAcc.accountHolderName || null,
    accountNumber: bankAcc.accountNumber || bankAcc.maskedAccountNumber || null,
    ifsc: bankAcc.ifsc || null,
    branch: bankAcc.branch || null,
  };

  return {
    selectedBankAccountId: bankAcc._id,
    bankAccountSnapshot: snapshot,
  };
}

async function resolveAssetsSnapshot(businessId: string, requireSignature: boolean) {
  const activeAssets = await Asset.find({ businessId, active: true });
  const logo = activeAssets.find((a) => a.type === 'LOGO') || null;
  const stamp = activeAssets.find((a) => a.type === 'STAMP') || null;
  const signature = activeAssets.find((a) => a.type === 'SIGNATURE') || null;

  if (requireSignature && !signature) {
    throw new AppError(
      'An active signature asset is required before finalizing a GST invoice',
      400,
      'SIGNATURE_ASSET_REQUIRED'
    );
  }

  return {
    logo: logo
      ? { assetId: logo._id, cloudinaryPublicId: logo.cloudinaryPublicId, secureUrl: logo.secureUrl }
      : null,
    stamp: stamp
      ? { assetId: stamp._id, cloudinaryPublicId: stamp.cloudinaryPublicId, secureUrl: stamp.secureUrl }
      : null,
    signature: signature
      ? { assetId: signature._id, cloudinaryPublicId: signature.cloudinaryPublicId, secureUrl: signature.secureUrl }
      : null,
  };
}

async function prepareItemsForCalculation(
  businessId: string,
  items: GstInvoiceItemInput[]
): Promise<GstCalculationItemInput[]> {
  const productIds = Array.from(
    new Set(items.map((item) => item.productId).filter((id): id is string => Boolean(id)))
  );

  const productMap = new Map<string, any>();
  if (productIds.length > 0) {
    const products = await Product.find({
      _id: { $in: productIds },
      businessId,
      active: true,
    });
    for (const prod of products) {
      productMap.set(prod._id.toString(), prod);
    }
    for (const pid of productIds) {
      if (!productMap.has(pid)) {
        throw new AppError(`Active product profile for ID ${pid} not found in this business scope`, 404, 'INVALID_PRODUCT');
      }
    }
  }

  return items.map((item) => {
    const prod = item.productId ? productMap.get(item.productId) : null;
    // IMPORTANT: Never auto-fill or overwrite manual HSN/SAC from product.hsnCode
    const manualHsnSac =
      typeof item.hsnSac === 'string' && item.hsnSac.trim() !== '' ? item.hsnSac.trim() : null;

    return {
      productId: item.productId || null,
      type: item.type || prod?.type || 'PRODUCT',
      description: item.description.trim(),
      hsnSac: manualHsnSac,
      uom: (item.uom && item.uom.trim()) || prod?.uom || 'Nos',
      quantity: item.quantity !== undefined ? item.quantity : 1,
      enteredUnitPriceMinor: item.enteredUnitPriceMinor,
      gstRateBps: item.gstRateBps !== undefined ? item.gstRateBps : 1800,
      priceIncludesGst: item.priceIncludesGst !== undefined ? item.priceIncludesGst : false,
      section: item.section,
    };
  });
}

function toDbCalculatedItems(items: CalculatedGstInvoiceItem[]) {
  return items.map((item) => ({
    productId: item.productId ? new Types.ObjectId(item.productId) : null,
    type: item.type,
    description: item.description,
    hsnSac: item.hsnSac,
    uom: item.uom,
    quantity: item.quantity,
    enteredUnitPriceMinor: item.enteredUnitPriceMinor,
    unitPriceMinor: item.unitPriceMinor,
    gstRateBps: item.gstRateBps,
    priceIncludesGst: item.priceIncludesGst,
    taxableAmountMinor: item.taxableAmountMinor,
    taxes: item.taxes,
    taxAmountMinor: item.taxAmountMinor,
    lineTotalMinor: item.lineTotalMinor,
    section: item.section,
  }));
}

async function resolvePaymentAccountForPayment(params: {
  businessId: string;
  method: 'CASH' | 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'CHEQUE';
  paymentAccountId?: string | null;
}): Promise<{ resolvedPaymentAccountId: Types.ObjectId | null; paymentAccountSnapshot: Record<string, any> }> {
  const { businessId, method, paymentAccountId } = params;

  if (method === 'CASH') {
    if (!paymentAccountId) {
      return {
        resolvedPaymentAccountId: null,
        paymentAccountSnapshot: { name: 'Cash', type: 'CASH', displayName: 'Cash' },
      };
    }
    const cashAcc = await PaymentAccount.findOne({ _id: paymentAccountId, businessId, deletedAt: null });
    if (!cashAcc) {
      throw new AppError('Payment account not found or belongs to another business', 404, 'NOT_FOUND');
    }
    if (!cashAcc.active) {
      throw new AppError('Selected payment account is inactive', 400, 'BAD_REQUEST');
    }
    if (cashAcc.type !== 'CASH') {
      throw new AppError('Cash payment requires a CASH account', 400, 'BAD_REQUEST');
    }
    return {
      resolvedPaymentAccountId: cashAcc._id,
      paymentAccountSnapshot: {
        name: cashAcc.name,
        type: 'CASH',
        displayName: cashAcc.displayName || cashAcc.name || 'Cash',
      },
    };
  }

  if (!paymentAccountId) {
    throw new AppError(`Receiving account is required for ${method}`, 400, 'BAD_REQUEST');
  }

  const acc = await PaymentAccount.findOne({ _id: paymentAccountId, businessId, deletedAt: null });
  if (!acc) {
    throw new AppError('Payment account not found or belongs to another business', 404, 'NOT_FOUND');
  }
  if (!acc.active) {
    throw new AppError('Selected payment account is inactive', 400, 'BAD_REQUEST');
  }

  if (method === 'UPI' || method === 'QR_CODE') {
    if (acc.type !== 'UPI') {
      throw new AppError(`Payment method ${method} requires a UPI account`, 400, 'BAD_REQUEST');
    }
    return {
      resolvedPaymentAccountId: acc._id,
      paymentAccountSnapshot: {
        name: acc.name,
        type: 'UPI',
        displayName: acc.displayName,
        upiId: acc.upiId,
        qrAssetUrl: acc.qrAssetUrl || null,
      },
    };
  }

  if (acc.type !== 'BANK') {
    throw new AppError(`Payment method ${method} requires a BANK account`, 400, 'BAD_REQUEST');
  }
  return {
    resolvedPaymentAccountId: acc._id,
    paymentAccountSnapshot: {
      name: acc.name,
      type: 'BANK',
      displayName: acc.displayName,
      bankName: acc.bankName,
      maskedAccountNumber: acc.maskedAccountNumber,
      ifsc: acc.ifsc,
    },
  };
}

interface ResolvedInitialPaymentPlan {
  hasInitialPayment: boolean;
  amountMinor: number;
  method: 'CASH' | 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'CHEQUE';
  resolvedPaymentAccountId: Types.ObjectId | null;
  paymentAccountSnapshot: Record<string, any> | null;
  referenceNumber: string | null;
  paidAt: Date;
  notes: string | null;
  proof: Record<string, any> | null;
}

async function resolveInitialPaymentPlan(params: {
  businessId: string;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  paymentInput?: GstDraftPaymentInput | null;
  grandTotalMinor: number;
  validateAccount: boolean;
}): Promise<ResolvedInitialPaymentPlan> {
  const { businessId, paymentStatus, paymentInput, grandTotalMinor, validateAccount } = params;

  const isPaid = paymentStatus === 'PAID';
  const isPartial = paymentStatus === 'PARTIAL';

  if (!isPaid && !isPartial) {
    return {
      hasInitialPayment: false,
      amountMinor: 0,
      method: 'CASH',
      resolvedPaymentAccountId: null,
      paymentAccountSnapshot: null,
      referenceNumber: null,
      paidAt: new Date(),
      notes: null,
      proof: null,
    };
  }

  const amountMinor = isPaid ? grandTotalMinor : Math.round(Number(paymentInput?.amountMinor || 0));
  if (amountMinor <= 0) {
    if (isPaid && grandTotalMinor === 0) {
      return {
        hasInitialPayment: false,
        amountMinor: 0,
        method: 'CASH',
        resolvedPaymentAccountId: null,
        paymentAccountSnapshot: null,
        referenceNumber: null,
        paidAt: new Date(),
        notes: null,
        proof: null,
      };
    }
    throw new AppError('Initial payment amount must be greater than zero', 400, 'INVALID_PAYMENT_AMOUNT');
  }

  if (amountMinor > grandTotalMinor) {
    throw new AppError('Initial payment amount cannot exceed invoice grand total', 400, 'INVALID_PAYMENT_AMOUNT');
  }
  if (isPartial && amountMinor >= grandTotalMinor) {
    throw new AppError('Partial payment amount must be strictly less than invoice grand total', 400, 'INVALID_PAYMENT_AMOUNT');
  }

  const method = paymentInput?.method || 'CASH';
  let resolvedPaymentAccountId: Types.ObjectId | null = null;
  let paymentAccountSnapshot: Record<string, any> | null = null;

  if (validateAccount) {
    const resolved = await resolvePaymentAccountForPayment({
      businessId,
      method,
      paymentAccountId: paymentInput?.paymentAccountId || null,
    });
    resolvedPaymentAccountId = resolved.resolvedPaymentAccountId;
    paymentAccountSnapshot = resolved.paymentAccountSnapshot;
  }

  const proof =
    paymentInput?.proof && paymentInput.proof.secureUrl
      ? {
          publicId: paymentInput.proof.publicId || null,
          secureUrl: paymentInput.proof.secureUrl,
          format: paymentInput.proof.format || null,
          fileType: paymentInput.proof.fileType || null,
          uploadedAt: paymentInput.proof.uploadedAt ? new Date(paymentInput.proof.uploadedAt) : new Date(),
        }
      : null;

  return {
    hasInitialPayment: true,
    amountMinor,
    method,
    resolvedPaymentAccountId,
    paymentAccountSnapshot,
    referenceNumber: paymentInput?.referenceNumber ? String(paymentInput.referenceNumber).trim() : null,
    paidAt: paymentInput?.paidAt ? new Date(paymentInput.paidAt) : new Date(),
    notes: paymentInput?.notes ? String(paymentInput.notes).trim() : null,
    proof,
  };
}

function validateDates(invoiceDateInput: string | Date, dueDateInput?: string | Date | null): { invoiceDate: Date; dueDate: Date | null } {
  const invoiceDate = invoiceDateInput instanceof Date ? invoiceDateInput : new Date(invoiceDateInput);
  if (isNaN(invoiceDate.getTime())) {
    throw new AppError('Invalid invoiceDate', 400, 'VALIDATION_ERROR');
  }
  let dueDate: Date | null = null;
  if (dueDateInput !== undefined && dueDateInput !== null) {
    dueDate = dueDateInput instanceof Date ? dueDateInput : new Date(dueDateInput);
    if (isNaN(dueDate.getTime())) {
      throw new AppError('Invalid dueDate', 400, 'VALIDATION_ERROR');
    }
    if (dueDate.getTime() < invoiceDate.getTime()) {
      throw new AppError('dueDate cannot be earlier than invoiceDate', 400, 'INVALID_DUE_DATE');
    }
  }
  return { invoiceDate, dueDate };
}

function summarizeChanges(params: {
  oldSnapshot: Record<string, any>;
  newInvoiceDate: Date;
  oldGrandTotalMinor: number;
  newGrandTotalMinor: number;
  customerChanged: boolean;
  posChanged: boolean;
  itemsUpdated: boolean;
  bankChanged: boolean;
  notesChanged: boolean;
  paymentTermsChanged: boolean;
}): { summary: string; changes: string[] } {
  const changes: string[] = [];
  if (params.customerChanged) changes.push('Customer details updated');
  if (params.posChanged) changes.push('Place of supply updated');
  if (params.bankChanged) changes.push('Bank account snapshot updated');
  if (params.itemsUpdated) changes.push('Line items updated');
  if (params.oldGrandTotalMinor !== params.newGrandTotalMinor) {
    changes.push(
      `Grand total changed from ₹${(params.oldGrandTotalMinor / 100).toFixed(2)} to ₹${(params.newGrandTotalMinor / 100).toFixed(2)}`
    );
  }
  if (new Date(params.oldSnapshot.invoiceDate).getTime() !== params.newInvoiceDate.getTime()) {
    changes.push('Invoice date updated');
  }
  if (params.paymentTermsChanged) changes.push('Payment terms updated');
  if (params.notesChanged) changes.push('Notes / terms updated');

  if (changes.length === 0) {
    changes.push('GST invoice metadata updated');
  }

  return {
    summary: changes[0],
    changes,
  };
}

function buildPaymentSummary(grandTotalMinor: number, paidAmountMinor: number): {
  paidAmountMinor: number;
  dueAmountMinor: number;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
} {
  const clampedPaid = Math.max(0, paidAmountMinor);
  const dueAmountMinor = Math.max(0, grandTotalMinor - clampedPaid);
  let status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' = 'UNPAID';
  if (clampedPaid >= grandTotalMinor && grandTotalMinor > 0) {
    status = 'PAID';
  } else if (clampedPaid > 0) {
    status = 'PARTIALLY_PAID';
  }
  return {
    paidAmountMinor: clampedPaid,
    dueAmountMinor,
    status,
  };
}

/**
 * Recomputes and updates paymentSummary on an invoice using a compare-and-set guard
 * on totals.grandTotalMinor and revisionNumber so concurrent payment + edit writes never
 * leave a stale paid/due summary.
 */
async function reconcileInvoicePaymentSummary(
  businessId: string,
  invoiceId: Types.ObjectId
): Promise<{
  paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' };
  grandTotalMinor: number;
}> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [latestInvoice, confirmedPayments] = await Promise.all([
      Invoice.findOne({ _id: invoiceId, businessId }).select('totals.grandTotalMinor revisionNumber'),
      Payment.find({ businessId, invoiceId, status: 'CONFIRMED' }),
    ]);

    if (!latestInvoice) {
      throw new AppError('GST invoice not found during payment reconciliation', 404, 'NOT_FOUND');
    }

    const grandTotalMinor = latestInvoice.totals?.grandTotalMinor ?? 0;
    const paidMinor = confirmedPayments.reduce((sum, p) => sum + p.amountMinor, 0);
    const paymentSummary = buildPaymentSummary(grandTotalMinor, paidMinor);

    const updated = await Invoice.findOneAndUpdate(
      {
        _id: invoiceId,
        businessId,
        'totals.grandTotalMinor': grandTotalMinor,
        revisionNumber: latestInvoice.revisionNumber || 1,
      },
      { $set: { paymentSummary } },
      { new: true }
    );

    if (updated) {
      return { paymentSummary, grandTotalMinor };
    }
  }

  throw new AppError('Concurrent updates prevented payment summary reconciliation', 409, 'CONFLICT');
}

async function createRevisionIdempotently(params: {
  businessId: string;
  invoiceId: Types.ObjectId;
  revisionNumber: number;
  action: 'CREATED' | 'FINALIZED' | 'EDITED' | 'CANCELLED';
  summary: string;
  changes: string[];
  snapshot: Record<string, any>;
  totals: Record<string, any>;
  actorId: Types.ObjectId | string;
  actorName: string;
}): Promise<boolean> {
  const existing = await InvoiceRevision.findOne({
    businessId: params.businessId,
    invoiceId: params.invoiceId,
    revisionNumber: params.revisionNumber,
  });
  if (existing) {
    return false;
  }

  try {
    await InvoiceRevision.create({
      businessId: params.businessId,
      invoiceId: params.invoiceId,
      revisionNumber: params.revisionNumber,
      action: params.action,
      summary: params.summary,
      changes: params.changes,
      snapshot: params.snapshot,
      totals: params.totals,
      performedBy: params.actorId,
      performedByName: params.actorName,
      createdAt: new Date(),
    });
    return true;
  } catch (err: any) {
    if (err.code === 11000) {
      return false;
    }
    throw err;
  }
}

function uploadPaymentProofBuffer(buffer: Buffer, options: Record<string, any>): Promise<any> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) return reject(error);
      if (!result) return reject(new Error('Cloudinary returned empty result'));
      resolve(result);
    });
    stream.write(buffer);
    stream.end();
  });
}

export class GstInvoiceService {
  public static async getNextNumber(businessId: string) {
    const result = await GstNumberingService.peekNextNumber({ businessId });
    return {
      nextNumber: result.invoiceNumber,
      sequenceNumber: result.nextNumber,
      prefix: result.prefix,
      isInitialized: result.isInitialized,
    };
  }

  public static async calculatePreview(
    businessId: string,
    rawBody: {
      customerId?: string | null;
      placeOfSupply?: GstPlaceOfSupplyInput | null;
      items: GstInvoiceItemInput[];
    }
  ) {
    assertNoProtectedOrUnsupportedFields(rawBody);

    const { supplierStateCode } = await resolveSupplierContext(businessId, false);
    const { placeOfSupply, supplyType } = await resolveCustomerAndSupplyContext({
      businessId,
      supplierStateCode,
      customerId: rawBody.customerId || null,
      explicitPlaceOfSupply: rawBody.placeOfSupply || null,
      requireCustomer: false,
    });

    const preparedItems = await prepareItemsForCalculation(businessId, rawBody.items);
    const calcResult = GstInvoiceCalculationService.calculate({
      supplyType,
      items: preparedItems,
    });

    return {
      supplyType,
      placeOfSupply,
      ...calcResult,
    };
  }

  public static async createDraft(
    businessId: string,
    actorId: Types.ObjectId | string,
    input: CreateGstInvoiceInput
  ) {
    assertNoProtectedOrUnsupportedFields(input);

    const { invoiceDate, dueDate } = validateDates(input.invoiceDate, input.dueDate);
    const financialYear = deriveIndianFinancialYear(invoiceDate);

    const { business, supplierStateCode, supplierGstin } = await resolveSupplierContext(businessId, false);
    const { placeOfSupply, supplyType, customerSnapshot: baseCustomerSnapshot } = await resolveCustomerAndSupplyContext({
      businessId,
      supplierStateCode,
      customerId: input.customerId || null,
      explicitPlaceOfSupply: input.placeOfSupply || null,
      requireCustomer: false,
    });
    const customerSnapshot = mergeCustomerSnapshotOverride(baseCustomerSnapshot, input.customerSnapshot);

    const { selectedBankAccountId, bankAccountSnapshot } = await resolveBankSnapshot(
      businessId,
      input.selectedBankAccountId || null,
      false
    );

    const preparedItems = await prepareItemsForCalculation(businessId, input.items);
    const calcResult: GstCalculationResult = GstInvoiceCalculationService.calculate({
      supplyType,
      items: preparedItems,
    });

    const paymentPlan = await resolveInitialPaymentPlan({
      businessId,
      paymentStatus: input.paymentStatus,
      paymentInput: input.payment || null,
      grandTotalMinor: calcResult.totals.grandTotalMinor,
      validateAccount: false,
    });

    const businessSnapshot = buildBusinessSnapshot(
      business,
      supplierStateCode,
      supplierGstin,
      input.paymentTerms ?? null
    );
    const assetSnapshot = await resolveAssetsSnapshot(businessId, false);

    const invoice = await Invoice.create({
      businessId,
      invoiceType: 'GST',
      invoiceNumber: null,
      invoiceDate,
      dueDate,
      financialYear,
      status: 'DRAFT',
      currency: 'INR',
      customerId: input.customerId || null,
      customerSnapshot,
      businessSnapshot,
      assetSnapshot,
      placeOfSupply,
      supplyType,
      selectedBankAccountId,
      bankAccountSnapshot: bankAccountSnapshot || undefined,
      gstMetadata: calcResult.gstMetadata,
      taxMode: 'NONE',
      defaultTaxRateBps: 0,
      discount: { type: 'NONE', value: 0 },
      items: toDbCalculatedItems(calcResult.items),
      totals: calcResult.totals,
      amountInWords: calcResult.amountInWords,
      paymentTerms: input.paymentTerms ?? business.invoiceSettings?.defaultPaymentTerms ?? null,
      termsAndConditions: input.termsAndConditions || [],
      notes: input.notes ?? null,
      draftPaymentDetails:
        input.payment || (input.paymentStatus && input.paymentStatus !== 'UNPAID')
          ? { paymentStatus: input.paymentStatus || 'UNPAID', ...(input.payment || {}) }
          : null,
      paymentSummary: buildPaymentSummary(calcResult.totals.grandTotalMinor, paymentPlan.amountMinor),
      createdBy: actorId,
      finalizationOperation: {
        state: 'NONE',
      },
      issuance: {
        isIssued: false,
        isReported: false,
      },
      document: {
        snapshot: { status: 'NOT_GENERATED', provider: 'CLOUDINARY' },
        pdf: { status: 'NOT_GENERATED', provider: 'CLOUDINARY' },
      },
      revisionNumber: 1,
    });

    await AuditLog.create({
      businessId,
      actorId,
      action: 'GST_INVOICE_DRAFT_CREATED',
      entity: 'INVOICE',
      entityId: invoice._id,
      previousState: null,
      newState: {
        invoiceType: 'GST',
        status: 'DRAFT',
        supplyType,
        financialYear,
        grandTotalMinor: calcResult.totals.grandTotalMinor,
      },
      timestamp: new Date(),
    });

    return invoice;
  }

  public static async listGstInvoices(
    businessId: string,
    query: {
      search?: string;
      status?: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
      paymentStatus?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
      supplyType?: 'INTRA_STATE' | 'INTER_STATE';
      financialYear?: string;
      customerId?: string;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
    }
  ) {
    const filter: Record<string, any> = {
      businessId,
      invoiceType: 'GST',
    };

    if (query.status) filter.status = query.status;
    if (query.paymentStatus) filter['paymentSummary.status'] = query.paymentStatus;
    if (query.supplyType) filter.supplyType = query.supplyType;
    if (query.financialYear) filter.financialYear = query.financialYear;
    if (query.customerId) filter.customerId = query.customerId;

    if (query.from || query.to) {
      filter.invoiceDate = {};
      if (query.from) {
        const trimmedFrom = query.from.trim();
        const normalizedFrom = /^\d{4}-\d{2}-\d{2}$/.test(trimmedFrom)
          ? `${trimmedFrom}T00:00:00.000+05:30`
          : trimmedFrom;
        filter.invoiceDate.$gte = new Date(normalizedFrom);
      }
      if (query.to) {
        const trimmedTo = query.to.trim();
        const normalizedTo = /^\d{4}-\d{2}-\d{2}$/.test(trimmedTo)
          ? `${trimmedTo}T23:59:59.999+05:30`
          : trimmedTo;
        filter.invoiceDate.$lte = new Date(normalizedTo);
      }
    }

    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { invoiceNumber: regex },
        { 'customerSnapshot.name': regex },
        { 'customerSnapshot.contact.phone': regex },
        { 'customerSnapshot.taxProfile.gstin': regex },
        { 'items.hsnSac': regex },
      ];
    }

    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const sortFieldMap: Record<string, string> = {
      createdAt: 'createdAt',
      invoiceDate: 'invoiceDate',
      invoiceNumber: 'invoiceNumber',
      grandTotalMinor: 'totals.grandTotalMinor',
    };
    const sortField = (query.sortBy && sortFieldMap[query.sortBy]) || 'createdAt';
    const sortDir = query.sortOrder === 'asc' ? 1 : -1;

    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .sort({ [sortField]: sortDir, _id: -1 })
        .skip(skip)
        .limit(limit),
      Invoice.countDocuments(filter),
    ]);

    return {
      invoices,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  public static async getGstInvoiceById(businessId: string, invoiceId: string): Promise<IInvoice> {
    const invoice = await Invoice.findOne({ _id: invoiceId, businessId });
    if (!invoice) {
      throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
    }
    if (invoice.invoiceType !== 'GST') {
      throw new AppError('Requested invoice is not a GST invoice', 400, 'INVALID_INVOICE_TYPE');
    }
    return invoice;
  }

  public static async getGstInvoicePreview(businessId: string, invoiceId: string): Promise<GstPreviewDto> {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    return this.buildGstPreviewDto(invoice);
  }

  public static buildGstPreviewDto(invoice: IInvoice): GstPreviewDto {
    const taxes = invoice.totals?.taxes || [];
    const cgstTotalMinor = taxes.filter((t) => t.type === 'CGST').reduce((s, t) => s + (t.amountMinor || 0), 0);
    const sgstTotalMinor = taxes.filter((t) => t.type === 'SGST').reduce((s, t) => s + (t.amountMinor || 0), 0);
    const igstTotalMinor = taxes.filter((t) => t.type === 'IGST').reduce((s, t) => s + (t.amountMinor || 0), 0);

    return {
      invoice: {
        id: invoice._id.toString(),
        invoiceType: 'GST',
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate ?? null,
        financialYear: invoice.financialYear ?? null,
        status: invoice.status,
        supplyType: (invoice.supplyType || 'INTRA_STATE') as SupplyType,
        placeOfSupply: {
          state: invoice.placeOfSupply?.state ?? null,
          stateCode: invoice.placeOfSupply?.stateCode ?? null,
        },
        revisionNumber: invoice.revisionNumber || 1,
        amountInWords: invoice.amountInWords || '',
        totalTaxInWords: invoice.gstMetadata?.totalTaxInWords ?? null,
        paymentTerms: invoice.paymentTerms ?? null,
        termsAndConditions: invoice.termsAndConditions || [],
        notes: invoice.notes ?? null,
        finalizedAt: invoice.finalizedAt ?? null,
        cancelledAt: invoice.cancelledAt ?? null,
        cancellationReason: invoice.cancellationReason ?? null,
      },
      business: invoice.businessSnapshot || {},
      customer: invoice.customerSnapshot || {},
      bankDetails: invoice.bankAccountSnapshot
        ? {
            paymentAccountId: invoice.bankAccountSnapshot.paymentAccountId
              ? invoice.bankAccountSnapshot.paymentAccountId.toString()
              : null,
            bankName: invoice.bankAccountSnapshot.bankName ?? null,
            accountHolderName: invoice.bankAccountSnapshot.accountHolderName ?? null,
            accountNumber: invoice.bankAccountSnapshot.accountNumber ?? null,
            ifsc: invoice.bankAccountSnapshot.ifsc ?? null,
            branch: invoice.bankAccountSnapshot.branch ?? null,
          }
        : null,
      assets: {
        logo: invoice.assetSnapshot?.logo ?? null,
        stamp: invoice.assetSnapshot?.stamp ?? null,
        signature: invoice.assetSnapshot?.signature ?? null,
      },
      items: (invoice.items || []).map((item, idx) => {
        const itemTaxes = item.taxes || [];
        const cgstTax = itemTaxes.find((t) => t.type === 'CGST');
        const sgstTax = itemTaxes.find((t) => t.type === 'SGST');
        const igstTax = itemTaxes.find((t) => t.type === 'IGST');

        return {
          serialNumber: idx + 1,
          description: item.description,
          hsnSac: item.hsnSac ?? null,
          uom: item.uom,
          quantity: item.quantity,
          enteredUnitPriceMinor: item.enteredUnitPriceMinor ?? item.unitPriceMinor,
          unitPriceMinor: item.unitPriceMinor,
          gstRateBps: item.gstRateBps ?? 1800,
          priceIncludesGst: Boolean(item.priceIncludesGst),
          taxableAmountMinor: item.taxableAmountMinor,
          cgstRateBps: cgstTax?.rateBps ?? 0,
          cgstAmountMinor: cgstTax?.amountMinor ?? 0,
          sgstRateBps: sgstTax?.rateBps ?? 0,
          sgstAmountMinor: sgstTax?.amountMinor ?? 0,
          igstRateBps: igstTax?.rateBps ?? 0,
          igstAmountMinor: igstTax?.amountMinor ?? 0,
          taxAmountMinor: item.taxAmountMinor || 0,
          lineTotalMinor: item.lineTotalMinor,
        };
      }),
      gstSummary: invoice.totals?.gstSummary || [],
      totals: {
        subtotalMinor: invoice.totals?.subtotalMinor || 0,
        discountMinor: invoice.totals?.discountMinor || 0,
        taxableAmountMinor: invoice.totals?.taxableAmountMinor || 0,
        cgstTotalMinor,
        sgstTotalMinor,
        igstTotalMinor,
        taxTotalMinor: invoice.totals?.taxTotalMinor || 0,
        roundingMinor: invoice.totals?.roundingMinor || 0,
        grandTotalMinor: invoice.totals?.grandTotalMinor || 0,
        currency: 'INR',
        taxes: (invoice.totals?.taxes || []).map((t) => ({
          type: t.type as 'CGST' | 'SGST' | 'IGST',
          rateBps: t.rateBps,
          amountMinor: t.amountMinor,
        })),
      },
      paymentSummary: {
        paidAmountMinor: invoice.paymentSummary?.paidAmountMinor || 0,
        dueAmountMinor: invoice.paymentSummary?.dueAmountMinor || 0,
        status: invoice.paymentSummary?.status || 'UNPAID',
      },
      renderContract: {
        pdfAvailable: false,
        message: 'GST invoice PDF generation is scheduled for Phase 6',
      },
    };
  }

  public static async updateGstInvoice(
    businessId: string,
    actorId: Types.ObjectId | string,
    actorName: string,
    invoiceId: string,
    updates: UpdateGstInvoiceInput
  ) {
    assertNoProtectedOrUnsupportedFields(updates);

    const invoice = await this.getGstInvoiceById(businessId, invoiceId);

    if (invoice.status === 'CANCELLED') {
      throw new AppError('Cancelled GST invoices cannot be edited', 400, 'GST_INVOICE_CANCELLED');
    }

    if (invoice.status === 'DRAFT' && invoice.finalizationOperation?.state === 'IN_PROGRESS') {
      const lockExp = invoice.finalizationOperation.lockExpiresAt
        ? new Date(invoice.finalizationOperation.lockExpiresAt).getTime()
        : 0;
      if (lockExp > Date.now()) {
        throw new AppError(
          'Cannot edit GST draft while finalization is in progress',
          409,
          'GST_FINALIZATION_IN_PROGRESS'
        );
      }
    }

    const isFinalized = invoice.status === 'FINALIZED';
    const currentRevisionNumber = invoice.revisionNumber || 1;

    if (isFinalized && updates.expectedRevisionNumber !== undefined && updates.expectedRevisionNumber !== currentRevisionNumber) {
      throw new AppError(
        `Revision conflict: expected revision ${updates.expectedRevisionNumber}, current revision is ${currentRevisionNumber}`,
        409,
        'REVISION_CONFLICT',
        { expectedRevisionNumber: updates.expectedRevisionNumber, currentRevisionNumber }
      );
    }

    if (isFinalized && (invoice.issuance?.isIssued || invoice.issuance?.isReported)) {
      const hasRestrictedChanges =
        updates.items !== undefined ||
        updates.customerId !== undefined ||
        updates.customerSnapshot !== undefined ||
        updates.placeOfSupply !== undefined ||
        updates.invoiceDate !== undefined ||
        updates.selectedBankAccountId !== undefined;
      if (hasRestrictedChanges) {
        throw new AppError(
          'This finalized GST invoice has already been issued or reported and financial/tax fields are locked. Only notes, dueDate, or paymentTerms can be amended.',
          409,
          'GST_INVOICE_ISSUED_OR_REPORTED'
        );
      }
    }

    const oldSnapshotObj = invoice.toObject ? invoice.toObject() : { ...invoice };
    const oldGrandTotalMinor = invoice.totals?.grandTotalMinor || 0;

    const targetInvoiceDateInput = updates.invoiceDate !== undefined ? updates.invoiceDate : invoice.invoiceDate;
    const rawInvoiceDate =
      targetInvoiceDateInput instanceof Date ? targetInvoiceDateInput : new Date(targetInvoiceDateInput);
    if (isNaN(rawInvoiceDate.getTime())) {
      throw new AppError('Invalid invoiceDate', 400, 'VALIDATION_ERROR');
    }
    const derivedFy = deriveIndianFinancialYear(rawInvoiceDate);

    if (isFinalized && invoice.financialYear && derivedFy !== invoice.financialYear) {
      throw new AppError(
        `Cannot change invoiceDate across financial years on a finalized GST invoice (${invoice.financialYear} -> ${derivedFy})`,
        400,
        'GST_FINANCIAL_YEAR_LOCKED'
      );
    }

    const targetDueDateInput = updates.dueDate !== undefined ? updates.dueDate : invoice.dueDate;
    const { invoiceDate, dueDate } = validateDates(rawInvoiceDate, targetDueDateInput);

    const { supplierStateCode } = await resolveSupplierContext(businessId, isFinalized);

    const customerChanged =
      updates.customerId !== undefined &&
      (updates.customerId || null) !== (invoice.customerId ? invoice.customerId.toString() : null);

    let nextCustomerId: Types.ObjectId | null = invoice.customerId ?? null;
    let nextCustomerSnapshot = invoice.customerSnapshot;
    let nextPlaceOfSupply = {
      state: invoice.placeOfSupply?.state || INDIAN_STATE_CODE_MAP[supplierStateCode],
      stateCode: invoice.placeOfSupply?.stateCode || supplierStateCode,
    };
    let nextSupplyType: SupplyType = (invoice.supplyType || 'INTRA_STATE') as SupplyType;

    if (updates.customerId !== undefined || updates.placeOfSupply !== undefined) {
      const targetCustomerId =
        updates.customerId !== undefined ? updates.customerId : invoice.customerId ? invoice.customerId.toString() : null;
      const targetExplicitPos =
        updates.placeOfSupply !== undefined
          ? updates.placeOfSupply
          : updates.customerId !== undefined
          ? null
          : invoice.placeOfSupply;

      const resolvedSupply = await resolveCustomerAndSupplyContext({
        businessId,
        supplierStateCode,
        customerId: targetCustomerId,
        explicitPlaceOfSupply: targetExplicitPos,
        requireCustomer: isFinalized,
      });

      nextCustomerId = resolvedSupply.customer ? resolvedSupply.customer._id : null;
      nextCustomerSnapshot = resolvedSupply.customerSnapshot;
      nextPlaceOfSupply = resolvedSupply.placeOfSupply;
      nextSupplyType = resolvedSupply.supplyType;
    }

    if (updates.customerSnapshot) {
      nextCustomerSnapshot = mergeCustomerSnapshotOverride(nextCustomerSnapshot || {}, updates.customerSnapshot);
    }

    const posChanged =
      nextPlaceOfSupply.stateCode !== invoice.placeOfSupply?.stateCode ||
      nextSupplyType !== invoice.supplyType;

    let nextSelectedBankAccountId = invoice.selectedBankAccountId ?? null;
    let nextBankSnapshot = invoice.bankAccountSnapshot || null;
    let bankChanged = false;

    if (updates.selectedBankAccountId !== undefined) {
      const bankResolved = await resolveBankSnapshot(
        businessId,
        updates.selectedBankAccountId,
        isFinalized
      );
      nextSelectedBankAccountId = bankResolved.selectedBankAccountId;
      nextBankSnapshot = bankResolved.bankAccountSnapshot as any;
      bankChanged =
        (updates.selectedBankAccountId || null) !==
        (invoice.selectedBankAccountId ? invoice.selectedBankAccountId.toString() : null);
    }

    const rawItemsToCalculate: GstInvoiceItemInput[] = updates.items
      ? updates.items
      : (invoice.items || []).map((item) => ({
          productId: item.productId ? item.productId.toString() : null,
          type: item.type,
          description: item.description,
          hsnSac: item.hsnSac ?? null,
          uom: item.uom,
          quantity: item.quantity,
          enteredUnitPriceMinor: item.enteredUnitPriceMinor ?? item.unitPriceMinor,
          gstRateBps: item.gstRateBps ?? 1800,
          priceIncludesGst: Boolean(item.priceIncludesGst),
          section: item.section,
        }));

    const preparedItems = await prepareItemsForCalculation(businessId, rawItemsToCalculate);
    const calcResult = GstInvoiceCalculationService.calculate({
      supplyType: nextSupplyType,
      items: preparedItems,
    });

    const confirmedPayments = await Payment.find({
      businessId,
      invoiceId: invoice._id,
      status: 'CONFIRMED',
    });
    const confirmedPaidMinor = confirmedPayments.reduce((sum, p) => sum + p.amountMinor, 0);

    let nextPaymentSummary = invoice.paymentSummary;
    let nextDraftPaymentDetails = invoice.draftPaymentDetails;
    let warning: string | undefined;

    if (isFinalized || confirmedPayments.length > 0) {
      nextPaymentSummary = buildPaymentSummary(calcResult.totals.grandTotalMinor, confirmedPaidMinor);
      if (confirmedPaidMinor > calcResult.totals.grandTotalMinor) {
        warning = `Updated invoice total (₹${(calcResult.totals.grandTotalMinor / 100).toFixed(2)}) is less than already confirmed payments (₹${(confirmedPaidMinor / 100).toFixed(2)}). Excess paid: ₹${((confirmedPaidMinor - calcResult.totals.grandTotalMinor) / 100).toFixed(2)}.`;
      }
    } else {
      const paymentStatus =
        updates.paymentStatus ?? (invoice.draftPaymentDetails?.paymentStatus as any) ?? 'UNPAID';
      const paymentInput = updates.payment !== undefined ? updates.payment : invoice.draftPaymentDetails;
      const plan = await resolveInitialPaymentPlan({
        businessId,
        paymentStatus,
        paymentInput,
        grandTotalMinor: calcResult.totals.grandTotalMinor,
        validateAccount: false,
      });
      nextPaymentSummary = buildPaymentSummary(calcResult.totals.grandTotalMinor, plan.amountMinor);
      if (updates.payment !== undefined || updates.paymentStatus !== undefined) {
        nextDraftPaymentDetails = {
          ...(paymentInput || {}),
          paymentStatus,
        };
      }
    }

    const nextPaymentTerms = updates.paymentTerms !== undefined ? updates.paymentTerms : invoice.paymentTerms;
    const nextTermsAndConditions =
      updates.termsAndConditions !== undefined ? updates.termsAndConditions : invoice.termsAndConditions;
    const nextNotes = updates.notes !== undefined ? updates.notes : invoice.notes;

    const dbItems = toDbCalculatedItems(calcResult.items);

    if (!isFinalized) {
      // Refresh draft business/asset snapshots dynamically
      const { business, supplierGstin } = await resolveSupplierContext(businessId, false);
      const draftBusinessSnapshot = buildBusinessSnapshot(business, supplierStateCode, supplierGstin, nextPaymentTerms ?? null);
      const draftAssetSnapshot = await resolveAssetsSnapshot(businessId, false);

      const updatedDraft = await Invoice.findOneAndUpdate(
        {
          _id: invoice._id,
          businessId,
          invoiceType: 'GST',
          status: 'DRAFT',
        },
        {
          $set: {
            invoiceDate,
            dueDate,
            financialYear: derivedFy,
            customerId: nextCustomerId,
            customerSnapshot: nextCustomerSnapshot,
            businessSnapshot: draftBusinessSnapshot,
            assetSnapshot: draftAssetSnapshot,
            placeOfSupply: nextPlaceOfSupply,
            supplyType: nextSupplyType,
            selectedBankAccountId: nextSelectedBankAccountId,
            bankAccountSnapshot: nextBankSnapshot || undefined,
            items: dbItems,
            totals: calcResult.totals,
            gstMetadata: calcResult.gstMetadata,
            amountInWords: calcResult.amountInWords,
            paymentTerms: nextPaymentTerms,
            termsAndConditions: nextTermsAndConditions,
            notes: nextNotes,
            draftPaymentDetails: nextDraftPaymentDetails,
            paymentSummary: nextPaymentSummary,
          },
        },
        { new: true, runValidators: true }
      );

      if (!updatedDraft) {
        throw new AppError('GST draft could not be updated because its state changed concurrently', 409, 'CONFLICT');
      }

      return {
        invoice: updatedDraft,
        revisionNumber: updatedDraft.revisionNumber || 1,
        warning,
      };
    }

    // Finalized edit: preserve historical businessSnapshot, assetSnapshot, and invoiceNumber; optimistic concurrency guard on revisionNumber
    const nextRevisionNumber = currentRevisionNumber + 1;
    const updatedFinalized = await Invoice.findOneAndUpdate(
      {
        _id: invoice._id,
        businessId,
        invoiceType: 'GST',
        status: 'FINALIZED',
        revisionNumber: currentRevisionNumber,
      },
      {
        $set: {
          invoiceDate,
          dueDate,
          customerId: nextCustomerId,
          customerSnapshot: nextCustomerSnapshot,
          placeOfSupply: nextPlaceOfSupply,
          supplyType: nextSupplyType,
          selectedBankAccountId: nextSelectedBankAccountId,
          bankAccountSnapshot: nextBankSnapshot || undefined,
          items: dbItems,
          totals: calcResult.totals,
          gstMetadata: calcResult.gstMetadata,
          amountInWords: calcResult.amountInWords,
          paymentTerms: nextPaymentTerms,
          termsAndConditions: nextTermsAndConditions,
          notes: nextNotes,
          paymentSummary: nextPaymentSummary,
          revisionNumber: nextRevisionNumber,
          'document.snapshot.status': 'NOT_GENERATED',
          'document.pdf.status': 'NOT_GENERATED',
        },
      },
      { new: true, runValidators: true }
    );

    if (!updatedFinalized) {
      throw new AppError(
        'Concurrent modification detected on GST invoice. Refresh and retry with the latest revisionNumber.',
        409,
        'REVISION_CONFLICT'
      );
    }

    // Reconcile payment summary cleanly against concurrent payments
    const reconciled = await reconcileInvoicePaymentSummary(businessId, updatedFinalized._id);
    updatedFinalized.paymentSummary = reconciled.paymentSummary;
    if (reconciled.paymentSummary.paidAmountMinor > reconciled.grandTotalMinor) {
      warning = `Updated invoice total (₹${(reconciled.grandTotalMinor / 100).toFixed(2)}) is less than already confirmed payments (₹${(reconciled.paymentSummary.paidAmountMinor / 100).toFixed(2)}). Excess paid: ₹${((reconciled.paymentSummary.paidAmountMinor - reconciled.grandTotalMinor) / 100).toFixed(2)}.`;
    }

    const diff = summarizeChanges({
      oldSnapshot: oldSnapshotObj,
      newInvoiceDate: invoiceDate,
      oldGrandTotalMinor,
      newGrandTotalMinor: calcResult.totals.grandTotalMinor,
      customerChanged:
        customerChanged ||
        JSON.stringify(oldSnapshotObj.customerSnapshot) !== JSON.stringify(nextCustomerSnapshot),
      posChanged,
      itemsUpdated: Boolean(updates.items),
      bankChanged,
      notesChanged:
        (updates.notes !== undefined && updates.notes !== oldSnapshotObj.notes) ||
        updates.termsAndConditions !== undefined,
      paymentTermsChanged: updates.paymentTerms !== undefined && updates.paymentTerms !== oldSnapshotObj.paymentTerms,
    });

    await createRevisionIdempotently({
      businessId,
      invoiceId: updatedFinalized._id,
      revisionNumber: nextRevisionNumber,
      action: 'EDITED',
      summary: updates.revisionReason || diff.summary,
      changes: diff.changes,
      snapshot: updatedFinalized.toObject(),
      totals: updatedFinalized.totals,
      actorId,
      actorName,
    });

    await AuditLog.create({
      businessId,
      actorId,
      action: 'GST_INVOICE_UPDATED',
      entity: 'INVOICE',
      entityId: updatedFinalized._id,
      previousState: {
        revisionNumber: currentRevisionNumber,
        grandTotalMinor: oldGrandTotalMinor,
      },
      newState: {
        revisionNumber: nextRevisionNumber,
        grandTotalMinor: updatedFinalized.totals.grandTotalMinor,
        paymentSummary: updatedFinalized.paymentSummary,
      },
      metadata: {
        invoiceNumber: updatedFinalized.invoiceNumber,
        changes: diff.changes,
        warning: warning || null,
      },
      timestamp: new Date(),
    });

    return {
      invoice: updatedFinalized,
      revisionNumber: nextRevisionNumber,
      warning,
    };
  }

  public static async deleteGstDraft(businessId: string, actorId: Types.ObjectId | string, invoiceId: string) {
    const now = new Date();
    const deleted = await Invoice.findOneAndDelete({
      _id: invoiceId,
      businessId,
      invoiceType: 'GST',
      status: 'DRAFT',
      $or: [
        { finalizationOperation: { $exists: false } },
        { finalizationOperation: null },
        { 'finalizationOperation.state': { $in: ['NONE', 'FAILED'] } },
        { 'finalizationOperation.state': 'IN_PROGRESS', 'finalizationOperation.lockExpiresAt': { $lt: now } },
      ],
    });

    if (deleted) {
      await AuditLog.create({
        businessId,
        actorId,
        action: 'GST_INVOICE_DRAFT_DELETED',
        entity: 'INVOICE',
        entityId: deleted._id,
        previousState: { status: 'DRAFT' },
        newState: null,
        timestamp: new Date(),
      });
      return { deletedId: deleted._id.toString() };
    }

    const existing = await Invoice.findOne({ _id: invoiceId, businessId });
    if (!existing) {
      throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
    }
    if (existing.invoiceType !== 'GST') {
      throw new AppError('Requested invoice is not a GST invoice', 400, 'INVALID_INVOICE_TYPE');
    }
    if (existing.status !== 'DRAFT') {
      throw new AppError('Cannot delete a finalized or cancelled GST invoice', 400, 'CANNOT_DELETE_NON_DRAFT');
    }
    throw new AppError('Cannot delete GST draft while finalization is in progress', 409, 'GST_FINALIZATION_IN_PROGRESS');
  }

  public static async finalizeGstInvoice(
    businessId: string,
    actorId: Types.ObjectId | string,
    actorName: string,
    invoiceId: string,
    input: FinalizeGstInvoiceInput = {}
  ) {
    const operationId = crypto.randomUUID();
    const now = new Date();
    const lockExpiresAt = new Date(now.getTime() + LOCK_TTL_MS);

    // 1. Atomically acquire finalization lock on DRAFT invoice
    const lockedDraft = await Invoice.findOneAndUpdate(
      {
        _id: invoiceId,
        businessId,
        invoiceType: 'GST',
        status: 'DRAFT',
        $or: [
          { finalizationOperation: { $exists: false } },
          { finalizationOperation: null },
          { 'finalizationOperation.state': { $in: ['NONE', 'FAILED'] } },
          { 'finalizationOperation.state': 'IN_PROGRESS', 'finalizationOperation.lockExpiresAt': { $lt: now } },
        ],
      },
      {
        $set: {
          'finalizationOperation.operationId': operationId,
          'finalizationOperation.state': 'IN_PROGRESS',
          'finalizationOperation.startedAt': now,
          'finalizationOperation.lockExpiresAt': lockExpiresAt,
          'finalizationOperation.errorMessage': null,
        },
      },
      { new: true }
    );

    if (!lockedDraft) {
      const existing = await Invoice.findOne({ _id: invoiceId, businessId });
      if (!existing) {
        throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
      }
      if (existing.invoiceType !== 'GST') {
        throw new AppError('Requested invoice is not a GST invoice', 400, 'INVALID_INVOICE_TYPE');
      }
      if (existing.status === 'FINALIZED') {
        throw new AppError('GST invoice is already finalized', 409, 'GST_INVOICE_ALREADY_FINALIZED');
      }
      if (existing.status === 'CANCELLED') {
        throw new AppError('Cancelled GST invoices cannot be finalized', 400, 'GST_INVOICE_CANCELLED');
      }
      throw new AppError('Finalization is already in progress for this GST invoice', 409, 'GST_FINALIZATION_IN_PROGRESS');
    }

    try {
      // 2. Validate ALL preconditions BEFORE allocating GST sequence number
      const { business, supplierStateCode, supplierGstin } = await resolveSupplierContext(businessId, true);

      const { customer, placeOfSupply, supplyType, customerSnapshot: resolvedCustomerSnapshot } = await resolveCustomerAndSupplyContext({
        businessId,
        supplierStateCode,
        customerId: lockedDraft.customerId ? lockedDraft.customerId.toString() : null,
        explicitPlaceOfSupply: lockedDraft.placeOfSupply || null,
        requireCustomer: true,
      });

      const customerSnapshot =
        lockedDraft.customerSnapshot && lockedDraft.customerSnapshot.name
          ? mergeCustomerSnapshotOverride(resolvedCustomerSnapshot, lockedDraft.customerSnapshot as GstCustomerSnapshotInput)
          : resolvedCustomerSnapshot;

      const effectiveBankAccountId =
        input.selectedBankAccountId !== undefined
          ? input.selectedBankAccountId
          : lockedDraft.selectedBankAccountId
          ? lockedDraft.selectedBankAccountId.toString()
          : null;

      const { selectedBankAccountId, bankAccountSnapshot } = await resolveBankSnapshot(
        businessId,
        effectiveBankAccountId,
        true
      );

      const assetSnapshot = await resolveAssetsSnapshot(businessId, true);

      if (!lockedDraft.items || lockedDraft.items.length === 0) {
        throw new AppError('Cannot finalize a GST invoice without line items', 400, 'EMPTY_ITEMS');
      }

      const rawItems: GstInvoiceItemInput[] = (lockedDraft.items as IInvoice['items']).map((item) => ({
        productId: item.productId ? item.productId.toString() : null,
        type: item.type,
        description: item.description,
        hsnSac: item.hsnSac ?? null,
        uom: item.uom,
        quantity: item.quantity,
        enteredUnitPriceMinor: item.enteredUnitPriceMinor ?? item.unitPriceMinor,
        gstRateBps: item.gstRateBps ?? 1800,
        priceIncludesGst: Boolean(item.priceIncludesGst),
        section: item.section,
      }));

      const preparedItems = await prepareItemsForCalculation(businessId, rawItems);
      const calcResult = GstInvoiceCalculationService.calculate({
        supplyType,
        items: preparedItems,
      });

      const requestedPaymentStatus =
        input.paymentStatus ?? (lockedDraft.draftPaymentDetails?.paymentStatus as any) ?? 'UNPAID';
      const requestedPaymentInput =
        input.payment !== undefined ? input.payment : lockedDraft.draftPaymentDetails;

      const paymentPlan = await resolveInitialPaymentPlan({
        businessId,
        paymentStatus: requestedPaymentStatus,
        paymentInput: requestedPaymentInput,
        grandTotalMinor: calcResult.totals.grandTotalMinor,
        validateAccount: true,
      });

      // 3. Allocate or recover pre-allocated GST number atomically
      let finalInvoiceNumber = lockedDraft.finalizationOperation?.allocatedInvoiceNumber || null;
      if (!finalInvoiceNumber) {
        const allocated = await GstNumberingService.allocateNextNumber({ businessId });
        finalInvoiceNumber = allocated.invoiceNumber;

        // Immediately checkpoint allocated number so retry after crash never skips/doubles numbers
        await Invoice.updateOne(
          { _id: lockedDraft._id, businessId, 'finalizationOperation.operationId': operationId },
          { $set: { 'finalizationOperation.allocatedInvoiceNumber': finalInvoiceNumber } }
        );
      }

      const financialYear = deriveIndianFinancialYear(lockedDraft.invoiceDate);
      const businessSnapshot = buildBusinessSnapshot(
        business,
        supplierStateCode,
        supplierGstin,
        lockedDraft.paymentTerms ?? null
      );
      const dbItems = toDbCalculatedItems(calcResult.items);

      // 4. Create initial payment idempotently if paid/partial
      let createdOrRecoveredPayment: any = null;
      if (paymentPlan.hasInitialPayment) {
        const paymentIdemKey = `FINALIZE_INITIAL_${lockedDraft._id.toString()}`;
        const existingInitialPayment = await Payment.findOne({
          businessId,
          invoiceId: lockedDraft._id,
          idempotencyKey: paymentIdemKey,
        });

        if (existingInitialPayment) {
          createdOrRecoveredPayment = existingInitialPayment;
        } else {
          try {
            createdOrRecoveredPayment = await Payment.create({
              businessId,
              invoiceId: lockedDraft._id,
              amountMinor: paymentPlan.amountMinor,
              currency: 'INR',
              method: paymentPlan.method,
              paymentAccountId: paymentPlan.resolvedPaymentAccountId,
              paymentAccountSnapshot: paymentPlan.paymentAccountSnapshot,
              referenceNumber: paymentPlan.referenceNumber,
              chequeDetails:
                paymentPlan.method === 'CHEQUE'
                  ? {
                      chequeNumber: paymentPlan.referenceNumber,
                      chequeDate: paymentPlan.paidAt,
                      bankName: null,
                      status: 'RECEIVED',
                    }
                  : null,
              proof: paymentPlan.proof,
              paidAt: paymentPlan.paidAt,
              notes: paymentPlan.notes,
              idempotencyKey: paymentIdemKey,
              recordedBy: actorId,
              status: 'CONFIRMED',
            });
          } catch (payErr: any) {
            if (payErr.code === 11000) {
              createdOrRecoveredPayment = await Payment.findOne({
                businessId,
                invoiceId: lockedDraft._id,
                idempotencyKey: paymentIdemKey,
              });
            } else {
              throw payErr;
            }
          }
        }
      }

      const finalizedPayments = await Payment.find({
        businessId,
        invoiceId: lockedDraft._id,
        status: 'CONFIRMED',
      });
      const totalPaidMinor = finalizedPayments.reduce((s, p) => s + p.amountMinor, 0);
      const paymentSummary = buildPaymentSummary(calcResult.totals.grandTotalMinor, totalPaidMinor);
      const finalizedAt = new Date();

      const snapshotForRevision = {
        ...(lockedDraft.toObject ? lockedDraft.toObject() : lockedDraft),
        invoiceNumber: finalInvoiceNumber,
        financialYear,
        status: 'FINALIZED',
        customerId: customer ? customer._id : lockedDraft.customerId,
        customerSnapshot,
        businessSnapshot,
        assetSnapshot,
        placeOfSupply,
        supplyType,
        selectedBankAccountId,
        bankAccountSnapshot,
        items: dbItems,
        totals: calcResult.totals,
        gstMetadata: calcResult.gstMetadata,
        amountInWords: calcResult.amountInWords,
        paymentSummary,
        finalizedBy: actorId,
        finalizedAt,
        revisionNumber: 1,
      };

      // 5. Create Revision 1 idempotently BEFORE or alongside flipping invoice status
      await createRevisionIdempotently({
        businessId,
        invoiceId: lockedDraft._id,
        revisionNumber: 1,
        action: 'FINALIZED',
        summary: `GST Invoice finalized as ${finalInvoiceNumber}`,
        changes: ['GST invoice finalized'],
        snapshot: snapshotForRevision,
        totals: calcResult.totals,
        actorId,
        actorName,
      });

      // 6. Atomically transition invoice to FINALIZED
      const finalizedInvoice = await Invoice.findOneAndUpdate(
        {
          _id: lockedDraft._id,
          businessId,
          invoiceType: 'GST',
          status: 'DRAFT',
          'finalizationOperation.operationId': operationId,
        },
        {
          $set: {
            invoiceNumber: finalInvoiceNumber,
            financialYear,
            status: 'FINALIZED',
            customerId: customer ? customer._id : lockedDraft.customerId,
            customerSnapshot,
            businessSnapshot,
            assetSnapshot,
            placeOfSupply,
            supplyType,
            selectedBankAccountId,
            bankAccountSnapshot: bankAccountSnapshot || undefined,
            items: dbItems,
            totals: calcResult.totals,
            gstMetadata: calcResult.gstMetadata,
            amountInWords: calcResult.amountInWords,
            draftPaymentDetails: null,
            paymentSummary,
            finalizedBy: actorId,
            finalizedAt,
            revisionNumber: 1,
            'document.snapshot.status': 'NOT_GENERATED',
            'document.pdf.status': 'NOT_GENERATED',
            'finalizationOperation.state': 'COMPLETED',
            'finalizationOperation.allocatedInvoiceNumber': finalInvoiceNumber,
            'finalizationOperation.completedAt': finalizedAt,
            'finalizationOperation.lockExpiresAt': null,
            'finalizationOperation.errorMessage': null,
          },
        },
        { new: true, runValidators: true }
      );

      if (!finalizedInvoice) {
        throw new AppError('Failed to finalize GST invoice due to concurrent state change', 409, 'CONFLICT');
      }

      // 7. Write Audit Logs
      await AuditLog.create({
        businessId,
        actorId,
        action: 'GST_INVOICE_FINALIZED',
        entity: 'INVOICE',
        entityId: finalizedInvoice._id,
        previousState: { status: 'DRAFT' },
        newState: {
          status: 'FINALIZED',
          invoiceNumber: finalInvoiceNumber,
          financialYear,
          supplyType,
          paymentSummary: finalizedInvoice.paymentSummary,
        },
        metadata: { invoiceNumber: finalInvoiceNumber, operationId },
        timestamp: new Date(),
      });

      if (createdOrRecoveredPayment) {
        await AuditLog.create({
          businessId,
          actorId,
          action: 'PAYMENT_CREATED',
          entity: 'PAYMENT',
          entityId: createdOrRecoveredPayment._id,
          previousState: null,
          newState: {
            status: 'CONFIRMED',
            amountMinor: createdOrRecoveredPayment.amountMinor,
            method: createdOrRecoveredPayment.method,
            accountSnapshot: createdOrRecoveredPayment.paymentAccountSnapshot,
          },
          metadata: {
            invoiceId: finalizedInvoice._id,
            invoiceNumber: finalInvoiceNumber,
            isInitialPayment: true,
          },
          timestamp: new Date(),
        });
      }

      return {
        invoice: finalizedInvoice,
        preview: this.buildGstPreviewDto(finalizedInvoice),
      };
    } catch (err: any) {
      // Release lock as FAILED while preserving any already-checkpointed allocatedInvoiceNumber
      await Invoice.updateOne(
        {
          _id: invoiceId,
          businessId,
          status: 'DRAFT',
          'finalizationOperation.operationId': operationId,
        },
        {
          $set: {
            'finalizationOperation.state': 'FAILED',
            'finalizationOperation.lockExpiresAt': null,
            'finalizationOperation.errorMessage': err?.message || 'Finalization failed',
          },
        }
      ).catch((releaseErr) => {
        console.error('Failed to release GST finalization lock:', releaseErr);
      });

      throw err;
    }
  }

  public static async cancelGstInvoice(
    businessId: string,
    actorId: Types.ObjectId | string,
    actorName: string,
    invoiceId: string,
    reason: string
  ) {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      throw new AppError('Cancellation reason is required', 400, 'BAD_REQUEST');
    }

    const existing = await this.getGstInvoiceById(businessId, invoiceId);
    if (existing.status === 'CANCELLED') {
      throw new AppError('GST invoice is already cancelled', 400, 'GST_INVOICE_ALREADY_CANCELLED');
    }

    if (
      existing.status === 'DRAFT' &&
      existing.finalizationOperation?.state === 'IN_PROGRESS' &&
      existing.finalizationOperation.lockExpiresAt &&
      new Date(existing.finalizationOperation.lockExpiresAt).getTime() > Date.now()
    ) {
      throw new AppError('Cannot cancel GST invoice while finalization is in progress', 409, 'GST_FINALIZATION_IN_PROGRESS');
    }

    const previousStatus = existing.status;
    const cancelledAt = new Date();
    const nextRevisionNumber = previousStatus === 'FINALIZED' ? (existing.revisionNumber || 1) + 1 : existing.revisionNumber || 1;

    const updated = await Invoice.findOneAndUpdate(
      {
        _id: invoiceId,
        businessId,
        invoiceType: 'GST',
        status: previousStatus,
      },
      {
        $set: {
          status: 'CANCELLED',
          cancelledBy: actorId,
          cancelledAt,
          cancellationReason: trimmedReason,
          revisionNumber: nextRevisionNumber,
        },
      },
      { new: true }
    );

    if (!updated) {
      throw new AppError('GST invoice state changed concurrently during cancellation', 409, 'CONFLICT');
    }

    if (previousStatus === 'FINALIZED') {
      await createRevisionIdempotently({
        businessId,
        invoiceId: updated._id,
        revisionNumber: nextRevisionNumber,
        action: 'CANCELLED',
        summary: `GST Invoice cancelled: ${trimmedReason}`,
        changes: [`Invoice cancelled (${trimmedReason})`],
        snapshot: updated.toObject(),
        totals: updated.totals,
        actorId,
        actorName,
      });
    }

    await AuditLog.create({
      businessId,
      actorId,
      action: 'GST_INVOICE_CANCELLED',
      entity: 'INVOICE',
      entityId: updated._id,
      previousState: { status: previousStatus },
      newState: { status: 'CANCELLED', cancellationReason: trimmedReason },
      metadata: {
        invoiceNumber: updated.invoiceNumber,
        reason: trimmedReason,
      },
      timestamp: new Date(),
    });

    return {
      invoice: {
        id: updated._id.toString(),
        invoiceNumber: updated.invoiceNumber,
        status: updated.status,
        cancellationReason: updated.cancellationReason,
        cancelledAt: updated.cancelledAt,
      },
    };
  }

  public static async getRevisions(businessId: string, invoiceId: string) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    const revisions = await InvoiceRevision.find({
      businessId,
      invoiceId: invoice._id,
    }).sort({ revisionNumber: -1 });
    return { revisions };
  }

  public static async listPayments(businessId: string, invoiceId: string) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    const payments = await Payment.find({
      businessId,
      invoiceId: invoice._id,
    }).sort({ createdAt: -1 });

    return {
      payments,
      paymentSummary: invoice.paymentSummary,
    };
  }

  public static async recordPayment(
    businessId: string,
    actorId: Types.ObjectId | string,
    invoiceId: string,
    body: {
      amountMinor: number;
      method?: 'CASH' | 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'CHEQUE';
      paymentAccountId?: string | null;
      referenceNumber?: string | null;
      chequeDetails?: Record<string, any> | null;
      proof?: Record<string, any> | null;
      paidAt?: string | Date | null;
      notes?: string | null;
    }
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (invoice.status !== 'FINALIZED') {
      throw new AppError('Payments can only be recorded for finalized GST invoices', 400, 'BAD_REQUEST');
    }

    const parsedAmountMinor = Math.round(Number(body.amountMinor));
    if (!Number.isSafeInteger(parsedAmountMinor) || parsedAmountMinor <= 0) {
      throw new AppError('Payment amount must be a positive integer in paise', 400, 'BAD_REQUEST');
    }

    const confirmedPayments = await Payment.find({
      businessId,
      invoiceId: invoice._id,
      status: 'CONFIRMED',
    });
    const currentPaidMinor = confirmedPayments.reduce((sum, p) => sum + p.amountMinor, 0);
    const remainingDueMinor = invoice.totals.grandTotalMinor - currentPaidMinor;

    if (parsedAmountMinor > remainingDueMinor) {
      throw new AppError(
        `Payment amount ${parsedAmountMinor} paise exceeds remaining due amount ${Math.max(0, remainingDueMinor)} paise`,
        400,
        'PAYMENT_EXCEEDS_DUE'
      );
    }

    const method = body.method || 'CASH';
    const { resolvedPaymentAccountId, paymentAccountSnapshot } = await resolvePaymentAccountForPayment({
      businessId,
      method,
      paymentAccountId: body.paymentAccountId || null,
    });

    const structuredChequeDetails =
      method === 'CHEQUE'
        ? {
            chequeNumber: body.chequeDetails?.chequeNumber
              ? String(body.chequeDetails.chequeNumber).trim()
              : body.referenceNumber
              ? String(body.referenceNumber).trim()
              : null,
            chequeDate: body.chequeDetails?.chequeDate
              ? new Date(body.chequeDetails.chequeDate)
              : body.paidAt
              ? new Date(body.paidAt)
              : new Date(),
            bankName: body.chequeDetails?.bankName ? String(body.chequeDetails.bankName).trim() : null,
            status: body.chequeDetails?.status || 'RECEIVED',
          }
        : null;

    const structuredProof =
      body.proof && body.proof.secureUrl
        ? {
            publicId: body.proof.publicId || null,
            secureUrl: body.proof.secureUrl,
            format: body.proof.format || null,
            fileType: body.proof.fileType || null,
            uploadedAt: body.proof.uploadedAt ? new Date(body.proof.uploadedAt) : new Date(),
          }
        : null;

    const payment = await Payment.create({
      businessId,
      invoiceId: invoice._id,
      amountMinor: parsedAmountMinor,
      currency: 'INR',
      method,
      paymentAccountId: resolvedPaymentAccountId,
      paymentAccountSnapshot,
      referenceNumber: body.referenceNumber ? String(body.referenceNumber).trim() : null,
      chequeDetails: structuredChequeDetails,
      proof: structuredProof,
      paidAt: body.paidAt ? new Date(body.paidAt) : new Date(),
      notes: body.notes ? String(body.notes).trim() : null,
      recordedBy: actorId,
      status: 'CONFIRMED',
    });

    const { paymentSummary } = await reconcileInvoicePaymentSummary(businessId, invoice._id);

    await AuditLog.create({
      businessId,
      actorId,
      action: 'PAYMENT_CREATED',
      entity: 'PAYMENT',
      entityId: payment._id,
      previousState: null,
      newState: {
        status: 'CONFIRMED',
        amountMinor: parsedAmountMinor,
        method,
        accountSnapshot: paymentAccountSnapshot,
      },
      metadata: { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber },
      timestamp: new Date(),
    });

    return { payment, paymentSummary };
  }

  public static async reversePayment(
    businessId: string,
    actorId: Types.ObjectId | string,
    invoiceId: string,
    paymentId: string,
    reason?: string
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);

    const payment = await Payment.findOneAndUpdate(
      { _id: paymentId, invoiceId: invoice._id, businessId, status: 'CONFIRMED' },
      { $set: { status: 'REVERSED' } },
      { new: true }
    );

    if (!payment) {
      const existing = await Payment.findOne({ _id: paymentId, invoiceId: invoice._id, businessId });
      if (!existing) {
        throw new AppError('Payment record not found', 404, 'NOT_FOUND');
      }
      throw new AppError('Payment is already reversed', 400, 'BAD_REQUEST');
    }

    const { paymentSummary } = await reconcileInvoicePaymentSummary(businessId, invoice._id);

    await AuditLog.create({
      businessId,
      actorId,
      action: 'PAYMENT_REVERSED',
      entity: 'PAYMENT',
      entityId: payment._id,
      previousState: { status: 'CONFIRMED' },
      newState: { status: 'REVERSED' },
      metadata: {
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        reason: reason?.trim() || null,
      },
      timestamp: new Date(),
    });

    return { payment, paymentSummary };
  }

  public static async uploadPaymentProof(
    businessId: string,
    invoiceId: string,
    file?: Express.Multer.File
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (!file) {
      throw new AppError('No proof file provided', 400, 'BAD_REQUEST');
    }

    const allowedMimeTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new AppError('Invalid file format. Only PNG, JPG, WEBP, and PDF files are allowed.', 400, 'BAD_REQUEST');
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new AppError('File size exceeds 5MB limit', 400, 'BAD_REQUEST');
    }

    const fileExt = file.originalname.split('.').pop()?.toLowerCase() || 'png';
    let secureUrl = '';
    let publicId = '';
    let format = fileExt;

    if (isCloudinaryConfigured) {
      try {
        const resourceType = file.mimetype === 'application/pdf' ? 'raw' : 'image';
        const folderPath = `businesses/${businessId}/invoices/${invoice._id.toString()}/payments`;
        const result = await uploadPaymentProofBuffer(file.buffer, {
          folder: folderPath,
          public_id: `proof_${Date.now()}`,
          resource_type: resourceType,
        });
        secureUrl = result.secure_url;
        publicId = result.public_id;
        format = result.format || fileExt;
      } catch (uploadErr: any) {
        if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
          publicId = `mock_proof_${businessId}_${invoice._id.toString()}_${Date.now()}`;
          secureUrl = `https://res.cloudinary.com/mock-cloud/image/upload/v1/${publicId}.${fileExt}`;
        } else {
          throw new AppError(
            `Failed to upload payment proof: ${uploadErr?.message || 'Unknown Cloudinary error'}`,
            502,
            'BAD_GATEWAY'
          );
        }
      }
    } else {
      publicId = `mock_proof_${businessId}_${invoice._id.toString()}_${Date.now()}`;
      secureUrl = `https://res.cloudinary.com/mock-cloud/image/upload/v1/${publicId}.${fileExt}`;
    }

    return {
      proof: {
        publicId,
        secureUrl,
        format,
        fileType: file.mimetype,
        uploadedAt: new Date(),
      },
    };
  }
}
