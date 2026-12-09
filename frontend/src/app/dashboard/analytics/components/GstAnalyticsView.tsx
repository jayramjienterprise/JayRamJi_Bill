'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Download,
  FileText,
  HelpCircle,
  RefreshCw,
} from 'lucide-react';
import { apiClient, ApiError } from '../../../../lib/api/client';
import type {
  GstAnalyticsOverviewResponse,
  GstAnalyticsQueryParams,
  GstCustomerReportResponse,
  GstExportReportType,
  GstHsnSacReportResponse,
  GstInvoiceRegisterResponse,
  GstOutstandingReportResponse,
  GstPaymentAccountsResponse,
  GstPaymentModesResponse,
  GstPaymentTrendResponse,
  GstProductReportResponse,
  GstRateBreakdownResponse,
  GstReconciliationSummaryResponse,
  GstSalesTrendResponse,
  GstTaxBreakdownResponse,
} from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor, getFinancialYearOptions } from '../../../../lib/utils/gstFormat';
import { downloadBlobAsFile } from '../../../../lib/utils/gstDocumentActions';
import DateFilterBar, { type DatePresetOption } from '../../components/DateFilterBar';
import GstSalesTrendChart from './GstSalesTrendChart';
import GstComponentChart from './GstComponentChart';
import GstTaxAndHsnReports from './GstTaxAndHsnReports';
import GstPaymentsAndReceivables from './GstPaymentsAndReceivables';
import GstCustomersAndProducts from './GstCustomersAndProducts';
import GstInvoiceRegister from './GstInvoiceRegister';
import GstReconciliationCard from './GstReconciliationCard';

interface GstAnalyticsViewProps {
  activeBusinessId: string;
}

type GstReportTab =
  | 'overview'
  | 'tax-hsn'
  | 'collections'
  | 'customers-items'
  | 'register';

const EXPORT_OPTIONS: Array<{ value: GstExportReportType; label: string }> = [
  { value: 'invoice-register', label: 'Full GST Invoice Register (CSV)' },
  { value: 'overview', label: 'GST Overview Summary (CSV)' },
  { value: 'sales-trend', label: 'Sales & Collections Timeline (CSV)' },
  { value: 'tax-breakdown', label: 'State & Tax Breakdown (CSV)' },
  { value: 'gst-rates', label: 'GST Rate Slabs (CSV)' },
  { value: 'hsn-sac', label: 'HSN / SAC Summary (CSV)' },
  { value: 'payment-modes', label: 'Payment Modes (CSV)' },
  { value: 'payment-accounts', label: 'Receiving Accounts (CSV)' },
  { value: 'customers', label: 'Customer GST Summary (CSV)' },
  { value: 'products', label: 'Product / Service GST Summary (CSV)' },
  { value: 'outstanding', label: 'Outstanding & Aging Report (CSV)' },
];

