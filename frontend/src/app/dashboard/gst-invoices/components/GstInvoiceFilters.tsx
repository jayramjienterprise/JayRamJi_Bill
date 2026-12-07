'use client';

import React, { useState } from 'react';
import { Filter, Search, X, RotateCcw } from 'lucide-react';
import type { Customer } from '../../../../lib/api/types';
import type {
  GstInvoiceStatus,
  GstPaymentStatus,
  GstSortField,
  GstSupplyType,
  SortDirection,
} from '../../../../lib/api/gst-invoice.types';
import { formatFinancialYearLabel, getFinancialYearOptions } from '../../../../lib/utils/gstFormat';

export interface GstFilterValues {
  search: string;
  status: GstInvoiceStatus | '';
  paymentStatus: GstPaymentStatus | '';
  supplyType: GstSupplyType | '';
  financialYear: string;
  customerId: string;
  from: string;
  to: string;
  sortBy: GstSortField;
  sortOrder: SortDirection;
}

interface GstInvoiceFiltersProps {
  filters: GstFilterValues;
  customers: Customer[];
  onFilterChange: <K extends keyof GstFilterValues>(field: K, value: GstFilterValues[K]) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
}

export default function GstInvoiceFilters({
  filters,
  customers,
  onFilterChange,
  onClearFilters,
  hasActiveFilters,
}: GstInvoiceFiltersProps) {
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const fyOptions = getFinancialYearOptions(3, 1);

  const activeAdvancedCount = [
    filters.status,
    filters.paymentStatus,
    filters.supplyType,
    filters.financialYear,
    filters.customerId,
    filters.from,
    filters.to,
  ].filter(Boolean).length;

  return (
    <div className="bg-surface-app border border-border-app p-4 rounded-xl shadow-sm space-y-4">
      {/* Top Row: Search + Mobile Filter Toggle + Clear */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-6">
          <label
            htmlFor="gst-invoice-search"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Search Keyword
          </label>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="gst-invoice-search"
              type="text"
              value={filters.search}
              onChange={(e) => onFilterChange('search', e.target.value)}
              placeholder="Search invoice no., customer, phone, GSTIN or HSN..."
              aria-label="Search GST invoices by number, customer, phone, GSTIN, or HSN"
              className="w-full pl-8 pr-8 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus placeholder:text-text-muted"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => onFilterChange('search', '')}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-text-muted hover:text-text-primary rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Customer */}
        <div className="md:col-span-3">
          <label
            htmlFor="gst-filter-customer"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Customer
          </label>
          <select
            id="gst-filter-customer"
            value={filters.customerId}
            onChange={(e) => onFilterChange('customerId', e.target.value)}
            className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
          >
            <option value="">All Customers</option>
            {customers.map((c) => {
              const cid = c.id || (c as { _id?: string })._id || '';
              return (
                <option key={cid} value={cid}>
                  {c.name}
                </option>
              );
            })}
          </select>
        </div>

        {/* Sorting */}
        <div className="md:col-span-3">
          <label
            htmlFor="gst-filter-sort"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Sort By
          </label>
          <div className="flex gap-1.5">
            <select
              id="gst-filter-sort"
              value={filters.sortBy}
              onChange={(e) => onFilterChange('sortBy', e.target.value as GstSortField)}
              aria-label="Sort GST invoices by field"
              className="flex-1 px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
            >
              <option value="createdAt">Created Date</option>
              <option value="invoiceDate">Invoice Date</option>
              <option value="invoiceNumber">Invoice Number</option>
              <option value="grandTotalMinor">Invoice Amount</option>
            </select>
            <select
              value={filters.sortOrder}
              onChange={(e) => onFilterChange('sortOrder', e.target.value as SortDirection)}
              aria-label="Sort direction"
              className="px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
            >
              <option value="desc">Desc ↓</option>
              <option value="asc">Asc ↑</option>
            </select>
          </div>
        </div>
      </div>

      {/* Mobile Collapsible Filter Trigger */}
      <div className="flex items-center justify-between md:hidden pt-1">
        <button
          type="button"
          onClick={() => setMobileFiltersOpen((prev) => !prev)}
          aria-expanded={mobileFiltersOpen}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary cursor-pointer"
        >
          <Filter className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{mobileFiltersOpen ? 'Hide Filters' : 'More Filters'}</span>
          {activeAdvancedCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-primary-700 text-white text-[10px] font-bold">
              {activeAdvancedCount}
            </span>
          )}
        </button>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Filter Controls Row */}
      <div
        className={`${
          mobileFiltersOpen ? 'grid' : 'hidden md:grid'
        } grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 pt-1`}
      >
        <div>
          <label
            htmlFor="gst-filter-status"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Invoice Status
          </label>
          <select
            id="gst-filter-status"
            value={filters.status}
            onChange={(e) => onFilterChange('status', e.target.value as GstInvoiceStatus | '')}
            className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
          >
            <option value="">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="FINALIZED">Finalized</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="gst-filter-payment-status"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Payment Status
          </label>
          <select
            id="gst-filter-payment-status"
            value={filters.paymentStatus}
            onChange={(e) => onFilterChange('paymentStatus', e.target.value as GstPaymentStatus | '')}
            className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
          >
            <option value="">All Payments</option>
            <option value="PAID">Paid</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="UNPAID">Unpaid</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="gst-filter-supply-type"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Supply Type
          </label>
          <select
            id="gst-filter-supply-type"
            value={filters.supplyType}
            onChange={(e) => onFilterChange('supplyType', e.target.value as GstSupplyType | '')}
            className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
          >
            <option value="">All Supplies</option>
            <option value="INTRA_STATE">Intra-state (CGST + SGST)</option>
            <option value="INTER_STATE">Inter-state (IGST)</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="gst-filter-fy"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Financial Year
          </label>
          <select
            id="gst-filter-fy"
            value={filters.financialYear}
            onChange={(e) => onFilterChange('financialYear', e.target.value)}
            className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer"
          >
            <option value="">All Years</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                FY {formatFinancialYearLabel(fy)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="gst-filter-from"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            From Date
          </label>
          <input
            id="gst-filter-from"
            type="date"
            value={filters.from}
            onChange={(e) => onFilterChange('from', e.target.value)}
            className="w-full px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus"
          />
        </div>

        <div>
          <label
            htmlFor="gst-filter-to"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            To Date
          </label>
          <input
            id="gst-filter-to"
            type="date"
            value={filters.to}
            onChange={(e) => onFilterChange('to', e.target.value)}
            className="w-full px-2.5 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none focus:border-border-focus"
          />
        </div>

        <div className="flex items-end">
          <button
            type="button"
            onClick={onClearFilters}
            disabled={!hasActiveFilters}
            className="w-full py-1.5 px-3 bg-surface-2-app hover:bg-surface-app border border-border-app text-xs text-text-secondary font-bold rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Clear Filters</span>
          </button>
        </div>
      </div>
    </div>
  );
}
