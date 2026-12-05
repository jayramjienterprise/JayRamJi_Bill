import { IGstSummaryItem, SupplyType } from '../database/models/Invoice';
import { AppError } from '../middleware/errorHandler';
import { convertNumberToWords, convertPaiseToWords } from '../utils/numberToWords';

export const DEFAULT_GST_RATE_BPS = 1800;
export const MAX_GST_RATE_BPS = 10000;
export const QUANTITY_SCALE = 1000n;
export const MAX_QUANTITY = 1_000_000;
export const MAX_QUANTITY_DECIMALS = 3;
export const RATE_BPS_SCALE = 10000n;
export const PAISE_PER_RUPEE = 100n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export interface GstCalculationItemInput {
  productId?: string | null;
  type?: 'PRODUCT' | 'SERVICE';
  description: string;
  hsnSac?: string | null;
  uom?: string;
  quantity: number;
  enteredUnitPriceMinor: number;
  gstRateBps?: number;
  priceIncludesGst?: boolean;
  section?: 'ITEM' | 'LABOUR' | 'PART';
}

export interface GstCalculationInput {
  supplyType: SupplyType;
  items: GstCalculationItemInput[];
  discount?: {
    type: 'NONE' | 'FIXED' | 'PERCENTAGE';
    value: number;
  };
}

export interface GstInvoiceTax {
  type: 'CGST' | 'SGST' | 'IGST';
  rateBps: number;
  amountMinor: number;
}

export interface CalculatedGstInvoiceItem {
  productId: string | null;
  type: 'PRODUCT' | 'SERVICE';
  description: string;
  hsnSac: string | null;
  uom: string;
  quantity: number;
  enteredUnitPriceMinor: number;
  unitPriceMinor: number;
  gstRateBps: number;
  priceIncludesGst: boolean;
  taxableAmountMinor: number;
  taxes: GstInvoiceTax[];
  taxAmountMinor: number;
  lineTotalMinor: number;
  section?: 'ITEM' | 'LABOUR' | 'PART';
}

export interface GstCalculationResult {
  items: CalculatedGstInvoiceItem[];
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxableAmountMinor: number;
    taxes: GstInvoiceTax[];
    taxTotalMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    currency: 'INR';
    gstSummary: IGstSummaryItem[];
  };
  amountInWords: string;
  gstMetadata: {
    totalTaxInWords: string;
  };
}

/**
 * Half-up integer division for BigInt values (numerator >= 0, denominator > 0).
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new AppError('Division denominator must be positive', 500, 'CALCULATION_ERROR');
  }
  if (numerator < 0n) {
    throw new AppError('Division numerator must be non-negative', 500, 'CALCULATION_ERROR');
  }
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

/**
 * Safely converts a BigInt monetary result back to a JavaScript safe integer Number.
 */
function toSafeStorageNumber(value: bigint, fieldName: string): number {
  if (value > MAX_SAFE_BIGINT || value < -MAX_SAFE_BIGINT) {
    throw new AppError(
      `Calculated ${fieldName} exceeds supported safe monetary storage bounds`,
      400,
      'MONETARY_OVERFLOW'
    );
  }
  return Number(value);
}

/**
 * Parses and validates quantity up to 3 decimal places without floating-point scaling drift.
 */
