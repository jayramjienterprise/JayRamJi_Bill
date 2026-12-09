'use client';

import React from 'react';
import Link from 'next/link';
import { Package, Search, Users } from 'lucide-react';
import type {
  GstCustomerReportResponse,
  GstProductReportResponse,
} from '../../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstCustomersAndProductsProps {
  customersData: GstCustomerReportResponse | null;
  customerSearch: string;
  onCustomerSearchChange: (val: string) => void;
  customerSort: 'sales' | 'taxable' | 'gst' | 'collections' | 'outstanding' | 'invoices';
  onCustomerSortChange: (
    val: 'sales' | 'taxable' | 'gst' | 'collections' | 'outstanding' | 'invoices'
  ) => void;
  customerPage: number;
  onCustomerPageChange: (page: number) => void;
  productsData: GstProductReportResponse | null;
  productSearch: string;
  onProductSearchChange: (val: string) => void;
  productTypeFilter: '' | 'PRODUCT' | 'SERVICE';
  onProductTypeFilterChange: (val: '' | 'PRODUCT' | 'SERVICE') => void;
  productSort: 'taxable' | 'revenue' | 'quantity' | 'invoices' | 'gst';
  onProductSortChange: (val: 'taxable' | 'revenue' | 'quantity' | 'invoices' | 'gst') => void;
  productPage: number;
  onProductPageChange: (page: number) => void;
}

