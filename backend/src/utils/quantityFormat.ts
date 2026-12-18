/**
 * Formats a numeric quantity for invoice display without trailing decimal zeros
 * while preserving meaningful fractional precision (up to 6 decimal digits).
 *
 * Examples:
 * - 20 / 20.00 -> "20"
 * - 2.50 -> "2.5"
 * - 0.75 -> "0.75"
 */
export function formatQuantityValue(quantity: number | string | null | undefined): string {
  const num = typeof quantity === 'number' ? quantity : Number(quantity);
  if (!Number.isFinite(num)) {
    return '0';
  }
  if (Number.isInteger(num)) {
    return String(num);
  }
  return Number(num.toFixed(6)).toString();
}

/**
 * Formats a line-item quantity paired with its stored unit (uom).
 * When uom is missing, null, undefined, or whitespace, returns only the quantity
 * without inventing a default unit.
 */
export function formatQuantityWithUnit(
  quantity: number | string | null | undefined,
  uom?: string | null
): string {
  const qtyText = formatQuantityValue(quantity);
  if (typeof uom !== 'string') {
    return qtyText;
  }
  const cleanUnit = uom.trim();
  if (!cleanUnit) {
    return qtyText;
  }
  return `${qtyText} ${cleanUnit}`;
}
