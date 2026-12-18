import crypto from 'crypto';
import fs from 'fs';
import fsPromises from 'fs/promises';
import os from 'os';
import path from 'path';
import { ClientSession, Types } from 'mongoose';
import { env } from '../../config/env';
import { Asset } from '../../database/models/Asset';
import { AuditLog } from '../../database/models/AuditLog';
import { Business, IBusiness } from '../../database/models/Business';
import { Customer, ICustomer } from '../../database/models/Customer';
import { IInvoice, Invoice, SupplyType } from '../../database/models/Invoice';
import { IUploadSession, UploadSession } from '../../database/models/UploadSession';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import {
  markUploadSessionAttached,
  validateAndProcessUpload,
  verifyAuthorizedProofAttachment,
} from '../../services/fileSecurity';
import { executeWithOptionalTransaction } from '../../utils/mongo-transaction';

type DocumentHistoryEntry = NonNullable<NonNullable<IInvoice['document']>['history']>[number];
import { InvoiceRevision } from '../../database/models/InvoiceRevision';
import { Payment } from '../../database/models/Payment';
import { PaymentAccount } from '../../database/models/PaymentAccount';
import { Product } from '../../database/models/Product';
import { AppError } from '../../middleware/errorHandler';
import {
  acquireDistributedRenderLock,
  releaseDistributedRenderLock,
  verifyDistributedRenderLockOwnership,
} from '../../services/pdfDistributedLock';

function normalizeCustomGstInvoiceNumber(raw: string): string {
  const normalized = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  if (!normalized) {
    throw new AppError('GST invoice number cannot be empty', 400, 'INVALID_GST_INVOICE_NUMBER');
  }
  if (normalized.length > 64) {
    throw new AppError(
      'GST invoice number cannot exceed 64 characters',
      400,
      'INVALID_GST_INVOICE_NUMBER'
    );
  }
  if (!/^[A-Z0-9][A-Z0-9\s\-/]*[A-Z0-9]$/.test(normalized) && !/^[A-Z0-9]+$/.test(normalized)) {
    throw new AppError(
      'GST invoice number may contain letters, numbers, hyphens, slashes, and internal spaces only',
      400,
      'INVALID_GST_INVOICE_NUMBER'
    );
  }
  return normalized;
}
import {
  fetchAuthorizedCloudinaryBuffer,
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
} from '../../services/cloudinary';
import { DocumentGenerationService } from '../../services/DocumentGenerationService';
import {
  CalculatedGstInvoiceItem,
  GstCalculationItemInput,
  GstCalculationResult,
  GstInvoiceCalculationService,
} from '../../services/GstInvoiceCalculationService';
import { GST_TEMPLATE_VERSION, GstInvoiceRenderService } from '../../services/GstInvoiceRenderService';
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
const PAYMENT_LOCK_TTL_MS = 15_000;
const GST_PDF_CACHE_ROOT = path.join(os.tmpdir(), 'jayramji_gst_pdf_cache');

export function validateProofFileMagicAndSize(file: Express.Multer.File): string {
  const allowedMimeTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
  const allowedExtensions = ['png', 'jpg', 'jpeg', 'webp', 'pdf'];
  const fileExt = file.originalname.split('.').pop()?.toLowerCase() || '';

  if (!fileExt || !allowedExtensions.includes(fileExt)) {
    throw new AppError('Only PNG, JPG, JPEG, WEBP, and PDF files are allowed', 400, 'BAD_REQUEST');
  }
  if (!allowedMimeTypes.includes(file.mimetype)) {
    throw new AppError('Invalid file format. Only PNG, JPG, WEBP, and PDF files are allowed.', 400, 'BAD_REQUEST');
  }
  if (!file.buffer || file.size === 0 || file.buffer.length === 0) {
    throw new AppError('Uploaded payment proof file is empty', 400, 'BAD_REQUEST');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new AppError('File size exceeds 10MB limit', 400, 'BAD_REQUEST');
  }

  // Always block executable/HTML/SVG payloads disguised as images or PDFs
  const headAscii = file.buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (
    (file.buffer.length >= 2 && file.buffer[0] === 0x4d && file.buffer[1] === 0x5a) ||
    headAscii.startsWith('<svg') ||
    headAscii.includes('<svg') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<script') ||
    headAscii.startsWith('<?php') ||
    headAscii.startsWith('#!')
  ) {
    throw new AppError('Executable or script payloads are not permitted as payment proof', 400, 'BAD_REQUEST');
  }

  const b = file.buffer;
  const isPng = b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const isJpg = b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const isWebp =
    b.length >= 12 &&
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP';
  const isPdf = b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-';

  const matchesMime =
    (file.mimetype === 'image/png' && isPng) ||
    ((file.mimetype === 'image/jpeg' || file.mimetype === 'image/jpg') && isJpg) ||
    (file.mimetype === 'image/webp' && isWebp) ||
    (file.mimetype === 'application/pdf' && isPdf);

  if (!matchesMime) {
    throw new AppError(
      'Uploaded file content does not match a valid PNG, JPEG, WEBP, or PDF signature',
      400,
      'INVALID_FILE_SIGNATURE'
    );
  }

  return fileExt;
}

export interface GeneratedGstDocumentArtifact {
  pdfBuffer: Buffer;
  pngBuffer?: Buffer;
  filename: string;
  revisionNumber: number;
  templateVersion: string;
  checksum: string;
  cached: boolean;
  pageCount?: number;
}

const inFlightGstDocumentJobs = new Map<string, Promise<GeneratedGstDocumentArtifact>>();

