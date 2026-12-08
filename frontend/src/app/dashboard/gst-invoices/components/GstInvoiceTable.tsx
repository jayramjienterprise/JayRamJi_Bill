'use client';

import React from 'react';
import Link from 'next/link';
import type { GstInvoice } from '../../../../lib/api/gst-invoice.types';
import { formatGstDate, formatInrFromMinor, formatFinancialYearLabel } from '../../../../lib/utils/gstFormat';
import GstInvoiceActionMenu from './GstInvoiceActionMenu';
import {
  GstLifecycleBadge,
  GstPaymentStatusBadge,
  GstSupplyTypeBadge,
} from './GstInvoiceStatusBadge';

interface GstInvoiceTableProps {
  invoices: GstInvoice[];
  onDeleteDraft?: (invoice: GstInvoice) => void;
  onCancelInvoice?: (invoice: GstInvoice) => void;
  onDownloadPdf?: (invoice: GstInvoice) => void;
  onShareInvoice?: (invoice: GstInvoice) => void;
  onPrintInvoice?: (invoice: GstInvoice) => void;
}

function getCustomerDisplay(inv: GstInvoice) {
  const name = inv.customerSnapshot?.name?.trim() || null;
  const gstin = inv.customerSnapshot?.taxProfile?.gstin?.trim() || null;
  const phone = inv.customerSnapshot?.contact?.phone?.trim() || null;
  return { name, gstin, phone };
}

function getDraftAmountsDisplay(inv: GstInvoice) {
  const hasAuthoritativeTotals =
    inv.totals !== undefined &&
    inv.totals !== null &&
    typeof inv.totals.grandTotalMinor === 'number' &&
    Number.isFinite(inv.totals.grandTotalMinor);

  if (!hasAuthoritativeTotals) {
    return {
      hasTotals: false,
      totalText: 'Incomplete draft',
      paidText: '—',
      dueText: '—',
      grandTotalMinor: 0,
      paidAmountMinor: 0,
    };
  }

  const grandTotalMinor = inv.totals!.grandTotalMinor;
  // Drafts never hold confirmed payments; do not misrepresent intended payment details as paid
  const paidAmountMinor = inv.status === 'DRAFT' ? 0 : (inv.paymentSummary?.paidAmountMinor ?? 0);
  const dueAmountMinor =
    inv.status === 'DRAFT'
      ? grandTotalMinor
      : (inv.paymentSummary?.dueAmountMinor ?? Math.max(0, grandTotalMinor - paidAmountMinor));

  return {
    hasTotals: true,
    totalText: formatInrFromMinor(grandTotalMinor),
    paidText: formatInrFromMinor(paidAmountMinor),
    dueText: formatInrFromMinor(dueAmountMinor),
    grandTotalMinor,
    paidAmountMinor,
  };
}

