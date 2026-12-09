'use client';

import React from 'react';
import { MapPin, PieChart } from 'lucide-react';
import type { GstTaxBreakdownResponse } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstComponentChartProps {
  data: GstTaxBreakdownResponse | null;
}

const COMPONENT_COLORS: Record<string, { stroke: string; dot: string; text: string }> = {
  CGST: { stroke: '#2563eb', dot: 'bg-blue-600', text: 'text-blue-700' },
  SGST: { stroke: '#0d9488', dot: 'bg-teal-600', text: 'text-teal-700' },
  IGST: { stroke: '#7c3aed', dot: 'bg-violet-600', text: 'text-violet-700' },
  CESS: { stroke: '#d97706', dot: 'bg-amber-600', text: 'text-amber-700' },
};

export default function GstComponentChart({ data }: GstComponentChartProps) {
  const summary = data?.summary;
  const totalTax = summary?.totalGstChargedMinor ?? 0;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  const activeShares = (data?.componentShares || []).filter((c) => c.amountMinor > 0);
  const slices = activeShares.reduce<
    Array<{
      component: string;
      amountMinor: number;
      sharePercent: number;
      strokeLength: number;
      dashOffset: number;
      colors: { stroke: string; dot: string; text: string };
      _nextOffset: number;
    }>
  >((acc, c) => {
    const fraction = totalTax > 0 ? c.amountMinor / totalTax : 0;
    const strokeLength = fraction * circumference;
    const prevOffset = acc.length > 0 ? acc[acc.length - 1]._nextOffset : 0;
    acc.push({
      ...c,
      strokeLength,
      dashOffset: -prevOffset * circumference,
      colors: COMPONENT_COLORS[c.component] || COMPONENT_COLORS.CGST,
      _nextOffset: prevOffset + fraction,
    });
    return acc;
  }, []);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* CGST / SGST / IGST Donut + Supply Type Card */}
      <div className="lg:col-span-5 bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="border-b border-border-light pb-2.5 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <PieChart className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>GST Tax Component Breakdown</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Tax charged split across CGST, SGST, and IGST
            </p>
          </div>
          <span className="text-xs font-bold text-text-primary tabular-nums">
            {formatInrFromMinor(totalTax)}
          </span>
        </div>

        {totalTax === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            Zero GST tax charged across finalized invoices in this period.
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 120 120" className="w-32 h-32 -rotate-90" aria-label="GST components chart">
                <circle
                  cx="60"
                  cy="60"
                  r={radius}
                  fill="none"
                  stroke="#e5e7eb"
                  strokeWidth="16"
                />
                {slices.map((s) => (
                  <circle
                    key={s.component}
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke={s.colors.stroke}
                    strokeWidth="16"
                    strokeDasharray={`${s.strokeLength} ${circumference}`}
                    strokeDashoffset={s.dashOffset}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="text-[10px] font-semibold uppercase text-text-muted">Total GST</span>
                <span className="text-xs font-black text-text-primary tabular-nums px-2 truncate max-w-[96px]">
                  {formatInrFromMinor(totalTax)}
                </span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2.5">
              {(data?.componentShares || []).map((c) => {
                const colors = COMPONENT_COLORS[c.component] || COMPONENT_COLORS.CGST;
                return (
                  <div key={c.component} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-text-primary">
                        <span className={`w-2.5 h-2.5 rounded-full ${colors.dot}`} />
                        {c.component}
                      </span>
                      <span className="font-bold text-text-primary tabular-nums">
                        {formatInrFromMinor(c.amountMinor)}{' '}
                        <span className="text-text-muted font-normal">({c.sharePercent}%)</span>
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-surface-2-app rounded-full overflow-hidden">
                      <div
                        className={`h-full ${colors.dot}`}
                        style={{ width: `${Math.min(100, c.sharePercent)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Intra-State vs Inter-State Comparison */}
        {data?.bySupplyType && (
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border-light">
            <div className="bg-surface-2-app/80 border border-border-app rounded-lg p-3 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-text-muted block">
                Intra-State (CGST+SGST)
              </span>
              <p className="text-sm font-black text-text-primary tabular-nums">
                {formatInrFromMinor(data.bySupplyType.INTRA_STATE.invoiceValueMinor)}
              </p>
              <p className="text-[11px] text-text-muted tabular-nums">
                {data.bySupplyType.INTRA_STATE.invoiceCount} inv · Tax{' '}
                {formatInrFromMinor(data.bySupplyType.INTRA_STATE.totalTaxMinor)}
              </p>
            </div>
            <div className="bg-surface-2-app/80 border border-border-app rounded-lg p-3 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-text-muted block">
                Inter-State (IGST)
              </span>
              <p className="text-sm font-black text-text-primary tabular-nums">
                {formatInrFromMinor(data.bySupplyType.INTER_STATE.invoiceValueMinor)}
              </p>
              <p className="text-[11px] text-text-muted tabular-nums">
                {data.bySupplyType.INTER_STATE.invoiceCount} inv · Tax{' '}
                {formatInrFromMinor(data.bySupplyType.INTER_STATE.totalTaxMinor)}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Place of Supply (State-Wise) Table */}
      <div className="lg:col-span-7 bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-3">
        <div className="border-b border-border-light pb-2.5 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>Place of Supply Breakdown</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              State-wise taxable supply, CGST, SGST, IGST, and invoice totals
            </p>
          </div>
          <span className="text-[11px] text-text-muted">
            {data?.byPlaceOfSupply?.length || 0} states
          </span>
        </div>

        {(!data?.byPlaceOfSupply || data.byPlaceOfSupply.length === 0) ? (
          <div className="py-10 text-center text-xs text-text-muted">
            No Place of Supply data for the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">State</th>
                  <th className="pb-2 pr-3">Supply</th>
                  <th className="pb-2 pr-3 text-right">Inv</th>
                  <th className="pb-2 pr-3 text-right">Taxable</th>
                  <th className="pb-2 pr-3 text-right">CGST</th>
                  <th className="pb-2 pr-3 text-right">SGST</th>
                  <th className="pb-2 pr-3 text-right">IGST</th>
                  <th className="pb-2 text-right">Total Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {data.byPlaceOfSupply.map((row, idx) => (
                  <tr key={`${row.state}-${row.supplyType}-${idx}`} className="hover:bg-surface-2-app/40">
                    <td className="py-2.5 pr-3 font-semibold text-text-primary">
                      {row.state}
                      {row.stateCode ? (
                        <span className="ml-1 text-[10px] font-mono text-text-muted">
                          ({row.stateCode})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          row.supplyType === 'INTER_STATE'
                            ? 'bg-violet-50 text-violet-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {row.supplyType === 'INTER_STATE' ? 'Inter' : 'Intra'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{row.invoiceCount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(row.taxableValueMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(row.cgstMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(row.sgstMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(row.igstMinor)}
                    </td>
                    <td className="py-2.5 text-right font-bold text-text-primary tabular-nums">
                      {formatInrFromMinor(row.invoiceValueMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
