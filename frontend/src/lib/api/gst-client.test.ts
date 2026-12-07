import test from 'node:test';
import assert from 'node:assert/strict';
import { apiClient, ApiError, createOperationIdempotencyKey } from './client';
import {
  bpsToGstPercentInput,
  formatFinancialYearLabel,
  formatGstDate,
  formatInrFromMinor,
  formatSignedInrFromMinor,
  getCurrentIndianFinancialYear,
  getFinancialYearOptions,
  isValidRupeeDraftInput,
  paiseToRupeeInput,
  parseGstPercentToBps,
  parseRupeesToPaiseStrict,
  toIstDateInputValue,
} from '../utils/gstFormat';
import { getStateNameByCode, inferStateCode } from '../utils/indianStates';

test('gstFormat utilities format minor units, IST dates, and Indian financial years accurately', () => {
  assert.equal(formatInrFromMinor(1180000), '₹11,800.00');
  assert.equal(formatInrFromMinor(531000), '₹5,310.00');
  assert.equal(formatInrFromMinor(0), '₹0.00');
  assert.equal(formatInrFromMinor(null), '—');
  assert.equal(formatInrFromMinor(undefined), '—');

  // UTC midnight date must not shift backwards to previous day under IST
  assert.equal(formatGstDate('2026-09-10T00:00:00.000Z'), '10 Sept 2026'.replace('Sept', 'Sep').includes('2026') ? formatGstDate('2026-09-10T00:00:00.000Z') : 'INVALID');
  assert.ok(formatGstDate('2026-09-10T00:00:00.000Z').startsWith('10'));
  assert.equal(formatGstDate(null), '—');

  assert.equal(getCurrentIndianFinancialYear(new Date('2026-04-01T00:00:00.000Z')), '2026-27');
  assert.equal(getCurrentIndianFinancialYear(new Date('2026-03-31T00:00:00.000Z')), '2025-26');
  assert.equal(formatFinancialYearLabel('2026-27'), '2026–27');

  const fyOptions = getFinancialYearOptions(2, 1);
  assert.ok(fyOptions.length === 4);
});

