'use client';

import React from 'react';
import Link from 'next/link';
import { Download, ExternalLink, FileSpreadsheet, Search } from 'lucide-react';
import type { GstInvoiceRegisterResponse } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstInvoiceRegisterProps {
  data: GstInvoiceRegisterResponse | null;
  statusFilter: 'FINALIZED' | 'DRAFT' | 'CANCELLED' | 'ALL';
  onStatusFilterChange: (val: 'FINALIZED' | 'DRAFT' | 'CANCELLED' | 'ALL') => void;
  search: string;
  onSearchChange: (val: string) => void;
  page: number;
  onPageChange: (page: number) => void;
  onExportRegisterCsv: () => void;
  exporting?: boolean;
}

export default function GstInvoiceRegister({
  data,
  statusFilter,
  onStatusFilterChange,
  search,
  onSearchChange,
  page,
  onPageChange,
  onExportRegisterCsv,
  exporting = false,
}: GstInvoiceRegisterProps) {
  const rows = data?.rows || [];
  const totals = data?.totalsSummary;

  return (
    <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-border-light pb-3">
        <div>
          <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-primary-700" aria-hidden="true" />
            <span>GST Invoice Register</span>
          </h3>
          <p className="text-[11px] text-text-muted mt-0.5">
            Invoice-level accounting register with CGST, SGST, IGST, rounding, paid, and due balances
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) =>
              onStatusFilterChange(e.target.value as 'FINALIZED' | 'DRAFT' | 'CANCELLED' | 'ALL')
            }
            className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary"
          >
            <option value="FINALIZED">Status: Finalized</option>
            <option value="ALL">Status: All (Finalized/Draft/Cancelled)</option>
            <option value="DRAFT">Status: Draft Only</option>
            <option value="CANCELLED">Status: Cancelled Only</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search #, customer, GSTIN…"
              className="pl-8 pr-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
            />
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={onExportRegisterCsv}
            className="px-3 py-1.5 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export Full Register CSV'}</span>
          </button>
        </div>
      </div>

      {/* Register Totals Summary Strip (Finalized Only) */}
      {totals && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 bg-surface-2-app/60 border border-border-light rounded-lg p-3 text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Finalized</span>
            <strong className="text-text-primary tabular-nums">{totals.finalizedCount}</strong>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Taxable</span>
            <strong className="text-text-primary tabular-nums">
              {formatInrFromMinor(totals.taxableValueMinor)}
            </strong>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Total GST</span>
            <strong className="text-blue-700 tabular-nums">
              {formatInrFromMinor(totals.totalTaxMinor)}
            </strong>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Grand Total</span>
            <strong className="text-text-primary tabular-nums">
              {formatInrFromMinor(totals.grandTotalMinor)}
            </strong>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Paid</span>
            <strong className="text-emerald-700 tabular-nums">
              {formatInrFromMinor(totals.paidAmountMinor)}
            </strong>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-text-muted block">Due</span>
            <strong className="text-amber-700 tabular-nums">
              {formatInrFromMinor(totals.dueAmountMinor)}
            </strong>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="py-10 text-center text-xs text-text-muted">
          No GST invoices match the register filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                <th className="pb-2 pr-3">Invoice #</th>
                <th className="pb-2 pr-3">Inv Date</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Customer</th>
                <th className="pb-2 pr-3">GSTIN</th>
                <th className="pb-2 pr-3">POS</th>
                <th className="pb-2 pr-3">Supply</th>
                <th className="pb-2 pr-3 text-right">Taxable</th>
                <th className="pb-2 pr-3 text-right">CGST</th>
                <th className="pb-2 pr-3 text-right">SGST</th>
                <th className="pb-2 pr-3 text-right">IGST</th>
                <th className="pb-2 pr-3 text-right">Round Off</th>
                <th className="pb-2 pr-3 text-right">Grand Total</th>
                <th className="pb-2 pr-3 text-right">Paid</th>
                <th className="pb-2 pr-3 text-right">Due</th>
                <th className="pb-2">Pay Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-light">
              {rows.map((r) => (
                <tr key={r.invoiceId} className="hover:bg-surface-2-app/40">
                  <td className="py-2.5 pr-3 font-mono font-bold text-text-primary">
                    <Link
                      href={`/dashboard/gst-invoices/detail/${r.invoiceId}`}
                      className="hover:text-primary-700 hover:underline inline-flex items-center gap-1"
                    >
                      <span>{r.invoiceNumber || 'DRAFT'}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Link>
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-text-secondary">
                    {r.invoiceDateIst}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.status === 'FINALIZED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : r.status === 'CANCELLED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 font-semibold text-text-primary max-w-[180px] truncate">
                    {r.customerName}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-text-secondary">
                    {r.customerGstin || '—'}
                  </td>
                  <td className="py-2.5 pr-3 text-text-secondary">
                    {r.placeOfSupplyState || '—'}
                    {r.placeOfSupplyStateCode ? ` (${r.placeOfSupplyStateCode})` : ''}
                  </td>
                  <td className="py-2.5 pr-3">
                    {r.supplyType === 'INTER_STATE' ? 'Inter' : 'Intra'}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInrFromMinor(r.taxableValueMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInrFromMinor(r.cgstMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInrFromMinor(r.sgstMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInrFromMinor(r.igstMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInrFromMinor(r.roundingMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-bold text-text-primary">
                    {formatInrFromMinor(r.grandTotalMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-emerald-700">
                    {formatInrFromMinor(r.paidAmountMinor)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-semibold text-amber-700">
                    {r.excessPaidMinor > 0
                      ? `Excess ${formatInrFromMinor(r.excessPaidMinor)}`
                      : formatInrFromMinor(r.dueAmountMinor)}
                  </td>
                  <td className="py-2.5">
                    <span className="text-[11px] font-semibold text-text-secondary">
                      {r.paymentStatus}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pagination.totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 border-t border-border-light text-xs text-text-secondary">
          <span>
            Page {page} of {data.pagination.totalPages} ({data.pagination.total} matching rows)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= data.pagination.totalPages}
              onClick={() => onPageChange(page + 1)}
              className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
