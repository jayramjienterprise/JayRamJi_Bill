'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, AlertTriangle, Plus } from 'lucide-react';
import type { Customer } from '../../../../lib/api/types';
import type { GstInvoiceStatus, GstSupplyType } from '../../../../lib/api/gst-invoice.types';
import { INDIAN_GST_STATES } from '../../../../lib/utils/indianStates';
import { formatFinancialYearLabel } from '../../../../lib/utils/gstFormat';

interface GstInvoiceHeaderFieldsProps {
  mode: 'create' | 'edit';
  invoiceStatus: GstInvoiceStatus;
  invoiceNumber: string | null;
  customInvoiceNumber: string;
  invoiceSeriesPrefix: string | null;
  nextNumberPreview: string | null;
  nextNumberError: string | null;
  checkingNumber: boolean;
  numberAvailability: boolean | null;
  invoiceDate: string;
  dueDate: string;
  paymentTerms: string;
  placeOfSupplyStateCode: string;
  resolvedSupplyType: GstSupplyType | null;
  financialYear: string | null;
  isIssuedOrReported: boolean;
  revisionNumber: number;
  customers: Customer[];
  selectedCustomerId: string;
  onSelectCustomer: (customer: Customer) => void;
  onOpenNewCustomer: () => void;
  onCustomInvoiceNumberChange: (val: string) => void;
  onInvoiceDateChange: (val: string) => void;
  onDueDateChange: (val: string) => void;
  onPaymentTermsChange: (val: string) => void;
  onPlaceOfSupplyChange: (stateCode: string) => void;
}

export default function GstInvoiceHeaderFields({
  mode,
  invoiceStatus,
  invoiceNumber,
  customInvoiceNumber,
  invoiceSeriesPrefix,
  nextNumberPreview,
  nextNumberError,
  checkingNumber,
  numberAvailability,
  invoiceDate,
  dueDate,
  paymentTerms,
  placeOfSupplyStateCode,
  resolvedSupplyType,
  financialYear,
  isIssuedOrReported,
  revisionNumber,
  customers,
  selectedCustomerId,
  onSelectCustomer,
  onOpenNewCustomer,
  onCustomInvoiceNumberChange,
  onInvoiceDateChange,
  onDueDateChange,
  onPaymentTermsChange,
  onPlaceOfSupplyChange,
}: GstInvoiceHeaderFieldsProps) {
  const isFinalized = invoiceStatus === 'FINALIZED';
  const seriesLabel =
    invoiceSeriesPrefix ||
    (nextNumberPreview && nextNumberPreview.includes('-')
      ? nextNumberPreview.slice(0, nextNumberPreview.lastIndexOf('-'))
      : null);

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            1. GST Invoice Header &amp; Place of Supply
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Customer, invoice details, payment terms, and place of supply (CGST/SGST vs. IGST).
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {seriesLabel && (
            <span
              data-testid="gst-series-badge"
              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-primary-50 text-primary-700 border border-primary-200"
            >
              Series: {seriesLabel}
            </span>
          )}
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
              {resolvedSupplyType === 'INTER_STATE'
                ? 'Inter-State (IGST)'
                : 'Intra-State (CGST + SGST)'}
            </span>
          )}
        </div>
      </div>

      {/* Row 1: Customer *, Invoice Date *, Invoice Number * */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Customer * */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="gst-customer-select"
              className="block text-xs font-semibold text-text-secondary uppercase"
            >
              Customer <span className="text-danger-app">*</span>
            </label>
            {!isIssuedOrReported && (
              <button
                type="button"
                onClick={onOpenNewCustomer}
                className="text-primary-700 hover:text-primary-800 text-xs font-bold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>Add Customer</span>
              </button>
            )}
          </div>
          <select
            id="gst-customer-select"
            required
            disabled={isIssuedOrReported}
            value={selectedCustomerId}
            onChange={(e) => {
              const cid = e.target.value;
              const match = customers.find(
                (c) => (c.id || (c as { _id?: string })._id) === cid
              );
              if (match) {
                onSelectCustomer(match);
              }
            }}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <option value="">-- Choose Customer --</option>
            {customers.map((c) => {
              const cid = c.id || (c as { _id?: string })._id || '';
              const extra = c.taxProfile?.gstin || c.contact?.phone;
              return (
                <option key={cid} value={cid}>
                  {c.name} {extra ? `(${extra})` : ''}
                </option>
              );
            })}
          </select>
        </div>

        {/* Invoice Date * */}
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
              Must remain within FY{' '}
              {financialYear ? formatFinancialYearLabel(financialYear) : 'current FY'}.
            </p>
          )}
        </div>

        {/* Invoice Number * (Editable in Draft/Create, Locked once Finalized) */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="gst-invoice-number"
              className="block text-xs font-semibold text-text-secondary uppercase"
            >
              Invoice Number <span className="text-danger-app">*</span>
            </label>
            {seriesLabel && (
              <span className="text-[10px] font-bold text-primary-700 bg-primary-50 px-1.5 py-0.5 rounded border border-primary-200">
                {seriesLabel}
              </span>
            )}
          </div>

          {isFinalized && invoiceNumber ? (
            <div className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-sm font-bold text-primary-700 flex items-center justify-between">
              <span className="font-mono">{invoiceNumber}</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-text-muted font-normal">
                <Lock className="w-3 h-3" /> Read-only
              </span>
            </div>
          ) : (
            <div>
              <input
                id="gst-invoice-number"
                type="text"
                required
                maxLength={64}
                disabled={isIssuedOrReported}
                value={customInvoiceNumber}
                onChange={(e) => onCustomInvoiceNumberChange(e.target.value)}
                placeholder={nextNumberPreview || 'e.g. JRE-2627-000001'}
                className={`w-full px-3 py-2 bg-surface-app border rounded-lg text-sm font-mono font-bold tracking-wide text-text-primary focus:outline-none focus:border-border-focus disabled:opacity-60 ${
                  numberAvailability === false
                    ? 'border-danger-app focus:ring-1 focus:ring-danger-app'
                    : 'border-border-app'
                }`}
              />
              {nextNumberError ? (
                <p className="text-[11px] text-danger-app flex items-center gap-1 mt-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{nextNumberError}</span>
                  <Link href="/dashboard/settings" className="underline font-semibold ml-1">
                    Settings
                  </Link>
                </p>
              ) : (
                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-text-muted">Auto-generated. Editable.</span>
                  {checkingNumber ? (
                    <span className="text-text-muted italic">Checking...</span>
                  ) : numberAvailability === true ? (
                    <span className="text-success-app font-bold">✓ Available</span>
                  ) : numberAvailability === false ? (
                    <span className="text-danger-app font-bold">✕ Already used</span>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Place of Supply *, Payment Terms, Due Date (optional) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-1">
        {/* Place of Supply * */}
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
        <div>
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
            placeholder="WITHIN 15 DAYS CLEAR PAYMENT"
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus"
          />
        </div>

        {/* Due Date (optional) */}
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
      </div>
    </div>
  );
}
