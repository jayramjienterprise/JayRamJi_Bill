'use client';

import React from 'react';
import { AlertTriangle, Hash, Percent, Search } from 'lucide-react';
import type {
  GstHsnSacReportResponse,
  GstRateBreakdownResponse,
} from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstTaxAndHsnReportsProps {
  rateData: GstRateBreakdownResponse | null;
  hsnData: GstHsnSacReportResponse | null;
  hsnSearch: string;
  onHsnSearchChange: (val: string) => void;
  hsnRateFilter: string;
  onHsnRateFilterChange: (val: string) => void;
  hsnPage: number;
  onHsnPageChange: (page: number) => void;
}

export default function GstTaxAndHsnReports({
  rateData,
  hsnData,
  hsnSearch,
  onHsnSearchChange,
  hsnRateFilter,
  onHsnRateFilterChange,
  hsnPage,
  onHsnPageChange,
}: GstTaxAndHsnReportsProps) {
  const rates = rateData?.rates || [];
  const entries = hsnData?.entries || [];

  return (
    <div className="space-y-6">
      {/* GST Rate Slab Breakdown */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-2.5">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>GST Rate-Wise Sales &amp; Tax Summary</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Grouped by item GST slab (0%, 5%, 12%, 18%, 28%) from finalized GST invoices
            </p>
          </div>
          {rateData?.totals && (
            <div className="text-xs text-text-secondary flex flex-wrap gap-3 tabular-nums">
              <span>
                Rounding Adj: <strong>{formatInrFromMinor(rateData.totals.roundingMinor)}</strong>
              </span>
              <span>
                Net Invoice Value:{' '}
                <strong className="text-text-primary">
                  {formatInrFromMinor(rateData.totals.grandTotalMinor)}
                </strong>
              </span>
            </div>
          )}
        </div>

        {rates.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No GST slab line items found in this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">GST Slab</th>
                  <th className="pb-2 pr-3 text-right">Invoices</th>
                  <th className="pb-2 pr-3 text-right">Line Items</th>
                  <th className="pb-2 pr-3 text-right">Taxable Value</th>
                  <th className="pb-2 pr-3 text-right">CGST</th>
                  <th className="pb-2 pr-3 text-right">SGST</th>
                  <th className="pb-2 pr-3 text-right">IGST</th>
                  <th className="pb-2 pr-3 text-right">Total GST</th>
                  <th className="pb-2 pr-3 text-right">Gross (Pre-Round)</th>
                  <th className="pb-2 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {rates.map((r) => (
                  <tr key={r.gstRateBps} className="hover:bg-surface-2-app/40">
                    <td className="py-2.5 pr-3 font-bold text-text-primary">{r.rateLabel}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.invoiceCount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.lineItemCount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">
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
                    <td className="py-2.5 pr-3 text-right tabular-nums font-bold text-blue-700">
                      {formatInrFromMinor(r.totalTaxMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-bold text-text-primary">
                      {formatInrFromMinor(r.grossAmountMinor)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-text-secondary">
                      {r.taxableSharePercent}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rateData?.totals?.note && (
              <p className="text-[11px] text-text-muted mt-2.5">{rateData.totals.note}</p>
            )}
          </div>
        )}
      </div>

      {/* HSN / SAC Summary Table */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-light pb-3">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Hash className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>HSN / SAC Summary</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              String HSN/SAC codes grouped cleanly by UOM and GST rate (leading zeros preserved)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={hsnSearch}
                onChange={(e) => onHsnSearchChange(e.target.value)}
                placeholder="Search HSN/SAC or item…"
                className="pl-8 pr-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
              />
            </div>

            <select
              value={hsnRateFilter}
              onChange={(e) => onHsnRateFilterChange(e.target.value)}
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
            >
              <option value="">All GST Slabs</option>
              {[0, 500, 1200, 1800, 2800].map((bps) => (
                <option key={bps} value={String(bps)}>
                  {bps / 100}% GST
                </option>
              ))}
            </select>
          </div>
        </div>

        {hsnData && hsnData.summary.missingHsnLineCount > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              <strong>{hsnData.summary.missingHsnLineCount}</strong> finalized line item(s) (taxable{' '}
              <strong>{formatInrFromMinor(hsnData.summary.missingHsnTaxableMinor)}</strong>) have no
              HSN/SAC code recorded and are grouped separately below.
            </span>
          </div>
        )}

        {entries.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No HSN / SAC rows match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">HSN / SAC</th>
                  <th className="pb-2 pr-3">Sample Item(s)</th>
                  <th className="pb-2 pr-3">UOM</th>
                  <th className="pb-2 pr-3 text-right">Rate</th>
                  <th className="pb-2 pr-3 text-right">Qty</th>
                  <th className="pb-2 pr-3 text-right">Taxable Value</th>
                  <th className="pb-2 pr-3 text-right">CGST</th>
                  <th className="pb-2 pr-3 text-right">SGST</th>
                  <th className="pb-2 pr-3 text-right">IGST</th>
                  <th className="pb-2 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {entries.map((entry, idx) => (
                  <tr
                    key={`${entry.hsnSacDisplay}-${entry.uom}-${entry.gstRateBps}-${idx}`}
                    className="hover:bg-surface-2-app/40"
                  >
                    <td className="py-2.5 pr-3 font-mono font-bold text-text-primary">
                      {entry.isMissingHsnSac ? (
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-sans text-[11px]">
                          Missing / Unspecified
                        </span>
                      ) : (
                        entry.hsnSac
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-text-secondary max-w-[220px] truncate">
                      {entry.sampleDescriptions.join(', ') || '—'}
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-text-secondary">{entry.uom}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{entry.gstRatePercent}%</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{entry.totalQuantity}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold text-text-primary">
                      {formatInrFromMinor(entry.taxableValueMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(entry.cgstMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(entry.sgstMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(entry.igstMinor)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums font-bold text-blue-700">
                      {formatInrFromMinor(entry.totalTaxMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {hsnData && hsnData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-border-light text-xs text-text-secondary">
            <span>
              Page {hsnPage} of {hsnData.pagination.totalPages} ({hsnData.pagination.total} groups)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={hsnPage <= 1}
                onClick={() => onHsnPageChange(hsnPage - 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={hsnPage >= hsnData.pagination.totalPages}
                onClick={() => onHsnPageChange(hsnPage + 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
