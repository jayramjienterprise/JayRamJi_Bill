import type { Product } from '../api/types';
import {
  paiseToRupeeInput,
  parseGstPercentToBps,
  parseRupeesToPaiseStrict,
} from './gstFormat';

export interface GstEditableItemRow {
  rowId: string;
  productId: string | null;
  type: 'PRODUCT' | 'SERVICE';
  description: string;
  hsnSac: string;
  uom: string;
  quantityInput: string;
  enteredPriceInput: string;
  gstPercentInput: string;
  priceIncludesGst: boolean;
}

export function createNewGstItemRow(
  overrides: Partial<GstEditableItemRow> = {}
): GstEditableItemRow {
  const rowId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    rowId,
    productId: null,
    type: 'PRODUCT',
    description: '',
    hsnSac: '',
    uom: 'Nos',
    quantityInput: '1',
    enteredPriceInput: '',
    gstPercentInput: '18',
    priceIncludesGst: false,
    ...overrides,
  };
}

/**
 * Merges a catalogue item into an existing row (incrementing Qty by 1) only when
 * productId, unit, entered unit price (pre-tax mode), GST %, HSN/SAC, and item type all match.
 * Otherwise inserts a separate row cleanly.
 */
export function applyCatalogueQuickAdd(
  rows: GstEditableItemRow[],
  product: Product
): GstEditableItemRow[] {
  const pid = (product.id || (product as { _id?: string })._id || '').trim() || null;
  const incomingType: 'PRODUCT' | 'SERVICE' =
    product.type === 'SERVICE' ? 'SERVICE' : 'PRODUCT';
  const incomingUom = (product.uom || 'Nos').trim();
  const incomingPriceStr =
    typeof product.defaultPriceMinor === 'number' && product.defaultPriceMinor > 0
      ? paiseToRupeeInput(product.defaultPriceMinor)
      : '';
  const incomingPricePaise = parseRupeesToPaiseStrict(incomingPriceStr).paise;
  const incomingGstBps = 1800;
  const incomingHsn = '';

  const matchIdx = rows.findIndex((row) => {
    const rowPid = (row.productId || '').trim() || null;
    if (!rowPid || !pid || rowPid !== pid) return false;
    if ((row.type || 'PRODUCT') !== incomingType) return false;
    if (row.uom.trim().toLowerCase() !== incomingUom.toLowerCase()) return false;
    if (row.hsnSac.trim() !== incomingHsn) return false;
    if (Boolean(row.priceIncludesGst)) return false;
    if (parseGstPercentToBps(row.gstPercentInput).bps !== incomingGstBps) return false;
    if (parseRupeesToPaiseStrict(row.enteredPriceInput).paise !== incomingPricePaise) {
      return false;
    }
    return true;
  });

  if (matchIdx !== -1) {
    const target = rows[matchIdx];
    const currentQty = Number(target.quantityInput);
    const incrementedQty =
      Number.isFinite(currentQty) && currentQty > 0
        ? Math.round((currentQty + 1) * 1000) / 1000
        : 1;
    const next = [...rows];
    next[matchIdx] = {
      ...target,
      quantityInput: String(incrementedQty),
    };
    return next;
  }

  const newRow = createNewGstItemRow({
    productId: pid,
    type: incomingType,
    description: product.name,
    uom: incomingUom,
    quantityInput: '1',
    enteredPriceInput: incomingPriceStr,
    hsnSac: incomingHsn,
    gstPercentInput: '18',
    priceIncludesGst: false,
  });

  if (rows.length === 1) {
    const first = rows[0];
    const isUntouchedBlank =
      !first.productId &&
      first.description.trim() === '' &&
      first.enteredPriceInput.trim() === '' &&
      first.hsnSac.trim() === '';
    if (isUntouchedBlank) {
      return [newRow];
    }
  }

  return [...rows, newRow];
}
