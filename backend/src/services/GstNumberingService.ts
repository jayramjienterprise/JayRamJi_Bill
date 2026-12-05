import mongoose, { ClientSession } from 'mongoose';
import { Business, IBusiness } from '../database/models/Business';
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence, IInvoiceSequence } from '../database/models/InvoiceSequence';
import { AppError } from '../middleware/errorHandler';

export const GST_SEQUENCE_KEY = 'GST_INVOICE';
export const NORMAL_SEQUENCE_KEY = 'INVOICE';
export const GST_NUMBER_PAD_LENGTH = 6;
export const GST_MAX_SEQUENCE_NUMBER = 999999;
export const MAX_GST_INVOICE_NUMBER_LENGTH = 16;
export const MAX_GST_PREFIX_LENGTH = MAX_GST_INVOICE_NUMBER_LENGTH - 1 - GST_NUMBER_PAD_LENGTH; // 9 chars
export const DEFAULT_GENERIC_GST_PREFIX = 'GST';

export interface InitGstSequenceParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  initialNextNumber?: number;
  session?: ClientSession | null;
}

export interface PeekGstNumberParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  session?: ClientSession | null;
}

export interface AllocateGstNumberParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  initialNextNumber?: number;
  session?: ClientSession | null;
}

export class GstNumberingService {
  /**
   * Validates a GST invoice prefix against character and 16-char total length constraints.
   */
  public static validateGstPrefix(rawPrefix: string): string {
    const normalized = String(rawPrefix || '').trim().toUpperCase();
    if (!normalized) {
      throw new AppError('GST invoice prefix cannot be empty', 400, 'INVALID_GST_PREFIX');
    }
    if (!/^[A-Z0-9][A-Z0-9-]*$/.test(normalized) || normalized.endsWith('-')) {
      throw new AppError(
        'GST invoice prefix must start with alphanumeric character and contain only A-Z, 0-9, or internal hyphens',
        400,
        'INVALID_GST_PREFIX'
      );
    }
    if (normalized.length > MAX_GST_PREFIX_LENGTH) {
      throw new AppError(
        `GST invoice prefix "${normalized}" exceeds maximum length of ${MAX_GST_PREFIX_LENGTH} characters`,
        400,
        'INVALID_GST_PREFIX'
      );
    }
    return normalized;
  }

  /**
   * Resolves the GST prefix for a business.
   * - Explicit override or business.invoiceSettings.gstPrefix takes precedence.
   * - Derives `${prefix}-GST` from a custom non-default normal prefix.
   * - Never automatically assigns "JRE-GST" to other businesses using the schema default "JRE" prefix.
   */
  public static resolveGstPrefix(business: Pick<IBusiness, 'invoiceSettings'>, overridePrefix?: string): string {
    if (overridePrefix !== undefined && overridePrefix !== null && String(overridePrefix).trim() !== '') {
      return this.validateGstPrefix(overridePrefix);
    }

    const configuredGstPrefix = business.invoiceSettings?.gstPrefix;
    if (configuredGstPrefix && configuredGstPrefix.trim() !== '') {
      return this.validateGstPrefix(configuredGstPrefix);
    }

    const basePrefix = (business.invoiceSettings?.prefix || '').trim().toUpperCase();
    if (basePrefix && basePrefix !== 'JRE') {
      return this.validateGstPrefix(`${basePrefix}-GST`);
    }

    return DEFAULT_GENERIC_GST_PREFIX;
  }

  /**
   * Formats a numeric sequence into <PREFIX>-<6-digit padded> and validates total length.
   */
  public static formatInvoiceNumber(prefix: string, sequenceNumber: number): string {
    const validPrefix = this.validateGstPrefix(prefix);
    if (!Number.isInteger(sequenceNumber) || sequenceNumber < 1) {
      throw new AppError('GST sequence number must be a positive integer', 400, 'INVALID_SEQUENCE_NUMBER');
    }
    if (sequenceNumber > GST_MAX_SEQUENCE_NUMBER) {
      throw new AppError(
        `GST invoice sequence overflow: ${sequenceNumber} exceeds maximum ${GST_MAX_SEQUENCE_NUMBER}`,
        409,
        'GST_SEQUENCE_OVERFLOW'
      );
    }

    const padded = String(sequenceNumber).padStart(GST_NUMBER_PAD_LENGTH, '0');
    const formatted = `${validPrefix}-${padded}`;
    if (formatted.length > MAX_GST_INVOICE_NUMBER_LENGTH) {
      throw new AppError(
        `Generated GST invoice number "${formatted}" exceeds maximum length of ${MAX_GST_INVOICE_NUMBER_LENGTH} characters`,
        400,
        'INVALID_GST_INVOICE_NUMBER'
      );
    }
    return formatted;
  }