function parseScaledQuantity(quantity: unknown, index: number): bigint {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
    throw new AppError(`Item ${index + 1}: quantity must be a finite number`, 400, 'INVALID_QUANTITY');
  }
  if (quantity <= 0) {
    throw new AppError(`Item ${index + 1}: quantity must be greater than zero`, 400, 'INVALID_QUANTITY');
  }
  if (quantity > MAX_QUANTITY) {
    throw new AppError(
      `Item ${index + 1}: quantity exceeds maximum supported limit of ${MAX_QUANTITY}`,
      400,
      'INVALID_QUANTITY'
    );
  }

  const rawStr = quantity.toString();
  if (rawStr.includes('e') || rawStr.includes('E')) {
    throw new AppError(
      `Item ${index + 1}: quantity precision exceeds ${MAX_QUANTITY_DECIMALS} decimal places`,
      400,
      'INVALID_QUANTITY_PRECISION'
    );
  }

  const parts = rawStr.split('.');
  if (parts.length > 2) {
    throw new AppError(`Item ${index + 1}: invalid quantity format`, 400, 'INVALID_QUANTITY');
  }

  const intPart = parts[0];
  const fracPart = parts[1] || '';
  if (fracPart.length > MAX_QUANTITY_DECIMALS) {
    throw new AppError(
      `Item ${index + 1}: quantity cannot have more than ${MAX_QUANTITY_DECIMALS} decimal places`,
      400,
      'INVALID_QUANTITY_PRECISION'
    );
  }

  const scaled = BigInt(intPart) * QUANTITY_SCALE + BigInt(fracPart.padEnd(MAX_QUANTITY_DECIMALS, '0'));
  if (scaled <= 0n) {
    throw new AppError(`Item ${index + 1}: quantity must be greater than zero`, 400, 'INVALID_QUANTITY');
  }
  return scaled;
}

/**
 * Pure, deterministic GST sales invoice calculation engine.
 * Performs all intermediate arithmetic in exact scaled BigInt integer units
 * and validates safe integer bounds before returning paise Numbers.
 *
 * Future extension point for GST discounts:
 * - Discounts must reduce taxable value before GST (or proportionally allocate
 *   invoice-level discounts across GST rate slabs) and recompute taxes per slab.
 */
export class GstInvoiceCalculationService {
  public static calculate(input: GstCalculationInput): GstCalculationResult {
    if (!input || typeof input !== 'object') {
      throw new AppError('Calculation input is required', 400, 'VALIDATION_ERROR');
    }

    if (input.supplyType !== 'INTRA_STATE' && input.supplyType !== 'INTER_STATE') {
      throw new AppError(
        'supplyType must be explicitly specified as INTRA_STATE or INTER_STATE',
        400,
        'INVALID_SUPPLY_TYPE'
      );
    }

    if (input.discount !== undefined && input.discount !== null) {
      if (
        typeof input.discount !== 'object' ||
        (input.discount.type !== undefined && input.discount.type !== 'NONE') ||
        (input.discount.value !== undefined && input.discount.value !== 0)
      ) {
        throw new AppError(
          'Discounts are not supported in the initial GST invoice calculation engine',
          400,
          'UNSUPPORTED_GST_DISCOUNT'
        );
      }
    }

    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new AppError('GST invoice must contain at least one item', 400, 'EMPTY_ITEMS');
    }

    const calculatedItems: CalculatedGstInvoiceItem[] = [];
    const summaryAccumulator = new Map<
      number,
      {
        gstRateBps: number;
        taxableBig: bigint;
        cgstBig: bigint;
        sgstBig: bigint;
        igstBig: bigint;
        totalTaxBig: bigint;
        netBig: bigint;
      }
    >();
    const invoiceTaxAccumulator = new Map<string, { type: 'CGST' | 'SGST' | 'IGST'; rateBps: number; amountBig: bigint }>();

    let subtotalBig = 0n;
    let taxTotalBig = 0n;
    let preRoundTotalBig = 0n;

