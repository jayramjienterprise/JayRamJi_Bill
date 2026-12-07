'use client';

import React from 'react';
import { CheckCircle2, Clock, FileEdit, Ban, AlertTriangle } from 'lucide-react';
import type { GstInvoiceStatus, GstPaymentStatus, GstSupplyType } from '../../../../lib/api/gst-invoice.types';

export function GstLifecycleBadge({ status }: { status: GstInvoiceStatus }) {
  switch (status) {
    case 'FINALIZED':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-info-soft text-info-app border border-info-app/20 whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Finalized</span>
        </span>
      );
    case 'CANCELLED':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-danger-soft text-danger-app border border-danger-app/20 whitespace-nowrap">
          <Ban className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Cancelled</span>
        </span>
      );
    case 'DRAFT':
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-2-app text-text-secondary border border-border-app whitespace-nowrap">
          <FileEdit className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Draft</span>
        </span>
      );
  }
}

export function GstPaymentStatusBadge({
  invoiceStatus,
  paymentStatus,
  paidAmountMinor = 0,
  grandTotalMinor = 0,
}: {
  invoiceStatus: GstInvoiceStatus;
  paymentStatus?: GstPaymentStatus;
  paidAmountMinor?: number;
  grandTotalMinor?: number;
}) {
  if (invoiceStatus === 'DRAFT') {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-2-app text-text-muted border border-border-app whitespace-nowrap"
        title="Confirmed payments are only recorded after finalization"
      >
        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Unpaid</span>
      </span>
    );
  }

  const isOverpaid =
    invoiceStatus === 'FINALIZED' &&
    grandTotalMinor > 0 &&
    paidAmountMinor > grandTotalMinor;

  const effectiveStatus: GstPaymentStatus = paymentStatus || 'UNPAID';

  const badge = (() => {
    switch (effectiveStatus) {
      case 'PAID':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-success-soft text-success-app border border-success-app/20 whitespace-nowrap">
            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Paid</span>
          </span>
        );
      case 'PARTIALLY_PAID':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-warning-soft text-warning-app border border-warning-app/20 whitespace-nowrap">
            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Partially Paid</span>
          </span>
        );
      case 'UNPAID':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-danger-soft text-danger-app border border-danger-app/20 whitespace-nowrap">
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Unpaid</span>
          </span>
        );
    }
  })();

  if (!isOverpaid) return badge;

  return (
    <div className="inline-flex flex-col items-start gap-0.5">
      {badge}
      <span className="text-[10px] font-semibold text-warning-app">Overpaid</span>
    </div>
  );
}

export function GstSupplyTypeBadge({ supplyType }: { supplyType?: GstSupplyType | null }) {
  if (!supplyType) return null;
  const isInter = supplyType === 'INTER_STATE';
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-surface-2-app text-text-secondary border border-border-app whitespace-nowrap">
      {isInter ? 'Inter-State (IGST)' : 'Intra-State (CGST/SGST)'}
    </span>
  );
}