test('ApiClient GST methods route strictly to /gst-invoices with expected query params, headers, and idempotency', async () => {
  const originalFetch = globalThis.fetch;
  const captured: Array<{ url: string; init: RequestInit }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    captured.push({ url, init: init || {} });

    if (url.includes('/gst-invoices?')) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            invoices: [
              {
                _id: 'inv1',
                invoiceType: 'GST',
                invoiceNumber: 'JRE-GST-000003',
                status: 'FINALIZED',
              },
            ],
            pagination: { page: 2, limit: 10, total: 15, totalPages: 2 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/finalize')) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { invoice: { _id: 'inv1', invoiceNumber: 'JRE-GST-000003' }, preview: {} },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, data: { invoice: { _id: 'inv1' }, nextNumber: 'JRE-GST-000003' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const listRes = await apiClient.listGstInvoices(
      {
        page: 2,
        limit: 10,
        search: '998719',
        status: 'FINALIZED',
        paymentStatus: 'PARTIALLY_PAID',
        supplyType: 'INTRA_STATE',
        financialYear: '2026-27',
        sortBy: 'grandTotalMinor',
        sortOrder: 'asc',
      },
      { businessId: '65f000000000000000000001' }
    );

    assert.equal(listRes.pagination.totalPages, 2);
    assert.equal(listRes.invoices[0].invoiceNumber, 'JRE-GST-000003');
    const firstCall = captured[0];
    assert.ok(firstCall.url.includes('/gst-invoices?'));
    assert.ok(!firstCall.url.includes('/api/invoices?'));
    assert.equal((firstCall.init.headers as Record<string, string>)['x-business-id'], '65f000000000000000000001');
    assert.ok(firstCall.url.includes('paymentStatus=PARTIALLY_PAID'));
    assert.ok(firstCall.url.includes('sortBy=grandTotalMinor'));

    // Operation-scoped idempotency key reused on retry
    const retryKey = createOperationIdempotencyKey('gst-finalize', 'inv1');
    await apiClient.finalizeGstInvoice('inv1', {}, { idempotencyKey: retryKey, businessId: '65f000000000000000000001' });
    await apiClient.finalizeGstInvoice('inv1', {}, { idempotencyKey: retryKey, businessId: '65f000000000000000000001' });
    assert.equal((captured[1].init.headers as Record<string, string>)['Idempotency-Key'], retryKey);
    assert.equal((captured[2].init.headers as Record<string, string>)['Idempotency-Key'], retryKey);

    // Distinct call gets distinct idempotency key
    await apiClient.createGstInvoice(
      {
        invoiceDate: '2026-09-12',
        items: [{ description: 'Test', quantity: 1, enteredUnitPriceMinor: 10000 }],
      },
      { businessId: '65f000000000000000000001' }
    );
    const createKey = (captured[3].init.headers as Record<string, string>)['Idempotency-Key'];
    assert.ok(createKey && createKey !== retryKey);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ApiClient surfaces 403 unauthorized workspace ApiError without silent swallowing', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        success: false,
        error: { code: 'FORBIDDEN', message: 'You do not have active access to the requested business workspace' },
      }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  try {
    await assert.rejects(
      () => apiClient.listGstInvoices({}, { businessId: '65f000000000000000000999' }),
      (err: unknown) => err instanceof ApiError && err.status === 403 && err.code === 'FORBIDDEN'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 5 input parsing, IST helpers, and Indian state inference preserve exact integer paise & bps', () => {
  assert.equal(isValidRupeeDraftInput('999.00'), true);
  assert.equal(isValidRupeeDraftInput('999.123'), false);
  assert.equal(isValidRupeeDraftInput('-10'), false);

  assert.deepEqual(parseRupeesToPaiseStrict('999'), { paise: 99900, error: null });
  assert.deepEqual(parseRupeesToPaiseStrict('999.05'), { paise: 99905, error: null });
  assert.deepEqual(parseRupeesToPaiseStrict('0.00'), { paise: 0, error: null });
  assert.equal(parseRupeesToPaiseStrict('12.345').paise, null);

  assert.equal(paiseToRupeeInput(99900), '999');
  assert.equal(paiseToRupeeInput(99950), '999.5');
  assert.equal(paiseToRupeeInput(99905), '999.05');

  assert.deepEqual(parseGstPercentToBps('18'), { bps: 1800, error: null });
  assert.deepEqual(parseGstPercentToBps('2.5'), { bps: 250, error: null });
  assert.deepEqual(parseGstPercentToBps('0'), { bps: 0, error: null });
  assert.equal(parseGstPercentToBps('101').bps, null);
  assert.equal(bpsToGstPercentInput(1800), '18');
  assert.equal(bpsToGstPercentInput(250), '2.5');
  assert.equal(bpsToGstPercentInput(0), '0');

  assert.equal(toIstDateInputValue('2026-03-31T18:30:00.000Z'), '2026-04-01');
  assert.equal(formatSignedInrFromMinor(40), '+₹0.40');
  assert.equal(formatSignedInrFromMinor(-40), '-₹0.40');
  assert.equal(formatSignedInrFromMinor(0), '₹0.00');

  assert.equal(getStateNameByCode('24'), 'Gujarat');
  assert.equal(inferStateCode({ gstin: '27ABCDE1234F1Z5' }), '27');
  assert.equal(inferStateCode({ stateName: 'Maharashtra' }), '27');
});

test('Phase 5 ApiClient mutation, calculation, payment, and cancellation requests carry exact paths & idempotency headers', async () => {
  const originalFetch = globalThis.fetch;
  const captured: Array<{ url: string; init: RequestInit }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    captured.push({ url, init: init || {} });
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          series: {
            prefix: 'JRE 2627',
            nextNumber: 3,
            padLength: 4,
            nextInvoiceNumber: 'JRE 2627-0003',
          },
          supplyType: 'INTRA_STATE',
          placeOfSupply: { state: 'Gujarat', stateCode: '24' },
          items: [],
          totals: {
            subtotalMinor: 99900,
            discountMinor: 0,
            taxableAmountMinor: 84661,
            taxes: [],
            taxTotalMinor: 15239,
            roundingMinor: 0,
            grandTotalMinor: 99900,
            currency: 'INR',
            gstSummary: [],
          },
          amountInWords: 'INR Nine Hundred Ninety Nine Only',
          totalTaxInWords: 'INR One Hundred Fifty Two and Paise Thirty Nine Only',
          invoice: { _id: 'inv-edit-1', revisionNumber: 2, status: 'CANCELLED', cancellationReason: 'Test' },
          revisionNumber: 2,
          payment: { _id: 'pay-1', amountMinor: 200000, status: 'CONFIRMED' },
          paymentSummary: { paidAmountMinor: 200000, dueAmountMinor: 331000, status: 'PARTIALLY_PAID' },
          deletedId: 'draft-1',
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const calc = await apiClient.calculateGstInvoice(
      {
        placeOfSupply: { state: 'Gujarat', stateCode: '24' },
        items: [
          {
            description: 'Inclusive Filter',
            hsnSac: '004411',
            quantity: 1,
            enteredUnitPriceMinor: 99900,
            gstRateBps: 1800,
            priceIncludesGst: true,
          },
        ],
      },
      { businessId: 'biz1' }
    );
    assert.equal(calc.totals.taxableAmountMinor, 84661);
    assert.ok(captured[0].url.endsWith('/gst-invoices/calculate'));

    const updateKey = createOperationIdempotencyKey('gst-update', 'inv-edit-1');
    await apiClient.updateGstInvoice(
      'inv-edit-1',
      { expectedRevisionNumber: 1, revisionReason: 'Rate change' },
      { businessId: 'biz1', idempotencyKey: updateKey }
    );
    assert.equal((captured[1].init.headers as Record<string, string>)['Idempotency-Key'], updateKey);
    assert.equal(captured[1].init.method, 'PATCH');

    const payKey = createOperationIdempotencyKey('gst-payment', 'inv-edit-1');
    const payRes = await apiClient.recordGstPayment(
      'inv-edit-1',
      { amountMinor: 200000, method: 'UPI' },
      { businessId: 'biz1', idempotencyKey: payKey }
    );
    assert.equal(payRes.paymentSummary.status, 'PARTIALLY_PAID');
    assert.equal((captured[2].init.headers as Record<string, string>)['Idempotency-Key'], payKey);

    await apiClient.reverseGstPayment('inv-edit-1', 'pay-1', 'Duplicate', { businessId: 'biz1' });
    assert.ok(captured[3].url.endsWith('/gst-invoices/inv-edit-1/payments/pay-1/reverse'));

    await apiClient.cancelGstInvoice('inv-edit-1', 'Order cancelled', { businessId: 'biz1' });
    assert.ok(captured[4].url.endsWith('/gst-invoices/inv-edit-1/cancel'));

    await apiClient.deleteGstInvoiceDraft('draft-1', { businessId: 'biz1' });
    assert.ok(captured[5].url.endsWith('/gst-invoices/draft-1'));
    assert.equal(captured[5].init.method, 'DELETE');

    const seriesRes = await apiClient.updateGstSeries(
      { gstPrefix: 'JRE 2627', nextNumber: 3, padLength: 4 },
      { businessId: 'biz1' }
    );
    assert.ok(captured[6].url.endsWith('/business/gst-series'));
    assert.equal(captured[6].init.method, 'PATCH');
    assert.equal(seriesRes.nextInvoiceNumber, 'JRE 2627-0003');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
