'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { GstReconciliationSummaryResponse } from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstReconciliationCardProps {
  data: GstReconciliationSummaryResponse | null;
}

export default function GstReconciliationCard({ data }: GstReconciliationCardProps) {
  if (!data) return null;

  const hasIssues =
    data.discrepancyCount > 0 ||
    data.cancelledWithPaymentsCount > 0 ||
    data.reversedPaymentsSummary.count > 0;

  return (
    <div
      className={`rounded-xl border p-4 shadow-xs space-y-3 ${
        data.discrepancyCount > 0 || data.cancelledWithPaymentsCount > 0
          ? 'bg-rose-50/60 border-rose-200'
          : hasIssues
          ? 'bg-amber-50/50 border-amber-200'
          : 'bg-emerald-50/40 border-emerald-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {data.discrepancyCount === 0 && data.cancelledWithPaymentsCount === 0 ? (
            <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-700" aria-hidden="true" />
          )}
          <h4 className="text-xs font-bold text-text-primary">
            GST Ledger &amp; Payment Reconciliation Check
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          <span className="text-emerald-800 inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {data.reconciledCount} / {data.inspectedCount} invoices reconciled
          </span>
          {data.reversedPaymentsSummary.count > 0 && (
            <span className="text-amber-800">
              {data.reversedPaymentsSummary.count} reversed payment(s) excluded (
              {formatInrFromMinor(data.reversedPaymentsSummary.amountMinor)})
            </span>
          )}
        </div>
      </div>

      {data.cancelledWithPaymentsCount > 0 && (
        <div className="text-xs text-rose-800 bg-white/80 rounded-lg border border-rose-200 p-2.5 space-y-1">
          <p className="font-bold">
            Attention: {data.cancelledWithPaymentsCount} cancelled GST invoice(s) retain non-zero paid amounts:
          </p>
          <div className="flex flex-wrap gap-2">
            {data.cancelledWithPayments.map((inv) => (
              <Link
                key={inv.invoiceId}
                href={`/dashboard/gst-invoices/detail/${inv.invoiceId}`}
                className="underline font-mono text-[11px]"
              >
                {inv.invoiceNumber || inv.invoiceId} ({formatInrFromMinor(inv.paidAmountMinor)})
              </Link>
            ))}
          </div>
        </div>
      )}

      {data.discrepancyCount > 0 && (
        <div className="text-xs text-rose-800 bg-white/80 rounded-lg border border-rose-200 p-2.5 space-y-1">
          <p className="font-bold">
            {data.discrepancyCount} GST invoice(s) reported stored-vs-derived reconciliation mismatch:
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
            {data.discrepancies.slice(0, 5).map((d) => (
              <li key={d.invoiceId}>
                <Link href={`/dashboard/gst-invoices/detail/${d.invoiceId}`} className="underline font-semibold">
                  {d.invoiceNumber || d.invoiceId}
                </Link>
                : {d.discrepancies.map((x) => x.message).join('; ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