    for (let idx = 0; idx < input.items.length; idx++) {
      const rawItem = input.items[idx];
      if (!rawItem || typeof rawItem !== 'object') {
        throw new AppError(`Item ${idx + 1}: item payload must be an object`, 400, 'VALIDATION_ERROR');
      }

      if (typeof rawItem.description !== 'string' || rawItem.description.trim().length === 0) {
        throw new AppError(`Item ${idx + 1}: description is required`, 400, 'VALIDATION_ERROR');
      }

      const itemType: 'PRODUCT' | 'SERVICE' = rawItem.type === undefined ? 'PRODUCT' : rawItem.type;
      if (itemType !== 'PRODUCT' && itemType !== 'SERVICE') {
        throw new AppError(`Item ${idx + 1}: type must be PRODUCT or SERVICE`, 400, 'VALIDATION_ERROR');
      }

      if (rawItem.uom !== undefined && (typeof rawItem.uom !== 'string' || rawItem.uom.trim().length === 0)) {
        throw new AppError(`Item ${idx + 1}: uom must be a non-empty string`, 400, 'VALIDATION_ERROR');
      }
      const itemUom = rawItem.uom !== undefined ? rawItem.uom.trim() : 'NOS';

      if (
        rawItem.section !== undefined &&
        rawItem.section !== 'ITEM' &&
        rawItem.section !== 'LABOUR' &&
        rawItem.section !== 'PART'
      ) {
        throw new AppError(`Item ${idx + 1}: invalid section`, 400, 'VALIDATION_ERROR');
      }

      let hsnSac: string | null = null;
      if (rawItem.hsnSac !== undefined && rawItem.hsnSac !== null) {
        if (typeof rawItem.hsnSac !== 'string') {
          throw new AppError(`Item ${idx + 1}: hsnSac must be a string`, 400, 'VALIDATION_ERROR');
        }
        hsnSac = rawItem.hsnSac.trim();
      }

      let productId: string | null = null;
      if (rawItem.productId !== undefined && rawItem.productId !== null) {
        if (typeof rawItem.productId !== 'string') {
          throw new AppError(`Item ${idx + 1}: productId must be a string or null`, 400, 'VALIDATION_ERROR');
        }
        productId = rawItem.productId;
      }

      const scaledQty = parseScaledQuantity(rawItem.quantity, idx);

      if (
        typeof rawItem.enteredUnitPriceMinor !== 'number' ||
        !Number.isFinite(rawItem.enteredUnitPriceMinor) ||
        !Number.isSafeInteger(rawItem.enteredUnitPriceMinor) ||
        rawItem.enteredUnitPriceMinor < 0
      ) {
        throw new AppError(
          `Item ${idx + 1}: enteredUnitPriceMinor must be a non-negative safe integer in paise`,
          400,
          'INVALID_UNIT_PRICE'
        );
      }
      const normalizedEnteredPriceMinor =
        rawItem.enteredUnitPriceMinor === 0 ? 0 : rawItem.enteredUnitPriceMinor;
      const enteredPriceBig = BigInt(normalizedEnteredPriceMinor);

      // Default GST rate to 1800 bps (18%) ONLY when undefined/null — explicit 0 remains 0.
      const rawGstRateBps =
        rawItem.gstRateBps === undefined || rawItem.gstRateBps === null
          ? DEFAULT_GST_RATE_BPS
          : rawItem.gstRateBps;
      const effectiveGstRateBps = rawGstRateBps === 0 ? 0 : rawGstRateBps;

      if (
        typeof effectiveGstRateBps !== 'number' ||
        !Number.isFinite(effectiveGstRateBps) ||
        !Number.isSafeInteger(effectiveGstRateBps) ||
        effectiveGstRateBps < 0 ||
        effectiveGstRateBps > MAX_GST_RATE_BPS
      ) {
        throw new AppError(
          `Item ${idx + 1}: gstRateBps must be an integer between 0 and ${MAX_GST_RATE_BPS}`,
          400,
          'INVALID_GST_RATE'
        );
      }

      if (input.supplyType === 'INTRA_STATE' && effectiveGstRateBps % 2 !== 0) {
        throw new AppError(
          `Item ${idx + 1}: intra-state GST rate (${effectiveGstRateBps} bps) must be even so CGST and SGST rates split into exact basis points`,
          400,
          'UNSUPPORTED_INTRA_STATE_GST_RATE'
        );
      }

      // Default priceIncludesGst to false ONLY when undefined; reject non-boolean values
      let effectivePriceIncludesGst = false;
      if (rawItem.priceIncludesGst !== undefined) {
        if (typeof rawItem.priceIncludesGst !== 'boolean') {
          throw new AppError(
            `Item ${idx + 1}: priceIncludesGst must be a boolean`,
            400,
            'INVALID_PRICING_MODE'
          );
        }
        effectivePriceIncludesGst = rawItem.priceIncludesGst;
      }

      const rateBig = BigInt(effectiveGstRateBps);

      let exclusiveUnitRateBig: bigint;
      let taxableBig: bigint;
      let lineTaxBig: bigint;
      let lineTotalBig: bigint;

      if (effectivePriceIncludesGst) {
        const divisor = RATE_BPS_SCALE + rateBig;
        exclusiveUnitRateBig = divRoundHalfUp(enteredPriceBig * RATE_BPS_SCALE, divisor);
        const inclusiveLineAmountBig = divRoundHalfUp(scaledQty * enteredPriceBig, QUANTITY_SCALE);
        taxableBig = divRoundHalfUp(inclusiveLineAmountBig * RATE_BPS_SCALE, divisor);
        lineTaxBig = inclusiveLineAmountBig - taxableBig;
        lineTotalBig = inclusiveLineAmountBig;
      } else {
        exclusiveUnitRateBig = enteredPriceBig;
        taxableBig = divRoundHalfUp(scaledQty * enteredPriceBig, QUANTITY_SCALE);
        lineTaxBig = divRoundHalfUp(taxableBig * rateBig, RATE_BPS_SCALE);
        lineTotalBig = taxableBig + lineTaxBig;
      }

      // Tax component split (CGST/SGST vs IGST)
      let cgstBig = 0n;
      let sgstBig = 0n;
      let igstBig = 0n;
      const itemTaxes: GstInvoiceTax[] = [];

      if (lineTaxBig > 0n) {
        if (input.supplyType === 'INTER_STATE') {
          igstBig = lineTaxBig;
          const igstMinor = toSafeStorageNumber(igstBig, 'igstAmountMinor');
          itemTaxes.push({
            type: 'IGST',
            rateBps: effectiveGstRateBps,
            amountMinor: igstMinor,
          });
        } else {
          // Odd-paise deterministic policy: extra 1 paisa allocated to CGST, remainder to SGST
          cgstBig = (lineTaxBig + 1n) / 2n;
          sgstBig = lineTaxBig - cgstBig;
          const halfRateBps = effectiveGstRateBps / 2;
          itemTaxes.push(
            {
              type: 'CGST',
              rateBps: halfRateBps,
              amountMinor: toSafeStorageNumber(cgstBig, 'cgstAmountMinor'),
            },
            {
              type: 'SGST',
              rateBps: halfRateBps,
              amountMinor: toSafeStorageNumber(sgstBig, 'sgstAmountMinor'),
            }
          );
        }
      }

      for (const t of itemTaxes) {
        const key = `${t.type}:${t.rateBps}`;
        const existing = invoiceTaxAccumulator.get(key);
        if (existing) {
          existing.amountBig += BigInt(t.amountMinor);
        } else {
          invoiceTaxAccumulator.set(key, {
            type: t.type,
            rateBps: t.rateBps,
            amountBig: BigInt(t.amountMinor),
          });
        }
      }

      const existingSummary = summaryAccumulator.get(effectiveGstRateBps);
      if (existingSummary) {
        existingSummary.taxableBig += taxableBig;
        existingSummary.cgstBig += cgstBig;
        existingSummary.sgstBig += sgstBig;
        existingSummary.igstBig += igstBig;
        existingSummary.totalTaxBig += lineTaxBig;
        existingSummary.netBig += lineTotalBig;
      } else {
        summaryAccumulator.set(effectiveGstRateBps, {
          gstRateBps: effectiveGstRateBps,
          taxableBig,
          cgstBig,
          sgstBig,
          igstBig,
          totalTaxBig: lineTaxBig,
          netBig: lineTotalBig,
        });
      }

      subtotalBig += taxableBig;
      taxTotalBig += lineTaxBig;
      preRoundTotalBig += lineTotalBig;

      const calculatedItem: CalculatedGstInvoiceItem = {
        productId,
        type: itemType,
        description: rawItem.description.trim(),
        hsnSac,
        uom: itemUom,
        quantity: rawItem.quantity,
        enteredUnitPriceMinor: normalizedEnteredPriceMinor,
        unitPriceMinor: toSafeStorageNumber(exclusiveUnitRateBig, 'unitPriceMinor'),
        gstRateBps: effectiveGstRateBps,
        priceIncludesGst: effectivePriceIncludesGst,
        taxableAmountMinor: toSafeStorageNumber(taxableBig, 'taxableAmountMinor'),
        taxes: itemTaxes,
        taxAmountMinor: toSafeStorageNumber(lineTaxBig, 'taxAmountMinor'),
        lineTotalMinor: toSafeStorageNumber(lineTotalBig, 'lineTotalMinor'),
        ...(rawItem.section !== undefined ? { section: rawItem.section } : {}),
      };

      calculatedItems.push(calculatedItem);
    }

