'use client';

import React, { useMemo, useState } from 'react';
import { PackagePlus, Plus, Search, Wrench } from 'lucide-react';
import type { Product } from '../../../../lib/api/types';
import type { GstInvoiceItem } from '../../../../lib/api/gst-invoice.types';
import { paiseToRupeeInput } from '../../../../lib/utils/gstFormat';
import GstItemRow, { type GstEditableItemRow } from './GstItemRow';

interface GstItemsEditorProps {
  rows: GstEditableItemRow[];
  calculatedItems: GstInvoiceItem[];
  products: Product[];
  disabled?: boolean;
  onAddRow: (row: GstEditableItemRow) => void;
  onUpdateRow: (rowId: string, patch: Partial<GstEditableItemRow>) => void;
  onRemoveRow: (rowId: string) => void;
}

export function createNewGstItemRow(overrides: Partial<GstEditableItemRow> = {}): GstEditableItemRow {
  const rowId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    rowId,
    productId: null,
    type: 'PRODUCT',
    description: '',
    hsnSac: '', // Strictly manual, empty by default
    uom: 'Nos',
    quantityInput: '1', // Default Qty: 1
    enteredPriceInput: '', // Empty by default
    gstPercentInput: '18', // Default GST: 18%
    priceIncludesGst: false, // Default unchecked
    ...overrides,
  };
}

export default function GstItemsEditor({
  rows,
  calculatedItems,
  products,
  disabled = false,
  onAddRow,
  onUpdateRow,
  onRemoveRow,
}: GstItemsEditorProps) {
  const [catalogueQuery, setCatalogueQuery] = useState('');

  const filteredProducts = useMemo(() => {
    const q = catalogueQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 12);
    return products.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 20);
  }, [products, catalogueQuery]);

  function handleAddFromCatalogue(product: Product) {
    const pid = product.id || (product as { _id?: string })._id || null;
    // IMPORTANT: Never auto-fill HSN/SAC from product.hsnCode; always keep GST default 18% & unchecked
    onAddRow(
      createNewGstItemRow({
        productId: pid,
        type: product.type || 'PRODUCT',
        description: product.name,
        uom: product.uom || 'Nos',
        quantityInput: '1',
        enteredPriceInput:
          typeof product.defaultPriceMinor === 'number' && product.defaultPriceMinor > 0
            ? paiseToRupeeInput(product.defaultPriceMinor)
            : '',
        hsnSac: '',
        gstPercentInput: '18',
        priceIncludesGst: false,
      })
    );
  }

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-5">
      {/* Convenience GST rate datalist without locking out custom rates */}
      <datalist id="gst-common-rates">
        <option value="0" />
        <option value="5" />
        <option value="12" />
        <option value="18" />
        <option value="28" />
      </datalist>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            3. GST Line Items (Manual HSN/SAC &amp; Per-Item GST)
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Default GST is 18%. Enter HSN/SAC manually (leading zeros preserved) and toggle Price includes GST per row.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAddRow(createNewGstItemRow({ type: 'PRODUCT', uom: 'Nos' }))}
            className="px-3 py-1.5 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Product</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAddRow(createNewGstItemRow({ type: 'SERVICE', uom: 'JOB' }))}
            className="px-3 py-1.5 bg-surface-2-app hover:bg-surface-app border border-border-app text-text-primary rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Service</span>
          </button>
        </div>
      </div>

      {/* Catalogue Quick Selector */}
      {!disabled && products.length > 0 && (
        <div className="p-3.5 bg-surface-2-app/50 border border-border-app rounded-xl space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
              <PackagePlus className="w-3.5 h-3.5 text-primary-700" aria-hidden="true" />
              <span>Quick Add from Catalogue</span>
            </span>
            <div className="relative w-full sm:w-64">
              <Search
                className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={catalogueQuery}
                onChange={(e) => setCatalogueQuery(e.target.value)}
                placeholder="Search products or services..."
                className="w-full pl-8 pr-3 py-1 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-border-focus"
              />
            </div>
          </div>

          <div className="max-h-36 overflow-y-auto divide-y divide-border-light bg-surface-app border border-border-light rounded-lg px-3">
            {filteredProducts.length === 0 ? (
              <p className="py-2 text-xs text-text-muted">No matching catalogue items.</p>
            ) : (
              filteredProducts.map((p) => {
                const pid = p.id || (p as { _id?: string })._id || p.name;
                return (
                  <div key={pid} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-text-primary">{p.name}</span>
                      <span className="ml-2 text-[11px] text-text-muted">
                        ({p.type} · {p.uom || 'Nos'}) · ₹{(p.defaultPriceMinor / 100).toFixed(2)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddFromCatalogue(p)}
                      className="px-2.5 py-1 bg-surface-2-app hover:bg-primary-700 hover:text-white border border-border-app rounded text-[11px] font-bold text-text-primary transition cursor-pointer shrink-0"
                    >
                      + Add
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Editable Item Rows */}
      {rows.length === 0 ? (
        <div className="p-6 text-center bg-surface-2-app/40 border border-dashed border-border-app rounded-xl text-xs text-text-secondary">
          No items added yet. Click <strong>Add Product</strong>, <strong>Add Service</strong>, or pick from the catalogue above.
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((row, idx) => (
            <GstItemRow
              key={row.rowId}
              index={idx}
              row={row}
              calculatedItem={calculatedItems[idx] || null}
              disabled={disabled}
              onChange={onUpdateRow}
              onRemove={onRemoveRow}
            />
          ))}
        </div>
      )}
    </div>
  );
}
