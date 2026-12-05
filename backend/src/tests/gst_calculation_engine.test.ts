import {
  GstInvoiceCalculationService,
  GstCalculationInput,
  GstCalculationResult,
  MAX_QUANTITY,
} from '../services/GstInvoiceCalculationService';
import { convertNumberToWords, convertPaiseToWords } from '../utils/numberToWords';

/**
 * Verifies every financial reconciliation invariant on a calculation result.
 */
function assertFinancialInvariants(input: GstCalculationInput, res: GstCalculationResult, label = 'scenario') {
  expect(res.totals.currency).toBe('INR');
  expect(res.totals.discountMinor).toBe(0);
  expect(res.totals.subtotalMinor).toBe(res.totals.taxableAmountMinor);
  expect(res.totals.grandTotalMinor % 100).toBe(0);
  expect(res.totals.roundingMinor).toBeGreaterThanOrEqual(-50);
  expect(res.totals.roundingMinor).toBeLessThanOrEqual(50);

  let sumItemTaxable = 0;
  let sumItemTax = 0;
  let sumItemLineTotal = 0;

  expect(res.items.length).toBe(input.items.length);

  for (let i = 0; i < res.items.length; i++) {
    const it = res.items[i];
    const src = input.items[i];

    // Raw inputs preserved
    expect(it.quantity).toBe(src.quantity);
    expect(it.enteredUnitPriceMinor).toBe(src.enteredUnitPriceMinor);
    const expectedRate = src.gstRateBps === undefined || src.gstRateBps === null ? 1800 : src.gstRateBps;
    expect(it.gstRateBps).toBe(expectedRate);
    expect(it.priceIncludesGst).toBe(src.priceIncludesGst ?? false);

    // Safe integer paise checks
    expect(Number.isSafeInteger(it.unitPriceMinor)).toBe(true);
    expect(Number.isSafeInteger(it.taxableAmountMinor)).toBe(true);
    expect(Number.isSafeInteger(it.taxAmountMinor)).toBe(true);
    expect(Number.isSafeInteger(it.lineTotalMinor)).toBe(true);

    // Per-item invariants
    expect(it.taxableAmountMinor + it.taxAmountMinor).toBe(it.lineTotalMinor);
    const compSum = it.taxes.reduce((s, t) => s + t.amountMinor, 0);
    expect(compSum).toBe(it.taxAmountMinor);

    if (input.supplyType === 'INTRA_STATE') {
      expect(it.taxes.some((t) => t.type === 'IGST')).toBe(false);
      if (it.taxAmountMinor > 0) {
        const cgst = it.taxes.find((t) => t.type === 'CGST')!;
        const sgst = it.taxes.find((t) => t.type === 'SGST')!;
        expect(cgst).toBeDefined();
        expect(sgst).toBeDefined();
        expect(cgst.amountMinor + sgst.amountMinor).toBe(it.taxAmountMinor);
        expect(cgst.amountMinor - sgst.amountMinor).toBeGreaterThanOrEqual(0);
        expect(cgst.amountMinor - sgst.amountMinor).toBeLessThanOrEqual(1);
      }
    } else {
      expect(it.taxes.some((t) => t.type === 'CGST' || t.type === 'SGST')).toBe(false);
      if (it.taxAmountMinor > 0) {
        const igst = it.taxes.find((t) => t.type === 'IGST')!;
        expect(igst).toBeDefined();
        expect(igst.amountMinor).toBe(it.taxAmountMinor);
      }
    }

    sumItemTaxable += it.taxableAmountMinor;
    sumItemTax += it.taxAmountMinor;
    sumItemLineTotal += it.lineTotalMinor;
  }

  expect(sumItemTaxable).toBe(res.totals.taxableAmountMinor);
  expect(sumItemTax).toBe(res.totals.taxTotalMinor);
  expect(sumItemLineTotal).toBe(res.totals.taxableAmountMinor + res.totals.taxTotalMinor);

  const invoiceTaxesSum = res.totals.taxes.reduce((s, t) => s + t.amountMinor, 0);
  expect(invoiceTaxesSum).toBe(res.totals.taxTotalMinor);

  // GST Summary invariants & ascending rate ordering
  let sumSummaryTaxable = 0;
  let sumSummaryTax = 0;
  let sumSummaryNet = 0;
  let prevRate = -1;

  for (const row of res.totals.gstSummary) {
    expect(row.gstRateBps).toBeGreaterThan(prevRate);
    prevRate = row.gstRateBps;
    expect(row.cgstAmountMinor + row.sgstAmountMinor + row.igstAmountMinor).toBe(row.totalTaxMinor);
    expect(row.taxableAmountMinor + row.totalTaxMinor).toBe(row.netAmountMinor);
    sumSummaryTaxable += row.taxableAmountMinor;
    sumSummaryTax += row.totalTaxMinor;
    sumSummaryNet += row.netAmountMinor;
  }

  expect(sumSummaryTaxable).toBe(res.totals.taxableAmountMinor);
  expect(sumSummaryTax).toBe(res.totals.taxTotalMinor);
  expect(sumSummaryNet).toBe(sumItemLineTotal);

  // Round-off invariant
  expect(sumItemLineTotal + res.totals.roundingMinor).toBe(res.totals.grandTotalMinor);

  // Words checks
  expect(res.amountInWords).toMatch(/Rupees Only$/);
  expect(res.gstMetadata.totalTaxInWords).toMatch(/(Rupees|Paise) Only$/);
  if (!label) throw new Error('unreachable');
}