function sanitizeCacheSegment(value: string): string {
  return String(value || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function buildSanitizedGstPdfFilename(invoice: {
  invoiceNumber?: string | null;
  _id?: Types.ObjectId | string;
}): string {
  const rawBase =
    typeof invoice.invoiceNumber === 'string' && invoice.invoiceNumber.trim()
      ? invoice.invoiceNumber.trim()
      : `GST-DRAFT-${invoice._id ? invoice._id.toString().slice(-6) : 'INVOICE'}`;
  const cleaned = rawBase.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  return `${cleaned || 'GST-INVOICE'}.pdf`;
}

function getLocalGstCacheFilePath(
  businessId: string,
  invoiceId: string,
  revisionNumber: number,
  templateVersion: string,
  ext: 'pdf' | 'png'
): string {
  return path.join(
    GST_PDF_CACHE_ROOT,
    sanitizeCacheSegment(businessId),
    sanitizeCacheSegment(invoiceId),
    `rev-${revisionNumber}-${sanitizeCacheSegment(templateVersion)}.${ext}`
  );
}

async function writeLocalGstCache(
  businessId: string,
  invoiceId: string,
  revisionNumber: number,
  templateVersion: string,
  pdfBuffer: Buffer,
  pngBuffer?: Buffer
): Promise<void> {
  try {
    const pdfPath = getLocalGstCacheFilePath(businessId, invoiceId, revisionNumber, templateVersion, 'pdf');
    await fsPromises.mkdir(path.dirname(pdfPath), { recursive: true });
    await fsPromises.writeFile(pdfPath, pdfBuffer);
    if (pngBuffer && pngBuffer.length > 0) {
      const pngPath = getLocalGstCacheFilePath(businessId, invoiceId, revisionNumber, templateVersion, 'png');
      await fsPromises.writeFile(pngPath, pngBuffer);
    }
  } catch (cacheErr) {
    console.warn('Failed to write local GST PDF cache:', cacheErr);
  }
}

async function readVerifiedLocalGstCache(
  businessId: string,
  invoiceId: string,
  revisionNumber: number,
  templateVersion: string,
  expectedChecksum: string | null | undefined,
  ext: 'pdf' | 'png'
): Promise<Buffer | null> {
  try {
    const filePath = getLocalGstCacheFilePath(businessId, invoiceId, revisionNumber, templateVersion, ext);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const buf = await fsPromises.readFile(filePath);
    if (buf.length < 16) return null;
    if (ext === 'pdf') {
      if (!buf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        return null;
      }
      if (expectedChecksum) {
        const digest = crypto.createHash('sha256').update(buf).digest('hex');
        if (digest !== expectedChecksum) return null;
      }
    } else {
      if (
        buf[0] !== 0x89 ||
        buf[1] !== 0x50 ||
        buf[2] !== 0x4e ||
        buf[3] !== 0x47
      ) {
        return null;
      }
    }
    return buf;
  } catch {
    return null;
  }
}

async function fetchRealRemoteDocumentBuffer(
  secureUrl: string,
  expectedChecksum?: string | null,
  storageKey?: string | null
): Promise<Buffer | null> {
  if (!secureUrl || secureUrl.includes('/mock-cloud/')) {
    return null;
  }
  try {
    const authRes = await fetchAuthorizedCloudinaryBuffer(secureUrl, {
      publicId: storageKey || null,
      resourceType: 'raw',
      timeoutMs: 10000,
      maxBytes: 25 * 1024 * 1024,
    });
    if (!authRes) return null;
    const buf = authRes.buffer;
    if (buf.length < 16 || !buf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return null;
    }
    if (expectedChecksum) {
      const digest = crypto.createHash('sha256').update(buf).digest('hex');
      if (digest !== expectedChecksum) return null;
    }
    return buf;
  } catch {
    return null;
  }
}

function buildDocumentHistoryEntry(pdfDoc: IInvoice['document']['pdf'] | null | undefined): DocumentHistoryEntry | null {
  if (!pdfDoc || pdfDoc.status !== 'READY') {
    return null;
  }
  if (!pdfDoc.storageKey && !pdfDoc.secureUrl && !pdfDoc.checksum) {
    return null;
  }
  return {
    revisionNumber: pdfDoc.revisionNumber || 1,
    templateVersion: pdfDoc.templateVersion || GST_TEMPLATE_VERSION,
    storageKey: pdfDoc.storageKey || '',
    secureUrl: pdfDoc.secureUrl || '',
    checksum: pdfDoc.checksum || '',
    generatedAt: pdfDoc.generatedAt || new Date(),
  };
}

function mergeDocumentHistory(
  existingHistory: DocumentHistoryEntry[] | null | undefined,
  entry: DocumentHistoryEntry | null
): DocumentHistoryEntry[] {
  const list = Array.isArray(existingHistory) ? [...existingHistory] : [];
  if (!entry) return list;

  const alreadyRecorded = list.some(
    (item) =>
      item.revisionNumber === entry.revisionNumber &&
      item.templateVersion === entry.templateVersion &&
      item.checksum === entry.checksum &&
      item.storageKey === entry.storageKey
  );
  if (!alreadyRecorded) {
    list.push(entry);
  }
  return list;
}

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

function normalizeOptionalBankString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function resolveBusinessBankDetails(business: IBusiness): {
  snapshot: GstBankSnapshotDto | null;
  isComplete: boolean;
  missingFields: string[];
} {
  const bankName = normalizeOptionalBankString(business.bankDetails?.bankName);
  const accountHolderName = normalizeOptionalBankString(business.bankDetails?.accountHolderName);
  const accountNumber = normalizeOptionalBankString(business.bankDetails?.accountNumber);
  const rawIfsc = normalizeOptionalBankString(business.bankDetails?.ifsc);
  const ifsc = rawIfsc ? rawIfsc.toUpperCase() : null;
  const branch = normalizeOptionalBankString(business.bankDetails?.branch);

  const missingFields: string[] = [];
  if (!bankName) missingFields.push('Bank Name');
  if (!accountHolderName) missingFields.push('Account Holder Name');
  if (!accountNumber) missingFields.push('Account Number');
  if (!ifsc) missingFields.push('IFSC Code');

  const hasAny = Boolean(bankName || accountHolderName || accountNumber || ifsc || branch);
  return {
    snapshot: hasAny
      ? {
          paymentAccountId: null,
          bankName,
          accountHolderName,
          accountNumber,
          ifsc,
          branch,
        }
      : null,
    isComplete: missingFields.length === 0,
    missingFields,
  };
}

async function resolveBankSnapshot(
  business: IBusiness,
  selectedBankAccountId?: string | null,
  requireComplete = false
): Promise<{
  selectedBankAccountId: Types.ObjectId | null;
  bankAccountSnapshot: GstBankSnapshotDto | null;
}> {
  const businessId = business._id.toString();

  // Explicit selectedBankAccountId preserves compatibility with historical/API callers
  if (selectedBankAccountId) {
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

  // Default authoritative source: Settings -> Business Profile -> Bank Details
  const bizBank = resolveBusinessBankDetails(business);
  if (requireComplete && !bizBank.isComplete) {
    throw new AppError(
      `Business bank details (${bizBank.missingFields.join(', ')}) must be configured under Settings → Business Profile before finalizing a GST invoice`,
      400,
      'BUSINESS_BANK_DETAILS_REQUIRED',
      { missingFields: bizBank.missingFields }
    );
  }

  return {
    selectedBankAccountId: null,
    bankAccountSnapshot: bizBank.snapshot,
  };
}

async function resolveAssetsSnapshot(businessId: string, requireSignatoryAsset: boolean) {
  const activeAssets = await Asset.find({ businessId, active: true });
  const logo = activeAssets.find((a) => a.type === 'LOGO') || null;
  const activeStamp = activeAssets.find((a) => a.type === 'STAMP') || null;
  const activeSignature = activeAssets.find((a) => a.type === 'SIGNATURE') || null;

  // Either an active SIGNATURE asset or an active STAMP asset satisfies signatory availability
  const hasSignatoryAsset = Boolean(activeSignature) || Boolean(activeStamp);

  if (requireSignatoryAsset && !hasSignatoryAsset) {
    throw new AppError(
      'An active signature or stamp asset is required before finalizing a GST invoice',
      400,
      'SIGNATURE_ASSET_REQUIRED'
    );
  }

  return {
    logo: logo
      ? { assetId: logo._id, cloudinaryPublicId: logo.cloudinaryPublicId, secureUrl: logo.secureUrl }
      : null,
    stamp: activeStamp
      ? {
          assetId: activeStamp._id,
          cloudinaryPublicId: activeStamp.cloudinaryPublicId,
          secureUrl: activeStamp.secureUrl,
        }
      : null,
    signature: activeSignature
      ? {
          assetId: activeSignature._id,
          cloudinaryPublicId: activeSignature.cloudinaryPublicId,
          secureUrl: activeSignature.secureUrl,
        }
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
  uploadSession?: IUploadSession | null;
}

async function resolveInitialPaymentPlan(params: {
  businessId: string;
  invoiceId?: string | null;
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
  paymentInput?: GstDraftPaymentInput | null;
  grandTotalMinor: number;
  validateAccount: boolean;
}): Promise<ResolvedInitialPaymentPlan> {
  const { businessId, invoiceId, paymentStatus, paymentInput, grandTotalMinor, validateAccount } = params;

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

  let proof: Record<string, any> | null = null;
  let uploadSession: IUploadSession | null = null;
  if (paymentInput?.proof && paymentInput.proof.secureUrl) {
    const verifiedProof = await verifyAuthorizedProofAttachment({
      businessId,
      invoiceId: invoiceId || null,
      proof: paymentInput.proof,
    });
    uploadSession = verifiedProof.uploadSession;
    proof = {
      publicId: verifiedProof.publicId,
      secureUrl: verifiedProof.safeSecureUrl,
      format: paymentInput.proof.format || null,
      fileType: paymentInput.proof.fileType || null,
      uploadedAt: paymentInput.proof.uploadedAt ? new Date(paymentInput.proof.uploadedAt) : new Date(),
    };
  }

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
    uploadSession,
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
  invoiceId: Types.ObjectId,
  options?: { session?: ClientSession | null; paymentOperationId?: string }
): Promise<{
  paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' };
  grandTotalMinor: number;
}> {
  const session = options?.session ?? null;
  const maxAttempts = session ? 1 : 5;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const invQ = Invoice.findOne({ _id: invoiceId, businessId }).select(
      'totals.grandTotalMinor revisionNumber paymentOperation'
    );
    const payQ = Payment.find({ businessId, invoiceId, status: 'CONFIRMED' });
    if (session) {
      invQ.session(session);
      payQ.session(session);
    }

    const [latestInvoice, confirmedPayments] = await Promise.all([invQ, payQ]);

    if (!latestInvoice) {
      throw new AppError('GST invoice not found during payment reconciliation', 404, 'NOT_FOUND');
    }

    if (options?.paymentOperationId) {
      const exp = latestInvoice.paymentOperation?.lockExpiresAt
        ? new Date(latestInvoice.paymentOperation.lockExpiresAt).getTime()
        : 0;
      if (
        latestInvoice.paymentOperation?.operationId !== options.paymentOperationId ||
        exp <= Date.now()
      ) {
        throw new AppError(
          'Payment operation lock expired or was superseded by another worker.',
          409,
          'GST_PAYMENT_LOCK_LOST'
        );
      }
    }

    const grandTotalMinor = latestInvoice.totals?.grandTotalMinor ?? 0;
    const paidMinor = confirmedPayments.reduce((sum, p) => sum + p.amountMinor, 0);
    const paymentSummary = buildPaymentSummary(grandTotalMinor, paidMinor);

    const filter: Record<string, any> = {
      _id: invoiceId,
      businessId,
      'totals.grandTotalMinor': grandTotalMinor,
      revisionNumber: latestInvoice.revisionNumber || 1,
    };
    if (options?.paymentOperationId) {
      filter['paymentOperation.operationId'] = options.paymentOperationId;
      filter['paymentOperation.lockExpiresAt'] = { $gt: new Date() };
    }

    const updated = await Invoice.findOneAndUpdate(
      filter,
      { $set: { paymentSummary } },
      { new: true, session: session || undefined }
    );

    if (updated) {
      return { paymentSummary, grandTotalMinor };
    }

    if (options?.paymentOperationId) {
      throw new AppError(
        'Payment operation lock expired or was superseded before summary update.',
        409,
        'GST_PAYMENT_LOCK_LOST'
      );
    }
  }

  throw new AppError('Concurrent updates prevented payment summary reconciliation', 409, 'CONFLICT');
}

async function createRevisionIdempotently(
  params: {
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
  },
  session?: ClientSession | null
): Promise<boolean> {
  const existingQuery = InvoiceRevision.findOne({
    businessId: params.businessId,
    invoiceId: params.invoiceId,
    revisionNumber: params.revisionNumber,
  });
  if (session) existingQuery.session(session);
  const existing = await existingQuery;
  if (existing) {
    return false;
  }

  try {
    await InvoiceRevision.create(
      [
        {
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
        },
      ],
      session ? { session } : undefined
    );
    return true;
  } catch (err: any) {
    if (err.code === 11000) {
      return false;
    }
    throw err;
  }
}

// Helper wrapper removed — centralized uploadBufferToCloudinary handles authenticated delivery across all modules.

async function findConflictingGstInvoiceNumber(
  businessId: string,
  normalizedNumber: string,
  excludeInvoiceId?: string,
  session?: ClientSession | null
): Promise<boolean> {
  const match = normalizedNumber.match(/^(.+)-(\d+)$/);
  const numberConditions: Record<string, any>[] = [{ invoiceNumber: normalizedNumber }];
  if (match) {
    const [, prefixPart, digitsPart] = match;
    const numericSeq = parseInt(digitsPart, 10);
    if (Number.isInteger(numericSeq) && numericSeq >= 1) {
      const escapedPrefix = prefixPart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      numberConditions.push({
        invoiceType: 'GST',
        invoiceNumber: new RegExp(`^${escapedPrefix}-0*${numericSeq}$`, 'i'),
      });
    }
  }

  const query: Record<string, any> = {
    businessId,
    $or: numberConditions,
  };
  if (excludeInvoiceId && Types.ObjectId.isValid(excludeInvoiceId)) {
    query._id = { $ne: new Types.ObjectId(excludeInvoiceId) };
  }
  const existsQuery = Invoice.exists(query);
  if (session) existsQuery.session(session);
  return Boolean(await existsQuery);
}

export class GstInvoiceService {
  public static async getNextNumber(businessId: string) {
    const result = await GstNumberingService.peekNextNumber({ businessId });
    return {
      nextNumber: result.invoiceNumber,
      sequenceNumber: result.nextNumber,
      prefix: result.prefix,
      padLength: result.padLength,
      isInitialized: result.isInitialized,
    };
  }

  public static async checkNumberAvailability(
    businessId: string,
    rawInvoiceNumber: string,
    excludeInvoiceId?: string
  ) {
    const normalized = normalizeCustomGstInvoiceNumber(rawInvoiceNumber);
    const conflict = await findConflictingGstInvoiceNumber(
      businessId,
      normalized,
      excludeInvoiceId
    );
    return {
      invoiceNumber: normalized,
      available: !conflict,
    };
  }

  public static async getWorkspaceContext(businessId: string) {
    const business = await Business.findOne({ _id: businessId, status: 'ACTIVE' });
    if (!business) {
      throw new AppError('Active business workspace not found', 404, 'NOT_FOUND');
    }

    let nextNumberData: {
      nextNumber: string | null;
      sequenceNumber: number | null;
      prefix: string | null;
      isInitialized: boolean;
      error: string | null;
    } = {
      nextNumber: null,
      sequenceNumber: null,
      prefix: null,
      isInitialized: false,
      error: null,
    };

    try {
      const peek = await GstNumberingService.peekNextNumber({ businessId });
      nextNumberData = {
        nextNumber: peek.invoiceNumber,
        sequenceNumber: peek.nextNumber,
        prefix: peek.prefix,
        isInitialized: peek.isInitialized,
        error: null,
      };
    } catch (err: any) {
      nextNumberData.error = err?.message || 'GST numbering series is not initialized';
    }

    const bizBank = resolveBusinessBankDetails(business);
    const activeAssets = await Asset.find({ businessId, active: true });
    const rawLogo = activeAssets.find((a) => a.type === 'LOGO') || null;
    const rawStamp = activeAssets.find((a) => a.type === 'STAMP') || null;
    const rawSignature = activeAssets.find((a) => a.type === 'SIGNATURE') || null;
    const hasSignatoryAsset = Boolean(rawSignature) || Boolean(rawStamp);

    return {
      ...nextNumberData,
      bankDetails: bizBank.snapshot,
      bankDetailsComplete: bizBank.isComplete,
      missingBankFields: bizBank.missingFields,
      assets: {
        logo: rawLogo
          ? {
              assetId: rawLogo._id.toString(),
              cloudinaryPublicId: rawLogo.cloudinaryPublicId,
              secureUrl: rawLogo.secureUrl,
            }
          : null,
        stamp: rawStamp
          ? {
              assetId: rawStamp._id.toString(),
              cloudinaryPublicId: rawStamp.cloudinaryPublicId,
              secureUrl: rawStamp.secureUrl,
            }
          : null,
        signature: rawSignature
          ? {
              assetId: rawSignature._id.toString(),
              cloudinaryPublicId: rawSignature.cloudinaryPublicId,
              secureUrl: rawSignature.secureUrl,
            }
          : null,
        authorizedSignatureReady: hasSignatoryAsset,
      },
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
      business,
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
      gstMetadata: {
        ...calcResult.gstMetadata,
        preferredInvoiceNumber:
          input.customInvoiceNumber && input.customInvoiceNumber.trim() !== ''
            ? normalizeCustomGstInvoiceNumber(input.customInvoiceNumber)
            : null,
      },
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

    const aggMatch: Record<string, any> = {
      ...filter,
      businessId: new Types.ObjectId(businessId),
    };
    if (query.customerId && Types.ObjectId.isValid(query.customerId)) {
      aggMatch.customerId = new Types.ObjectId(query.customerId);
    }

    const [invoices, total, summaryAgg] = await Promise.all([
      Invoice.find(filter)
        .sort({ [sortField]: sortDir, _id: -1 })
        .skip(skip)
        .limit(limit),
      Invoice.countDocuments(filter),
      Invoice.aggregate([
        { $match: aggMatch },
        {
          $group: {
            _id: null,
            totalInvoices: { $sum: 1 },
            eligibleFinalizedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, 1, 0] },
            },
            draftCount: {
              $sum: { $cond: [{ $eq: ['$status', 'DRAFT'] }, 1, 0] },
            },
            cancelledCount: {
              $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] },
            },
            totalInvoiceValueMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'FINALIZED'] },
                  { $ifNull: ['$totals.grandTotalMinor', 0] },
                  0,
                ],
              },
            },
            totalGstChargedMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'FINALIZED'] },
                  { $ifNull: ['$totals.taxTotalMinor', 0] },
                  0,
                ],
              },
            },
            outstandingAmountMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'FINALIZED'] },
                  { $max: [0, { $ifNull: ['$paymentSummary.dueAmountMinor', 0] }] },
                  0,
                ],
              },
            },
            excessPaidMinor: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'FINALIZED'] },
                  {
                    $max: [
                      0,
                      {
                        $subtract: [
                          { $ifNull: ['$paymentSummary.paidAmountMinor', 0] },
                          { $ifNull: ['$totals.grandTotalMinor', 0] },
                        ],
                      },
                    ],
                  },
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const rawSummary = summaryAgg[0] || {
      totalInvoices: 0,
      eligibleFinalizedCount: 0,
      draftCount: 0,
      cancelledCount: 0,
      totalInvoiceValueMinor: 0,
      totalGstChargedMinor: 0,
      outstandingAmountMinor: 0,
      excessPaidMinor: 0,
    };

    return {
      invoices,
      summary: {
        totalInvoices: rawSummary.totalInvoices,
        eligibleFinalizedCount: rawSummary.eligibleFinalizedCount,
        draftCount: rawSummary.draftCount,
        cancelledCount: rawSummary.cancelledCount,
        totalInvoiceValueMinor: rawSummary.totalInvoiceValueMinor,
        totalGstChargedMinor: rawSummary.totalGstChargedMinor,
        outstandingAmountMinor: rawSummary.outstandingAmountMinor,
        excessPaidMinor: rawSummary.excessPaidMinor,
      },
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
    if (invoice.status === 'DRAFT') {
      const [business, freshAssets] = await Promise.all([
        Business.findOne({ _id: businessId, status: 'ACTIVE' }),
        resolveAssetsSnapshot(businessId, false),
      ]);
      const dto = this.buildGstPreviewDto(invoice);
      if (invoice.gstMetadata?.preferredInvoiceNumber) {
        dto.invoice.invoiceNumber = invoice.gstMetadata.preferredInvoiceNumber;
      }
      if (business && !invoice.selectedBankAccountId) {
        const bizBank = resolveBusinessBankDetails(business);
        if (bizBank.snapshot) {
          dto.bankDetails = bizBank.snapshot;
        }
      }
      if (business) {
        dto.business = {
          ...(dto.business || {}),
          displayName: business.displayName || business.name,
          name: business.name,
          tagline: business.tagline || null,
          address: {
            ...(dto.business?.address || {}),
            line1: business.address?.line1 || null,
            line2: business.address?.line2 || null,
            displayAddress: business.address?.displayAddress || null,
            city: business.address?.city || null,
            state: business.address?.state || null,
            stateCode: business.address?.stateCode || dto.business?.address?.stateCode || null,
            postalCode: business.address?.postalCode || null,
            country: business.address?.country || 'India',
          },
          contact: {
            phone: business.contact?.phone || null,
            email: business.contact?.email || null,
            website: business.contact?.website || null,
          },
          taxProfile: {
            gstin: business.taxProfile?.gstin || dto.business?.taxProfile?.gstin || null,
            pan: business.taxProfile?.pan || dto.business?.taxProfile?.pan || null,
          },
        };
      }
      dto.assets = freshAssets;
      return dto;
    }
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
          uom: typeof item.uom === 'string' && item.uom.trim() ? item.uom.trim() : null,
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
        pdfAvailable: invoice.status !== 'DRAFT',
        message:
          invoice.status === 'DRAFT'
            ? 'Draft invoice preview — finalize invoice to issue official GST tax invoice PDF'
            : invoice.document?.pdf?.status === 'READY'
            ? 'Official GST tax invoice PDF ready'
            : 'Official GST tax invoice PDF generated on demand',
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

    const { business: currentBusiness, supplierStateCode } = await resolveSupplierContext(
      businessId,
      isFinalized
    );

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
        currentBusiness,
        updates.selectedBankAccountId,
        isFinalized
      );
      nextSelectedBankAccountId = bankResolved.selectedBankAccountId;
      nextBankSnapshot = bankResolved.bankAccountSnapshot as any;
      bankChanged =
        (updates.selectedBankAccountId || null) !==
        (invoice.selectedBankAccountId ? invoice.selectedBankAccountId.toString() : null);
    } else if (!isFinalized && !invoice.selectedBankAccountId) {
      // Keep unfinalized drafts aligned with current Business.bankDetails
      const bizBank = resolveBusinessBankDetails(currentBusiness);
      nextBankSnapshot = bizBank.snapshot as any;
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

      const nextPreferredNumber =
        updates.customInvoiceNumber !== undefined
          ? updates.customInvoiceNumber && updates.customInvoiceNumber.trim() !== ''
            ? normalizeCustomGstInvoiceNumber(updates.customInvoiceNumber)
            : null
          : invoice.gstMetadata?.preferredInvoiceNumber ?? null;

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
            gstMetadata: {
              ...calcResult.gstMetadata,
              preferredInvoiceNumber: nextPreferredNumber,
            },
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

    // Finalized edit: preserve historical businessSnapshot, assetSnapshot, and invoiceNumber; optimistic concurrency + lock fencing + optional ACID transaction
    return this.withInvoicePaymentLock(businessId, invoice._id.toString(), async ({ operationId }) => {
      const { result } = await executeWithOptionalTransaction(async (session) => {
        await this.assertAndRenewPaymentLock(businessId, invoice._id, operationId, session);

        const latestQuery = Invoice.findOne({
          _id: invoice._id,
          businessId,
          invoiceType: 'GST',
        });
        if (session) latestQuery.session(session);
        const latestLocked = await latestQuery;
        if (!latestLocked || latestLocked.status !== 'FINALIZED') {
          throw new AppError('GST invoice is no longer finalized', 409, 'CONFLICT');
        }
        const lockedRev = latestLocked.revisionNumber || 1;
        if (lockedRev !== currentRevisionNumber) {
          throw new AppError(
            `Concurrent modification detected on GST invoice. Expected revision ${currentRevisionNumber}, current revision is ${lockedRev}.`,
            409,
            'REVISION_CONFLICT',
            { expectedRevisionNumber: currentRevisionNumber, currentRevisionNumber: lockedRev }
          );
        }

        const nextRevisionNumber = lockedRev + 1;
        const existingHistoryEntry = buildDocumentHistoryEntry(latestLocked.document?.pdf);
        const updatedDocumentHistory = mergeDocumentHistory(latestLocked.document?.history, existingHistoryEntry);

        const paymentsQuery = Payment.find({
          businessId,
          invoiceId: latestLocked._id,
          status: 'CONFIRMED',
        });
        if (session) paymentsQuery.session(session);
        const lockedPayments = await paymentsQuery;

        const lockedPaidMinor = lockedPayments.reduce((sum, p) => sum + p.amountMinor, 0);
        const computedSummary = buildPaymentSummary(calcResult.totals.grandTotalMinor, lockedPaidMinor);
        let editWarning = warning;
        if (lockedPaidMinor > calcResult.totals.grandTotalMinor) {
          editWarning = `Updated invoice total (₹${(calcResult.totals.grandTotalMinor / 100).toFixed(2)}) is less than already confirmed payments (₹${(lockedPaidMinor / 100).toFixed(2)}). Excess paid: ₹${((lockedPaidMinor - calcResult.totals.grandTotalMinor) / 100).toFixed(2)}.`;
        }

        const updatedFinalized = await Invoice.findOneAndUpdate(
          {
            _id: latestLocked._id,
            businessId,
            invoiceType: 'GST',
            status: 'FINALIZED',
            revisionNumber: lockedRev,
            'paymentOperation.operationId': operationId,
            'paymentOperation.lockExpiresAt': { $gt: new Date() },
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
              paymentSummary: computedSummary,
              revisionNumber: nextRevisionNumber,
              'document.snapshot.status': 'NOT_GENERATED',
              'document.snapshot.errorMessage': null,
              'document.pdf.status': 'NOT_GENERATED',
              'document.pdf.errorMessage': null,
              'document.history': updatedDocumentHistory,
            },
          },
          { new: true, runValidators: true, session: session || undefined }
        );

        if (!updatedFinalized) {
          throw new AppError(
            'Concurrent modification or expired lock detected on GST invoice. Refresh and retry with the latest revisionNumber.',
            409,
            'REVISION_CONFLICT'
          );
        }

        const reconciled = await reconcileInvoicePaymentSummary(businessId, updatedFinalized._id, {
          session,
          paymentOperationId: operationId,
        });
        updatedFinalized.paymentSummary = reconciled.paymentSummary;
        if (reconciled.paymentSummary.paidAmountMinor > reconciled.grandTotalMinor) {
          editWarning = `Updated invoice total (₹${(reconciled.grandTotalMinor / 100).toFixed(2)}) is less than already confirmed payments (₹${(reconciled.paymentSummary.paidAmountMinor / 100).toFixed(2)}). Excess paid: ₹${((reconciled.paymentSummary.paidAmountMinor - reconciled.grandTotalMinor) / 100).toFixed(2)}.`;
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

        await createRevisionIdempotently(
          {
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
          },
          session
        );

        await recordAuditLogSafely(
          {
            businessId,
            actorId,
            action: 'GST_INVOICE_UPDATED',
            entity: 'INVOICE',
            entityId: updatedFinalized._id,
            eventKey: `GST_INVOICE_UPDATED:${updatedFinalized._id.toString()}:rev:${nextRevisionNumber}`,
            previousState: {
              revisionNumber: lockedRev,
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
              warning: editWarning || null,
              operationId,
            },
          },
          session
        );

        return {
          invoice: updatedFinalized,
          revisionNumber: nextRevisionNumber,
          warning: editWarning,
        };
      });

      return result;
    });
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

  /**
   * Verifies that the current worker still owns an unexpired finalization lock before executing
   * non-idempotent / multi-collection side effects (sequence allocation, initial payment, revision).
   */
  public static async assertFinalizationLockOwnership(
    businessId: string,
    invoiceId: Types.ObjectId | string,
    operationId: string,
    session?: ClientSession | null
  ): Promise<void> {
    const query = Invoice.exists({
      _id: invoiceId,
      businessId,
      invoiceType: 'GST',
      status: 'DRAFT',
      'finalizationOperation.state': 'IN_PROGRESS',
      'finalizationOperation.operationId': operationId,
      'finalizationOperation.lockExpiresAt': { $gt: new Date() },
    });
    if (session) query.session(session);
    const owned = await query;
    if (!owned) {
      throw new AppError(
        'Finalization operation lock expired or was superseded by another worker. Retry finalization safely.',
        409,
        'GST_FINALIZATION_LOCK_LOST'
      );
    }
  }

  /**
   * Verifies that the current worker still owns an unexpired payment lock on this GST invoice
   * and atomically renews the lease window before performing mutations.
   */
  public static async assertAndRenewPaymentLock(
    businessId: string,
    invoiceId: Types.ObjectId | string,
    operationId: string,
    session?: ClientSession | null
  ): Promise<IInvoice> {
    const now = new Date();
    const renewedExpiresAt = new Date(now.getTime() + PAYMENT_LOCK_TTL_MS);
    const locked = await Invoice.findOneAndUpdate(
      {
        _id: invoiceId,
        businessId,
        invoiceType: 'GST',
        'paymentOperation.operationId': operationId,
        'paymentOperation.lockExpiresAt': { $gt: now },
      },
      { $set: { 'paymentOperation.lockExpiresAt': renewedExpiresAt } },
      { new: true, session: session || undefined }
    );
    if (!locked) {
      throw new AppError(
        'Payment operation lock expired or was superseded by another worker. Retry safely.',
        409,
        'GST_PAYMENT_LOCK_LOST'
      );
    }
    return locked;
  }

  /**
   * Persists allocatedInvoiceNumber on the draft invoice fenced by operationId and unexpired lock
   * so stale workers cannot overwrite checkpoints owned by newer workers.
   */
  public static async persistFinalizationAllocationCheckpoint(
    businessId: string,
    invoiceId: Types.ObjectId | string,
    operationId: string,
    invoiceNumber: string,
    session?: ClientSession | null
  ): Promise<void> {
    const res = await Invoice.updateOne(
      {
        _id: invoiceId,
        businessId,
        invoiceType: 'GST',
        status: 'DRAFT',
        'finalizationOperation.operationId': operationId,
        'finalizationOperation.lockExpiresAt': { $gt: new Date() },
      },
      { $set: { 'finalizationOperation.allocatedInvoiceNumber': invoiceNumber } },
      session ? { session } : undefined
    );
    if (res.matchedCount !== 1) {
      throw new AppError(
        'Finalization lock ownership changed before allocated invoice number checkpoint could be saved.',
        409,
        'GST_FINALIZATION_LOCK_LOST'
      );
    }
  }

  /**
   * Acquires an atomic, fenced per-invoice lock for payment recording, reversal, and finalized edits
   * so concurrent payments, reversals, and total edits serialize cleanly without double-payment races.
   */
  public static async withInvoicePaymentLock<T>(
    businessId: string,
    invoiceId: string,
    fn: (lockContext: { operationId: string }) => Promise<T>
  ): Promise<T> {
    const operationId = crypto.randomUUID();
    const maxAttempts = 25;
    let acquired: IInvoice | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const now = new Date();
      const lockExpiresAt = new Date(now.getTime() + PAYMENT_LOCK_TTL_MS);

      acquired = await Invoice.findOneAndUpdate(
        {
          _id: invoiceId,
          businessId,
          invoiceType: 'GST',
          $or: [
            { paymentOperation: { $exists: false } },
            { paymentOperation: null },
            { 'paymentOperation.lockExpiresAt': null },
            { 'paymentOperation.lockExpiresAt': { $lt: now } },
          ],
        },
        {
          $set: {
            'paymentOperation.operationId': operationId,
            'paymentOperation.startedAt': now,
            'paymentOperation.lockExpiresAt': lockExpiresAt,
          },
        },
        { new: true }
      );

      if (acquired) {
        break;
      }

      const existing = await Invoice.findOne({ _id: invoiceId, businessId }).select('invoiceType');
      if (!existing) {
        throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
      }
      if (existing.invoiceType !== 'GST') {
        throw new AppError('Requested invoice is not a GST invoice', 400, 'INVALID_INVOICE_TYPE');
      }

      const backoffMs = 20 + Math.floor(Math.random() * 35);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }

    if (!acquired) {
      throw new AppError(
        'Another payment or bill update is currently in progress for this GST invoice. Please retry.',
        409,
        'CONCURRENT_PAYMENT_IN_PROGRESS'
      );
    }

    try {
      return await fn({ operationId });
    } finally {
      await Invoice.updateOne(
        { _id: invoiceId, businessId, 'paymentOperation.operationId': operationId },
        {
          $set: {
            'paymentOperation.operationId': null,
            'paymentOperation.lockExpiresAt': null,
          },
        }
      ).catch(() => {});
    }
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
        business,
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
        invoiceId: lockedDraft._id.toString(),
        paymentStatus: requestedPaymentStatus,
        paymentInput: requestedPaymentInput,
        grandTotalMinor: calcResult.totals.grandTotalMinor,
        validateAccount: true,
      });

      const financialYear = deriveIndianFinancialYear(lockedDraft.invoiceDate);
      const businessSnapshot = buildBusinessSnapshot(
        business,
        supplierStateCode,
        supplierGstin,
        lockedDraft.paymentTerms ?? null
      );
      const dbItems = toDbCalculatedItems(calcResult.items);

      // 3..7 Execute ALL financially relevant finalization writes inside an atomic MongoDB transaction
      // when connected to a Replica Set / mongos, or with lock-fenced checkpoints + safe recovery on standalone.
      const { result: finalizationOutcome } = await executeWithOptionalTransaction(async (session) => {
        // Renew & verify lock ownership FIRST inside tx to hold an exclusive document lock on the draft
        const fencedDraft = await Invoice.findOneAndUpdate(
          {
            _id: lockedDraft._id,
            businessId,
            invoiceType: 'GST',
            status: 'DRAFT',
            'finalizationOperation.state': 'IN_PROGRESS',
            'finalizationOperation.operationId': operationId,
            'finalizationOperation.lockExpiresAt': { $gt: new Date() },
          },
          {
            $set: {
              'finalizationOperation.lockExpiresAt': new Date(Date.now() + LOCK_TTL_MS),
            },
          },
          { new: true, session: session || undefined }
        );
        if (!fencedDraft) {
          throw new AppError(
            'Finalization operation lock expired or was superseded by another worker. Retry finalization safely.',
            409,
            'GST_FINALIZATION_LOCK_LOST'
          );
        }

        // 3. Allocate or honor custom GST invoice number atomically (inside tx if RS)
        let finalInvoiceNumber = fencedDraft.finalizationOperation?.allocatedInvoiceNumber || null;
        if (!finalInvoiceNumber) {
          const requestedCustomRaw =
            input.customInvoiceNumber !== undefined
              ? input.customInvoiceNumber
              : fencedDraft.gstMetadata?.preferredInvoiceNumber ?? null;

          let useAtomicAllocation = true;
          if (requestedCustomRaw && String(requestedCustomRaw).trim() !== '') {
            const normalizedCustom = normalizeCustomGstInvoiceNumber(String(requestedCustomRaw));
            let peekedNext: string | null = null;
            try {
              const peek = await GstNumberingService.peekNextNumber({ businessId, session });
              peekedNext = peek.invoiceNumber;
            } catch {
              peekedNext = null;
            }

            if (!peekedNext || normalizedCustom !== peekedNext) {
              const conflict = await findConflictingGstInvoiceNumber(
                businessId,
                normalizedCustom,
                lockedDraft._id.toString(),
                session
              );
              if (conflict) {
                throw new AppError(
                  `GST invoice number ${normalizedCustom} is already in use. Please choose another number.`,
                  409,
                  'INVOICE_NUMBER_ALREADY_EXISTS'
                );
              }
              useAtomicAllocation = false;
              finalInvoiceNumber = normalizedCustom;
            }
          }

          if (useAtomicAllocation) {
            const allocated = await GstNumberingService.allocateNextNumber({ businessId, session });
            finalInvoiceNumber = allocated.invoiceNumber;
          }

          await this.persistFinalizationAllocationCheckpoint(
            businessId,
            lockedDraft._id,
            operationId,
            finalInvoiceNumber!,
            session
          );
        }

        // 4. Create initial payment idempotently if paid/partial (fenced by active lock ownership)
        let createdOrRecoveredPayment: any = null;
        let newlyCreatedPaymentInThisCall = false;
        const paymentIdemKey = `FINALIZE_INITIAL_${lockedDraft._id.toString()}`;
        if (paymentPlan.hasInitialPayment) {
          await this.assertFinalizationLockOwnership(businessId, lockedDraft._id, operationId, session);
          const existingPayQuery = Payment.findOne({
            businessId,
            invoiceId: lockedDraft._id,
            idempotencyKey: paymentIdemKey,
          });
          if (session) existingPayQuery.session(session);
          const existingInitialPayment = await existingPayQuery;

          if (existingInitialPayment) {
            createdOrRecoveredPayment = existingInitialPayment;
          } else {
            try {
              const createdDocs = await Payment.create(
                [
                  {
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
                  },
                ],
                session ? { session } : undefined
              );
              createdOrRecoveredPayment = createdDocs[0];
              newlyCreatedPaymentInThisCall = true;
              if (paymentPlan.uploadSession) {
                await markUploadSessionAttached(paymentPlan.uploadSession, {
                  invoiceId: lockedDraft._id,
                  paymentId: createdOrRecoveredPayment._id,
                });
              }
            } catch (payErr: any) {
              if (payErr.code === 11000) {
                const retryFind = Payment.findOne({
                  businessId,
                  invoiceId: lockedDraft._id,
                  idempotencyKey: paymentIdemKey,
                });
                if (session) retryFind.session(session);
                createdOrRecoveredPayment = await retryFind;
              } else {
                throw payErr;
              }
            }
          }
        }

        const finalizedPaymentsQuery = Payment.find({
          businessId,
          invoiceId: lockedDraft._id,
          status: 'CONFIRMED',
        });
        if (session) finalizedPaymentsQuery.session(session);
        const finalizedPayments = await finalizedPaymentsQuery;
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

        // 5. Verify lock ownership and create Revision 1 idempotently BEFORE flipping invoice status
        try {
          await this.assertFinalizationLockOwnership(businessId, lockedDraft._id, operationId, session);
        } catch (lockErr) {
          if (!session && newlyCreatedPaymentInThisCall && createdOrRecoveredPayment) {
            await Payment.deleteOne({
              _id: createdOrRecoveredPayment._id,
              businessId,
              invoiceId: lockedDraft._id,
              idempotencyKey: paymentIdemKey,
            }).catch(() => {});
          }
          throw lockErr;
        }

        await createRevisionIdempotently(
          {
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
          },
          session
        );

        // 6. Atomically transition invoice to FINALIZED fenced by BOTH operationId AND unexpired lockExpiresAt
        const finalizedInvoice = await Invoice.findOneAndUpdate(
          {
            _id: lockedDraft._id,
            businessId,
            invoiceType: 'GST',
            status: 'DRAFT',
            'finalizationOperation.operationId': operationId,
            'finalizationOperation.lockExpiresAt': { $gt: new Date() },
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
          { new: true, runValidators: true, session: session || undefined }
        );

        if (!finalizedInvoice) {
          if (!session && newlyCreatedPaymentInThisCall && createdOrRecoveredPayment) {
            await Payment.deleteOne({
              _id: createdOrRecoveredPayment._id,
              businessId,
              invoiceId: lockedDraft._id,
              idempotencyKey: paymentIdemKey,
            }).catch(() => {});
          }
          throw new AppError(
            'Finalization lock ownership was lost or invoice state changed concurrently',
            409,
            'GST_FINALIZATION_LOCK_LOST'
          );
        }

        // 7. Write Audit Logs (atomic inside tx on RS; idempotent deduplicated via eventKey on standalone)
        await recordAuditLogSafely(
          {
            businessId,
            actorId,
            action: 'GST_INVOICE_FINALIZED',
            entity: 'INVOICE',
            entityId: finalizedInvoice._id,
            eventKey: `GST_INVOICE_FINALIZED:${finalizedInvoice._id.toString()}`,
            previousState: { status: 'DRAFT' },
            newState: {
              status: 'FINALIZED',
              invoiceNumber: finalInvoiceNumber,
              financialYear,
              supplyType,
              paymentSummary: finalizedInvoice.paymentSummary,
            },
            metadata: { invoiceNumber: finalInvoiceNumber, operationId },
          },
          session
        );

        if (createdOrRecoveredPayment) {
          await recordAuditLogSafely(
            {
              businessId,
              actorId,
              action: 'PAYMENT_CREATED',
              entity: 'PAYMENT',
              entityId: createdOrRecoveredPayment._id,
              eventKey: `PAYMENT_CREATED:${createdOrRecoveredPayment._id.toString()}`,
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
            },
            session
          );
        }

        return {
          invoice: finalizedInvoice,
          preview: this.buildGstPreviewDto(finalizedInvoice),
        };
      });

      return finalizationOutcome;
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

    const executeCancel = async () => {
      const { result } = await executeWithOptionalTransaction(async (session) => {
        const currentQuery = Invoice.findOne({ _id: invoiceId, businessId, invoiceType: 'GST' });
        if (session) currentQuery.session(session);
        const latest = await currentQuery;
        if (!latest) throw new AppError('GST invoice not found', 404, 'NOT_FOUND');
        if (latest.status === 'CANCELLED') {
          throw new AppError('GST invoice is already cancelled', 400, 'GST_INVOICE_ALREADY_CANCELLED');
        }
        if (
          latest.status === 'DRAFT' &&
          latest.finalizationOperation?.state === 'IN_PROGRESS' &&
          latest.finalizationOperation.lockExpiresAt &&
          new Date(latest.finalizationOperation.lockExpiresAt).getTime() > Date.now()
        ) {
          throw new AppError('Cannot cancel GST invoice while finalization is in progress', 409, 'GST_FINALIZATION_IN_PROGRESS');
        }

        const previousStatus = latest.status;
        const cancelledAt = new Date();
        const nextRevisionNumber = previousStatus === 'FINALIZED' ? (latest.revisionNumber || 1) + 1 : latest.revisionNumber || 1;
        const existingHistoryEntry =
          previousStatus === 'FINALIZED' ? buildDocumentHistoryEntry(latest.document?.pdf) : null;
        const updatedDocumentHistory = mergeDocumentHistory(latest.document?.history, existingHistoryEntry);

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
              ...(previousStatus === 'FINALIZED'
                ? {
                    'document.snapshot.status': 'NOT_GENERATED',
                    'document.snapshot.errorMessage': null,
                    'document.pdf.status': 'NOT_GENERATED',
                    'document.pdf.errorMessage': null,
                    'document.history': updatedDocumentHistory,
                  }
                : {}),
            },
          },
          { new: true, session: session || undefined }
        );

        if (!updated) {
          throw new AppError('GST invoice state changed concurrently during cancellation', 409, 'CONFLICT');
        }

        if (previousStatus === 'FINALIZED') {
          await createRevisionIdempotently(
            {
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
            },
            session
          );
        }

        await recordAuditLogSafely(
          {
            businessId,
            actorId,
            action: 'GST_INVOICE_CANCELLED',
            entity: 'INVOICE',
            entityId: updated._id,
            eventKey: `GST_INVOICE_CANCELLED:${updated._id.toString()}`,
            previousState: { status: previousStatus },
            newState: { status: 'CANCELLED', cancellationReason: trimmedReason },
            metadata: {
              invoiceNumber: updated.invoiceNumber,
              reason: trimmedReason,
            },
          },
          session
        );

        return {
          invoice: {
            id: updated._id.toString(),
            invoiceNumber: updated.invoiceNumber,
            status: updated.status,
            cancellationReason: updated.cancellationReason,
            cancelledAt: updated.cancelledAt,
          },
        };
      });
      return result;
    };

    if (existing.status === 'FINALIZED') {
      return this.withInvoicePaymentLock(businessId, invoiceId, () => executeCancel());
    }
    return executeCancel();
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
    const parsedAmountMinor = Math.round(Number(body.amountMinor));
    if (!Number.isSafeInteger(parsedAmountMinor) || parsedAmountMinor <= 0) {
      throw new AppError('Payment amount must be a positive integer in paise', 400, 'BAD_REQUEST');
    }

    const method = body.method || 'CASH';
    const { resolvedPaymentAccountId, paymentAccountSnapshot } = await resolvePaymentAccountForPayment({
      businessId,
      method,
      paymentAccountId: body.paymentAccountId || null,
    });

    return this.withInvoicePaymentLock(businessId, invoiceId, async ({ operationId }) => {
      const { result } = await executeWithOptionalTransaction(async (session) => {
        const invoice = await this.assertAndRenewPaymentLock(businessId, invoiceId, operationId, session);
        if (invoice.status !== 'FINALIZED') {
          throw new AppError('Payments can only be recorded for finalized GST invoices', 400, 'BAD_REQUEST');
        }

        const payQuery = Payment.find({
          businessId,
          invoiceId: invoice._id,
          status: 'CONFIRMED',
        });
        if (session) payQuery.session(session);
        const confirmedPayments = await payQuery;

        const currentPaidMinor = confirmedPayments.reduce((sum, p) => sum + p.amountMinor, 0);
        const remainingDueMinor = invoice.totals.grandTotalMinor - currentPaidMinor;

        if (parsedAmountMinor > remainingDueMinor) {
          throw new AppError(
            `Payment amount ${parsedAmountMinor} paise exceeds remaining due amount ${Math.max(0, remainingDueMinor)} paise`,
            400,
            'PAYMENT_EXCEEDS_DUE'
          );
        }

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

        let structuredProof: Record<string, any> | null = null;
        let verifiedProofSession: IUploadSession | null = null;
        if (body.proof && body.proof.secureUrl) {
          const verifiedProof = await verifyAuthorizedProofAttachment({
            businessId,
            invoiceId: invoice._id.toString(),
            proof: body.proof,
          });
          verifiedProofSession = verifiedProof.uploadSession;
          structuredProof = {
            publicId: verifiedProof.publicId,
            secureUrl: verifiedProof.safeSecureUrl,
            format: body.proof.format || null,
            fileType: body.proof.fileType || null,
            uploadedAt: body.proof.uploadedAt ? new Date(body.proof.uploadedAt) : new Date(),
          };
        }

        // Re-verify active fence immediately prior to payment insertion on standalone mode
        if (!session) {
          await this.assertAndRenewPaymentLock(businessId, invoiceId, operationId, null);
        }

        const createdPayments = await Payment.create(
          [
            {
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
            },
          ],
          session ? { session } : undefined
        );
        const payment = createdPayments[0];
        if (verifiedProofSession) {
          await markUploadSessionAttached(verifiedProofSession, {
            invoiceId: invoice._id,
            paymentId: payment._id,
          });
        }

        let paymentSummary;
        try {
          ({ paymentSummary } = await reconcileInvoicePaymentSummary(businessId, invoice._id, {
            session,
            paymentOperationId: operationId,
          }));
        } catch (err: any) {
          // On standalone without tx, compensate inserted payment if lock ownership expired mid-flight
          if (!session && err?.errorCode === 'GST_PAYMENT_LOCK_LOST') {
            await Payment.deleteOne({ _id: payment._id, businessId, invoiceId: invoice._id }).catch(() => {});
          }
          throw err;
        }

        await recordAuditLogSafely(
          {
            businessId,
            actorId,
            action: 'PAYMENT_CREATED',
            entity: 'PAYMENT',
            entityId: payment._id,
            eventKey: `PAYMENT_CREATED:${payment._id.toString()}`,
            previousState: null,
            newState: {
              status: 'CONFIRMED',
              amountMinor: parsedAmountMinor,
              method,
              accountSnapshot: paymentAccountSnapshot,
            },
            metadata: { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, operationId },
          },
          session
        );

        return { payment, paymentSummary };
      });
      return result;
    });
  }

  public static async reversePayment(
    businessId: string,
    actorId: Types.ObjectId | string,
    invoiceId: string,
    paymentId: string,
    reason?: string
  ) {
    return this.withInvoicePaymentLock(businessId, invoiceId, async ({ operationId }) => {
      const { result } = await executeWithOptionalTransaction(async (session) => {
        const invoice = await this.assertAndRenewPaymentLock(businessId, invoiceId, operationId, session);

        const payment = await Payment.findOneAndUpdate(
          { _id: paymentId, invoiceId: invoice._id, businessId, status: 'CONFIRMED' },
          { $set: { status: 'REVERSED' } },
          { new: true, session: session || undefined }
        );

        if (!payment) {
          const existingQ = Payment.findOne({ _id: paymentId, invoiceId: invoice._id, businessId });
          if (session) existingQ.session(session);
          const existing = await existingQ;
          if (!existing) {
            throw new AppError('Payment record not found', 404, 'NOT_FOUND');
          }
          throw new AppError('Payment is already reversed', 400, 'BAD_REQUEST');
        }

        let paymentSummary;
        try {
          ({ paymentSummary } = await reconcileInvoicePaymentSummary(businessId, invoice._id, {
            session,
            paymentOperationId: operationId,
          }));
        } catch (err: any) {
          if (!session && err?.errorCode === 'GST_PAYMENT_LOCK_LOST') {
            await Payment.updateOne(
              { _id: payment._id, businessId, invoiceId: invoice._id, status: 'REVERSED' },
              { $set: { status: 'CONFIRMED' } }
            ).catch(() => {});
          }
          throw err;
        }

        await recordAuditLogSafely(
          {
            businessId,
            actorId,
            action: 'PAYMENT_REVERSED',
            entity: 'PAYMENT',
            entityId: payment._id,
            eventKey: `PAYMENT_REVERSED:${payment._id.toString()}`,
            previousState: { status: 'CONFIRMED' },
            newState: { status: 'REVERSED' },
            metadata: {
              invoiceId: invoice._id,
              invoiceNumber: invoice.invoiceNumber,
              reason: reason?.trim() || null,
              operationId,
            },
          },
          session
        );

        return { payment, paymentSummary };
      });
      return result;
    });
  }

  public static async attachPaymentProof(
    businessId: string,
    actorId: Types.ObjectId | string,
    invoiceId: string,
    paymentId: string,
    proofInput: {
      publicId?: string | null;
      secureUrl: string;
      format?: string | null;
      fileType?: string | null;
      uploadedAt?: string | Date | null;
    }
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (invoice.status === 'DRAFT') {
      throw new AppError('Cannot attach payment proof to a draft GST invoice', 400, 'BAD_REQUEST');
    }

    const verifiedProof = await verifyAuthorizedProofAttachment({
      businessId,
      invoiceId: invoice._id.toString(),
      paymentId,
      proof: proofInput,
    });

    const structuredProof = {
      publicId: verifiedProof.publicId,
      secureUrl: verifiedProof.safeSecureUrl,
      format: proofInput.format ? String(proofInput.format).trim() : null,
      fileType: proofInput.fileType ? String(proofInput.fileType).trim() : null,
      uploadedAt: proofInput.uploadedAt ? new Date(proofInput.uploadedAt) : new Date(),
    };

    const previousPayment = await Payment.findOneAndUpdate(
      { _id: paymentId, invoiceId: invoice._id, businessId, status: 'CONFIRMED' },
      { $set: { proof: structuredProof } },
      { new: false }
    );

    if (!previousPayment) {
      const existing = await Payment.findOne({ _id: paymentId, invoiceId: invoice._id, businessId });
      if (!existing) {
        throw new AppError('Payment record not found', 404, 'NOT_FOUND');
      }
      throw new AppError('Payment proof can only be attached to confirmed payments', 400, 'BAD_REQUEST');
    }

    if (verifiedProof.uploadSession) {
      await markUploadSessionAttached(verifiedProof.uploadSession, {
        invoiceId: invoice._id,
        paymentId: previousPayment._id,
      });
    }

    const updatedPayment = await Payment.findOne({ _id: paymentId, invoiceId: invoice._id, businessId });

    await recordAuditLogSafely({
      businessId,
      actorId,
      action: 'PAYMENT_PROOF_UPDATED',
      entity: 'PAYMENT',
      entityId: previousPayment._id,
      eventKey: `PAYMENT_PROOF_UPDATED:${previousPayment._id.toString()}:${structuredProof.uploadedAt.getTime()}`,
      previousState: { proof: previousPayment.proof || null },
      newState: { proof: structuredProof },
      metadata: {
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
      },
    });

    return { payment: updatedPayment };
  }

  public static async uploadPaymentProof(
    businessId: string,
    invoiceId: string,
    file?: Express.Multer.File,
    actorId?: Types.ObjectId | string
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (!file) {
      throw new AppError('No proof file provided', 400, 'BAD_REQUEST');
    }

    const validatedFile = await validateAndProcessUpload(file, {
      purpose: 'PROOF',
      maxSizeBytes: 10 * 1024 * 1024,
      maxPdfPages: 25,
    });
    let secureUrl = '';
    let publicId = '';
    let format = validatedFile.ext;

    const shouldUseTestMockCloud =
      process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true';

    if (shouldUseTestMockCloud || isCloudinaryConfigured) {
      try {
        const folderPath = `businesses/${businessId}/invoices/${invoice._id.toString()}/payments`;
        const result = await uploadBufferToCloudinary(validatedFile.buffer, {
          folder: folderPath,
          public_id: `proof_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          resource_type: validatedFile.resourceType,
          deliveryType: 'authenticated',
          format: validatedFile.ext,
        });
        secureUrl = result.secure_url;
        publicId = result.public_id;
        format = result.format || validatedFile.ext;
      } catch (uploadErr: any) {
        throw new AppError(
          `Failed to upload payment proof to cloud storage: ${uploadErr?.message || 'Unknown Cloudinary error'}`,
          502,
          'UPLOAD_FAILED'
        );
      }
    } else {
      throw new AppError(
        'Cloud payment proof storage is not configured. Configure Cloudinary credentials before uploading proofs.',
        503,
        'CLOUD_STORAGE_UNAVAILABLE'
      );
    }

    const proof = {
      publicId,
      secureUrl,
      format,
      fileType: validatedFile.mimeType,
      originalFilename: validatedFile.sanitizedFilename,
      sizeBytes: validatedFile.sizeBytes,
      sha256: validatedFile.sha256,
      deliveryType: 'authenticated' as const,
      resourceType: validatedFile.resourceType,
      uploadedAt: new Date(),
    };

    const proofSession = await UploadSession.create({
      businessId,
      invoiceId: invoice._id,
      tokenHash: crypto.createHash('sha256').update(crypto.randomBytes(32).toString('hex')).digest('hex'),
      metadata: {
        invoiceNumber: invoice.invoiceNumber || null,
        amountMinor: null,
        method: null,
        customerName: invoice.customerSnapshot?.name || null,
      },
      status: 'COMPLETED',
      uploadChannel: 'INVOICE_PROOF',
      purpose: 'PAYMENT_PROOF',
      deliveryType: 'authenticated',
      proof,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      createdBy: actorId ? new Types.ObjectId(String(actorId)) : invoice.createdBy,
      completedAt: new Date(),
    });

    return {
      sessionId: proofSession._id,
      proof,
    };
  }

  public static async ensureGstInvoicePdf(
    businessId: string,
    invoiceId: string,
    options?: { forceRegenerate?: boolean }
  ): Promise<GeneratedGstDocumentArtifact> {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    const revisionNumber = invoice.revisionNumber || 1;
    const filename = buildSanitizedGstPdfFilename(invoice);
    const isDraft = invoice.status === 'DRAFT';

    if (!isDraft && !options?.forceRegenerate) {
      const pdfDoc = invoice.document?.pdf;
      const isMatchingReady =
        pdfDoc?.status === 'READY' &&
        (pdfDoc.revisionNumber || 1) === revisionNumber &&
        (pdfDoc.templateVersion || GST_TEMPLATE_VERSION) === GST_TEMPLATE_VERSION;

      if (isMatchingReady) {
        const localPdf = await readVerifiedLocalGstCache(
          businessId,
          invoice._id.toString(),
          revisionNumber,
          GST_TEMPLATE_VERSION,
          pdfDoc?.checksum,
          'pdf'
        );
        if (localPdf) {
          const localPng = await readVerifiedLocalGstCache(
            businessId,
            invoice._id.toString(),
            revisionNumber,
            GST_TEMPLATE_VERSION,
            null,
            'png'
          );
          return {
            pdfBuffer: localPdf,
            pngBuffer: localPng || undefined,
            filename,
            revisionNumber,
            templateVersion: GST_TEMPLATE_VERSION,
            checksum: pdfDoc?.checksum || crypto.createHash('sha256').update(localPdf).digest('hex'),
            cached: true,
          };
        }

        if (pdfDoc?.secureUrl) {
          const remotePdf = await fetchRealRemoteDocumentBuffer(pdfDoc.secureUrl, pdfDoc.checksum, pdfDoc.storageKey);
          if (remotePdf) {
            await writeLocalGstCache(
              businessId,
              invoice._id.toString(),
              revisionNumber,
              GST_TEMPLATE_VERSION,
              remotePdf
            );
            return {
              pdfBuffer: remotePdf,
              filename,
              revisionNumber,
              templateVersion: GST_TEMPLATE_VERSION,
              checksum: pdfDoc.checksum || crypto.createHash('sha256').update(remotePdf).digest('hex'),
              cached: true,
            };
          }
        }
      }
    }

    const jobKey = `${businessId}:${invoice._id.toString()}:rev-${revisionNumber}:${isDraft ? 'draft' : 'official'}`;
    if (!options?.forceRegenerate && inFlightGstDocumentJobs.has(jobKey)) {
      return inFlightGstDocumentJobs.get(jobKey)!;
    }

    const jobPromise = (async (): Promise<GeneratedGstDocumentArtifact> => {
      const attemptedAt = new Date();
      const distLockKey = `gst:${businessId}:${invoice._id.toString()}:rev-${revisionNumber}:tpl-${GST_TEMPLATE_VERSION}`;
      let distOwnerToken: string | null = null;

      if (!isDraft) {
        let lockRes = await acquireDistributedRenderLock({
          lockKey: distLockKey,
          businessId,
          entityId: invoice._id.toString(),
          revisionNumber,
        });

        if (!lockRes.acquired) {
          for (let attempt = 0; attempt < 20; attempt++) {
            await new Promise((r) => setTimeout(r, 400));
            const latest = await Invoice.findOne({
              _id: invoice._id,
              businessId,
              invoiceType: 'GST',
            }).select('revisionNumber document');
            const latestPdf = latest?.document?.pdf;
            if (
              latest &&
              (latest.revisionNumber || 1) === revisionNumber &&
              latestPdf?.status === 'READY' &&
              latestPdf?.revisionNumber === revisionNumber &&
              latestPdf?.templateVersion === GST_TEMPLATE_VERSION &&
              latestPdf?.secureUrl
            ) {
              const peerPdf = await fetchRealRemoteDocumentBuffer(
                latestPdf.secureUrl,
                latestPdf.checksum,
                latestPdf.storageKey
              );
              if (peerPdf) {
                await writeLocalGstCache(
                  businessId,
                  invoice._id.toString(),
                  revisionNumber,
                  GST_TEMPLATE_VERSION,
                  peerPdf
                );
                return {
                  pdfBuffer: peerPdf,
                  filename,
                  revisionNumber,
                  templateVersion: GST_TEMPLATE_VERSION,
                  checksum: latestPdf.checksum || crypto.createHash('sha256').update(peerPdf).digest('hex'),
                  cached: true,
                };
              }
            }
            lockRes = await acquireDistributedRenderLock({
              lockKey: distLockKey,
              businessId,
              entityId: invoice._id.toString(),
              revisionNumber,
            });
            if (lockRes.acquired) break;
          }
          if (!lockRes.acquired) {
            throw new AppError(
              'PDF generation is currently in progress on another worker. Please retry shortly.',
              503,
              'PDF_RENDERER_BUSY'
            );
          }
        }
        distOwnerToken = lockRes.ownerToken;

        await Invoice.updateOne(
          {
            _id: invoice._id,
            businessId,
            invoiceType: 'GST',
            revisionNumber,
          },
          {
            $set: {
              'document.snapshot.status': 'GENERATING',
              'document.snapshot.lastAttemptedAt': attemptedAt,
              'document.snapshot.errorMessage': null,
              'document.pdf.status': 'GENERATING',
              'document.pdf.lastAttemptedAt': attemptedAt,
              'document.pdf.errorMessage': null,
            },
          }
        );
      }

      try {
        const renderInput = await GstInvoiceRenderService.prepareRenderInput(invoice, {
          requireSignature: !isDraft,
        });
        const html = GstInvoiceRenderService.renderHtml(renderInput);

        if (isDraft) {
          const buffers = await DocumentGenerationService.generateGstBuffers(html);
          return {
            pdfBuffer: buffers.pdfBuffer,
            pngBuffer: buffers.pngBuffer,
            filename,
            revisionNumber,
            templateVersion: GST_TEMPLATE_VERSION,
            checksum: buffers.checksum,
            cached: false,
            pageCount: buffers.pageCount,
          };
        }

        const docResult = await DocumentGenerationService.generateGstDocuments(
          businessId,
          invoice._id.toString(),
          revisionNumber,
          html
        );
        if (!docResult || !docResult.pdfBuffer || !docResult.pngBuffer) {
          throw new AppError(
            'Document generator returned incomplete GST artifacts',
            500,
            'GST_PDF_GENERATION_FAILED'
          );
        }

        const stillOwnsLock = await verifyDistributedRenderLockOwnership(
          distLockKey,
          distOwnerToken
        );
        if (!stillOwnsLock) {
          throw new AppError(
            'Document generation lease expired before publication; stale worker output discarded.',
            503,
            'PDF_GENERATION_LEASE_EXPIRED'
          );
        }

        await writeLocalGstCache(
          businessId,
          invoice._id.toString(),
          revisionNumber,
          GST_TEMPLATE_VERSION,
          docResult.pdfBuffer,
          docResult.pngBuffer
        );

        const freshInvoice = await Invoice.findOne({
          _id: invoice._id,
          businessId,
          invoiceType: 'GST',
        }).select('revisionNumber document');

        const currentRev = freshInvoice?.revisionNumber || revisionNumber;
        if (currentRev === revisionNumber) {
          const generatedAt = new Date();
          const pngChecksum = crypto.createHash('sha256').update(docResult.pngBuffer).digest('hex');
          const provider = isCloudinaryConfigured ? 'CLOUDINARY' : 'LOCAL_CACHE';

          const historyWithCurrent = mergeDocumentHistory(freshInvoice?.document?.history, {
            revisionNumber,
            templateVersion: GST_TEMPLATE_VERSION,
            storageKey: docResult.pdf.storageKey,
            secureUrl: docResult.pdf.secureUrl,
            checksum: docResult.checksum,
            generatedAt,
          });

          await Invoice.updateOne(
            {
              _id: invoice._id,
              businessId,
              invoiceType: 'GST',
              revisionNumber,
            },
            {
              $set: {
                'document.snapshot': {
                  status: 'READY',
                  provider,
                  publicId: docResult.snapshot.publicId,
                  secureUrl: docResult.snapshot.secureUrl,
                  format: 'png',
                  width: docResult.snapshot.width,
                  height: docResult.snapshot.height,
                  generatedAt,
                  checksum: pngChecksum,
                  errorMessage: null,
                  lastAttemptedAt: attemptedAt,
                },
                'document.pdf': {
                  status: 'READY',
                  provider,
                  storageKey: docResult.pdf.storageKey,
                  secureUrl: docResult.pdf.secureUrl,
                  revisionNumber,
                  templateVersion: GST_TEMPLATE_VERSION,
                  generatedAt,
                  checksum: docResult.checksum,
                  errorMessage: null,
                  lastAttemptedAt: attemptedAt,
                },
                'document.history': historyWithCurrent,
              },
            }
          );
        }

        return {
          pdfBuffer: docResult.pdfBuffer,
          pngBuffer: docResult.pngBuffer,
          filename,
          revisionNumber,
          templateVersion: GST_TEMPLATE_VERSION,
          checksum: docResult.checksum,
          cached: false,
          pageCount: docResult.pageCount,
        };
      } catch (err: any) {
        if (!isDraft) {
          const errorMessage = err?.message || 'Failed to generate GST invoice PDF';
          await Invoice.updateOne(
            {
              _id: invoice._id,
              businessId,
              invoiceType: 'GST',
              revisionNumber,
            },
            {
              $set: {
                'document.snapshot.status': 'FAILED',
                'document.snapshot.errorMessage': errorMessage,
                'document.pdf.status': 'FAILED',
                'document.pdf.errorMessage': errorMessage,
              },
            }
          ).catch(() => {});
        }
        throw err;
      } finally {
        if (distOwnerToken) {
          await releaseDistributedRenderLock(distLockKey, distOwnerToken);
        }
      }
    })();

    inFlightGstDocumentJobs.set(jobKey, jobPromise);
    try {
      return await jobPromise;
    } finally {
      inFlightGstDocumentJobs.delete(jobKey);
    }
  }

  public static async ensureGstInvoicePng(
    businessId: string,
    invoiceId: string
  ): Promise<{ pngBuffer: Buffer; filename: string; pageCount?: number }> {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    const revisionNumber = invoice.revisionNumber || 1;
    const isDraft = invoice.status === 'DRAFT';

    const artifact = await this.ensureGstInvoicePdf(businessId, invoiceId, { forceRegenerate: true });
    if ((artifact.pageCount || 1) > 1) {
      throw new AppError(
        'Multi-page GST invoices must be downloaded as complete PDF',
        400,
        'GST_MULTIPAGE_PNG_UNSUPPORTED'
      );
    }

    let pngBuffer = artifact.pngBuffer;
    if (!pngBuffer && !isDraft) {
      pngBuffer =
        (await readVerifiedLocalGstCache(
          businessId,
          invoice._id.toString(),
          revisionNumber,
          GST_TEMPLATE_VERSION,
          null,
          'png'
        )) || undefined;
    }
    if (!pngBuffer) {
      throw new AppError('GST invoice image preview is not available', 500, 'GST_PNG_NOT_AVAILABLE');
    }

    return {
      pngBuffer,
      filename: artifact.filename.replace(/\.pdf$/i, '.png'),
      pageCount: artifact.pageCount,
    };
  }

  public static async retryPdfGeneration(
    businessId: string,
    invoiceId: string,
    actorId?: Types.ObjectId | string
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (invoice.status === 'DRAFT') {
      throw new AppError(
        'Draft GST invoices do not persist official PDF documents. Finalize the invoice first.',
        400,
        'INVOICE_NOT_EDITABLE'
      );
    }

    const artifact = await this.ensureGstInvoicePdf(businessId, invoiceId, { forceRegenerate: true });
    const updatedInvoice = await this.getGstInvoiceById(businessId, invoiceId);

    if (actorId) {
      await AuditLog.create({
        businessId,
        actorId,
        action: 'GST_PDF_REGENERATED',
        entity: 'INVOICE',
        entityId: updatedInvoice._id,
        previousState: null,
        newState: {
          revisionNumber: artifact.revisionNumber,
          templateVersion: artifact.templateVersion,
          checksum: artifact.checksum,
          pdfStatus: updatedInvoice.document?.pdf?.status || 'READY',
        },
        metadata: { invoiceNumber: updatedInvoice.invoiceNumber },
        timestamp: new Date(),
      }).catch(() => {});
    }

    return {
      document: updatedInvoice.document,
      pdf: updatedInvoice.document?.pdf,
      snapshot: updatedInvoice.document?.snapshot,
      revisionNumber: artifact.revisionNumber,
      checksum: artifact.checksum,
    };
  }

  public static async enableShareLink(
    businessId: string,
    invoiceId: string,
    actorId?: Types.ObjectId | string,
    expiresAtInput?: string | Date | null
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);
    if (invoice.status === 'DRAFT') {
      throw new AppError('Draft GST invoices cannot be shared publicly', 400, 'INVOICE_NOT_EDITABLE');
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    let expiresAt: Date | null = null;
    if (expiresAtInput) {
      const parsed = new Date(expiresAtInput);
      if (Number.isNaN(parsed.getTime())) {
        throw new AppError('Invalid share link expiry date', 400, 'VALIDATION_ERROR');
      }
      expiresAt = parsed;
    }

    const createdAt = new Date();
    await Invoice.updateOne(
      { _id: invoice._id, businessId, invoiceType: 'GST' },
      {
        $set: {
          publicAccess: {
            enabled: true,
            tokenHash,
            createdAt,
            expiresAt,
          },
        },
      }
    );

    if (actorId) {
      await AuditLog.create({
        businessId,
        actorId,
        action: 'GST_SHARE_LINK_ENABLED',
        entity: 'INVOICE',
        entityId: invoice._id,
        previousState: { enabled: Boolean(invoice.publicAccess?.enabled) },
        newState: { enabled: true, expiresAt },
        metadata: { invoiceNumber: invoice.invoiceNumber },
        timestamp: new Date(),
      }).catch(() => {});
    }

    const shareUrl = `${env.FRONTEND_URL}/share/${rawToken}`;
    return {
      shareUrl,
      token: rawToken,
      expiresAt,
      createdAt,
    };
  }

  public static async disableShareLink(
    businessId: string,
    invoiceId: string,
    actorId?: Types.ObjectId | string
  ) {
    const invoice = await this.getGstInvoiceById(businessId, invoiceId);

    await Invoice.updateOne(
      { _id: invoice._id, businessId, invoiceType: 'GST' },
      {
        $set: {
          publicAccess: {
            enabled: false,
            tokenHash: null,
            createdAt: null,
            expiresAt: null,
          },
        },
      }
    );

    if (actorId) {
      await AuditLog.create({
        businessId,
        actorId,
        action: 'GST_SHARE_LINK_DISABLED',
        entity: 'INVOICE',
        entityId: invoice._id,
        previousState: { enabled: Boolean(invoice.publicAccess?.enabled) },
        newState: { enabled: false },
        metadata: { invoiceNumber: invoice.invoiceNumber },
        timestamp: new Date(),
      }).catch(() => {});
    }

    return {
      message: 'Public share link disabled',
    };
  }

  public static async resolvePublicGstInvoiceByToken(token: string): Promise<IInvoice> {
    if (!token || !token.trim()) {
      throw new AppError('Token is required', 400, 'VALIDATION_ERROR');
    }

    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const invoice = await Invoice.findOne({
      invoiceType: 'GST',
      'publicAccess.tokenHash': tokenHash,
      'publicAccess.enabled': true,
    });

    if (!invoice) {
      throw new AppError('Public invoice not found or link disabled', 404, 'PUBLIC_INVOICE_NOT_FOUND');
    }

    if (invoice.publicAccess?.expiresAt && new Date() > new Date(invoice.publicAccess.expiresAt)) {
      throw new AppError('This bill link has expired', 400, 'PUBLIC_LINK_EXPIRED');
    }

    if (invoice.status === 'DRAFT') {
      throw new AppError('Draft invoices cannot be accessed publicly', 400, 'INVOICE_NOT_EDITABLE');
    }

    return invoice;
  }

  public static async getPublicGstInvoiceData(token: string) {
    const invoice = await this.resolvePublicGstInvoiceByToken(token);
    const preview = this.buildGstPreviewDto(invoice);
    const encodedToken = encodeURIComponent(token);

    const tokenizeAsset = (asset: any, kind: 'logo' | 'stamp' | 'signature') => {
      if (!asset?.secureUrl) return asset;
      if (String(asset.secureUrl).includes('/authenticated/')) {
        return {
          ...asset,
          cloudinaryPublicId: null,
          secureUrl: `/api/public/invoices/${encodedToken}/asset/${kind}`,
        };
      }
      return { ...asset, cloudinaryPublicId: null };
    };

    const sanitizedAssets = {
      logo: tokenizeAsset(preview.assets?.logo, 'logo'),
      stamp: tokenizeAsset(preview.assets?.stamp, 'stamp'),
      signature: tokenizeAsset(preview.assets?.signature, 'signature'),
    };
    preview.assets = sanitizedAssets;

    return {
      invoice: {
        id: invoice._id.toString(),
        invoiceType: 'GST' as const,
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate ?? null,
        financialYear: invoice.financialYear ?? null,
        status: invoice.status,
        supplyType: invoice.supplyType || 'INTRA_STATE',
        placeOfSupply: preview.invoice.placeOfSupply,
        business: preview.business,
        customer: preview.customer,
        bankDetails: preview.bankDetails,
        items: preview.items,
        gstSummary: preview.gstSummary,
        totals: preview.totals,
        amountInWords: preview.invoice.amountInWords,
        totalTaxInWords: preview.invoice.totalTaxInWords,
        paymentTerms: preview.invoice.paymentTerms,
        termsAndConditions: preview.invoice.termsAndConditions,
        notes: preview.invoice.notes,
        assets: sanitizedAssets,
        paymentSummary: preview.paymentSummary,
        pdfUrl: `/api/public/invoices/${encodedToken}/pdf`,
        snapshotUrl: `/api/public/invoices/${encodedToken}/png`,
        currency: invoice.currency || 'INR',
        preview,
      },
    };
  }

  public static async downloadPublicGstPdf(token: string): Promise<GeneratedGstDocumentArtifact> {
    const invoice = await this.resolvePublicGstInvoiceByToken(token);
    return this.ensureGstInvoicePdf(invoice.businessId.toString(), invoice._id.toString());
  }

  public static async downloadPublicGstPng(token: string) {
    const invoice = await this.resolvePublicGstInvoiceByToken(token);
    return this.ensureGstInvoicePng(invoice.businessId.toString(), invoice._id.toString());
  }
}