export default function GstInvoiceTable({
  invoices,
  onDeleteDraft,
  onCancelInvoice,
  onDownloadPdf,
  onShareInvoice,
  onPrintInvoice,
}: GstInvoiceTableProps) {
  return (
    <>
      {/* Desktop & Tablet Table View */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-surface-2-app border-b border-border-app text-[11px] font-semibold text-text-muted uppercase tracking-wider">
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
          <tbody className="divide-y divide-border-app text-sm">
            {invoices.map((inv) => {
              const id = inv._id || inv.id || '';
              const shortDraftRef = id ? `#${id.slice(-6).toUpperCase()}` : '';
              const customer = getCustomerDisplay(inv);
              const amounts = getDraftAmountsDisplay(inv);

              return (
                <tr key={id} className="hover:bg-surface-2-app/30 transition-colors">
                  <td className="py-4 px-4 lg:px-5 align-top">
                    <div className="font-bold text-text-primary whitespace-nowrap">
                      <Link
                        href={`/dashboard/gst-invoices/detail/${id}`}
                        className="hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded"
                      >
                        {inv.invoiceNumber ? (
                          <span className="text-primary-700">{inv.invoiceNumber}</span>
                        ) : (
                          <span className="text-text-secondary">
                            Draft{' '}
                            {shortDraftRef && (
                              <span className="text-[11px] font-mono font-normal text-text-muted">
                                ({shortDraftRef})
                              </span>
                            )}
                          </span>
                        )}
                      </Link>
                    </div>
                    <p className="text-xs text-text-secondary mt-0.5 whitespace-nowrap">
                      {formatGstDate(inv.invoiceDate)}
                      {inv.financialYear && (
                        <span className="text-text-muted">
                          {' '}
                          · FY {formatFinancialYearLabel(inv.financialYear)}
                        </span>
                      )}
                    </p>
                    <div className="mt-1">
                      <GstSupplyTypeBadge supplyType={inv.supplyType} />
                    </div>
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top max-w-[240px]">
                    <p className="text-text-primary font-semibold truncate" title={customer.name || undefined}>
                      {customer.name || (
                        <span className="text-text-muted italic font-normal">Customer pending</span>
                      )}
                    </p>
                    {(customer.gstin || customer.phone) && (
                      <p className="text-[11px] text-text-secondary mt-0.5 truncate">
                        {[customer.gstin, customer.phone].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {inv.placeOfSupply?.stateCode && (
                      <p className="text-[10.5px] text-text-muted mt-0.5 truncate">
                        POS: {inv.placeOfSupply.state || 'India'} ({inv.placeOfSupply.stateCode})
                      </p>
                    )}
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top text-right whitespace-nowrap">
                    {amounts.hasTotals ? (
                      <>
                        <span className="font-bold text-text-primary tabular-nums">{amounts.totalText}</span>
                        {inv.status === 'DRAFT' && (
                          <p className="text-[10px] text-text-muted mt-0.5">Provisional total</p>
                        )}
                        <div className="lg:hidden mt-1 space-y-0.5 text-[11px] text-text-secondary tabular-nums">
                          <p>Paid: {amounts.paidText}</p>
                          <p>Due: {amounts.dueText}</p>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs italic text-text-muted">{amounts.totalText}</span>
                    )}
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top text-right whitespace-nowrap hidden lg:table-cell font-medium text-text-secondary tabular-nums">
                    {amounts.paidText}
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top text-right whitespace-nowrap hidden lg:table-cell font-semibold text-text-primary tabular-nums">
                    {inv.status === 'CANCELLED' ? '₹0.00' : amounts.dueText}
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top">
                    <GstPaymentStatusBadge
                      invoiceStatus={inv.status}
                      paymentStatus={inv.paymentSummary?.status}
                      paidAmountMinor={amounts.paidAmountMinor}
                      grandTotalMinor={amounts.grandTotalMinor}
                    />
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top">
                    <GstLifecycleBadge status={inv.status} />
                  </td>

                  <td className="py-4 px-4 lg:px-5 align-top text-right">
                    <GstInvoiceActionMenu
                      invoice={inv}
                      onDeleteDraft={onDeleteDraft}
                      onCancelInvoice={onCancelInvoice}
                      onDownloadPdf={onDownloadPdf}
                      onShareInvoice={onShareInvoice}
                      onPrintInvoice={onPrintInvoice}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Responsive Cards View */}
      <div className="md:hidden divide-y divide-border-app">
        {invoices.map((inv) => {
          const id = inv._id || inv.id || '';
          const shortDraftRef = id ? `#${id.slice(-6).toUpperCase()}` : '';
          const customer = getCustomerDisplay(inv);
          const amounts = getDraftAmountsDisplay(inv);

          return (
            <div key={id} className="p-4 space-y-3 hover:bg-surface-2-app/10">
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-sm text-text-primary truncate">
                    <Link href={`/dashboard/gst-invoices/detail/${id}`} className="hover:underline">
                      {inv.invoiceNumber ? (
                        <span className="text-primary-700">{inv.invoiceNumber}</span>
                      ) : (
                        <span className="text-text-secondary">Draft {shortDraftRef}</span>
                      )}
                    </Link>
                  </div>
                  <p className="text-[11px] text-text-secondary mt-0.5">
                    {formatGstDate(inv.invoiceDate)}
                    {inv.financialYear ? ` · FY ${formatFinancialYearLabel(inv.financialYear)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <GstLifecycleBadge status={inv.status} />
                  <GstInvoiceActionMenu
                    invoice={inv}
                    onDeleteDraft={onDeleteDraft}
                    onCancelInvoice={onCancelInvoice}
                    onDownloadPdf={onDownloadPdf}
                    onShareInvoice={onShareInvoice}
                    onPrintInvoice={onPrintInvoice}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <GstPaymentStatusBadge
                  invoiceStatus={inv.status}
                  paymentStatus={inv.paymentSummary?.status}
                  paidAmountMinor={amounts.paidAmountMinor}
                  grandTotalMinor={amounts.grandTotalMinor}
                />
                <GstSupplyTypeBadge supplyType={inv.supplyType} />
              </div>

              <div className="flex justify-between items-start gap-3 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="text-text-muted text-[10px] uppercase font-bold tracking-wider">Customer</p>
                  <p className="font-semibold text-text-primary truncate">
                    {customer.name || 'Customer pending'}
                  </p>
                  {customer.gstin && (
                    <p className="text-[11px] text-text-secondary truncate">{customer.gstin}</p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-text-muted text-[10px] uppercase font-bold tracking-wider">
                    {inv.status === 'DRAFT' ? 'Provisional' : 'Grand Total'}
                  </p>
                  <p className="font-bold text-text-primary text-sm tabular-nums">{amounts.totalText}</p>
                </div>
              </div>

              {amounts.hasTotals && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border-light text-[11px]">
                  <div>
                    <span className="text-text-muted">Paid: </span>
                    <span className="font-semibold text-text-primary tabular-nums">{amounts.paidText}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-text-muted">Outstanding: </span>
                    <span className="font-semibold text-text-primary tabular-nums">
                      {inv.status === 'CANCELLED' ? '₹0.00' : amounts.dueText}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