export default function GstCustomersAndProducts({
  customersData,
  customerSearch,
  onCustomerSearchChange,
  customerSort,
  onCustomerSortChange,
  customerPage,
  onCustomerPageChange,
  productsData,
  productSearch,
  onProductSearchChange,
  productTypeFilter,
  onProductTypeFilterChange,
  productSort,
  onProductSortChange,
  productPage,
  onProductPageChange,
}: GstCustomersAndProductsProps) {
  const customers = customersData?.customers || [];
  const products = productsData?.products || [];

  return (
    <div className="space-y-6">
      {/* Customer-Wise GST Report */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-light pb-3">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Users className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>Customer-Wise GST Sales &amp; Receivables</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Grouped by customer record so distinct customers with matching names remain separated
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => onCustomerSearchChange(e.target.value)}
                placeholder="Search customer or GSTIN…"
                className="pl-8 pr-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
              />
            </div>

            <select
              value={customerSort}
              onChange={(e) =>
                onCustomerSortChange(
                  e.target.value as
                    | 'sales'
                    | 'taxable'
                    | 'gst'
                    | 'collections'
                    | 'outstanding'
                    | 'invoices'
                )
              }
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary"
            >
              <option value="sales">Sort: Invoice Value</option>
              <option value="taxable">Sort: Taxable Sales</option>
              <option value="gst">Sort: GST Charged</option>
              <option value="collections">Sort: Collections in Period</option>
              <option value="outstanding">Sort: All-Time Outstanding</option>
              <option value="invoices">Sort: Invoice Count</option>
            </select>
          </div>
        </div>

        {customers.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No customer GST activity matches the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">Customer</th>
                  <th className="pb-2 pr-3">GSTIN</th>
                  <th className="pb-2 pr-3 text-right">Inv</th>
                  <th className="pb-2 pr-3 text-right">Taxable</th>
                  <th className="pb-2 pr-3 text-right">GST</th>
                  <th className="pb-2 pr-3 text-right">Invoice Value</th>
                  <th className="pb-2 pr-3 text-right">Collections (Period)</th>
                  <th className="pb-2 text-right">All-Time Due / Excess</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {customers.map((c) => (
                  <tr key={c.customerKey} className="hover:bg-surface-2-app/40">
                    <td className="py-2.5 pr-3">
                      {c.customerId ? (
                        <Link
                          href={`/dashboard/gst-invoices?customerId=${c.customerId}`}
                          className="font-bold text-text-primary hover:text-primary-700 hover:underline"
                        >
                          {c.customerName}
                        </Link>
                      ) : (
                        <span className="font-bold text-text-primary">{c.customerName}</span>
                      )}
                      {c.phone && (
                        <div className="text-[10px] text-text-muted font-mono">{c.phone}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-text-secondary">
                      {c.gstin || '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{c.invoiceCount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatInrFromMinor(c.taxableValueMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-blue-700 font-semibold">
                      {formatInrFromMinor(c.totalGstMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-bold text-text-primary">
                      {formatInrFromMinor(c.invoiceValueMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold text-emerald-700">
                      {formatInrFromMinor(c.collectionsInPeriodMinor)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {c.allTimeOutstandingMinor > 0 ? (
                        <span className="font-black text-amber-700">
                          {formatInrFromMinor(c.allTimeOutstandingMinor)}
                        </span>
                      ) : c.allTimeExcessPaidMinor > 0 ? (
                        <span className="font-bold text-violet-700">
                          Excess {formatInrFromMinor(c.allTimeExcessPaidMinor)}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-semibold">₹0.00</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {customersData && customersData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-border-light text-xs text-text-secondary">
            <span>
              Page {customerPage} of {customersData.pagination.totalPages} (
              {customersData.pagination.total} customers)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={customerPage <= 1}
                onClick={() => onCustomerPageChange(customerPage - 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={customerPage >= customersData.pagination.totalPages}
                onClick={() => onCustomerPageChange(customerPage + 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Product & Service Performance */}
      <div className="bg-surface-app border border-border-app rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-light pb-3">
          <div>
            <h3 className="font-bold text-text-primary text-sm flex items-center gap-1.5">
              <Package className="w-4 h-4 text-primary-700" aria-hidden="true" />
              <span>Product &amp; Service GST Sales Analysis</span>
            </h3>
            <p className="text-[11px] text-text-muted mt-0.5">
              Derived from finalized GST invoice line-items separated by UOM and GST rate
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => onProductSearchChange(e.target.value)}
                placeholder="Search item or HSN…"
                className="pl-8 pr-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-primary-700"
              />
            </div>

            <select
              value={productTypeFilter}
              onChange={(e) =>
                onProductTypeFilterChange(e.target.value as '' | 'PRODUCT' | 'SERVICE')
              }
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary"
            >
              <option value="">All Items</option>
              <option value="PRODUCT">Products Only</option>
              <option value="SERVICE">Services Only</option>
            </select>

            <select
              value={productSort}
              onChange={(e) =>
                onProductSortChange(
                  e.target.value as 'taxable' | 'revenue' | 'quantity' | 'invoices' | 'gst'
                )
              }
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary"
            >
              <option value="taxable">Sort: Taxable Value</option>
              <option value="revenue">Sort: Gross Value</option>
              <option value="quantity">Sort: Quantity Sold</option>
              <option value="gst">Sort: GST Charged</option>
              <option value="invoices">Sort: Invoice Count</option>
            </select>
          </div>
        </div>

        {products.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            No GST product or service line items found in this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-text-muted font-bold border-b border-border-light text-[10.5px] uppercase">
                  <th className="pb-2 pr-3">Description</th>
                  <th className="pb-2 pr-3">HSN/SAC</th>
                  <th className="pb-2 pr-3">UOM</th>
                  <th className="pb-2 pr-3 text-right">Rate</th>
                  <th className="pb-2 pr-3 text-right">Qty</th>
                  <th className="pb-2 pr-3 text-right">Inv</th>
                  <th className="pb-2 pr-3 text-right">Taxable Value</th>
                  <th className="pb-2 pr-3 text-right">GST</th>
                  <th className="pb-2 text-right">Total (Pre-Round)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {products.map((p, idx) => (
                  <tr
                    key={`${p.productId || p.description}-${p.uom}-${p.gstRateBps}-${idx}`}
                    className="hover:bg-surface-2-app/40"
                  >
                    <td className="py-2.5 pr-3 font-semibold text-text-primary">
                      {p.description}
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-surface-2-app text-[10px] font-medium text-text-muted">
                        {p.type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-text-secondary">
                      {p.hsnSac || '—'}
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-text-secondary">{p.uom}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{p.gstRatePercent}%</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{p.quantitySold}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{p.invoiceCount}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">
                      {formatInrFromMinor(p.taxableValueMinor)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-blue-700 font-semibold">
                      {formatInrFromMinor(p.totalTaxMinor)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums font-bold text-text-primary">
                      {formatInrFromMinor(p.grossAmountMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {productsData && productsData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-border-light text-xs text-text-secondary">
            <span>
              Page {productPage} of {productsData.pagination.totalPages} (
              {productsData.pagination.total} items)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={productPage <= 1}
                onClick={() => onProductPageChange(productPage - 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={productPage >= productsData.pagination.totalPages}
                onClick={() => onProductPageChange(productPage + 1)}
                className="px-2.5 py-1 rounded border border-border-app disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
