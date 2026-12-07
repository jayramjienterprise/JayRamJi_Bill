'use client';

import React from 'react';
import { Trash2 } from 'lucide-react';
import type { GstInvoiceItem } from '../../../../lib/api/gst-invoice.types';
import {
  formatInrFromMinor,
  isValidRupeeDraftInput,
  parseGstPercentToBps,
  parseRupeesToPaiseStrict,
} from '../../../../lib/utils/gstFormat';

export interface GstEditableItemRow {
  rowId: string;
  productId: string | null;
  type: 'PRODUCT' | 'SERVICE';
  description: string;
  hsnSac: string;
  uom: string;
  quantityInput: string;
  enteredPriceInput: string;
  gstPercentInput: string;
  priceIncludesGst: boolean;
}

interface GstItemRowProps {
  index: number;
  row: GstEditableItemRow;
  calculatedItem?: GstInvoiceItem | null;
  disabled?: boolean;
  onChange: (rowId: string, patch: Partial<GstEditableItemRow>) => void;
  onRemove: (rowId: string) => void;
}

export function validateEditableGstRow(row: GstEditableItemRow): {
  isValid: boolean;
  priceError: string | null;
  qtyError: string | null;
  gstError: string | null;
  hsnError: string | null;
} {
  const { paise, error: priceErr } = parseRupeesToPaiseStrict(row.enteredPriceInput);
  const priceError =
    row.enteredPriceInput.trim() === ''
      ? 'Enter price'
      : priceErr || (paise === null ? 'Invalid price' : null);

  const qtyTrimmed = row.quantityInput.trim();
  const qtyNum = Number(qtyTrimmed);
  let qtyError: string | null = null;
  if (!qtyTrimmed || !Number.isFinite(qtyNum) || qtyNum <= 0) {
    qtyError = 'Qty > 0';
  } else {
    const parts = qtyTrimmed.split('.');
    if (parts.length > 1 && parts[1].length > 3) {
      qtyError = 'Max 3 decimals';
    }
  }

  const { bps, error: gstErr } = parseGstPercentToBps(row.gstPercentInput);
  const gstError = gstErr || (bps === null ? 'Invalid GST %' : null);

  const hsnTrimmed = row.hsnSac.trim();
  const hsnError =
    hsnTrimmed !== '' && !/^(\d{4}|\d{6}|\d{8})$/.test(hsnTrimmed)
      ? 'HSN/SAC must be 4, 6, or 8 digits'
      : null;

  return {
    isValid:
      Boolean(row.description.trim()) &&
      !priceError &&
      !qtyError &&
      !gstError &&
      !hsnError,
    priceError,
    qtyError,
    gstError,
    hsnError,
  };
}

