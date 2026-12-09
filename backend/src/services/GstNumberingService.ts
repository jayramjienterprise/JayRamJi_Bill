import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import { Business, IBusiness } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence, IInvoiceSequence } from '../database/models/InvoiceSequence';
import { AppError } from '../middleware/errorHandler';
import { executeWithOptionalTransaction } from '../utils/mongo-transaction';
import { recordAuditLogSafely } from '../utils/audit-logger';

const GST_SERIES_LOCK_TTL_MS = 10_000;

export const GST_SEQUENCE_KEY = 'GST_INVOICE';
export const NORMAL_SEQUENCE_KEY = 'INVOICE';
export const GST_NUMBER_PAD_LENGTH = 4;
export const DEFAULT_MANUAL_GST_PAD_LENGTH = 4;
export const MIN_GST_PAD_LENGTH = 4;
export const MAX_GST_PAD_LENGTH = 4;
export const GST_MAX_SEQUENCE_NUMBER = 9999;
export const MAX_GST_INVOICE_NUMBER_LENGTH = 16;
export const MAX_GST_PREFIX_LENGTH = 9; // Supports 1..9 char prefix + "-" + 4 digits (<= 14 <= 16)
export const DEFAULT_GENERIC_GST_PREFIX = 'GST';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface InitGstSequenceParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  initialNextNumber?: number;
  padLength?: number;
  session?: ClientSession | null;
}

export interface PeekGstNumberParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  padLength?: number;
  session?: ClientSession | null;
}

export interface AllocateGstNumberParams {
  businessId: string | mongoose.Types.ObjectId;
  prefix?: string;
  initialNextNumber?: number;
  padLength?: number;
  session?: ClientSession | null;
}

export interface UpdateManualGstSeriesParams {
  businessId: string | mongoose.Types.ObjectId;
  gstPrefix: string;
  nextNumber: number;
  padLength?: number;
  actorId?: string | mongoose.Types.ObjectId;
  session?: ClientSession | null;
}