  /**
   * Validates a complete GST invoice number string.
   */
  public static validateInvoiceNumber(invoiceNumber: string, expectedPrefix?: string): string {
    const normalized = String(invoiceNumber || '').trim().toUpperCase();
    if (!normalized) {
      throw new AppError('GST invoice number cannot be empty', 400, 'INVALID_GST_INVOICE_NUMBER');
    }
    if (normalized.length > MAX_GST_INVOICE_NUMBER_LENGTH) {
      throw new AppError(
        `GST invoice number exceeds maximum length of ${MAX_GST_INVOICE_NUMBER_LENGTH} characters`,
        400,
        'INVALID_GST_INVOICE_NUMBER'
      );
    }

    const match = normalized.match(/^([A-Z0-9][A-Z0-9-]*)-(\d{6})$/);
    if (!match) {
      throw new AppError(
        'GST invoice number must match <PREFIX>-<6-DIGIT-NUMBER> format',
        400,
        'INVALID_GST_INVOICE_NUMBER'
      );
    }

    const [, prefixPart, numPart] = match;
    const numericVal = parseInt(numPart, 10);
    if (numericVal < 1 || numericVal > GST_MAX_SEQUENCE_NUMBER) {
      throw new AppError('GST invoice sequence number out of valid bounds', 400, 'INVALID_GST_INVOICE_NUMBER');
    }

    if (expectedPrefix) {
      const validExpected = this.validateGstPrefix(expectedPrefix);
      if (prefixPart !== validExpected) {
        throw new AppError(
          `GST invoice number prefix "${prefixPart}" does not match expected "${validExpected}"`,
          400,
          'INVALID_GST_INVOICE_NUMBER'
        );
      }
    }

    return normalized;
  }

  /**
   * Scans existing GST invoices (including FINALIZED and CANCELLED) for the highest numeric suffix.
   * Ignores NORMAL invoices completely.
   */
  public static async getMaxExistingGstNumber(
    businessId: string | mongoose.Types.ObjectId,
    session?: ClientSession | null
  ): Promise<number> {
    const query = Invoice.find({
      businessId,
      invoiceType: 'GST',
      invoiceNumber: { $ne: null },
    }).select('invoiceNumber');

    if (session) {
      query.session(session);
    }

    const gstInvoices = await query;
    let maxFound = 0;

    for (const inv of gstInvoices) {
      if (!inv.invoiceNumber) continue;
      const match = inv.invoiceNumber.match(/(\d+)$/);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (!isNaN(parsed) && parsed > maxFound) {
          maxFound = parsed;
        }
      }
    }

