'use client';

import React, { useState } from 'react';
import { HelpCircle, TrendingUp } from 'lucide-react';
import type { GstSalesTrendPoint } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstSalesTrendChartProps {
  series: GstSalesTrendPoint[];
  groupBy: string;
  onGroupByChange: (groupBy: 'day' | 'week' | 'month' | 'quarter' | 'year') => void;
  loading?: boolean;
}

const GRANULARITIES: Array<{ value: 'day' | 'week' | 'month' | 'quarter' | 'year'; label: string }> = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
  { value: 'quarter', label: 'Quarterly' },
  { value: 'year', label: 'Yearly' },
];

export default function GstSalesTrendChart({
  series,
  groupBy,
  onGroupByChange,
  loading = false,
}: GstSalesTrendChartProps) {
  const [hovered, setHovered] = useState<GstSalesTrendPoint | null>(null);
  const [metricMode, setMetricMode] = useState<'total_vs_collections' | 'taxable_gst_split'>(
    'total_vs_collections'
  );

  const maxVal = Math.max(
    ...series.map((s) =>
      Math.max(
        s.invoiceValueMinor,
        s.collectionsMinor,
        s.taxableValueMinor + s.gstChargedMinor
      )
    ),
    10000
  );

  const totalInvoiceValue = series.reduce((sum, s) => sum + s.invoiceValueMinor, 0);
  const totalTaxable = series.reduce((sum, s) => sum + s.taxableValueMinor, 0);
  const totalGst = series.reduce((sum, s) => sum + s.gstChargedMinor, 0);
  const totalCollections = series.reduce((sum, s) => sum + s.collectionsMinor, 0);

  return (
    <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-primary-700" aria-hidden="true" />
            <span>GST Sales vs Collections Trend</span>
          </h3>
          <p className="text-[11px] text-text-muted mt-0.5 flex items-center gap-1">
            <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Invoice sales grouped by invoice date (IST); collections grouped by receipt date (IST).
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border-app bg-surface-2-app p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMetricMode('total_vs_collections')}
              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                metricMode === 'total_vs_collections'
                  ? 'bg-surface-app text-text-primary shadow-xs'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Invoice vs Collections
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('taxable_gst_split')}
              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                metricMode === 'taxable_gst_split'
                  ? 'bg-surface-app text-text-primary shadow-xs'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Taxable + GST Stack
            </button>
          </div>

          <div className="inline-flex rounded-lg border border-border-app bg-surface-2-app p-0.5 text-[11px]">
            {GRANULARITIES.map((g) => (
              <button
                key={g.value}
                type="button"
                disabled={loading}
                onClick={() => onGroupByChange(g.value)}
                className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                  groupBy === g.value
                    ? 'bg-primary-700 text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Period Summary Pills + Hover Detail */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-2-app/60 border border-border-light rounded-lg px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          {metricMode === 'total_vs_collections' ? (
            <>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-primary-700" />
                <span className="text-text-secondary">
                  Invoice Value:{' '}
                  <strong className="text-text-primary tabular-nums">
                    {formatInrFromMinor(totalInvoiceValue)}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                <span className="text-text-secondary">
                  Collections:{' '}
                  <strong className="text-emerald-700 tabular-nums">
                    {formatInrFromMinor(totalCollections)}
                  </strong>
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600" />
                <span className="text-text-secondary">
                  Taxable:{' '}
                  <strong className="text-text-primary tabular-nums">
                    {formatInrFromMinor(totalTaxable)}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-400" />
                <span className="text-text-secondary">
                  GST Charged:{' '}
                  <strong className="text-sky-700 tabular-nums">
                    {formatInrFromMinor(totalGst)}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                <span className="text-text-secondary">
                  Collections:{' '}
                  <strong className="text-emerald-700 tabular-nums">
                    {formatInrFromMinor(totalCollections)}
                  </strong>
                </span>
              </div>
            </>
          )}
        </div>

        {hovered && (
          <div className="text-[11px] font-semibold text-text-primary flex flex-wrap items-center gap-3 tabular-nums">
            <span className="text-text-muted">{hovered.dateLabel}:</span>
            <span>{hovered.invoiceCount} inv</span>
            <span>Taxable {formatInrFromMinor(hovered.taxableValueMinor)}</span>
            <span className="text-sky-700">GST {formatInrFromMinor(hovered.gstChargedMinor)}</span>
            <span className="text-emerald-700">
              Recd {formatInrFromMinor(hovered.collectionsMinor)}
            </span>
          </div>
        )}
      </div>

      {/* Responsive Bar Chart */}
      {series.length === 0 ? (
        <div className="h-56 flex items-center justify-center border border-dashed border-border-app rounded-lg bg-surface-2-app/40 text-xs text-text-muted">
          No GST sales or collections recorded in this date range.
        </div>
      ) : (
        <div className="overflow-x-auto pb-1">
          <div
            className="relative flex items-end gap-1.5 pt-6 pb-2 border-b border-border-app"
            style={{
              height: 230,
              minWidth: series.length > 24 ? `${series.length * 28}px` : undefined,
            }}
          >
            {/* Horizontal grid lines */}
            <div
              className="absolute inset-x-0 top-6 bottom-2 flex flex-col justify-between pointer-events-none"
              aria-hidden="true"
            >
              {[1, 0.75, 0.5, 0.25, 0].map((ratio) => (
                <div key={ratio} className="w-full border-t border-border-light/60 relative">
                  {ratio > 0 && (
                    <span className="text-[9px] text-text-muted -top-2.5 left-0 bg-surface-app/90 px-1 rounded-xs absolute tabular-nums">
                      ₹{Math.round((maxVal * ratio) / 100).toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {series.map((point, idx) => {
              const totalPct = Math.min(100, (point.invoiceValueMinor / maxVal) * 100);
              const taxablePct = Math.min(100, (point.taxableValueMinor / maxVal) * 100);
              const gstPct = Math.min(100 - taxablePct, (point.gstChargedMinor / maxVal) * 100);
              const colPct = Math.min(100, (point.collectionsMinor / maxVal) * 100);

              const showLabel =
                series.length <= 14 ||
                idx === 0 ||
                idx === series.length - 1 ||
                idx % Math.ceil(series.length / 8) === 0;

              return (
                <div
                  key={point.period}
                  onMouseEnter={() => setHovered(point)}
                  onMouseLeave={() => setHovered(null)}
                  className="flex-1 flex flex-col items-center justify-end h-full min-w-[14px] group relative z-10 cursor-pointer"
                >
                  <div className="w-full flex items-end justify-center gap-0.5 h-full">
                    {metricMode === 'total_vs_collections' ? (
                      <div
                        style={{ height: `${Math.max(point.invoiceValueMinor > 0 ? 3 : 0, totalPct)}%` }}
                        className="w-1.5 sm:w-2.5 bg-primary-700 group-hover:bg-primary-800 rounded-t-xs transition-all duration-200"
                        title={`${point.dateLabel} Invoice Value: ${formatInrFromMinor(point.invoiceValueMinor)}`}
                      />
                    ) : (
                      <div className="w-1.5 sm:w-2.5 h-full flex flex-col justify-end">
                        {point.gstChargedMinor > 0 && (
                          <div
                            style={{ height: `${Math.max(2, gstPct)}%` }}
                            className="w-full bg-sky-400 group-hover:bg-sky-500 rounded-t-xs transition-all"
                            title={`${point.dateLabel} GST: ${formatInrFromMinor(point.gstChargedMinor)}`}
                          />
                        )}
                        {point.taxableValueMinor > 0 && (
                          <div
                            style={{ height: `${Math.max(2, taxablePct)}%` }}
                            className={`w-full bg-indigo-600 group-hover:bg-indigo-700 transition-all ${
                              point.gstChargedMinor === 0 ? 'rounded-t-xs' : ''
                            }`}
                            title={`${point.dateLabel} Taxable: ${formatInrFromMinor(point.taxableValueMinor)}`}
                          />
                        )}
                      </div>
                    )}

                    <div
                      style={{ height: `${Math.max(point.collectionsMinor > 0 ? 3 : 0, colPct)}%` }}
                      className="w-1.5 sm:w-2.5 bg-emerald-500 group-hover:bg-emerald-600 rounded-t-xs transition-all duration-200"
                      title={`${point.dateLabel} Collections: ${formatInrFromMinor(point.collectionsMinor)}`}
                    />
                  </div>

                  {showLabel && (
                    <span className="text-[9px] text-text-muted mt-1.5 font-medium truncate max-w-[52px]">
                      {point.dateLabel}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