export class GstNumberingService {
  /**
   * Validates a GST invoice prefix against character and 16-char total length constraints.
   */
  public static validateGstPrefix(rawPrefix: string): string {
    const normalized = String(rawPrefix || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
    if (!normalized) {
      throw new AppError('GST invoice prefix cannot be empty', 400, 'INVALID_GST_PREFIX');
    }
    if (!/^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/.test(normalized)) {
      throw new AppError(
        'GST invoice prefix must start and end with alphanumeric characters and contain only A-Z, 0-9, spaces, or single hyphens',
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

  public static resolveDefaultPadLength(
    _business: Pick<IBusiness, 'invoiceSettings'>,
    _resolvedPrefix: string,
    explicitPadLength?: number
  ): number {
    if (explicitPadLength !== undefined && explicitPadLength !== null) {
      if (
        !Number.isInteger(explicitPadLength) ||
        explicitPadLength < MIN_GST_PAD_LENGTH ||
        explicitPadLength > MAX_GST_PAD_LENGTH
      ) {
        throw new AppError(
          `GST sequence padding must be ${GST_NUMBER_PAD_LENGTH} digits`,
          400,
          'INVALID_GST_PAD_LENGTH'
        );
      }
      return explicitPadLength;
    }

    return GST_NUMBER_PAD_LENGTH;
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
   * Formats a numeric sequence into <PREFIX>-<padded> and validates total length.
   */
  public static formatInvoiceNumber(
    prefix: string,
    sequenceNumber: number,
    padLength = GST_NUMBER_PAD_LENGTH
  ): string {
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

    const effectivePad =
      Number.isInteger(padLength) && padLength >= MIN_GST_PAD_LENGTH && padLength <= MAX_GST_PAD_LENGTH
        ? padLength
        : GST_NUMBER_PAD_LENGTH;
    const padded = String(sequenceNumber).padStart(effectivePad, '0');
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
    const normalized = String(invoiceNumber || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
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

    const match = normalized.match(/^([A-Z0-9]+(?:[ -][A-Z0-9]+)*)-(\d{4,6})$/);
    if (!match) {
      throw new AppError(
        'GST invoice number must match <PREFIX>-<4-TO-6-DIGIT-NUMBER> format',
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
   * When prefixFilter is supplied, only scans invoices sharing that exact prefix so manual series switches remain clean.
   * Ignores NORMAL invoices completely.
   */
  public static async getMaxExistingGstNumber(
    businessId: string | mongoose.Types.ObjectId,
    session?: ClientSession | null,
    prefixFilter?: string
  ): Promise<number> {
    const filter: Record<string, any> = {
      businessId,
      invoiceType: 'GST',
      invoiceNumber: { $ne: null },
    };

    if (prefixFilter) {
      const normalizedPrefix = this.validateGstPrefix(prefixFilter);
      filter.invoiceNumber = new RegExp(`^${escapeRegExp(normalizedPrefix)}-\\d+$`, 'i');
    }

    const query = Invoice.find(filter).select('invoiceNumber');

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
    const { businessId, prefix: overridePrefix, initialNextNumber = 1, padLength: explicitPadLength, session = null } = params;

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
    const effectivePadLength = this.resolveDefaultPadLength(business, resolvedPrefix, explicitPadLength);
    const maxExisting = await this.getMaxExistingGstNumber(businessId, session, resolvedPrefix);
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
            padLength: effectivePadLength,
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

    // Ensure existing counter is never behind existing GST invoices for this prefix (never decrease, only advance if needed)
    const seqPrefix = this.validateGstPrefix(finalSeq.prefix);
    const maxForSeqPrefix =
      seqPrefix === resolvedPrefix
        ? maxExisting
        : await this.getMaxExistingGstNumber(businessId, session, seqPrefix);

    if (finalSeq.nextNumber <= maxForSeqPrefix) {
      const minSafeNext = maxForSeqPrefix + 1;
      if (minSafeNext > GST_MAX_SEQUENCE_NUMBER) {
        throw new AppError('GST invoice sequence overflow', 409, 'GST_SEQUENCE_OVERFLOW');
      }

      const bumped = await InvoiceSequence.findOneAndUpdate(
        { businessId, key: GST_SEQUENCE_KEY, nextNumber: { $lte: maxForSeqPrefix } },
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
   * Acquires an atomic, fenced per-business lock for GST series configuration updates and allocations
   * so simultaneous prefix/counter updates and invoice finalizations cannot interleave or produce duplicates.
   */
  private static async withGstSeriesLock<T>(
    businessId: string | mongoose.Types.ObjectId,
    session: ClientSession | null | undefined,
    fn: (lockOperationId: string) => Promise<T>
  ): Promise<T> {
    if (session) {
      return fn(crypto.randomUUID());
    }

    const operationId = crypto.randomUUID();
    const maxWaitAttempts = 30;
    let acquiredBusiness: IBusiness | null = null;

    for (let attempt = 0; attempt < maxWaitAttempts; attempt++) {
      const now = new Date();
      const lockExpiresAt = new Date(now.getTime() + GST_SERIES_LOCK_TTL_MS);

      acquiredBusiness = await Business.findOneAndUpdate(
        {
          _id: businessId,
          $or: [
            { gstSeriesLock: { $exists: false } },
            { gstSeriesLock: null },
            { 'gstSeriesLock.lockExpiresAt': null },
            { 'gstSeriesLock.lockExpiresAt': { $lt: now } },
          ],
        },
        {
          $set: {
            'gstSeriesLock.operationId': operationId,
            'gstSeriesLock.lockExpiresAt': lockExpiresAt,
          },
        },
        { new: true }
      );

      if (acquiredBusiness) {
        // Also fence existing InvoiceSequence doc so concurrent allocateNextNumber loops cannot read mid-update config
        await InvoiceSequence.updateOne(
          { businessId, key: GST_SEQUENCE_KEY },
          {
            $set: {
              updatingOperationId: operationId,
              updatingLockExpiresAt: lockExpiresAt,
            },
          }
        ).catch(() => {});
        break;
      }

      const exists = await Business.exists({ _id: businessId });
      if (!exists) {
        throw new AppError('Business not found', 404, 'NOT_FOUND');
      }

      const delayMs = 15 + Math.floor(Math.random() * 25);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (!acquiredBusiness) {
      throw new AppError(
        'Concurrent GST numbering operation in progress. Please retry momentarily.',
        409,
        'GST_SERIES_LOCK_BUSY'
      );
    }

    try {
      return await fn(operationId);
    } finally {
      await Promise.all([
        InvoiceSequence.updateOne(
          { businessId, key: GST_SEQUENCE_KEY, updatingOperationId: operationId },
          { $set: { updatingOperationId: null, updatingLockExpiresAt: null } }
        ).catch(() => {}),
        Business.updateOne(
          { _id: businessId, 'gstSeriesLock.operationId': operationId },
          {
            $set: {
              'gstSeriesLock.operationId': null,
              'gstSeriesLock.lockExpiresAt': null,
            },
          }
        ).catch(() => {}),
      ]);
    }
  }

  private static async hasConflictingInvoiceNumber(
    businessId: string | mongoose.Types.ObjectId,
    prefix: string,
    sequenceNum: number,
    exactFormatted: string,
    session: ClientSession | null = null
  ): Promise<boolean> {
    const numPattern = new RegExp(`^${escapeRegExp(prefix)}-0*${sequenceNum}$`, 'i');
    const query = Invoice.exists({
      businessId,
      $or: [{ invoiceNumber: exactFormatted }, { invoiceNumber: { $regex: numPattern } }],
    });
    if (session) query.session(session);
    const conflict = await query;
    return Boolean(conflict);
  }

  /**
   * Manually updates the GST invoice prefix, padding, and starting/next sequence counter from Business Settings.
   * Prevents collisions with existing invoice numbers while permitting clean resets under a new prefix.
   */
  public static async updateManualSeries(params: UpdateManualGstSeriesParams): Promise<{
    prefix: string;
    nextNumber: number;
    padLength: number;
    nextInvoiceNumber: string;
  }> {
    const {
      businessId,
      gstPrefix,
      nextNumber,
      padLength = DEFAULT_MANUAL_GST_PAD_LENGTH,
      actorId,
      session = null,
    } = params;

    const validPrefix = this.validateGstPrefix(gstPrefix);
    if (!Number.isInteger(nextNumber) || nextNumber < 1 || nextNumber > GST_MAX_SEQUENCE_NUMBER) {
      throw new AppError(
        `Starting sequence number must be an integer between 1 and ${GST_MAX_SEQUENCE_NUMBER}`,
        400,
        'INVALID_SEQUENCE_NUMBER'
      );
    }
    if (
      !Number.isInteger(padLength) ||
      padLength < MIN_GST_PAD_LENGTH ||
      padLength > MAX_GST_PAD_LENGTH
    ) {
      throw new AppError(
        `GST number padding must be between ${MIN_GST_PAD_LENGTH} and ${MAX_GST_PAD_LENGTH} digits`,
        400,
        'INVALID_GST_PAD_LENGTH'
      );
    }

    return this.withGstSeriesLock(businessId, session, async (lockOperationId) => {
      const applySeriesUpdate = async (txSession: ClientSession | null) => {
        const maxExistingForPrefix = await this.getMaxExistingGstNumber(
          businessId,
          txSession,
          validPrefix
        );
        if (nextNumber <= maxExistingForPrefix) {
          const existingFormatted = this.formatInvoiceNumber(
            validPrefix,
            maxExistingForPrefix,
            padLength
          );
          throw new AppError(
            `Starting number ${nextNumber} conflicts with existing GST invoice "${existingFormatted}". Choose ${maxExistingForPrefix + 1} or higher, or enter a new prefix.`,
            409,
            'GST_SERIES_NUMBER_CONFLICT'
          );
        }

        const previewNumber = this.formatInvoiceNumber(validPrefix, nextNumber, padLength);
        const conflict = await this.hasConflictingInvoiceNumber(
          businessId,
          validPrefix,
          nextNumber,
          previewNumber,
          txSession
        );
        if (conflict) {
          throw new AppError(
            `Invoice number "${previewNumber}" already exists in this workspace`,
            409,
            'GST_SERIES_NUMBER_CONFLICT'
          );
        }

        const prevBusinessQuery = Business.findById(businessId).select('invoiceSettings');
        if (txSession) prevBusinessQuery.session(txSession);
        const prevBusiness = await prevBusinessQuery;
        if (!prevBusiness) {
          throw new AppError('Business not found', 404, 'NOT_FOUND');
        }

        const prevSeqQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
        if (txSession) prevSeqQuery.session(txSession);
        const prevSeq = await prevSeqQuery;

        await Business.findOneAndUpdate(
          session
            ? { _id: businessId }
            : { _id: businessId, 'gstSeriesLock.operationId': lockOperationId },
          {
            $set: {
              'invoiceSettings.gstPrefix': validPrefix,
              'invoiceSettings.gstNumberPadding': padLength,
            },
          },
          { new: true, runValidators: true, session: txSession || undefined }
        );

        await InvoiceSequence.findOneAndUpdate(
          { businessId, key: GST_SEQUENCE_KEY },
          {
            $set: {
              prefix: validPrefix,
              nextNumber,
              padLength,
              updatingOperationId: null,
              updatingLockExpiresAt: null,
            },
          },
          {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true,
            session: txSession || undefined,
          }
        );

        let effectiveActorId = actorId;
        if (!effectiveActorId) {
          const ownerMemberQ = BusinessMember.findOne({
            businessId,
            role: 'OWNER',
            status: 'ACTIVE',
          }).select('userId');
          if (txSession) ownerMemberQ.session(txSession);
          const ownerMember = await ownerMemberQ.lean<{ userId: mongoose.Types.ObjectId } | null>();
          effectiveActorId = ownerMember?.userId;
        }
        if (effectiveActorId) {
          await recordAuditLogSafely(
            {
              businessId,
              actorId: effectiveActorId,
              action: 'GST_SERIES_UPDATED',
              entity: 'BUSINESS',
              entityId: prevBusiness._id,
              eventKey: `GST_SERIES_UPDATED:${lockOperationId}`,
              previousState: {
                gstPrefix: prevSeq?.prefix || prevBusiness.invoiceSettings?.gstPrefix || null,
                nextNumber: prevSeq?.nextNumber ?? null,
                padLength: prevSeq?.padLength ?? prevBusiness.invoiceSettings?.gstNumberPadding ?? 4,
              },
              newState: {
                gstPrefix: validPrefix,
                nextNumber,
                padLength,
              },
              metadata: { nextInvoiceNumber: previewNumber, operationId: lockOperationId },
            },
            txSession
          );
        }

        return {
          prefix: validPrefix,
          nextNumber,
          padLength,
          nextInvoiceNumber: previewNumber,
        };
      };

      if (session) {
        return applySeriesUpdate(session);
      }
      const { result } = await executeWithOptionalTransaction(applySeriesUpdate);
      return result;
    });
  }

  /**
   * Returns a non-binding preview of the next GST invoice number without mutating DB state.
   */
  public static async peekNextNumber(params: PeekGstNumberParams): Promise<{
    invoiceNumber: string;
    nextNumber: number;
    prefix: string;
    padLength: number;
    isInitialized: boolean;
  }> {
    const { businessId, prefix: overridePrefix, padLength: explicitPadLength, session = null } = params;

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

    const effectivePadLength = this.resolveDefaultPadLength(
      business,
      effectivePrefix,
      explicitPadLength
    );

    const maxExisting = await this.getMaxExistingGstNumber(businessId, session, effectivePrefix);
    const candidateNum = Math.max(seq ? seq.nextNumber : 1, maxExisting + 1);
    const invoiceNumber = this.formatInvoiceNumber(effectivePrefix, candidateNum, effectivePadLength);

    return {
      invoiceNumber,
      nextNumber: candidateNum,
      prefix: effectivePrefix,
      padLength: effectivePadLength,
      isInitialized: Boolean(seq),
    };
  }

  private static async waitIfSeriesUpdateInProgress(
    businessId: string | mongoose.Types.ObjectId
  ): Promise<void> {
    for (let attempt = 0; attempt < 30; attempt++) {
      const [biz, seq] = await Promise.all([
        Business.findById(businessId).select('gstSeriesLock').lean<IBusiness | null>(),
        InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY })
          .select('updatingOperationId updatingLockExpiresAt')
          .lean<IInvoiceSequence | null>(),
      ]);
      const bizLockExp = biz?.gstSeriesLock?.lockExpiresAt
        ? new Date(biz.gstSeriesLock.lockExpiresAt).getTime()
        : 0;
      const seqLockExp = seq?.updatingLockExpiresAt
        ? new Date(seq.updatingLockExpiresAt).getTime()
        : 0;
      const bizBusy = Boolean(biz?.gstSeriesLock?.operationId && bizLockExp > Date.now());
      const seqBusy = Boolean(seq?.updatingOperationId && seqLockExp > Date.now());
      if (!bizBusy && !seqBusy) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }

  /**
   * Atomically allocates and consumes the next GST invoice number for finalization.
   * Safe under concurrent calls; waits cleanly if a manual series reconfiguration is mid-flight,
   * while executing parallel allocations via atomic single-document $inc without serial bottlenecks.
   */
  public static async allocateNextNumber(params: AllocateGstNumberParams): Promise<{
    invoiceNumber: string;
    sequenceNumber: number;
    prefix: string;
  }> {
    const {
      businessId,
      prefix: overridePrefix,
      initialNextNumber = 1,
      padLength: explicitPadLength,
      session = null,
    } = params;

    await this.waitIfSeriesUpdateInProgress(businessId);

    const businessQuery = Business.findById(businessId);
    if (session) businessQuery.session(session);
    const business = await businessQuery;
    if (!business) {
      throw new AppError('Business not found for GST number allocation', 404, 'NOT_FOUND');
    }

    // Ensure sequence record exists before atomic increment
    let seqCheckQuery = InvoiceSequence.findOne({ businessId, key: GST_SEQUENCE_KEY });
    if (session) seqCheckQuery.session(session);
    let existingSeq = await seqCheckQuery;

    if (!existingSeq) {
      existingSeq = await this.initializeSequence({
        businessId,
        prefix: overridePrefix,
        initialNextNumber,
        padLength: explicitPadLength,
        session,
      });
    }

    const maxAttempts = 30;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const now = new Date();
      const incremented = await InvoiceSequence.findOneAndUpdate(
        {
          businessId,
          key: GST_SEQUENCE_KEY,
          nextNumber: { $lte: GST_MAX_SEQUENCE_NUMBER },
          $or: [
            { updatingOperationId: null },
            { updatingOperationId: { $exists: false } },
            { updatingLockExpiresAt: { $lt: now } },
          ],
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
        if (attempt < maxAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          continue;
        }
        throw new AppError('Failed to allocate GST invoice number', 500, 'SEQUENCE_ALLOCATION_FAILED');
      }

      const allocatedNum = incremented.nextNumber - 1;
      const effectivePrefix = overridePrefix
        ? this.validateGstPrefix(overridePrefix)
        : incremented.prefix;
      const effectivePad = this.resolveDefaultPadLength(
        business,
        effectivePrefix,
        explicitPadLength !== undefined
          ? explicitPadLength
          : incremented.padLength === GST_NUMBER_PAD_LENGTH
            ? GST_NUMBER_PAD_LENGTH
            : undefined
      );
      const candidateNumber = this.formatInvoiceNumber(effectivePrefix, allocatedNum, effectivePad);

      // Guard against manually assigned/historical 6-digit invoice numbers already occupying this sequence
      const conflict = await this.hasConflictingInvoiceNumber(
        businessId,
        effectivePrefix,
        allocatedNum,
        candidateNumber,
        session
      );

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
