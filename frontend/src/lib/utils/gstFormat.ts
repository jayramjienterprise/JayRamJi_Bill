/**
 * Formatting helpers for GST invoice monetary values, IST dates, and Indian financial years.
 * Never performs client-side tax recalculation or rounding overrides.
 */

export function formatInrFromMinor(amountMinor: number | null | undefined): string {
  if (amountMinor === null || amountMinor === undefined || !Number.isFinite(amountMinor)) {
    return '—';
  }
  return `₹${(amountMinor / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatGstDate(dateValue: string | Date | null | undefined): string {
  if (!dateValue) return '—';
  const parsed = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export function getCurrentIndianFinancialYear(referenceDate = new Date()): string {
  const istParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(referenceDate);

  const year = Number(istParts.find((p) => p.type === 'year')?.value || referenceDate.getFullYear());
  const month = Number(istParts.find((p) => p.type === 'month')?.value || referenceDate.getMonth() + 1);

  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function getFinancialYearOptions(pastYears = 3, futureYears = 1): string[] {
  const currentFy = getCurrentIndianFinancialYear();
  const currentStartYear = Number(currentFy.slice(0, 4));
  const options: string[] = [];

  for (let y = currentStartYear + futureYears; y >= currentStartYear - pastYears; y--) {
    const endShort = String((y + 1) % 100).padStart(2, '0');
    options.push(`${y}-${endShort}`);
  }
  return options;
}

export function formatFinancialYearLabel(fy: string): string {
  return fy.replace('-', '–');
}

/**
 * Validates intermediate or completed decimal input (max 2 decimal places, non-negative).
 */
export function isValidRupeeDraftInput(value: string): boolean {
  if (value === '') return true;
  return /^\d{0,10}(\.\d{0,2})?$/.test(value);
}

/**
 * Strictly parses a rupee string (up to 2 decimals) into integer paise without floating-point drift.
 * Returns null if empty or incomplete (e.g., "." or ""). Throws no exception.
 */
export function parseRupeesToPaiseStrict(rawValue: string): {
  paise: number | null;
  error: string | null;
} {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { paise: null, error: null };
  }
  if (trimmed.startsWith('-')) {
    return { paise: null, error: 'Amount cannot be negative' };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { paise: null, error: 'Enter a valid non-negative rupee amount with up to 2 decimals' };
  }

  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paise = Number(wholePart) * 100 + Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise) || paise < 0) {
    return { paise: null, error: 'Amount exceeds supported limits' };
  }
  return { paise, error: null };
}

export function paiseToRupeeInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) {
    return '';
  }
  if (paise % 100 === 0) {
    return String(paise / 100);
  }
  return (paise / 100).toFixed(2).replace(/0$/, '');
}

/**
 * Strictly parses GST percentage string (e.g. "18", "0", "2.5") into integer basis points (0..10000).
 */
export function parseGstPercentToBps(rawPercent: string): {
  bps: number | null;
  error: string | null;
} {
  const trimmed = rawPercent.trim();
  if (!trimmed) {
    return { bps: null, error: 'GST rate is required' };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { bps: null, error: 'GST % must be a non-negative number with up to 2 decimal places' };
  }
  const [whole, frac = ''] = trimmed.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
    return { bps: null, error: 'GST % must be between 0 and 100' };
  }
  return { bps, error: null };
}

export function bpsToGstPercentInput(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) {
    return '18';
  }
  if (bps % 100 === 0) {
    return String(bps / 100);
  }
  return (bps / 100).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function getTodayIstDateString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function toIstDateInputValue(dateValue: string | Date | null | undefined): string {
  if (!dateValue) return '';
  const parsed = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

export function formatSignedInrFromMinor(amountMinor: number): string {
  if (amountMinor === 0) return '₹0.00';
  const sign = amountMinor > 0 ? '+' : '-';
  return `${sign}${formatInrFromMinor(Math.abs(amountMinor))}`;
}

