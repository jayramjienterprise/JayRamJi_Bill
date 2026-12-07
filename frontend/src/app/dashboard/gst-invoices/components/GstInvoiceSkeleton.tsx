'use client';

import React from 'react';

export default function GstInvoiceSkeleton() {
  const rows = [1, 2, 3, 4, 5];

  return (
    <div aria-busy="true" aria-label="Loading GST invoices">
      {/* Desktop Table Skeleton */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-surface-2-app border-b border-border-app text-xs font-semibold text-text-muted uppercase tracking-wider">
              <th className="py-3 px-4 lg:px-5">Invoice No. / Date</th>
              <th className="py-3 px-4 lg:px-5">Customer</th>
              <th className="py-3 px-4 lg:px-5 text-right">Amount</th>
              <th className="py-3 px-4 lg:px-5 text-right hidden lg:table-cell">Paid</th>
              <th className="py-3 px-4 lg:px-5 text-right hidden lg:table-cell">Outstanding</th>
              <th className="py-3 px-4 lg:px-5">Payment Status</th>
              <th className="py-3 px-4 lg:px-5">Invoice Status</th>
              <th className="py-3 px-4 lg:px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-app">
            {rows.map((r) => (
              <tr key={r} className="animate-pulse">
                <td className="py-4 px-4 lg:px-5 space-y-2">
                  <div className="h-4 w-32 bg-surface-2-app rounded" />
                  <div className="h-3 w-20 bg-surface-2-app rounded" />
                </td>
                <td className="py-4 px-4 lg:px-5 space-y-2">
                  <div className="h-4 w-40 bg-surface-2-app rounded" />
                  <div className="h-3 w-28 bg-surface-2-app rounded" />
                </td>
                <td className="py-4 px-4 lg:px-5">
                  <div className="h-4 w-24 bg-surface-2-app rounded ml-auto" />
                </td>
                <td className="py-4 px-4 lg:px-5 hidden lg:table-cell">
                  <div className="h-4 w-20 bg-surface-2-app rounded ml-auto" />
                </td>
                <td className="py-4 px-4 lg:px-5 hidden lg:table-cell">
                  <div className="h-4 w-20 bg-surface-2-app rounded ml-auto" />
                </td>
                <td className="py-4 px-4 lg:px-5">
                  <div className="h-5 w-20 bg-surface-2-app rounded-full" />
                </td>
                <td className="py-4 px-4 lg:px-5">
                  <div className="h-5 w-20 bg-surface-2-app rounded-full" />
                </td>
                <td className="py-4 px-4 lg:px-5 text-right">
                  <div className="h-7 w-7 bg-surface-2-app rounded-lg ml-auto" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards Skeleton */}
      <div className="md:hidden divide-y divide-border-app">
        {rows.map((r) => (
          <div key={r} className="p-4 space-y-3 animate-pulse">
            <div className="flex justify-between items-start">
              <div className="space-y-2">
                <div className="h-4 w-32 bg-surface-2-app rounded" />
                <div className="h-3 w-20 bg-surface-2-app rounded" />
              </div>
              <div className="h-5 w-16 bg-surface-2-app rounded-full" />
            </div>
            <div className="flex justify-between items-center">
              <div className="space-y-1.5">
                <div className="h-3 w-16 bg-surface-2-app rounded" />
                <div className="h-4 w-36 bg-surface-2-app rounded" />
              </div>
              <div className="space-y-1.5 text-right">
                <div className="h-3 w-16 bg-surface-2-app rounded ml-auto" />
                <div className="h-4 w-24 bg-surface-2-app rounded ml-auto" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