    return maxFound;
  }

  /**
   * Idempotently initializes the GST_INVOICE sequence for a business.
   * - Never resets or decreases an existing counter.
   * - Respects existing GST invoice numbers (including cancelled ones).
   * - Safe under concurrent initialization requests.
   */
  public static async initializeSequence(params: InitGstSequenceParams): Promise<IInvoiceSequence> {
    const { businessId, prefix: overridePrefix, initialNextNumber = 1, session = null } = params;

    if (!Number.isInteger(initialNextNumber) || initialNextNumber < 1) {
      throw new AppError('initialNextNumber must be a positive integer', 400, 'INVALID_SEQUENCE_NUMBER');
    }
    if (initialNextNumber > GST_MAX_SEQUENCE_NUMBER) {
      throw new AppError(
        `initialNextNumber ${initialNextNumber} exceeds maximum ${GST_MAX_SEQUENCE_NUMBER}`,
        400,
        'GST_SEQUENCE_OVERFLOW'
      );
    }

    const businessQuery = Business.findById(businessId);
    if (session) businessQuery.session(session);
    const business = await businessQuery;
    if (!business) {
      throw new AppError('Business not found for GST sequence initialization', 404, 'NOT_FOUND');
    }

    const resolvedPrefix = this.resolveGstPrefix(business, overridePrefix);
    const maxExisting = await this.getMaxExistingGstNumber(businessId, session);
    const safeInitialNext = Math.max(initialNextNumber, maxExisting + 1);

    if (safeInitialNext > GST_MAX_SEQUENCE_NUMBER) {
      throw new AppError(
        `GST invoice sequence overflow: next number ${safeInitialNext} exceeds ${GST_MAX_SEQUENCE_NUMBER}`,
        409,
        'GST_SEQUENCE_OVERFLOW'
      );
    }

    let seq: IInvoiceSequence | null = null;
    try {
      seq = await InvoiceSequence.findOneAndUpdate(
        { businessId, key: GST_SEQUENCE_KEY },
        {
          $setOnInsert: {
            businessId,
            key: GST_SEQUENCE_KEY,
            prefix: resolvedPrefix,
            nextNumber: safeInitialNext,
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session: session || undefined,
        }
      );
    } catch (err: any) {
      // Handle race condition when two concurrent upserts collide on unique index { businessId, key }
      if (err?.code === 11000) {
        const findQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
        if (session) findQuery.session(session);
        seq = await findQuery;
      } else {
        throw err;
      }
    }

    if (!seq) {
      throw new AppError('Failed to initialize GST invoice sequence', 500, 'SEQUENCE_INIT_FAILED');
    }

    let finalSeq: IInvoiceSequence = seq;

    // Ensure existing counter is never behind existing GST invoices (never decrease, only advance if needed)
    if (finalSeq.nextNumber <= maxExisting) {
      const minSafeNext = maxExisting + 1;
      if (minSafeNext > GST_MAX_SEQUENCE_NUMBER) {
        throw new AppError('GST invoice sequence overflow', 409, 'GST_SEQUENCE_OVERFLOW');
      }

      const bumped = await InvoiceSequence.findOneAndUpdate(
        { businessId, key: GST_SEQUENCE_KEY, nextNumber: { $lte: maxExisting } },
        { $set: { nextNumber: minSafeNext } },
        { new: true, session: session || undefined }
      );
      if (bumped) {
        finalSeq = bumped;
      } else {
        const refetch = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
        if (session) refetch.session(session);
        const latest = await refetch;
        if (latest) finalSeq = latest;
      }
    }

    return finalSeq;
  }

  /**
   * Returns a non-binding preview of the next GST invoice number without mutating DB state.
   */
  public static async peekNextNumber(params: PeekGstNumberParams): Promise<{
    invoiceNumber: string;
    nextNumber: number;
    prefix: string;
    isInitialized: boolean;
  }> {
    const { businessId, prefix: overridePrefix, session = null } = params;

    const businessQuery = Business.findById(businessId);
    if (session) businessQuery.session(session);
    const business = await businessQuery;
    if (!business) {
      throw new AppError('Business not found', 404, 'NOT_FOUND');
    }

    const seqQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
    if (session) seqQuery.session(session);
    const seq = await seqQuery;

    const effectivePrefix = seq
      ? this.validateGstPrefix(overridePrefix || seq.prefix)
      : this.resolveGstPrefix(business, overridePrefix);

    const maxExisting = await this.getMaxExistingGstNumber(businessId, session);
    const candidateNum = Math.max(seq ? seq.nextNumber : 1, maxExisting + 1);
    const invoiceNumber = this.formatInvoiceNumber(effectivePrefix, candidateNum);

    return {
      invoiceNumber,
      nextNumber: candidateNum,
      prefix: effectivePrefix,
      isInitialized: Boolean(seq),
    };
  }

  /**
   * Atomically allocates and consumes the next GST invoice number for finalization.
   * Safe under concurrent calls; never touches the NORMAL "INVOICE" sequence.
   */
  public static async allocateNextNumber(params: AllocateGstNumberParams): Promise<{
    invoiceNumber: string;
    sequenceNumber: number;
    prefix: string;
  }> {
    const { businessId, prefix: overridePrefix, initialNextNumber = 1, session = null } = params;

    // Ensure sequence record exists before atomic increment
    let seqCheckQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
    if (session) seqCheckQuery.session(session);
    let existingSeq = await seqCheckQuery;

    if (!existingSeq) {
      existingSeq = await this.initializeSequence({
        businessId,
        prefix: overridePrefix,
        initialNextNumber,
        session,
      });
    }

    const maxAttempts = 25;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const incremented = await InvoiceSequence.findOneAndUpdate(
        {
          businessId,
          key: GST_SEQUENCE_KEY,
          nextNumber: { $lte: GST_MAX_SEQUENCE_NUMBER },
        },
        { $inc: { nextNumber: 1 } },
        { new: true, session: session || undefined }
      );

      if (!incremented) {
        const currentQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
        if (session) currentQuery.session(session);
        const current = await currentQuery;
        if (current && current.nextNumber > GST_MAX_SEQUENCE_NUMBER) {
          throw new AppError(
            `GST invoice sequence overflow: counter reached ${current.nextNumber} (max ${GST_MAX_SEQUENCE_NUMBER})`,
            409,
            'GST_SEQUENCE_OVERFLOW'
          );
        }
        throw new AppError('Failed to allocate GST invoice number', 500, 'SEQUENCE_ALLOCATION_FAILED');
      }

      const allocatedNum = incremented.nextNumber - 1;
      const effectivePrefix = overridePrefix ? this.validateGstPrefix(overridePrefix) : incremented.prefix;
      const candidateNumber = this.formatInvoiceNumber(effectivePrefix, allocatedNum);

      // Guard against manually assigned/imported invoice numbers already occupying candidateNumber
      const conflictQuery = Invoice.exists({ businessId, invoiceNumber: candidateNumber });
      if (session) conflictQuery.session(session);
      const conflict = await conflictQuery;

      if (!conflict) {
        return {
          invoiceNumber: candidateNumber,
          sequenceNumber: allocatedNum,
          prefix: effectivePrefix,
        };
      }
    }

    throw new AppError(
      'Unable to allocate a unique GST invoice number after multiple attempts',
      409,
      'GST_SEQUENCE_ALLOCATION_EXHAUSTED'
    );
  }
}

export default GstNumberingService;
