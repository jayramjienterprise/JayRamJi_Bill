'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, AlertTriangle } from 'lucide-react';
import type { GstInvoiceStatus, GstSupplyType } from '../../../../lib/api/gst-invoice.types';
import { INDIAN_GST_STATES } from '../../../../lib/utils/indianStates';
import { formatFinancialYearLabel } from '../../../../lib/utils/gstFormat';

interface GstInvoiceHeaderFieldsProps {
  mode: 'create' | 'edit';
  invoiceStatus: GstInvoiceStatus;
  invoiceNumber: string | null;
  nextNumberPreview: string | null;
  nextNumberError: string | null;
  invoiceDate: string;
  dueDate: string;
  paymentTerms: string;
  placeOfSupplyStateCode: string;
  resolvedSupplyType: GstSupplyType | null;
  financialYear: string | null;
  isIssuedOrReported: boolean;
  revisionNumber: number;
  onInvoiceDateChange: (val: string) => void;
  onDueDateChange: (val: string) => void;
  onPaymentTermsChange: (val: string) => void;
  onPlaceOfSupplyChange: (stateCode: string) => void;
}

export default function GstInvoiceHeaderFields({
  mode,
  invoiceStatus,
  invoiceNumber,
  nextNumberPreview,
  nextNumberError,
  invoiceDate,
  dueDate,
  paymentTerms,
  placeOfSupplyStateCode,
  resolvedSupplyType,
  financialYear,
  isIssuedOrReported,
  revisionNumber,
  onInvoiceDateChange,
  onDueDateChange,
  onPaymentTermsChange,
  onPlaceOfSupplyChange,
}: GstInvoiceHeaderFieldsProps) {
  const isFinalized = invoiceStatus === 'FINALIZED';

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            1. GST Invoice Header &amp; Place of Supply
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Dates, payment terms, and domestic Indian place of supply determine CGST/SGST vs. IGST.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {financialYear && (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-2-app text-text-secondary border border-border-app">
              FY {formatFinancialYearLabel(financialYear)}
            </span>
          )}
          {mode === 'edit' && (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-2-app text-text-primary border border-border-app">
              Rev #{revisionNumber}
            </span>
          )}
          {resolvedSupplyType && (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-info-soft text-info-app border border-info-app/20">
              {resolvedSupplyType === 'INTER_STATE' ? 'Inter-State (IGST)' : 'Intra-State (CGST + SGST)'}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* GST Invoice Number Preview / Finalized Number */}
        <div>
          <label className="block text-xs font-semibold text-text-secondary uppercase mb-1">
            GST Invoice Number
          </label>
          {isFinalized && invoiceNumber ? (
            <div className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-sm font-bold text-primary-700 flex items-center justify-between">
              <span className="font-mono">{invoiceNumber}</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-text-muted font-normal">
                <Lock className="w-3 h-3" /> Read-only
              </span>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="w-full px-3 py-2 bg-surface-2-app border border-dashed border-border-app rounded-lg text-sm font-semibold text-text-primary flex items-center justify-between">
                <span className="font-mono">
                  {nextNumberPreview || 'Pending finalization'}
                </span>
                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-surface-app border border-border-app text-text-muted font-bold">
                  Preview
                </span>
              </div>
              {nextNumberError ? (
                <p className="text-[11px] text-danger-app flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{nextNumberError}</span>
                  <Link href="/dashboard/settings" className="underline font-semibold ml-1">
                    Settings
                  </Link>
                </p>
              ) : (
                <p className="text-[11px] text-text-muted">
                  Preview only — permanent number allocated atomically on finalization.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Invoice Date */}
        <div>
          <label
            htmlFor="gst-invoice-date"
            className="block text-xs font-semibold text-text-secondary uppercase mb-1"
          >
            Invoice Date <span className="text-danger-app">*</span>
          </label>
          <input
            id="gst-invoice-date"
            type="date"
            required
            disabled={isIssuedOrReported}
            value={invoiceDate}
            onChange={(e) => onInvoiceDateChange(e.target.value)}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
          />
          {isFinalized && !isIssuedOrReported && (
            <p className="text-[11px] text-text-muted mt-1">
              Must remain within FY {financialYear ? formatFinancialYearLabel(financialYear) : 'current FY'}.
            </p>
          )}
        </div>

        {/* Due Date */}
        <div>
          <label
            htmlFor="gst-due-date"
            className="block text-xs font-semibold text-text-secondary uppercase mb-1"
          >
            Due Date <span className="text-text-muted font-normal lowercase">(optional)</span>
          </label>
          <input
            id="gst-due-date"
            type="date"
            min={invoiceDate || undefined}
            value={dueDate}
            onChange={(e) => onDueDateChange(e.target.value)}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus font-semibold"
          />
        </div>

        {/* Place of Supply */}
        <div>
          <label
            htmlFor="gst-place-of-supply"
            className="block text-xs font-semibold text-text-secondary uppercase mb-1"
          >
            Place of Supply <span className="text-danger-app">*</span>
          </label>
          <select
            id="gst-place-of-supply"
            required
            disabled={isIssuedOrReported}
            value={placeOfSupplyStateCode}
            onChange={(e) => onPlaceOfSupplyChange(e.target.value)}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <option value="">-- Select State &amp; Code --</option>
            {INDIAN_GST_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </div>

        {/* Payment Terms */}
        <div className="sm:col-span-2">
          <label
            htmlFor="gst-payment-terms"
            className="block text-xs font-semibold text-text-secondary uppercase mb-1"
          >
            Payment Terms
          </label>
          <input
            id="gst-payment-terms"
            type="text"
            maxLength={250}
            value={paymentTerms}
            onChange={(e) => onPaymentTermsChange(e.target.value)}
            placeholder="e.g. Net 15 Days / Against Delivery"
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus"
          />
        </div>
      </div>
    </div>
  );
}
