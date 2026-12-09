'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Building,
  Clock,
  CreditCard,
  ExternalLink,
  Search,
  Wallet,
} from 'lucide-react';
import type {
  GstOutstandingReportResponse,
  GstPaymentAccountsResponse,
  GstPaymentModesResponse,
  GstPaymentTrendResponse,
} from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';
import { getPaymentMethodIcon } from '../../components/PaymentMethodsSummaryCard';
import GstRecordPaymentModal from '../../gst-invoices/components/GstRecordPaymentModal';

interface GstPaymentsAndReceivablesProps {
  businessId: string;
  paymentTrend: GstPaymentTrendResponse | null;
  paymentModes: GstPaymentModesResponse | null;
  paymentAccounts: GstPaymentAccountsResponse | null;
  outstanding: GstOutstandingReportResponse | null;
  outstandingBasis: 'ALL_TIME' | 'PERIOD';
  onOutstandingBasisChange: (basis: 'ALL_TIME' | 'PERIOD') => void;
  dueStatusFilter: 'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID';
  onDueStatusFilterChange: (status: 'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID') => void;
  outstandingSearch: string;
  onOutstandingSearchChange: (val: string) => void;
  outstandingPage: number;
  onOutstandingPageChange: (page: number) => void;
  onPaymentRecorded: () => Promise<void> | void;
}

const AGING_BADGE_MAP: Record<string, { badge: string; text: string }> = {
  CURRENT_NOT_DUE: { badge: 'bg-emerald-50 border-emerald-200', text: 'text-emerald-700' },
  OVERDUE_1_15: { badge: 'bg-amber-50 border-amber-200', text: 'text-amber-700' },
  OVERDUE_16_30: { badge: 'bg-amber-100 border-amber-300', text: 'text-amber-800' },
  OVERDUE_31_60: { badge: 'bg-orange-50 border-orange-200', text: 'text-orange-700' },
  OVERDUE_61_90: { badge: 'bg-rose-50 border-rose-200', text: 'text-rose-700' },
  OVERDUE_90_PLUS: { badge: 'bg-rose-100 border-rose-300', text: 'text-rose-800' },
  DUE_DATE_NOT_AVAILABLE: { badge: 'bg-slate-50 border-slate-200', text: 'text-slate-600' },
};

