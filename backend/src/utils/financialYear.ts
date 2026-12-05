/**
 * Derives the Indian financial year (April 1 to March 31) for a given date
 * evaluated in Asia/Kolkata timezone.
 *
 * Examples:
 * - 2026-03-31 -> "2025-26"
 * - 2026-04-01 -> "2026-27"
 */
export function deriveIndianFinancialYear(dateInput: Date | string): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) {
    throw new Error('Invalid date provided for financial year derivation');
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const formatted = formatter.format(date); // YYYY-MM-DD in IST
  const [yearStr, monthStr] = formatted.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);

  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}
