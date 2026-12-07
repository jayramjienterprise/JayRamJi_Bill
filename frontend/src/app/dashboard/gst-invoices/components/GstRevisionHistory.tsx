'use client';

import React from 'react';
import { AlertCircle, History, RefreshCw } from 'lucide-react';
import type { GstInvoiceRevision } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstRevisionHistoryProps {
  revisions: GstInvoiceRevision[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

const ACTION_BADGE_CLASS: Record<string, string> = {
  CREATED: 'bg-slate-100 text-slate-700 border-slate-200',
  FINALIZED: 'bg-primary-soft text-primary-700 border-primary-500/20',
  EDITED: 'bg-amber-50 text-amber-800 border-amber-200',
  CANCELLED: 'bg-danger-soft text-danger-app border-danger-app/20',
};

function formatIstDateTime(value: string): string {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function getActorName(rev: GstInvoiceRevision): string {
  if (rev.performedByName) return rev.performedByName;
  if (typeof rev.performedBy === 'object' && rev.performedBy !== null) {
    return rev.performedBy.name || rev.performedBy.email || 'Authorized User';
  }
  return 'Authorized User';
}

export default function GstRevisionHistory({
  revisions,
  loading = false,
  error = null,
  onRetry,
}: GstRevisionHistoryProps) {
  const orderedRevisions = [...revisions].sort(
    (a, b) => (b.revisionNumber || 0) - (a.revisionNumber || 0)
  );

  return (
    <section
      id="revisions"
      className="bg-surface-app border border-border-app rounded-2xl shadow-sm overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-border-app bg-surface-2-app/50 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-primary-600" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-text-primary">Revision History</h2>
            <p className="text-xs text-text-secondary">
              Immutable audit log of creation, finalization, edits, and cancellation snapshots.
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="p-6 text-center text-xs text-text-muted">Loading revision history...</div>
      ) : error ? (
        <div className="p-4 flex items-center justify-between gap-3 bg-danger-soft text-danger-app text-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-danger-app text-white font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Retry
            </button>
          )}
        </div>
      ) : orderedRevisions.length === 0 ? (
        <div className="p-6 text-center text-xs text-text-muted">
          No revision entries recorded yet.
        </div>
      ) : (
        <div className="divide-y divide-border-app">
          {orderedRevisions.map((rev) => {
            const rid = rev._id || rev.id || `${rev.revisionNumber}-${rev.action}`;
            const badgeClass =
              ACTION_BADGE_CLASS[rev.action] || 'bg-surface-2-app text-text-secondary border-border-app';

            return (
              <div key={rid} className="p-4 sm:px-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-surface-2-app border border-border-app text-[11px] font-bold text-text-primary">
                      Revision #{rev.revisionNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wide ${badgeClass}`}
                    >
                      {rev.action}
                    </span>
                    <span className="text-xs font-semibold text-text-primary">{rev.summary}</span>
                  </div>
                  <div className="text-[11px] text-text-muted">
                    {formatIstDateTime(rev.createdAt)} IST · {getActorName(rev)}
                  </div>
                </div>

                {Array.isArray(rev.changes) && rev.changes.length > 0 && (
                  <ul className="list-disc list-inside text-xs text-text-secondary space-y-0.5 pl-1">
                    {rev.changes.map((change, i) => (
                      <li key={i}>{change}</li>
                    ))}
                  </ul>
                )}

                {rev.totals && (
                  <div className="flex flex-wrap gap-4 pt-1 text-[11px] text-text-secondary tabular-nums">
                    <span>Taxable: {formatInrFromMinor(rev.totals.taxableAmountMinor)}</span>
                    <span>GST: {formatInrFromMinor(rev.totals.taxTotalMinor)}</span>
                    <span className="font-bold text-text-primary">
                      Grand Total: {formatInrFromMinor(rev.totals.grandTotalMinor)}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
