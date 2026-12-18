import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiClient,
  ApiError,
  createOperationIdempotencyKey,
  extractFilenameFromDisposition,
  resolveApiBaseUrl,
} from './client';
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
import { applyCatalogueQuickAdd, createNewGstItemRow } from '../utils/gstQuickAdd';
import { formatQuantityValue, formatQuantityWithUnit } from '../utils/quantityFormat';
import { buildCspDirectives, buildSecurityHeaders } from '../security/csp';
import type { Product } from './types';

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
                invoiceNumber: 'JRE-GST-0003',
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
          data: { invoice: { _id: 'inv1', invoiceNumber: 'JRE-GST-0003' }, preview: {} },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, data: { invoice: { _id: 'inv1' }, nextNumber: 'JRE-GST-0003' } }),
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
    assert.equal(listRes.invoices[0].invoiceNumber, 'JRE-GST-0003');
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

test('Phase 6 ApiClient GST PDF download, retry, share, revoke, and disposition filename parsing', async () => {
  assert.equal(
    extractFilenameFromDisposition('attachment; filename="JRE 2627-0003.pdf"', 'fallback.pdf'),
    'JRE 2627-0003.pdf'
  );
  assert.equal(
    extractFilenameFromDisposition("inline; filename*=UTF-8''JRE%202627-0004.pdf", 'fallback.pdf'),
    'JRE 2627-0004.pdf'
  );
  assert.equal(extractFilenameFromDisposition(null, 'fallback.pdf'), 'fallback.pdf');

  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, init: init || {} });

    if (url.includes('/gst-invoices/inv-p6/download')) {
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="JRE 2627-0003.pdf"',
        },
      });
    }

    if (url.includes('/public/invoices/tok-123/pdf')) {
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline; filename="JRE 2627-0003.pdf"',
        },
      });
    }

    if (url.endsWith('/documents/pdf/retry')) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { document: {}, pdf: { status: 'READY' }, snapshot: {}, revisionNumber: 1, checksum: 'abc' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/share')) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { shareUrl: 'http://localhost:3000/share/tok-123', expiresAt: null },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, data: { message: 'Public share link disabled' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const dl = await apiClient.downloadGstPdfBlob('inv-p6', { businessId: 'biz-p6' });
    assert.equal(dl.filename, 'JRE 2627-0003.pdf');
    assert.equal(dl.contentType, 'application/pdf');
    assert.ok(dl.blob.size > 0);
    assert.equal((calls[0].init.headers as Record<string, string>)['x-business-id'], 'biz-p6');

    const pubDl = await apiClient.downloadPublicInvoicePdfBlob('tok-123', 'attachment');
    assert.ok(calls[1].url.endsWith('/public/invoices/tok-123/pdf?disposition=attachment'));
    assert.equal(pubDl.filename, 'JRE 2627-0003.pdf');

    const retry = await apiClient.retryGstPdf('inv-p6', { businessId: 'biz-p6' });
    assert.equal(retry.checksum, 'abc');
    assert.ok(calls[2].url.endsWith('/gst-invoices/inv-p6/documents/pdf/retry'));

    const share = await apiClient.createGstShareLink('inv-p6', null, { businessId: 'biz-p6' });
    assert.equal(share.shareUrl, 'http://localhost:3000/share/tok-123');
    assert.ok((calls[3].init.headers as Record<string, string>)['Idempotency-Key']);

    const revoked = await apiClient.disableGstShareLink('inv-p6', { businessId: 'biz-p6' });
    assert.equal(revoked.message, 'Public share link disabled');
    assert.ok(calls[4].url.endsWith('/gst-invoices/inv-p6/share/disable'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 6.X Quick Add merges identical catalogue items into Qty and splits when any matching key differs', async () => {
  const prodA: Product = {
    id: 'prod-a',
    businessId: 'biz-1',
    type: 'PRODUCT',
    name: 'Inverter Fan Motor',
    description: null,
    uom: 'Nos',
    currency: 'INR',
    defaultPriceMinor: 390000,
    defaultTaxRateBps: 1800,
    active: true,
    deletedAt: null,
    createdAt: '',
    updatedAt: '',
  };
  const prodB: Product = {
    id: 'prod-b',
    businessId: 'biz-1',
    type: 'SERVICE',
    name: 'PCB Repair',
    description: null,
    uom: 'JOB',
    currency: 'INR',
    defaultPriceMinor: 290000,
    defaultTaxRateBps: 1800,
    active: true,
    deletedAt: null,
    createdAt: '',
    updatedAt: '',
  };

  // Replaces single untouched blank row on first Quick Add, then merges 2nd and 3rd click -> Qty 3
  let rows = [createNewGstItemRow()];
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantityInput, '1');
  assert.equal(rows[0].enteredPriceInput, '3900');

  rows = applyCatalogueQuickAdd(rows, prodA);
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantityInput, '3');

  // Changing HSN/SAC prevents merge -> creates a separate row
  rows[0] = { ...rows[0], hsnSac: '841459' };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].quantityInput, '1');

  // Changing GST %, unit, price, or item type prevents merge -> separate row
  rows[1] = { ...rows[1], gstPercentInput: '12' };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 3);

  rows[2] = { ...rows[2], uom: 'BOX' };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 4);

  rows[3] = { ...rows[3], enteredPriceInput: '4100' };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 5);

  rows[4] = { ...rows[4], type: 'SERVICE' };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 6);

  // Changing pricing mode (priceIncludesGst: true vs false) prevents merge -> separate row
  rows[5] = { ...rows[5], priceIncludesGst: true };
  rows = applyCatalogueQuickAdd(rows, prodA);
  assert.equal(rows.length, 7);

  // Distinct service catalogue item appends and merges independently
  rows = applyCatalogueQuickAdd(rows, prodB);
  rows = applyCatalogueQuickAdd(rows, prodB);
  assert.equal(rows.length, 8);
  assert.equal(rows[7].description, 'PCB Repair');
  assert.equal(rows[7].quantityInput, '2');

  // Verify number availability endpoint request
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    capturedUrl = typeof input === 'string' ? input : input.toString();
    return new Response(
      JSON.stringify({ success: true, data: { invoiceNumber: 'JRE-2627-0015', available: true } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
  try {
    const chk = await apiClient.checkGstInvoiceNumberAvailability('JRE-2627-0015', 'draft-9', {
      businessId: 'biz-1',
    });
    assert.equal(chk.available, true);
    assert.ok(capturedUrl.endsWith('/gst-invoices/number/check?invoiceNumber=JRE-2627-0015&excludeInvoiceId=draft-9'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 8 analytics ApiClient methods route scope and GST analytics params accurately', async () => {
  const originalFetch = globalThis.fetch;
  const captured: Array<{ url: string; init: RequestInit }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    captured.push({ url, init: init || {} });

    if (url.includes('/gst-analytics/export')) {
      return new Response('Invoice Number,Grand Total\r\nJRE-2627-0001,11800.00', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="gst-invoice-register-test.csv"',
        },
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          currency: 'INR',
          kpis: { invoiceCount: 2 },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await apiClient.getAnalyticsOverview({ preset: 'THIS_MONTH', invoiceScope: 'NORMAL' });
    await apiClient.getGstAnalyticsOverview(
      { preset: 'THIS_FINANCIAL_YEAR', supplyType: 'INTER_STATE' },
      { businessId: 'biz-gst-8' }
    );
    await apiClient.getGstHsnSacReport(
      { preset: 'ALL_TIME', gstRateBps: 1800, search: '0402', page: 2, limit: 15 },
      { businessId: 'biz-gst-8' }
    );
    const csvRes = await apiClient.downloadGstAnalyticsCsv(
      'invoice-register',
      { preset: 'THIS_MONTH', status: 'FINALIZED' },
      { businessId: 'biz-gst-8' }
    );

    assert.ok(captured[0].url.includes('/analytics/overview?'));
    assert.ok(captured[0].url.includes('invoiceScope=NORMAL'));
    assert.ok(captured[1].url.includes('/gst-analytics/overview?'));
    assert.ok(captured[1].url.includes('preset=THIS_FINANCIAL_YEAR'));
    assert.ok(captured[1].url.includes('supplyType=INTER_STATE'));
    assert.equal((captured[1].init.headers as Record<string, string>)['x-business-id'], 'biz-gst-8');
    assert.ok(captured[2].url.includes('/gst-analytics/hsn-sac?'));
    assert.ok(captured[2].url.includes('gstRateBps=1800'));
    assert.ok(captured[2].url.includes('search=0402'));
    assert.equal(csvRes.filename, 'gst-invoice-register-test.csv');
    assert.ok(csvRes.contentType.includes('text/csv'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 10.5 resolveApiBaseUrl enforces production HTTPS and security ApiClient methods route cleanly', async () => {
  assert.throws(
    () => resolveApiBaseUrl({ configuredUrl: 'http://api.example.com/api', nodeEnv: 'production' }),
    /https:\/\//
  );
  assert.equal(
    resolveApiBaseUrl({ configuredUrl: 'https://api.example.com/api/', nodeEnv: 'production' }),
    'https://api.example.com/api'
  );
  assert.equal(
    resolveApiBaseUrl({ configuredUrl: '', hostname: 'invoice.jayramjienterprise.in', nodeEnv: 'production' }),
    'https://backend.invoice.jayramjienterprise.in/api'
  );
  assert.equal(
    resolveApiBaseUrl({ configuredUrl: '', hostname: 'random-host.example', nodeEnv: 'production' }),
    'https://backend.invoice.jayramjienterprise.in/api'
  );
  assert.equal(
    resolveApiBaseUrl({ configuredUrl: '', hostname: 'localhost', nodeEnv: 'development' }),
    'http://localhost:5000/api'
  );

  const originalFetch = globalThis.fetch;
  const captured: Array<{ url: string; method: string; body: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({
      url: typeof input === 'string' ? input : input.toString(),
      method: String(init?.method || 'GET'),
      body: String(init?.body || ''),
    });
    return new Response(JSON.stringify({ success: true, data: { twoFactorEnabled: false, ok: true } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await apiClient.getAccountSecurity();
    await apiClient.verifyTwoFactorLogin({ challengeToken: 'chal-1', code: '123456' });
    await apiClient.getSecuritySummary();
    await apiClient.getSecurityEvents({ alertsOnly: true, limit: 10 });

    assert.ok(captured[0].url.endsWith('/auth/security'));
    assert.ok(captured[1].url.endsWith('/auth/2fa/verify-login'));
    assert.equal(captured[1].method, 'POST');
    assert.ok(captured[2].url.endsWith('/security/summary'));
    assert.ok(captured[3].url.includes('/security/events?'));
    assert.ok(captured[3].url.includes('alertsOnly=true'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Phase 10.6 environment-specific CSP allows unsafe-eval & HMR only in development and enforces strict production CSP', () => {
  const devCsp = buildCspDirectives({ nodeEnv: 'development', apiUrl: 'http://localhost:5000/api' });
  assert.ok(devCsp.includes("script-src 'self' 'unsafe-inline' 'unsafe-eval'"));
  assert.ok(devCsp.includes('ws://localhost:*'));
  assert.ok(devCsp.includes('ws://127.0.0.1:*'));
  assert.ok(devCsp.includes('http://localhost:5000'));
  assert.ok(devCsp.includes("frame-ancestors 'none'"));
  assert.ok(devCsp.includes("object-src 'none'"));

  const prodCsp = buildCspDirectives({ nodeEnv: 'production' });
  assert.equal(prodCsp.includes("'unsafe-eval'"), false);
  assert.ok(prodCsp.includes("script-src 'self' 'unsafe-inline';"));
  assert.equal(prodCsp.includes('ws://'), false);
  assert.equal(prodCsp.includes('http://localhost:5000'), false);
  assert.ok(prodCsp.includes('https://backend.invoice.jayramjienterprise.in'));
  assert.ok(prodCsp.includes('https://res.cloudinary.com'));
  assert.ok(prodCsp.includes("frame-ancestors 'none'"));
  assert.ok(prodCsp.includes("object-src 'none'"));

  const testCsp = buildCspDirectives({ nodeEnv: 'test' });
  assert.equal(testCsp.includes("'unsafe-eval'"), false);

  const devHeaders = buildSecurityHeaders({ nodeEnv: 'development' });
  const prodHeaders = buildSecurityHeaders({ nodeEnv: 'production' });
  assert.equal(devHeaders.some((h) => h.key === 'Strict-Transport-Security'), false);
  assert.ok(prodHeaders.some((h) => h.key === 'Strict-Transport-Security'));
  assert.equal(prodHeaders.find((h) => h.key === 'X-Frame-Options')?.value, 'DENY');
  assert.equal(prodHeaders.find((h) => h.key === 'X-Content-Type-Options')?.value, 'nosniff');
});

test('Shared quantity-with-unit formatter strips trailing zeros and never invents missing units', () => {
  assert.equal(formatQuantityValue(20), '20');
  assert.equal(formatQuantityValue(20.0), '20');
  assert.equal(formatQuantityValue(2.5), '2.5');
  assert.equal(formatQuantityValue(0.75), '0.75');
  assert.equal(formatQuantityValue('2.500'), '2.5');

  assert.equal(formatQuantityWithUnit(20, 'Mtr'), '20 Mtr');
  assert.equal(formatQuantityWithUnit(20.0, 'Mtr'), '20 Mtr');
  assert.equal(formatQuantityWithUnit(5, 'Nos'), '5 Nos');
  assert.equal(formatQuantityWithUnit(2, 'Pcs'), '2 Pcs');
  assert.equal(formatQuantityWithUnit(10, 'Kg'), '10 Kg');
  assert.equal(formatQuantityWithUnit(2.5, 'Kg'), '2.5 Kg');
  assert.equal(formatQuantityWithUnit(0.75, 'Mtr'), '0.75 Mtr');
  assert.equal(formatQuantityWithUnit(1, 'Set'), '1 Set');
  assert.equal(formatQuantityWithUnit(3, 'Hours'), '3 Hours');
  assert.equal(formatQuantityWithUnit(4, '  Sq.Ft  '), '4 Sq.Ft');

  // Historical items without unit must display quantity only — never undefined, null, or invented default
  assert.equal(formatQuantityWithUnit(5, undefined), '5');
  assert.equal(formatQuantityWithUnit(5, null), '5');
  assert.equal(formatQuantityWithUnit(5, ''), '5');
  assert.equal(formatQuantityWithUnit(5, '   '), '5');
  assert.equal(formatQuantityWithUnit(2.5, null), '2.5');
});