    // Single invoice-level round-off to nearest Rupee (nearest 100 paise)
    const grandTotalRupeesBig = divRoundHalfUp(preRoundTotalBig, PAISE_PER_RUPEE);
    const grandTotalBig = grandTotalRupeesBig * PAISE_PER_RUPEE;
    const roundingBig = grandTotalBig - preRoundTotalBig;

    const subtotalMinor = toSafeStorageNumber(subtotalBig, 'subtotalMinor');
    const taxTotalMinor = toSafeStorageNumber(taxTotalBig, 'taxTotalMinor');
    const grandTotalMinor = toSafeStorageNumber(grandTotalBig, 'grandTotalMinor');
    const roundingMinor = toSafeStorageNumber(roundingBig, 'roundingMinor');
    const grandTotalRupees = toSafeStorageNumber(grandTotalRupeesBig, 'grandTotalRupees');

    // Build sorted rate-wise GST summary
    const gstSummary: IGstSummaryItem[] = Array.from(summaryAccumulator.values())
      .sort((a, b) => a.gstRateBps - b.gstRateBps)
      .map((row) => {
        const hasTaxRate = row.gstRateBps > 0;
        const cgstRateBps = input.supplyType === 'INTRA_STATE' && hasTaxRate ? row.gstRateBps / 2 : 0;
        const sgstRateBps = input.supplyType === 'INTRA_STATE' && hasTaxRate ? row.gstRateBps / 2 : 0;
        const igstRateBps = input.supplyType === 'INTER_STATE' && hasTaxRate ? row.gstRateBps : 0;

        return {
          gstRateBps: row.gstRateBps,
          taxableAmountMinor: toSafeStorageNumber(row.taxableBig, 'gstSummary.taxableAmountMinor'),
          cgstRateBps,
          cgstAmountMinor: toSafeStorageNumber(row.cgstBig, 'gstSummary.cgstAmountMinor'),
          sgstRateBps,
          sgstAmountMinor: toSafeStorageNumber(row.sgstBig, 'gstSummary.sgstAmountMinor'),
          igstRateBps,
          igstAmountMinor: toSafeStorageNumber(row.igstBig, 'gstSummary.igstAmountMinor'),
          totalTaxMinor: toSafeStorageNumber(row.totalTaxBig, 'gstSummary.totalTaxMinor'),
          netAmountMinor: toSafeStorageNumber(row.netBig, 'gstSummary.netAmountMinor'),
        };
      });

    // Build deterministic invoice-level component taxes array
    const componentOrder: Record<string, number> = { CGST: 0, SGST: 1, IGST: 2 };
    const invoiceTaxes: GstInvoiceTax[] = Array.from(invoiceTaxAccumulator.values())
      .sort((a, b) => a.rateBps - b.rateBps || componentOrder[a.type] - componentOrder[b.type])
      .map((entry) => ({
        type: entry.type,
        rateBps: entry.rateBps,
        amountMinor: toSafeStorageNumber(entry.amountBig, 'totals.taxes.amountMinor'),
      }));

    const amountInWords = convertNumberToWords(grandTotalRupees);
    const totalTaxInWords = convertPaiseToWords(taxTotalMinor);

    return {
      items: calculatedItems,
      totals: {
        subtotalMinor,
        discountMinor: 0,
        taxableAmountMinor: subtotalMinor,
        taxes: invoiceTaxes,
        taxTotalMinor,
        roundingMinor,
        grandTotalMinor,
        currency: 'INR',
        gstSummary,
      },
      amountInWords,
      gstMetadata: {
        totalTaxInWords,
      },
    };
  }
}

export default GstInvoiceCalculationService;
