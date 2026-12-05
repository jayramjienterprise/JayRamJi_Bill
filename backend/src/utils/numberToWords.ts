const SINGLE_DIGITS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const TEEN_DIGITS = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const DOUBLE_DIGITS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function convertThreeDigits(n: number): string {
  let str = '';
  if (n >= 100) {
    str += SINGLE_DIGITS[Math.floor(n / 100)] + ' Hundred ';
    n %= 100;
  }
  if (n >= 10 && n < 20) {
    str += TEEN_DIGITS[n - 10] + ' ';
  } else if (n >= 20) {
    str += DOUBLE_DIGITS[Math.floor(n / 10)] + ' ';
    n %= 10;
  }
  if (n > 0 && n < 10) {
    str += SINGLE_DIGITS[n] + ' ';
  }
  return str;
}

/**
 * Converts a positive integer into Indian numbering words (Crore, Lakh, Thousand, Hundred)
 * without currency or "Only" suffixes.
 */
export function convertIntegerToIndianWords(num: number): string {
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
    throw new Error('Number must be a non-negative finite integer');
  }
  if (num === 0) return 'Zero';

  let remaining = num;
  let result = '';

  // Crore (supports arbitrarily large values via recursion above 999 Crore)
  if (remaining >= 10000000) {
    const crores = Math.floor(remaining / 10000000);
    const croreWords = crores >= 1000 ? convertIntegerToIndianWords(crores) + ' ' : convertThreeDigits(crores);
    result += croreWords + 'Crore ';
    remaining %= 10000000;
  }
  // Lakh
  if (remaining >= 100000) {
    result += convertThreeDigits(Math.floor(remaining / 100000)) + 'Lakh ';
    remaining %= 100000;
  }
  // Thousand
  if (remaining >= 1000) {
    result += convertThreeDigits(Math.floor(remaining / 1000)) + 'Thousand ';
    remaining %= 1000;
  }
  // Hundreds, Tens & Units
  if (remaining > 0) {
    result += convertThreeDigits(remaining);
  }

  return result.trim().replace(/\s+/g, ' ');
}

export function convertNumberToWords(num: number): string {
  if (num === 0) return 'Zero Rupees Only';
  return `${convertIntegerToIndianWords(num)} Rupees Only`;
}

/**
 * Converts an integer paise amount into Indian currency words supporting Rupees and Paise.
 * Examples:
 * - 0 -> "Zero Rupees Only"
 * - 180000 -> "One Thousand Eight Hundred Rupees Only"
 * - 45717 -> "Four Hundred Fifty Seven Rupees and Seventeen Paise Only"
 * - 50 -> "Fifty Paise Only"
 */
export function convertPaiseToWords(amountMinor: number): string {
  if (!Number.isFinite(amountMinor) || !Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error('Amount in minor units must be a non-negative safe integer');
  }
  if (amountMinor === 0) return 'Zero Rupees Only';

  const rupees = Math.floor(amountMinor / 100);
  const paise = amountMinor % 100;

  if (rupees > 0 && paise > 0) {
    return `${convertIntegerToIndianWords(rupees)} Rupees and ${convertIntegerToIndianWords(paise)} Paise Only`;
  }
  if (rupees > 0) {
    return `${convertIntegerToIndianWords(rupees)} Rupees Only`;
  }
  return `${convertIntegerToIndianWords(paise)} Paise Only`;
}