function GrowthBadge({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) {
    return <span className="text-[10.5px] text-text-muted">Prev: —</span>;
  }
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10.5px] font-bold ${
        positive ? 'text-emerald-700' : 'text-rose-700'
      }`}
    >
      {positive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {positive ? '+' : ''}
      {value}% vs prev
    </span>
  );
}

export default function GstAnalyticsView({ activeBusinessId }: GstAnalyticsViewProps) {
  const [activeTab, setActiveTab] = useState<GstReportTab>('overview');
  const [datePreset, setDatePreset] = useState<DatePresetOption>('THIS_MONTH');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [groupBy, setGroupBy] = useState<'day' | 'week' | 'month' | 'quarter' | 'year'>('day');

  // Secondary GST Filters
  const [financialYear, setFinancialYear] = useState('');
  const [supplyType, setSupplyType] = useState<'' | 'INTRA_STATE' | 'INTER_STATE'>('');
  const [paymentStatus, setPaymentStatus] = useState<'' | 'PAID' | 'PARTIALLY_PAID' | 'UNPAID'>('');

  // Report-level table states
  const [hsnSearch, setHsnSearch] = useState('');
  const [hsnRateFilter, setHsnRateFilter] = useState('');
  const [hsnPage, setHsnPage] = useState(1);

  const [outstandingBasis, setOutstandingBasis] = useState<'ALL_TIME' | 'PERIOD'>('ALL_TIME');
  const [dueStatusFilter, setDueStatusFilter] = useState<
    'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID'
  >('ALL_DUE');
  const [outstandingSearch, setOutstandingSearch] = useState('');
  const [outstandingPage, setOutstandingPage] = useState(1);

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerSort, setCustomerSort] = useState<
    'sales' | 'taxable' | 'gst' | 'collections' | 'outstanding' | 'invoices'
  >('sales');
  const [customerPage, setCustomerPage] = useState(1);

  const [productSearch, setProductSearch] = useState('');
  const [productTypeFilter, setProductTypeFilter] = useState<'' | 'PRODUCT' | 'SERVICE'>('');
  const [productSort, setProductSort] = useState<
    'taxable' | 'revenue' | 'quantity' | 'invoices' | 'gst'
  >('taxable');
  const [productPage, setProductPage] = useState(1);

  const [registerStatus, setRegisterStatus] = useState<'FINALIZED' | 'DRAFT' | 'CANCELLED' | 'ALL'>(
    'FINALIZED'
  );
  const [registerSearch, setRegisterSearch] = useState('');
  const [registerPage, setRegisterPage] = useState(1);

  const [selectedExportType, setSelectedExportType] =
    useState<GstExportReportType>('invoice-register');
  const [exporting, setExporting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Payloads
  const [overview, setOverview] = useState<GstAnalyticsOverviewResponse | null>(null);
  const [salesTrend, setSalesTrend] = useState<GstSalesTrendResponse | null>(null);
  const [taxBreakdown, setTaxBreakdown] = useState<GstTaxBreakdownResponse | null>(null);
  const [rateBreakdown, setRateBreakdown] = useState<GstRateBreakdownResponse | null>(null);
  const [hsnReport, setHsnReport] = useState<GstHsnSacReportResponse | null>(null);
  const [paymentTrend, setPaymentTrend] = useState<GstPaymentTrendResponse | null>(null);
  const [paymentModes, setPaymentModes] = useState<GstPaymentModesResponse | null>(null);
  const [paymentAccounts, setPaymentAccounts] = useState<GstPaymentAccountsResponse | null>(null);
  const [outstandingReport, setOutstandingReport] =
    useState<GstOutstandingReportResponse | null>(null);
  const [customerReport, setCustomerReport] = useState<GstCustomerReportResponse | null>(null);
  const [productReport, setProductReport] = useState<GstProductReportResponse | null>(null);
  const [invoiceRegister, setInvoiceRegister] = useState<GstInvoiceRegisterResponse | null>(null);
  const [reconciliation, setReconciliation] =
    useState<GstReconciliationSummaryResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const buildBaseParams = useCallback((): GstAnalyticsQueryParams => {
    return {
      preset: datePreset !== 'CUSTOM' ? datePreset : undefined,
      from: datePreset === 'CUSTOM' ? customFrom : undefined,
      to: datePreset === 'CUSTOM' ? customTo : undefined,
      groupBy,
      financialYear: financialYear || undefined,
      supplyType: supplyType || undefined,
      paymentStatus: paymentStatus || undefined,
    };
  }, [datePreset, customFrom, customTo, groupBy, financialYear, supplyType, paymentStatus]);

  const loadAnalytics = useCallback(async () => {
    if (!activeBusinessId) return;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    const base = buildBaseParams();
    const opts = { businessId: activeBusinessId, signal: controller.signal };

    try {
      const [
        ovRes,
        trendRes,
        taxRes,
        rateRes,
        hsnRes,
        payTrendRes,
        payModesRes,
        payAccRes,
        outRes,
        custRes,
        prodRes,
        regRes,
        recRes,
      ] = await Promise.all([
        apiClient.getGstAnalyticsOverview(base, opts),
        apiClient.getGstSalesTrend(base, opts),
        apiClient.getGstTaxBreakdown(base, opts),
        apiClient.getGstRateBreakdown(base, opts),
        apiClient.getGstHsnSacReport(
          {
            ...base,
            search: hsnSearch.trim() || undefined,
            gstRateBps: hsnRateFilter !== '' ? Number(hsnRateFilter) : undefined,
            page: hsnPage,
            limit: 15,
          },
          opts
        ),
        apiClient.getGstPaymentTrend(base, opts),
        apiClient.getGstPaymentModes(base, opts),
        apiClient.getGstPaymentAccounts(base, opts),
        apiClient.getGstOutstandingReport(
          {
            ...base,
            basis: outstandingBasis,
            dueStatus: dueStatusFilter,
            search: outstandingSearch.trim() || undefined,
            page: outstandingPage,
            limit: 15,
          },
          opts
        ),
        apiClient.getGstCustomerReport(
          {
            ...base,
            search: customerSearch.trim() || undefined,
            sortBy: customerSort,
            page: customerPage,
            limit: 15,
          },
          opts
        ),
        apiClient.getGstProductReport(
          {
            ...base,
            search: productSearch.trim() || undefined,
            itemType: productTypeFilter || undefined,
            sortBy: productSort,
            page: productPage,
            limit: 15,
          },
          opts
        ),
        apiClient.getGstInvoiceRegister(
          {
            ...base,
            status: registerStatus,
            search: registerSearch.trim() || undefined,
            page: registerPage,
            limit: 15,
          },
          opts
        ),
        apiClient.getGstReconciliationSummary(opts).catch(() => null),
      ]);

      if (controller.signal.aborted) return;

      setOverview(ovRes);
      setSalesTrend(trendRes);
      setTaxBreakdown(taxRes);
      setRateBreakdown(rateRes);
      setHsnReport(hsnRes);
      setPaymentTrend(payTrendRes);
      setPaymentModes(payModesRes);
      setPaymentAccounts(payAccRes);
      setOutstandingReport(outRes);
      setCustomerReport(custRes);
      setProductReport(prodRes);
      setInvoiceRegister(regRes);
      setReconciliation(recRes);
    } catch (err: unknown) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Failed to load GST analytics.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [
    activeBusinessId,
    buildBaseParams,
    hsnSearch,
    hsnRateFilter,
    hsnPage,
    outstandingBasis,
    dueStatusFilter,
    outstandingSearch,
    outstandingPage,
    customerSearch,
    customerSort,
    customerPage,
    productSearch,
    productTypeFilter,
    productSort,
    productPage,
    registerStatus,
    registerSearch,
    registerPage,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAnalytics();
    }, 150);
    return () => {
      clearTimeout(timer);
      if (abortRef.current) abortRef.current.abort();
    };
  }, [loadAnalytics, reloadTick]);

  function handleDateFilterChange(preset: DatePresetOption, from?: string, to?: string) {
    setDatePreset(preset);
    if (from) setCustomFrom(from);
    if (to) setCustomTo(to);
    if (preset === 'THIS_FINANCIAL_YEAR' || preset === 'LAST_FINANCIAL_YEAR' || preset === 'ALL_TIME') {
      setGroupBy('month');
    } else if (preset === 'TODAY' || preset === 'YESTERDAY' || preset === 'THIS_MONTH' || preset === 'LAST_MONTH') {
      setGroupBy('day');
    }
    setHsnPage(1);
    setOutstandingPage(1);
    setCustomerPage(1);
    setProductPage(1);
    setRegisterPage(1);
  }

  async function handleExport(reportType: GstExportReportType) {
    if (!activeBusinessId) return;
    setExporting(true);
    try {
      const base = buildBaseParams();
      const extra: GstAnalyticsQueryParams =
        reportType === 'invoice-register'
          ? { status: registerStatus, search: registerSearch.trim() || undefined }
          : reportType === 'outstanding'
          ? {
              basis: outstandingBasis,
              dueStatus: dueStatusFilter,
              search: outstandingSearch.trim() || undefined,
            }
          : reportType === 'hsn-sac'
          ? {
              search: hsnSearch.trim() || undefined,
              gstRateBps: hsnRateFilter !== '' ? Number(hsnRateFilter) : undefined,
            }
          : reportType === 'customers'
          ? { search: customerSearch.trim() || undefined, sortBy: customerSort }
          : reportType === 'products'
          ? {
              search: productSearch.trim() || undefined,
              itemType: productTypeFilter || undefined,
              sortBy: productSort,
            }
          : {};

      const { blob, filename } = await apiClient.downloadGstAnalyticsCsv(
        reportType,
        { ...base, ...extra },
        { businessId: activeBusinessId }
      );
      downloadBlobAsFile(blob, filename);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export GST CSV report.');
    } finally {
      setExporting(false);
    }
  }

  const fyOptions = getFinancialYearOptions();
  const kpis = overview?.kpis;
  const cmp = overview?.comparison;

  return (
    <div className="space-y-5">
      {/* Period Selector + Export Controls */}
      <div className="space-y-3">
        <DateFilterBar
          activePreset={datePreset}
          customFrom={customFrom}
          customTo={customTo}
          onFilterChange={handleDateFilterChange}
          isLoading={loading}
          extendedPresets
        />

        {/* Secondary GST Filters + Server CSV Export Bar */}
        <div className="bg-surface-app border border-border-app rounded-xl p-3.5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Financial Year Filter"
              value={financialYear}
              onChange={(e) => {
                setFinancialYear(e.target.value);
                setHsnPage(1);
                setCustomerPage(1);
                setProductPage(1);
                setRegisterPage(1);
              }}
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary font-medium"
            >
              <option value="">All Financial Years</option>
              {fyOptions.map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </select>

            <select
              aria-label="Supply Type Filter"
              value={supplyType}
              onChange={(e) => {
                setSupplyType(e.target.value as '' | 'INTRA_STATE' | 'INTER_STATE');
                setHsnPage(1);
                setCustomerPage(1);
                setProductPage(1);
                setRegisterPage(1);
              }}
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary font-medium"
            >
              <option value="">All Supply Types</option>
              <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
              <option value="INTER_STATE">Inter-State (IGST)</option>
            </select>

            <select
              aria-label="Payment Status Filter"
              value={paymentStatus}
              onChange={(e) => {
                setPaymentStatus(e.target.value as '' | 'PAID' | 'PARTIALLY_PAID' | 'UNPAID');
                setCustomerPage(1);
                setProductPage(1);
                setRegisterPage(1);
              }}
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary font-medium"
            >
              <option value="">All Payment Statuses</option>
              <option value="PAID">Paid</option>
              <option value="PARTIALLY_PAID">Partially Paid</option>
              <option value="UNPAID">Unpaid</option>
            </select>

            {(financialYear || supplyType || paymentStatus) && (
              <button
                type="button"
                onClick={() => {
                  setFinancialYear('');
                  setSupplyType('');
                  setPaymentStatus('');
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-primary-700 hover:bg-primary-50 cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select CSV Export Report"
              value={selectedExportType}
              onChange={(e) => setSelectedExportType(e.target.value as GstExportReportType)}
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary font-medium"
            >
              {EXPORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={exporting || loading}
              onClick={() => void handleExport(selectedExportType)}
              className="px-3 py-1.5 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{exporting ? 'Exporting…' : 'Export CSV'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => setReloadTick((t) => t + 1)}
              title="Refresh GST analytics"
              className="p-1.5 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg text-text-secondary cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Accounting Basis Clarification + Excluded Drafts/Cancelled Notice */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted px-1">
          <span className="inline-flex items-center gap-1.5">
            <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              GST Sales &amp; Tax totals reflect <strong>Finalized GST Invoices</strong> by invoice date (IST); Collections reflect <strong>Confirmed Payments</strong> by receipt date (IST).
            </span>
          </span>
          {overview && (
            <span>
              Excluded in period: <strong>{overview.excludedRecords.excludedDraftCount}</strong> Draft,{' '}
              <strong>{overview.excludedRecords.excludedCancelledCount}</strong> Cancelled
            </span>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="underline font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Exceptions Alert if Cancelled Invoices have payments */}
      {overview && overview.exceptions.cancelledWithPaymentsException.count > 0 && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <strong>Financial Exception:</strong>{' '}
            {overview.exceptions.cancelledWithPaymentsException.count} cancelled GST invoice(s) still
            show non-zero paid totals.{' '}
            {overview.exceptions.cancelledWithPaymentsException.invoices.map((x) => (
              <Link
                key={x.invoiceId}
                href={`/dashboard/gst-invoices/detail/${x.invoiceId}`}
                className="underline font-mono ml-1"
              >
                {x.invoiceNumber || x.invoiceId}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Top 6 GST KPI Cards (Explicitly separating Taxable, GST Charged, Invoice Value, Collections, All-Time AR) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            Taxable Sales
          </span>
          <p className="text-lg font-black text-text-primary tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.taxableValueMinor ?? 0)}
          </p>
          <div className="pt-0.5">
            <GrowthBadge value={cmp?.taxableGrowthPercent} />
          </div>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            Total GST Charged
          </span>
          <p className="text-lg font-black text-blue-700 tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.totalGstChargedMinor ?? 0)}
          </p>
          <p className="text-[10px] text-text-muted tabular-nums truncate">
            C: {formatInrFromMinor(kpis?.cgstMinor ?? 0)} · S: {formatInrFromMinor(kpis?.sgstMinor ?? 0)} · I:{' '}
            {formatInrFromMinor(kpis?.igstMinor ?? 0)}
          </p>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            Total Invoice Value
          </span>
          <p className="text-lg font-black text-text-primary tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.invoiceValueMinor ?? 0)}
          </p>
          <div className="flex items-center justify-between gap-1 text-[10px] text-text-muted">
            <span>{kpis?.invoiceCount ?? 0} finalized inv</span>
            <GrowthBadge value={cmp?.invoiceValueGrowthPercent} />
          </div>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            Collections Received
          </span>
          <p className="text-lg font-black text-emerald-700 tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.collectionsInPeriodMinor ?? 0)}
          </p>
          <div className="flex items-center justify-between gap-1 text-[10px] text-text-muted">
            <span>{kpis?.paymentTransactionCount ?? 0} receipts</span>
            <GrowthBadge value={cmp?.collectionsGrowthPercent} />
          </div>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            All-Time Outstanding
          </span>
          <p className="text-lg font-black text-amber-700 tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.allTimeOutstandingMinor ?? 0)}
          </p>
          <p className="text-[10px] text-text-muted">
            {kpis?.allTimeOutstandingInvoiceCount ?? 0} open bills
            {kpis && kpis.allTimeExcessPaidMinor > 0
              ? ` · Excess ${formatInrFromMinor(kpis.allTimeExcessPaidMinor)}`
              : ''}
          </p>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs space-y-1">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-text-muted">
            Avg Bill / Customers
          </span>
          <p className="text-lg font-black text-text-primary tabular-nums">
            {loading && !kpis ? '—' : formatInrFromMinor(kpis?.averageInvoiceValueMinor ?? 0)}
          </p>
          <p className="text-[10px] text-text-muted">
            {kpis?.uniqueCustomerCount ?? 0} customers · Settled {kpis?.periodSettledRatePercent ?? 0}%
          </p>
        </div>
      </div>

      {/* Empty Dataset Quick Action */}
      {!loading && overview && overview.kpis.invoiceCount === 0 && overview.kpis.collectionsInPeriodMinor === 0 && (
        <div className="bg-surface-app border border-dashed border-border-app rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-text-secondary">
            <FileText className="w-5 h-5 text-text-muted shrink-0" />
            <span>
              No finalized GST invoices or confirmed collections found for{' '}
              <strong>
                {overview.dateRange.from} to {overview.dateRange.to}
              </strong>
              . Switch to <strong>All Time</strong> or create a GST invoice.
            </span>
          </div>
          <Link
            href="/dashboard/gst-invoices/create"
            className="px-3.5 py-2 bg-primary-700 text-white rounded-lg font-semibold shrink-0 text-center"
          >
            Create GST Invoice
          </Link>
        </div>
      )}

      {/* Report Navigation Tabs */}
      <div className="border-b border-border-app flex items-center gap-1 overflow-x-auto pb-px">
        {(
          [
            { id: 'overview', label: 'Overview & Trends' },
            { id: 'tax-hsn', label: 'Tax, Rates & HSN/SAC' },
            { id: 'collections', label: 'Collections & Aging' },
            { id: 'customers-items', label: 'Customers & Items' },
            { id: 'register', label: 'GST Invoice Register' },
          ] as Array<{ id: GstReportTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2.5 text-xs font-bold whitespace-nowrap border-b-2 transition cursor-pointer ${
              activeTab === tab.id
                ? 'border-primary-700 text-primary-700'
                : 'border-transparent text-text-secondary hover:text-text-primary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Active Report Section */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <GstSalesTrendChart
            series={salesTrend?.series || []}
            groupBy={groupBy}
            onGroupByChange={setGroupBy}
            loading={loading}
          />
          <GstComponentChart data={taxBreakdown} />
          <GstReconciliationCard data={reconciliation} />
        </div>
      )}

      {activeTab === 'tax-hsn' && (
        <GstTaxAndHsnReports
          rateData={rateBreakdown}
          hsnData={hsnReport}
          hsnSearch={hsnSearch}
          onHsnSearchChange={(v) => {
            setHsnSearch(v);
            setHsnPage(1);
          }}
          hsnRateFilter={hsnRateFilter}
          onHsnRateFilterChange={(v) => {
            setHsnRateFilter(v);
            setHsnPage(1);
          }}
          hsnPage={hsnPage}
          onHsnPageChange={setHsnPage}
        />
      )}

      {activeTab === 'collections' && (
        <GstPaymentsAndReceivables
          businessId={activeBusinessId}
          paymentTrend={paymentTrend}
          paymentModes={paymentModes}
          paymentAccounts={paymentAccounts}
          outstanding={outstandingReport}
          outstandingBasis={outstandingBasis}
          onOutstandingBasisChange={(b) => {
            setOutstandingBasis(b);
            setOutstandingPage(1);
          }}
          dueStatusFilter={dueStatusFilter}
          onDueStatusFilterChange={(s) => {
            setDueStatusFilter(s);
            setOutstandingPage(1);
          }}
          outstandingSearch={outstandingSearch}
          onOutstandingSearchChange={(v) => {
            setOutstandingSearch(v);
            setOutstandingPage(1);
          }}
          outstandingPage={outstandingPage}
          onOutstandingPageChange={setOutstandingPage}
          onPaymentRecorded={() => setReloadTick((t) => t + 1)}
        />
      )}

      {activeTab === 'customers-items' && (
        <GstCustomersAndProducts
          customersData={customerReport}
          customerSearch={customerSearch}
          onCustomerSearchChange={(v) => {
            setCustomerSearch(v);
            setCustomerPage(1);
          }}
          customerSort={customerSort}
          onCustomerSortChange={(v) => {
            setCustomerSort(v);
            setCustomerPage(1);
          }}
          customerPage={customerPage}
          onCustomerPageChange={setCustomerPage}
          productsData={productReport}
          productSearch={productSearch}
          onProductSearchChange={(v) => {
            setProductSearch(v);
            setProductPage(1);
          }}
          productTypeFilter={productTypeFilter}
          onProductTypeFilterChange={(v) => {
            setProductTypeFilter(v);
            setProductPage(1);
          }}
          productSort={productSort}
          onProductSortChange={(v) => {
            setProductSort(v);
            setProductPage(1);
          }}
          productPage={productPage}
          onProductPageChange={setProductPage}
        />
      )}

      {activeTab === 'register' && (
        <GstInvoiceRegister
          data={invoiceRegister}
          statusFilter={registerStatus}
          onStatusFilterChange={(s) => {
            setRegisterStatus(s);
            setRegisterPage(1);
          }}
          search={registerSearch}
          onSearchChange={(v) => {
            setRegisterSearch(v);
            setRegisterPage(1);
          }}
          page={registerPage}
          onPageChange={setRegisterPage}
          onExportRegisterCsv={() => void handleExport('invoice-register')}
          exporting={exporting}
        />
      )}
    </div>
  );
}