export default function GstPaymentsAndReceivables({
  businessId,
  paymentTrend,
  paymentModes,
  paymentAccounts,
  outstanding,
  outstandingBasis,
  onOutstandingBasisChange,
  dueStatusFilter,
  onDueStatusFilterChange,
  outstandingSearch,
  onOutstandingSearchChange,
  outstandingPage,
  onOutstandingPageChange,
  onPaymentRecorded,
}: GstPaymentsAndReceivablesProps) {
  const [paymentTarget, setPaymentTarget] = useState<{
    invoiceId: string;
    invoiceNumber: string | null;
    dueAmountMinor: number;
    grandTotalMinor: number;
  } | null>(null);

  const trendSeries = paymentTrend?.series || [];
  const maxTrend = Math.max(...trendSeries.map((t) => t.totalReceivedMinor), 10000);

  return (
    <div className="space-y-6">
      {/* Payment Collections Trend */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-2.5">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              <span>GST Payment Collections Trend</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Confirmed payments received on GST invoices grouped by payment receipt date (IST)
            </p>
          </div>
          <span className="text-xs font-black text-emerald-700 tabular-nums">
            {formatInrFromMinor(paymentModes?.totalReceivedMinor ?? 0)}
          </span>
        </div>

        {trendSeries.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No confirmed GST payment collections recorded in this date range.
          </div>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div
              className="flex items-end gap-1.5 h-36 pt-4 pb-1 border-b border-border-app"
              style={{
                minWidth: trendSeries.length > 24 ? `${trendSeries.length * 24}px` : undefined,
              }}
            >
              {trendSeries.map((pt, idx) => {
                const hPct = Math.min(100, (pt.totalReceivedMinor / maxTrend) * 100);
                const showLabel =
                  trendSeries.length <= 12 ||
                  idx === 0 ||
                  idx === trendSeries.length - 1 ||
                  idx % Math.ceil(trendSeries.length / 7) === 0;
                return (
                  <div
                    key={pt.period}
                    className="flex-1 min-w-[14px] h-full flex flex-col items-center justify-end group"
                    title={`${pt.dateLabel}: ${formatInrFromMinor(pt.totalReceivedMinor)} (${pt.paymentCount} txn)`}
                  >
                    <div
                      style={{ height: `${Math.max(pt.totalReceivedMinor > 0 ? 4 : 0, hPct)}%` }}
                      className="w-2 sm:w-3 bg-emerald-500 group-hover:bg-emerald-600 rounded-t-xs transition-all"
                    />
                    {showLabel && (
                      <span className="text-[9px] text-text-muted mt-1 truncate max-w-[46px]">
                        {pt.dateLabel}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Payment Modes & Receiving Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-border-light pb-2">
            <div>
              <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-primary-700" aria-hidden="true" />
                <span>Payment Mode Breakdown</span>
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">
                UPI, QR Code, Bank Transfer, Cash, and Cheque tracked separately
              </p>
            </div>
            <span className="text-xs font-bold text-text-secondary tabular-nums">
              {paymentModes?.totalTransactions ?? 0} txn
            </span>
          </div>

          {(!paymentModes?.modes || paymentModes.modes.length === 0) ? (
            <div className="py-8 text-center text-xs text-text-muted">
              No payment mode records in the selected period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                    <th className="pb-2">Mode</th>
                    <th className="pb-2 text-right">Txn</th>
                    <th className="pb-2 text-right">Amount Received</th>
                    <th className="pb-2 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light">
                  {paymentModes.modes.map((m) => (
                    <tr key={m.method} className="hover:bg-surface-2-app/40">
                      <td className="py-2.5 font-semibold text-text-primary flex items-center gap-2">
                        {getPaymentMethodIcon(m.method)}
                        <span>{m.label}</span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{m.transactionCount}</td>
                      <td className="py-2.5 text-right font-bold text-text-primary tabular-nums">
                        {formatInrFromMinor(m.amountMinor)}
                      </td>
                      <td className="py-2.5 text-right font-semibold text-emerald-700 tabular-nums">
                        {m.sharePercent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-border-light pb-2">
            <div>
              <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
                <Building className="w-4 h-4 text-primary-700" aria-hidden="true" />
                <span>Receiving Accounts Performance</span>
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">
                Bank accounts, UPI accounts, and cash counter collections
              </p>
            </div>
            <span className="text-xs font-bold text-emerald-700 tabular-nums">
              {formatInrFromMinor(paymentAccounts?.totalReceivedMinor ?? 0)}
            </span>
          </div>

          {(!paymentAccounts?.accounts || paymentAccounts.accounts.length === 0) ? (
            <div className="py-8 text-center text-xs text-text-muted">
              No receiving account settlements in this period.
            </div>
          ) : (
            <div className="space-y-2.5">
              {paymentAccounts.accounts.map((acc, idx) => (
                <div
                  key={`${acc.accountId || 'cash'}-${idx}`}
                  className="p-3 rounded-lg border border-border-light bg-surface-2-app/40 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-text-primary truncate">{acc.accountName}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-surface-app border border-border-app text-text-secondary">
                        {acc.type}
                      </span>
                      {acc.isArchived && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Archived
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-text-muted mt-0.5 font-mono truncate">
                      {acc.maskedIdentifier || 'Direct Cash Counter'} · {acc.paymentCount} payment(s)
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="font-black text-text-primary">
                      {formatInrFromMinor(acc.amountReceivedMinor)}
                    </p>
                    <p className="text-[11px] font-semibold text-emerald-700">{acc.sharePercent}%</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Outstanding Receivables & Aging */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-border-light pb-3">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-amber-700" aria-hidden="true" />
              <span>GST Outstanding Receivables &amp; Aging</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Aging computed in Asia/Kolkata as of {outstanding?.agingAsOf || 'today'} from invoice due date or deterministic payment terms
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border-app bg-surface-2-app p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onOutstandingBasisChange('ALL_TIME')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  outstandingBasis === 'ALL_TIME'
                    ? 'bg-primary-700 text-white'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                All-Time AR
              </button>
              <button
                type="button"
                onClick={() => onOutstandingBasisChange('PERIOD')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  outstandingBasis === 'PERIOD'
                    ? 'bg-primary-700 text-white'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                Period Invoices Only
              </button>
            </div>

            <select
              value={dueStatusFilter}
              onChange={(e) =>
                onDueStatusFilterChange(
                  e.target.value as 'ALL_DUE' | 'UNPAID' | 'PARTIALLY_PAID' | 'EXCESS_PAID'
                )
              }
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary"
            >
              <option value="ALL_DUE">All Open Dues &amp; Excess</option>
              <option value="UNPAID">Unpaid Only</option>
              <option value="PARTIALLY_PAID">Partially Paid Only</option>
              <option value="EXCESS_PAID">Excess Paid Only</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={outstandingSearch}
                onChange={(e) => onOutstandingSearchChange(e.target.value)}
                placeholder="Search invoice # or customer…"
                className="pl-8 pr-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
              />
            </div>
          </div>
        </div>

        {/* Aging Buckets */}
        {outstanding?.agingBuckets && (
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
            {outstanding.agingBuckets.map((b) => {
              const style = AGING_BADGE_MAP[b.bucket] || AGING_BADGE_MAP.DUE_DATE_NOT_AVAILABLE;
              return (
                <div key={b.bucket} className={`rounded-lg border p-2.5 space-y-0.5 ${style.badge}`}>
                  <span className="text-[10px] font-bold uppercase text-text-secondary block truncate">
                    {b.label}
                  </span>
                  <p className={`text-sm font-black tabular-nums ${style.text}`}>
                    {formatInrFromMinor(b.dueAmountMinor)}
                  </p>
                  <span className="text-[10px] text-text-muted block">
                    {b.invoiceCount} {b.invoiceCount === 1 ? 'invoice' : 'invoices'}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Receivable Action Table */}
        {(!outstanding?.items || outstanding.items.length === 0) ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No matching GST receivables found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">Invoice #</th>
                  <th className="pb-2 pr-3">Customer</th>
                  <th className="pb-2 pr-3">Inv Date</th>
                  <th className="pb-2 pr-3">Due / Terms</th>
                  <th className="pb-2 pr-3">Aging</th>
                  <th className="pb-2 pr-3 text-right">Total</th>
                  <th className="pb-2 pr-3 text-right">Paid</th>
                  <th className="pb-2 pr-3 text-right">Due / Excess</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {outstanding.items.map((item) => {
                  const ageStyle =
                    AGING_BADGE_MAP[item.agingBucket] || AGING_BADGE_MAP.DUE_DATE_NOT_AVAILABLE;
                  return (
                    <tr key={item.invoiceId} className="hover:bg-surface-2-app/40">
                      <td className="py-2.5 pr-3 font-mono font-bold text-text-primary">
                        <Link
                          href={`/dashboard/gst-invoices/detail/${item.invoiceId}`}
                          className="hover:text-primary-700 hover:underline inline-flex items-center gap-1"
                        >
                          <span>{item.invoiceNumber || '—'}</span>
                          <ExternalLink className="w-3 h-3 opacity-60" />
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-text-primary">{item.customerName}</div>
                        {item.customerGstin && (
                          <div className="text-[10px] font-mono text-text-muted">
                            {item.customerGstin}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-text-secondary">
                        {item.invoiceDateIst}
                      </td>
                      <td className="py-2.5 pr-3 text-text-secondary">
                        {item.dueDateIst ? (
                          <span className="tabular-nums">{item.dueDateIst}</span>
                        ) : (
                          <span className="text-text-muted italic">
                            {item.paymentTerms || 'Not specified'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${ageStyle.badge} ${ageStyle.text}`}
                        >
                          {item.daysOverdue === null
                            ? 'No Due Date'
                            : item.daysOverdue <= 0
                            ? 'Not Due'
                            : `${item.daysOverdue}d overdue`}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {formatInrFromMinor(item.grandTotalMinor)}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums text-emerald-700 font-semibold">
                        {formatInrFromMinor(item.paidAmountMinor)}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {item.dueAmountMinor > 0 ? (
                          <span className="font-black text-amber-700">
                            {formatInrFromMinor(item.dueAmountMinor)}
                          </span>
                        ) : item.excessPaidMinor > 0 ? (
                          <span className="font-bold text-violet-700">
                            Excess {formatInrFromMinor(item.excessPaidMinor)}
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Settled</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                        {item.dueAmountMinor > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPaymentTarget({
                                invoiceId: item.invoiceId,
                                invoiceNumber: item.invoiceNumber,
                                dueAmountMinor: item.dueAmountMinor,
                                grandTotalMinor: item.grandTotalMinor,
                              })
                            }
                            className="px-2.5 py-1 rounded-md bg-primary-700 hover:bg-primary-800 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Record Payment
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {outstanding && outstanding.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-border-light text-xs text-text-secondary">
            <span>
              Page {outstandingPage} of {outstanding.pagination.totalPages} ({outstanding.pagination.total}{' '}
              invoices)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={outstandingPage <= 1}
                onClick={() => onOutstandingPageChange(outstandingPage - 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={outstandingPage >= outstanding.pagination.totalPages}
                onClick={() => onOutstandingPageChange(outstandingPage + 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {paymentTarget && (
        <GstRecordPaymentModal
          isOpen={Boolean(paymentTarget)}
          invoiceId={paymentTarget.invoiceId}
          invoiceNumber={paymentTarget.invoiceNumber}
          dueAmountMinor={paymentTarget.dueAmountMinor}
          grandTotalMinor={paymentTarget.grandTotalMinor}
          businessId={businessId}
          onClose={() => setPaymentTarget(null)}
          onSuccess={async () => {
            setPaymentTarget(null);
            await onPaymentRecorded();
          }}
        />
      )}
    </div>
  );
}
