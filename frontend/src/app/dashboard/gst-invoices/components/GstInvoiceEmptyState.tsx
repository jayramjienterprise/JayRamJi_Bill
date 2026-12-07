'use client';

import React from 'react';
import Link from 'next/link';
import { ReceiptText, SearchX, Plus, RotateCcw } from 'lucide-react';

interface GstInvoiceEmptyStateProps {
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

export default function GstInvoiceEmptyState({
  hasActiveFilters,
  onClearFilters,
}: GstInvoiceEmptyStateProps) {
  if (hasActiveFilters) {
    return (
      <div className="text-center py-12 px-4 space-y-4">
        <div className="w-12 h-12 rounded-full bg-surface-2-app border border-border-app flex items-center justify-center mx-auto text-text-muted">
          <SearchX className="w-5 h-5" aria-hidden="true" />
        </div>
        <div>
          <p className="text-base font-semibold text-text-primary mb-1">
            No invoices match your search or filters.
          </p>
          <p className="text-xs text-text-secondary max-w-sm mx-auto">
            Try adjusting your keyword, invoice status, supply type, or date range criteria.
          </p>
        </div>
        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={onClearFilters}
            className="px-4 py-2 bg-surface-2-app hover:bg-surface-app border border-border-app text-text-primary rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear Search & Filters</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-center py-12 px-4 space-y-4">
      <div className="w-12 h-12 rounded-full bg-surface-2-app border border-border-app flex items-center justify-center mx-auto text-primary-700">
        <ReceiptText className="w-5 h-5" aria-hidden="true" />
      </div>
      <div>
        <p className="text-base font-semibold text-text-primary mb-1">No GST invoices yet.</p>
        <p className="text-xs text-text-secondary max-w-sm mx-auto">
          Your GST invoices will appear here once they are created.
        </p>
      </div>
      <div className="flex items-center justify-center">
        <Link
          href="/dashboard/gst-invoices/create"
          className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Create GST Invoice</span>
        </Link>
      </div>
    </div>
  );
}