export default function GstItemRow({
  index,
  row,
  calculatedItem,
  disabled = false,
  onChange,
  onRemove,
}: GstItemRowProps) {
  const validation = validateEditableGstRow(row);
  const checkboxId = `gst-incl-${row.rowId}`;

  return (
    <div className="p-4 bg-surface-2-app/40 border border-border-app rounded-xl space-y-3">
      {/* Row Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-primary-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {index + 1}
          </span>
          <select
            disabled={disabled}
            aria-label={`Item ${index + 1} type`}
            value={row.type}
            onChange={(e) =>
              onChange(row.rowId, { type: e.target.value as 'PRODUCT' | 'SERVICE' })
            }
            className="px-2 py-1 bg-surface-app border border-border-app rounded-lg text-[11px] font-semibold text-text-secondary cursor-pointer disabled:opacity-60"
          >
            <option value="PRODUCT">Product</option>
            <option value="SERVICE">Service</option>
          </select>
          {row.productId && (
            <span className="px-2 py-0.5 rounded bg-info-soft text-info-app text-[10px] font-semibold border border-info-app/20">
              Catalogue Item
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onRemove(row.rowId)}
          aria-label={`Remove item ${index + 1}`}
          title="Remove item"
          className="p-1.5 text-text-muted hover:text-danger-app hover:bg-danger-soft rounded-lg transition cursor-pointer disabled:opacity-50"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Main Editable Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs">
        {/* Description */}
        <div className="sm:col-span-2 lg:col-span-4">
          <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">
            Product / Service Name <span className="text-danger-app">*</span>
          </label>
          <input
            type="text"
            disabled={disabled}
            value={row.description}
            onChange={(e) => onChange(row.rowId, { description: e.target.value })}
            placeholder="e.g. AC PCB / Annual Overhaul"
            className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus disabled:opacity-60"
          />
        </div>

        {/* Manual HSN/SAC (strictly text to preserve leading zeros) */}
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">
            HSN / SAC <span className="text-text-muted font-normal lowercase">(manual)</span>
          </label>
          <input
            type="text"
            inputMode="numeric"
            maxLength={8}
            disabled={disabled}
            value={row.hsnSac}
            onChange={(e) => {
              const cleaned = e.target.value.replace(/[^\d]/g, '').slice(0, 8);
              onChange(row.rowId, { hsnSac: cleaned });
            }}
            placeholder="4/6/8 digits"
            className={`w-full px-3 py-1.5 bg-surface-app border rounded-lg text-xs font-mono font-semibold text-text-primary focus:outline-none focus:border-border-focus disabled:opacity-60 ${
              validation.hsnError ? 'border-danger-app' : 'border-border-app'
            }`}
          />
          {validation.hsnError && (
            <p className="text-[10px] text-danger-app mt-0.5">{validation.hsnError}</p>
          )}
        </div>

        {/* Qty + UOM */}
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">
            Qty &amp; Unit <span className="text-danger-app">*</span>
          </label>
          <div className="flex gap-1">
            <input
              type="number"
              step="0.001"
              min="0.001"
              disabled={disabled}
              aria-label={`Item ${index + 1} quantity`}
              value={row.quantityInput}
              onChange={(e) => onChange(row.rowId, { quantityInput: e.target.value })}
              className={`w-2/3 px-2.5 py-1.5 bg-surface-app border rounded-lg text-xs font-bold text-text-primary focus:outline-none focus:border-border-focus disabled:opacity-60 ${
                validation.qtyError ? 'border-danger-app' : 'border-border-app'
              }`}
            />
            <input
              type="text"
              maxLength={16}
              disabled={disabled}
              aria-label={`Item ${index + 1} unit`}
              value={row.uom}
              onChange={(e) => onChange(row.rowId, { uom: e.target.value })}
              placeholder="Nos"
              className="w-1/3 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-medium text-text-secondary focus:outline-none focus:border-border-focus disabled:opacity-60"
            />
          </div>
          {validation.qtyError && (
            <p className="text-[10px] text-danger-app mt-0.5">{validation.qtyError}</p>
          )}
        </div>

        {/* Entered Unit Price (₹) */}
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">
            Unit Price (₹) <span className="text-danger-app">*</span>
          </label>
          <input
            type="text"
            inputMode="decimal"
            disabled={disabled}
            aria-label={`Item ${index + 1} entered unit price`}
            value={row.enteredPriceInput}
            onChange={(e) => {
              const raw = e.target.value;
              if (isValidRupeeDraftInput(raw)) {
                onChange(row.rowId, { enteredPriceInput: raw });
              }
            }}
            placeholder="0.00"
            className={`w-full px-3 py-1.5 bg-surface-app border rounded-lg text-xs font-bold text-text-primary tabular-nums focus:outline-none focus:border-border-focus disabled:opacity-60 ${
              row.enteredPriceInput !== '' && validation.priceError
                ? 'border-danger-app'
                : 'border-border-app'
            }`}
          />
        </div>

        {/* Editable GST % */}
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1">
            GST % <span className="text-danger-app">*</span>
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="decimal"
              list="gst-common-rates"
              disabled={disabled}
              aria-label={`Item ${index + 1} GST percentage`}
              value={row.gstPercentInput}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '' || /^\d{0,3}(\.\d{0,2})?$/.test(raw)) {
                  onChange(row.rowId, { gstPercentInput: raw });
                }
              }}
              className={`w-full px-3 py-1.5 bg-surface-app border rounded-lg text-xs font-bold text-text-primary focus:outline-none focus:border-border-focus disabled:opacity-60 ${
                validation.gstError ? 'border-danger-app' : 'border-border-app'
              }`}
            />
          </div>
          {validation.gstError && (
            <p className="text-[10px] text-danger-app mt-0.5">{validation.gstError}</p>
          )}
        </div>
      </div>

      {/* Price Includes GST Checkbox + Backend Calculated Line Readout */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-light text-xs">
        <label
          htmlFor={checkboxId}
          className="inline-flex items-center gap-2 cursor-pointer select-none"
        >
          <input
            id={checkboxId}
            type="checkbox"
            disabled={disabled}
            checked={row.priceIncludesGst}
            onChange={(e) => onChange(row.rowId, { priceIncludesGst: e.target.checked })}
            className="h-4 w-4 rounded border-border-app text-primary-700 focus:ring-primary-500 cursor-pointer disabled:opacity-60"
          />
          <span className="font-semibold text-text-primary">Price includes GST</span>
          <span className="text-[11px] text-text-muted hidden sm:inline">
            {row.priceIncludesGst
              ? '(Entered price includes GST; backend extracts Rate)'
              : '(Entered price excludes GST)'}
          </span>
        </label>

        {calculatedItem ? (
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-[11px] tabular-nums">
            <span>
              <span className="text-text-muted">Rate: </span>
              <strong className="text-text-primary">{formatInrFromMinor(calculatedItem.unitPriceMinor)}</strong>
            </span>
            <span>
              <span className="text-text-muted">Amount (Pre-Tax): </span>
              <strong className="text-primary-700 text-xs">{formatInrFromMinor(calculatedItem.taxableAmountMinor)}</strong>
            </span>
            <span>
              <span className="text-text-muted">GST: </span>
              <strong className="text-text-primary">{formatInrFromMinor(calculatedItem.taxAmountMinor)}</strong>
            </span>
            <span>
              <span className="text-text-muted">Line Total (Incl. GST): </span>
              <strong className="text-text-secondary">{formatInrFromMinor(calculatedItem.lineTotalMinor)}</strong>
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-text-muted italic">
            {validation.isValid ? 'Waiting for calculation…' : 'Complete description, qty, and price'}
          </span>
        )}
      </div>
    </div>
  );
}