/**
 * Seeded deterministic PRNG (Mulberry32)
 */
function createSeededRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Phase 2 — GST Invoice Calculation Engine', () => {
  describe('Numerical Acceptance Cases (1 to 7)', () => {
    it('Case 1: ₹1,000 × 2, GST 18%, Exclusive, Intra-state', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          {
            description: 'AC Copper Kit',
            hsnSac: '8415',
            quantity: 2,
            enteredUnitPriceMinor: 100000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      };

      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].unitPriceMinor).toBe(100000);
      expect(res.items[0].taxableAmountMinor).toBe(200000);
      expect(res.items[0].taxes).toEqual([
        { type: 'CGST', rateBps: 900, amountMinor: 18000 },
        { type: 'SGST', rateBps: 900, amountMinor: 18000 },
      ]);
      expect(res.items[0].taxAmountMinor).toBe(36000);
      expect(res.items[0].lineTotalMinor).toBe(236000);
      expect(res.totals.roundingMinor).toBe(0);
      expect(res.totals.grandTotalMinor).toBe(236000);
    });

    it('Case 2: ₹1,180 × 2, GST 18%, Inclusive, Intra-state', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          {
            description: 'AC Installation Service',
            hsnSac: '998717',
            quantity: 2,
            enteredUnitPriceMinor: 118000,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
        ],
      };

      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].enteredUnitPriceMinor).toBe(118000);
      expect(res.items[0].unitPriceMinor).toBe(100000);
      expect(res.items[0].taxableAmountMinor).toBe(200000);
      expect(res.items[0].taxes).toEqual([
        { type: 'CGST', rateBps: 900, amountMinor: 18000 },
        { type: 'SGST', rateBps: 900, amountMinor: 18000 },
      ]);
      expect(res.items[0].lineTotalMinor).toBe(236000);
      expect(res.totals.grandTotalMinor).toBe(236000);
    });

    it('Case 3: ₹999 × 3, GST 18%, Inclusive, Intra-state (odd-paise split)', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          {
            description: 'Filter Cartridge',
            hsnSac: '8421',
            quantity: 3,
            enteredUnitPriceMinor: 99900,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
        ],
      };

      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].enteredUnitPriceMinor).toBe(99900);
      expect(res.items[0].unitPriceMinor).toBe(84661); // ₹846.61
      expect(res.items[0].taxableAmountMinor).toBe(253983); // ₹2,539.83
      expect(res.items[0].taxes).toEqual([
        { type: 'CGST', rateBps: 900, amountMinor: 22859 }, // ₹228.59
        { type: 'SGST', rateBps: 900, amountMinor: 22858 }, // ₹228.58
      ]);
      expect(res.items[0].taxAmountMinor).toBe(45717); // ₹457.17
      expect(res.items[0].lineTotalMinor).toBe(299700); // ₹2,997.00
      expect(res.totals.roundingMinor).toBe(0);
      expect(res.totals.grandTotalMinor).toBe(299700);
      expect(res.gstMetadata.totalTaxInWords).toBe('Four Hundred Fifty Seven Rupees and Seventeen Paise Only');
      expect(res.amountInWords).toBe('Two Thousand Nine Hundred Ninety Seven Rupees Only');
    });

    it('Case 4: ₹1,000 × 2, GST 18%, Exclusive, Inter-state (IGST)', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTER_STATE',
        items: [
          {
            description: 'Compressor Unit',
            hsnSac: '8414',
            quantity: 2,
            enteredUnitPriceMinor: 100000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      };

      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].taxableAmountMinor).toBe(200000);
      expect(res.items[0].taxes).toEqual([{ type: 'IGST', rateBps: 1800, amountMinor: 36000 }]);
      expect(res.totals.gstSummary[0]).toEqual({
        gstRateBps: 1800,
        taxableAmountMinor: 200000,
        cgstRateBps: 0,
        cgstAmountMinor: 0,
        sgstRateBps: 0,
        sgstAmountMinor: 0,
        igstRateBps: 1800,
        igstAmountMinor: 36000,
        totalTaxMinor: 36000,
        netAmountMinor: 236000,
      });
      expect(res.totals.grandTotalMinor).toBe(236000);
    });

    it('Case 5: Mixed GST rates (18% excl, 5% incl, 12% excl) in one invoice', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Item A', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Item B', quantity: 2, enteredUnitPriceMinor: 52500, gstRateBps: 500, priceIncludesGst: true },
          { description: 'Item C', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 1200, priceIncludesGst: false },
        ],
      };

      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].taxableAmountMinor).toBe(100000);
      expect(res.items[0].taxAmountMinor).toBe(18000);
      expect(res.items[0].lineTotalMinor).toBe(118000);

      expect(res.items[1].unitPriceMinor).toBe(50000);
      expect(res.items[1].taxableAmountMinor).toBe(100000);
      expect(res.items[1].taxAmountMinor).toBe(5000);
      expect(res.items[1].lineTotalMinor).toBe(105000);

      expect(res.items[2].taxableAmountMinor).toBe(100000);
      expect(res.items[2].taxAmountMinor).toBe(12000);
      expect(res.items[2].lineTotalMinor).toBe(112000);

      expect(res.totals.subtotalMinor).toBe(300000);
      expect(res.totals.taxTotalMinor).toBe(35000);
      expect(res.totals.grandTotalMinor).toBe(335000);

      // Summary sorted ascending: 500 -> 1200 -> 1800
      expect(res.totals.gstSummary.map((r) => r.gstRateBps)).toEqual([500, 1200, 1800]);
      const totalCgst = res.totals.gstSummary.reduce((s, r) => s + r.cgstAmountMinor, 0);
      const totalSgst = res.totals.gstSummary.reduce((s, r) => s + r.sgstAmountMinor, 0);
      expect(totalCgst).toBe(17500);
      expect(totalSgst).toBe(17500);
    });

    it('Case 6: Positive round-off (₹1,000.51 + 18% = ₹1,180.60 -> ₹1,181.00)', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Part', quantity: 1, enteredUnitPriceMinor: 100051, gstRateBps: 1800, priceIncludesGst: false },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.totals.subtotalMinor).toBe(100051);
      expect(res.totals.taxTotalMinor).toBe(18009);
      expect(res.totals.roundingMinor).toBe(40); // +₹0.40
      expect(res.totals.grandTotalMinor).toBe(118100);
    });

    it('Case 7: Negative round-off (₹1,000.34 + 18% = ₹1,180.40 -> ₹1,180.00)', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Part', quantity: 1, enteredUnitPriceMinor: 100034, gstRateBps: 1800, priceIncludesGst: false },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.totals.subtotalMinor).toBe(100034);
      expect(res.totals.taxTotalMinor).toBe(18006);
      expect(res.totals.roundingMinor).toBe(-40); // -₹0.40
      expect(res.totals.grandTotalMinor).toBe(118000);
    });
  });

  describe('A–E: Exclusive, Inclusive, Defaults, Multiple Rates & Supply Types', () => {
    it('supports 0% GST (explicit zero preserved), 5%, 12%, 28%, custom rates, and ₹0 items', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Exempt item', quantity: 2, enteredUnitPriceMinor: 50000, gstRateBps: 0, priceIncludesGst: false },
          { description: 'Zero price item', quantity: 1, enteredUnitPriceMinor: 0, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Luxury item', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 2800, priceIncludesGst: false },
          { description: 'Custom 3% item', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 300, priceIncludesGst: false },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].gstRateBps).toBe(0);
      expect(res.items[0].taxAmountMinor).toBe(0);
      expect(res.items[0].taxes).toEqual([]);
      expect(res.items[1].lineTotalMinor).toBe(0);
      expect(res.totals.gstSummary.map((r) => r.gstRateBps)).toEqual([0, 300, 1800, 2800]);
    });

    it('defaults omitted gstRateBps to 1800 and omitted priceIncludesGst to false without overwriting 0', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Defaulted item', quantity: 1, enteredUnitPriceMinor: 100000 },
          { description: 'Zero GST item', quantity: 1, enteredUnitPriceMinor: 100000, gstRateBps: 0 },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].gstRateBps).toBe(1800);
      expect(res.items[0].priceIncludesGst).toBe(false);
      expect(res.items[0].taxAmountMinor).toBe(18000);

      expect(res.items[1].gstRateBps).toBe(0);
      expect(res.items[1].taxAmountMinor).toBe(0);
    });

    it('derives inclusive taxable directly from line inclusive amount without display-rate drift on large qty', () => {
      // ₹999 inclusive 18% × qty 100 = ₹99,900.00 exact inclusive total
      // Display exclusive rate = 84661 (846.61); multiplying 100 * 84661 = 8466100 vs true 8466102!
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          {
            description: 'Bulk Inclusive Item',
            quantity: 100,
            enteredUnitPriceMinor: 99900,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].unitPriceMinor).toBe(84661);
      expect(res.items[0].taxableAmountMinor).toBe(8466102);
      expect(res.items[0].taxAmountMinor).toBe(1523898);
      expect(res.items[0].lineTotalMinor).toBe(9990000); // Never drifts or double-taxes!
    });

    it('handles small paise-level inclusive prices cleanly', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTER_STATE',
        items: [
          { description: 'Tiny screw', quantity: 1, enteredUnitPriceMinor: 1, gstRateBps: 1800, priceIncludesGst: true },
          { description: 'Washer', quantity: 3, enteredUnitPriceMinor: 5, gstRateBps: 1800, priceIncludesGst: true },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);
      expect(res.items[0].lineTotalMinor).toBe(1);
      expect(res.items[1].lineTotalMinor).toBe(15);
    });
  });

  describe('F–H: Odd-Paise Splits, Fractional Quantities & Round-Off Boundaries', () => {
    it('handles 1-paisa and 3-paisa odd GST amounts deterministically and rejects odd intra-state bps', () => {
      // Taxable ₹0.06 (6 paise) at 18% -> 1.08 -> 1 paisa tax -> CGST 1, SGST 0
      const res1 = GstInvoiceCalculationService.calculate({
        supplyType: 'INTRA_STATE',
        items: [{ description: 'Micro', quantity: 1, enteredUnitPriceMinor: 6, gstRateBps: 1800, priceIncludesGst: false }],
      });
      expect(res1.items[0].taxAmountMinor).toBe(1);
      expect(res1.items[0].taxes[0].amountMinor).toBe(1); // CGST
      expect(res1.items[0].taxes[1].amountMinor).toBe(0); // SGST

      // Taxable ₹0.17 (17 paise) at 18% -> 3.06 -> 3 paise tax -> CGST 2, SGST 1
      const res3 = GstInvoiceCalculationService.calculate({
        supplyType: 'INTRA_STATE',
        items: [{ description: 'Micro 3', quantity: 1, enteredUnitPriceMinor: 17, gstRateBps: 1800, priceIncludesGst: false }],
      });
      expect(res3.items[0].taxAmountMinor).toBe(3);
      expect(res3.items[0].taxes[0].amountMinor).toBe(2);
      expect(res3.items[0].taxes[1].amountMinor).toBe(1);

      // Odd bps rate (25 bps = 0.25%) cannot split into integer CGST/SGST bps -> rejected for INTRA_STATE
      expect(() =>
        GstInvoiceCalculationService.calculate({
          supplyType: 'INTRA_STATE',
          items: [{ description: 'Odd Bps', quantity: 1, enteredUnitPriceMinor: 10000, gstRateBps: 25 }],
        })
      ).toThrow(/basis points|even/i);

      // Same 25 bps is valid for INTER_STATE IGST
      const igstOddBps = GstInvoiceCalculationService.calculate({
        supplyType: 'INTER_STATE',
        items: [{ description: 'Odd Bps IGST', quantity: 1, enteredUnitPriceMinor: 10000, gstRateBps: 25 }],
      });
      expect(igstOddBps.items[0].taxAmountMinor).toBe(25);
    });

    it('supports fractional quantities (0.5, 1.25, 2.375) and rejects >3 decimals', () => {
      const input: GstCalculationInput = {
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'Half unit', quantity: 0.5, enteredUnitPriceMinor: 10000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Quarter pipe', quantity: 1.25, enteredUnitPriceMinor: 10000, gstRateBps: 1800, priceIncludesGst: false },
          { description: 'Fine wire', quantity: 2.375, enteredUnitPriceMinor: 99900, gstRateBps: 1800, priceIncludesGst: true },
        ],
      };
      const res = GstInvoiceCalculationService.calculate(input);
      assertFinancialInvariants(input, res);

      expect(res.items[0].taxableAmountMinor).toBe(5000);
      expect(res.items[1].taxableAmountMinor).toBe(12500);
      // 2.375 * 99900 = 237262.5 -> half-up = 237263 paise
      expect(res.items[2].lineTotalMinor).toBe(237263);

      expect(() =>
        GstInvoiceCalculationService.calculate({
          supplyType: 'INTRA_STATE',
          items: [{ description: 'Too precise', quantity: 1.2345, enteredUnitPriceMinor: 10000 }],
        })
      ).toThrow(/3 decimal/i);
    });

    it('applies round-off once at invoice level (49 paise down, 50 paise up, 51 paise up)', () => {
      const checkRound = (priceMinor: number, expectedRound: number, expectedGrand: number) => {
        const res = GstInvoiceCalculationService.calculate({
          supplyType: 'INTRA_STATE',
          items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: priceMinor, gstRateBps: 0 }],
        });
        expect(res.totals.roundingMinor).toBe(expectedRound);
        expect(res.totals.grandTotalMinor).toBe(expectedGrand);
      };

      checkRound(10049, -49, 10000);
      checkRound(10050, 50, 10100);
      checkRound(10051, 49, 10100);
      checkRound(10000, 0, 10000);

      // Multi-item invoice where two items at ₹10.40 each sum to ₹20.80 -> rounds to ₹21.00 (not ₹20.00!)
      const multi = GstInvoiceCalculationService.calculate({
        supplyType: 'INTRA_STATE',
        items: [
          { description: 'A', quantity: 1, enteredUnitPriceMinor: 1040, gstRateBps: 0 },
          { description: 'B', quantity: 1, enteredUnitPriceMinor: 1040, gstRateBps: 0 },
        ],
      });
      expect(multi.totals.roundingMinor).toBe(20);
      expect(multi.totals.grandTotalMinor).toBe(2100);
    });
  });

  describe('I: Amount in Words (Rupees & Paise)', () => {
    it('formats whole rupees, rupees with paise, paise-only, zero, lakhs, and crores cleanly', () => {
      expect(convertPaiseToWords(0)).toBe('Zero Rupees Only');
      expect(convertPaiseToWords(50)).toBe('Fifty Paise Only');
      expect(convertPaiseToWords(180000)).toBe('One Thousand Eight Hundred Rupees Only');
      expect(convertPaiseToWords(45717)).toBe('Four Hundred Fifty Seven Rupees and Seventeen Paise Only');
      expect(convertNumberToWords(11800)).toBe('Eleven Thousand Eight Hundred Rupees Only');
      expect(convertNumberToWords(250000)).toBe('Two Lakh Fifty Thousand Rupees Only');
      expect(convertNumberToWords(12500000)).toBe('One Crore Twenty Five Lakh Rupees Only');
      expect(convertNumberToWords(10000000000)).toBe('One Thousand Crore Rupees Only');
    });
  });

  describe('J–M: Validation, Input Preservation, Determinism & Arithmetic Boundaries', () => {
    it('rejects all invalid inputs cleanly', () => {
      const invalidCases: Array<any> = [
        null,
        { supplyType: 'UNKNOWN', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 100 }] },
        { supplyType: 'INTRA_STATE', items: [] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 0, enteredUnitPriceMinor: 100 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: -1, enteredUnitPriceMinor: 100 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: NaN, enteredUnitPriceMinor: 100 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: Infinity, enteredUnitPriceMinor: 100 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: -100 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 100.5 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 100, gstRateBps: -5 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 100, gstRateBps: 10001 }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 100, priceIncludesGst: 'false' }] },
        { supplyType: 'INTRA_STATE', items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: Number.MAX_SAFE_INTEGER + 1 }] },
        {
          supplyType: 'INTRA_STATE',
          discount: { type: 'FIXED', value: 100 },
          items: [{ description: 'A', quantity: 1, enteredUnitPriceMinor: 1000 }],
        },
      ];

      for (const bad of invalidCases) {
        expect(() => GstInvoiceCalculationService.calculate(bad)).toThrow();
      }
    });

    it('preserves raw inputs (leading-zero HSN/SAC), ignores spoofed client totals, and does not mutate input', () => {
      const rawInput: any = {
        supplyType: 'INTRA_STATE',
        items: [
          {
            description: 'Special Component',
            hsnSac: '040210',
            quantity: 2,
            enteredUnitPriceMinor: 118000,
            gstRateBps: 1800,
            priceIncludesGst: true,
            // Client-spoofed computed values that must be ignored
            unitPriceMinor: 1,
            taxableAmountMinor: 1,
            taxAmountMinor: 0,
            lineTotalMinor: 1,
          },
        ],
        totals: { grandTotalMinor: 1 },
      };
      const snapshotBefore = JSON.stringify(rawInput);

      const res = GstInvoiceCalculationService.calculate(rawInput);
      expect(JSON.stringify(rawInput)).toBe(snapshotBefore);
      expect(res.items[0].hsnSac).toBe('040210');
      expect(res.items[0].enteredUnitPriceMinor).toBe(118000);
      expect(res.items[0].unitPriceMinor).toBe(100000);
      expect(res.totals.grandTotalMinor).toBe(236000);
    });

    it('is deterministic across repeated calls and item reordering', () => {
      const itemsA = [
        { description: 'X', quantity: 1.5, enteredUnitPriceMinor: 49900, gstRateBps: 1800, priceIncludesGst: true },
        { description: 'Y', quantity: 3, enteredUnitPriceMinor: 12050, gstRateBps: 500, priceIncludesGst: false },
      ];
      const res1 = GstInvoiceCalculationService.calculate({ supplyType: 'INTRA_STATE', items: itemsA });
      const res2 = GstInvoiceCalculationService.calculate({ supplyType: 'INTRA_STATE', items: itemsA });
      const resReordered = GstInvoiceCalculationService.calculate({
        supplyType: 'INTRA_STATE',
        items: [itemsA[1], itemsA[0]],
      });

      expect(res1).toEqual(res2);
      expect(res1.totals).toEqual(resReordered.totals);
      expect(res1.amountInWords).toBe(resReordered.amountInWords);
    });

    it('handles intermediate multiplication exceeding Number.MAX_SAFE_INTEGER accurately via BigInt and rejects storage overflow', () => {
      // Price ₹100,000,000.00 (1e10 paise) * Qty 1000 -> intermediate BigInt with RATE_BPS_SCALE exceeds 2^53,
      // yet final result (1.18e13 paise) fits cleanly inside safe integer storage bounds.
      const largeSafeRes = GstInvoiceCalculationService.calculate({
        supplyType: 'INTER_STATE',
        items: [
          {
            description: 'Turnkey Plant',
            quantity: 1000,
            enteredUnitPriceMinor: 10_000_000_000, // ₹10 Cr
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
      expect(largeSafeRes.items[0].taxableAmountMinor).toBe(10_000_000_000_000);
      expect(largeSafeRes.items[0].taxAmountMinor).toBe(1_800_000_000_000);
      expect(largeSafeRes.totals.grandTotalMinor).toBe(11_800_000_000_000);
      expect(Number.isSafeInteger(largeSafeRes.totals.grandTotalMinor)).toBe(true);

      // Final result exceeding Number.MAX_SAFE_INTEGER must be rejected cleanly
      expect(() =>
        GstInvoiceCalculationService.calculate({
          supplyType: 'INTER_STATE',
          items: [
            {
              description: 'Overflow Item',
              quantity: MAX_QUANTITY,
              enteredUnitPriceMinor: 100_000_000_000, // 1e6 * 1e11 = 1e17 > MAX_SAFE_INTEGER
              gstRateBps: 1800,
            },
          ],
        })
      ).toThrow(/storage bounds/i);
    });
  });

  describe('Seeded Property-Based Testing (1,200 Deterministic Scenarios)', () => {
    it('satisfies all financial reconciliation invariants across 1,200 generated scenarios', () => {
      const rng = createSeededRng(20261205);
      const gstSlabs = [0, 300, 500, 1200, 1800, 2800];
      const totalScenarios = 1200;

      for (let s = 0; s < totalScenarios; s++) {
        const supplyType = rng() < 0.7 ? 'INTRA_STATE' : 'INTER_STATE';
        const itemCount = 1 + Math.floor(rng() * 8);
        const items = [];

        for (let k = 0; k < itemCount; k++) {
          const decimals = Math.floor(rng() * 4); // 0..3 decimal places
          const factor = Math.pow(10, decimals);
          const rawQty = Math.max(1, Math.floor(rng() * 50 * factor)) / factor;
          const priceMinor = Math.floor(rng() * 500000); // ₹0 to ₹5,000.00
          const rate = gstSlabs[Math.floor(rng() * gstSlabs.length)];
          const incl = rng() < 0.5;

          items.push({
            description: `Gen Item ${s}-${k}`,
            hsnSac: rng() < 0.5 ? `0${100 + Math.floor(rng() * 900)}` : null,
            quantity: rawQty,
            enteredUnitPriceMinor: priceMinor,
            gstRateBps: rate,
            priceIncludesGst: incl,
          });
        }

        const input: GstCalculationInput = { supplyType, items };
        const result = GstInvoiceCalculationService.calculate(input);

        try {
          assertFinancialInvariants(input, result, `seed-scenario-${s}`);
        } catch (err: any) {
          throw new Error(`Scenario #${s} failed (${err.message}). Input: ${JSON.stringify(input)}`);
        }
      }
    });
  });
});
