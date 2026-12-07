'use client';

import React from 'react';
import { AlertCircle, Calculator, Loader2 } from 'lucide-react';
import type { CalculateGstPreviewResponse } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor, formatSignedInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstCalculationSummaryProps {
  calculation: CalculateGstPreviewResponse | null;
  calculating: boolean;
  error: string | null;
  isStale: boolean;
}

export default function GstCalculationSummary({
  calculation,
  calculating,
  error,
  isStale,
}: GstCalculationSummaryProps) {
  const totals = calculation?.totals;
  const taxes = totals?.taxes || [];
  const cgstTotal = taxes.filter((t) => t.type === 'CGST').reduce((s, t) => s + t.amountMinor, 0);
  const sgstTotal = taxes.filter((t) => t.type === 'SGST').reduce((s, t) => s + t.amountMinor, 0);
  const igstTotal = taxes.filter((t) => t.type === 'IGST').reduce((s, t) => s + t.amountMinor, 0);
  const isInterState = calculation?.supplyType === 'INTER_STATE';
  const summaryRows = totals?.gstSummary || [];
  const totalSummaryTaxable = summaryRows.reduce((s, r) => s + r.taxableAmountMinor, 0);
  const totalSummaryCgst = summaryRows.reduce((s, r) => s + r.cgstAmountMinor, 0);
  const totalSummarySgst = summaryRows.reduce((s, r) => s + r.sgstAmountMinor, 0);
  const totalSummaryIgst = summaryRows.reduce((s, r) => s + r.igstAmountMinor, 0);
  const totalSummaryTax = summaryRows.reduce((s, r) => s + r.totalTaxMinor, 0);

  const fmtPct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-border-light pb-3">
        <div className="flex items-center gap-2">
          <Calculator className="w-4 h-4 text-primary-700" aria-hidden="true" />
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            Backend GST Calculation Summary
          </h2>
        </div>

        {calculating ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-700">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Calculating…</span>
          </span>
        ) : isStale ? (
          <span className="text-[11px] font-semibold text-warning-app">Pending valid inputs</span>
        ) : calculation ? (
          <span className="text-[11px] font-semibold text-success-app">Synced with GST engine</span>
        ) : null}
      </div>

      {error && (
        <div className="p-3 bg-danger-soft border border-danger-app/20 text-danger-app text-xs rounded-lg flex items-start gap-2 font-medium">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!totals ? (
        <p className="text-xs text-text-muted py-2">
          Add at least one valid item with price, quantity, and place of supply to calculate GST totals.
        </p>
      ) : (
        <div className="space-y-4">
          {/* Totals Breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-surface-2-app/60 rounded-xl border border-border-light">
              <p className="text-[10px] font-bold uppercase text-text-muted">Taxable Value</p>
              <p className="font-bold text-text-primary text-sm mt-0.5 tabular-nums">
                {formatInrFromMinor(totals.taxableAmountMinor)}
              </p>
            </div>

            {isInterState ? (
              <div className="p-3 bg-surface-2-app/60 rounded-xl border border-border-light">
                <p className="text-[10px] font-bold uppercase text-text-muted">Total GST (IGST)</p>
                <p className="font-bold text-text-primary text-sm mt-0.5 tabular-nums">
                  {formatInrFromMinor(igstTotal)}
                </p>
              </div>
            ) : (
              <div className="p-3 bg-surface-2-app/60 rounded-xl border border-border-light">
                <p className="text-[10px] font-bold uppercase text-text-muted">Total GST (CGST + SGST)</p>
                <p className="font-bold text-text-primary text-xs mt-0.5 tabular-nums">
                  {formatInrFromMinor(cgstTotal)} + {formatInrFromMinor(sgstTotal)}
                </p>
                <p className="text-[10px] text-text-muted mt-0.5 tabular-nums">
                  Total: {formatInrFromMinor(totals.taxTotalMinor)}
                </p>
              </div>
            )}

            <div className="p-3 bg-surface-2-app/60 rounded-xl border border-border-light">
              <p className="text-[10px] font-bold uppercase text-text-muted">Round Off</p>
              <p className="font-bold text-text-primary text-sm mt-0.5 tabular-nums">
                {formatSignedInrFromMinor(totals.roundingMinor)}
              </p>
            </div>

            <div className="p-3 bg-primary-900 text-white rounded-xl border border-primary-800">
              <p className="text-[10px] font-bold uppercase text-primary-300">Grand Total (INR)</p>
              <p className="font-bold text-base mt-0.5 tabular-nums">
                {formatInrFromMinor(totals.grandTotalMinor)}
              </p>
            </div>
          </div>

          {/* Rate-wise GST Summary Table (Total Tax column shows tax sum) */}
          {summaryRows.length > 0 && (
            <div className="overflow-x-auto border border-border-app rounded-xl">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="bg-surface-2-app border-b border-border-app text-text-muted font-bold">
                    <th className="py-2 px-2.5 border-r border-border-app">GST %</th>
                    <th className="py-2 px-2.5 text-right border-r border-border-app">Taxable Value</th>
                    {isInterState ? (
                      <>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">IGST %</th>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">IGST Amt.</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">CGST %</th>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">CGST Amt.</th>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">SGST %</th>
                        <th className="py-2 px-2.5 text-right border-r border-border-app">SGST Amt.</th>
                      </>
                    )}
                    <th className="py-2 px-2.5 text-right">Total Tax</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light tabular-nums">
                  {summaryRows.map((row) => (
                    <tr key={row.gstRateBps}>
                      <td className="py-2 px-2.5 font-semibold text-text-primary border-r border-border-light">
                        {fmtPct(row.gstRateBps)}
                      </td>
                      <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                        {formatInrFromMinor(row.taxableAmountMinor)}
                      </td>
                      {isInterState ? (
                        <>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {fmtPct(row.igstRateBps)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {formatInrFromMinor(row.igstAmountMinor)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {fmtPct(row.cgstRateBps)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {formatInrFromMinor(row.cgstAmountMinor)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {fmtPct(row.sgstRateBps)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-text-secondary border-r border-border-light">
                            {formatInrFromMinor(row.sgstAmountMinor)}
                          </td>
                        </>
                      )}
                      <td className="py-2 px-2.5 text-right font-bold text-text-primary">
                        {formatInrFromMinor(row.totalTaxMinor)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-surface-2-app/80 font-bold text-text-primary border-t border-border-app">
                    <td className="py-2 px-2.5 border-r border-border-app">Total</td>
                    <td className="py-2 px-2.5 text-right border-r border-border-app">
                      {formatInrFromMinor(totalSummaryTaxable)}
                    </td>
                    {isInterState ? (
                      <>
                        <td className="py-2 px-2.5 border-r border-border-app" />
                        <td className="py-2 px-2.5 text-right border-r border-border-app">
                          {formatInrFromMinor(totalSummaryIgst)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="py-2 px-2.5 border-r border-border-app" />
                        <td className="py-2 px-2.5 text-right border-r border-border-app">
                          {formatInrFromMinor(totalSummaryCgst)}
                        </td>
                        <td className="py-2 px-2.5 border-r border-border-app" />
                        <td className="py-2 px-2.5 text-right border-r border-border-app">
                          {formatInrFromMinor(totalSummarySgst)}
                        </td>
                      </>
                    )}
                    <td className="py-2 px-2.5 text-right">{formatInrFromMinor(totalSummaryTax)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Amount & GST in Words */}
          <div className="p-3 bg-surface-2-app/40 border border-border-light rounded-xl text-xs space-y-1">
            <p className="text-text-primary">
              <span>Bill Amount in Words: </span>
              <strong className="font-bold">{calculation.amountInWords || '—'}</strong>
            </p>
            {calculation.gstMetadata?.totalTaxInWords && (
              <p className="text-text-secondary">
                <span className="font-semibold">Total GST in Words: </span>
                {calculation.gstMetadata.totalTaxInWords}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
