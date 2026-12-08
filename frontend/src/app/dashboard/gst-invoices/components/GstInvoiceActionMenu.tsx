'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Ban,
  CreditCard,
  Download,
  Eye,
  FileEdit,
  History,
  Lock,
  MoreVertical,
  Printer,
  Share2,
  Trash2,
} from 'lucide-react';
import type { GstInvoice } from '../../../../lib/api/gst-invoice.types';

interface GstInvoiceActionMenuProps {
  invoice: GstInvoice;
  onDeleteDraft?: (invoice: GstInvoice) => void;
  onCancelInvoice?: (invoice: GstInvoice) => void;
  onDownloadPdf?: (invoice: GstInvoice) => void;
  onShareInvoice?: (invoice: GstInvoice) => void;
  onPrintInvoice?: (invoice: GstInvoice) => void;
}

interface MenuItemConfig {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  action?: 'delete' | 'cancel' | 'download' | 'share' | 'print';
  danger?: boolean;
  suffixBadge?: string;
}

function getActionsForStatus(
  invoice: GstInvoice,
  handlers: {
    hasDownload: boolean;
    hasShare: boolean;
    hasPrint: boolean;
  }
): MenuItemConfig[] {
  const id = invoice._id || invoice.id || '';
  const isLocked = Boolean(invoice.issuance?.isIssued || invoice.issuance?.isReported);

  if (invoice.status === 'DRAFT') {
    return [
      { id: 'view', label: 'View Details', icon: Eye, href: `/dashboard/gst-invoices/detail/${id}` },
      { id: 'edit', label: 'Edit / Finalize Draft', icon: FileEdit, href: `/dashboard/gst-invoices/edit/${id}` },
      { id: 'preview', label: 'Draft Preview', icon: Printer, href: `/dashboard/gst-invoices/preview/${id}` },
      { id: 'delete', label: 'Delete Draft', icon: Trash2, action: 'delete', danger: true },
    ];
  }

  if (invoice.status === 'CANCELLED') {
    return [
      { id: 'view', label: 'View Details', icon: Eye, href: `/dashboard/gst-invoices/detail/${id}` },
      {
        id: 'revisions',
        label: 'Revision History',
        icon: History,
        href: `/dashboard/gst-invoices/detail/${id}?action=revisions`,
      },
      ...(handlers.hasDownload
        ? [{ id: 'download', label: 'Download PDF', icon: Download, action: 'download' as const }]
        : [{ id: 'download', label: 'Open PDF Preview', icon: Download, href: `/dashboard/gst-invoices/preview/${id}` }]),
      ...(handlers.hasPrint
        ? [{ id: 'print', label: 'Print Invoice', icon: Printer, action: 'print' as const }]
        : [{ id: 'print', label: 'Print Preview', icon: Printer, href: `/dashboard/gst-invoices/preview/${id}` }]),
    ];
  }

  return [
    { id: 'view', label: 'View Details', icon: Eye, href: `/dashboard/gst-invoices/detail/${id}` },
    {
      id: 'edit',
      label: 'Edit Bill',
      icon: isLocked ? Lock : FileEdit,
      href: `/dashboard/gst-invoices/edit/${id}`,
      suffixBadge: isLocked ? 'Restricted' : undefined,
    },
    {
      id: 'payment',
      label: 'Record Payment',
      icon: CreditCard,
      href: `/dashboard/gst-invoices/detail/${id}?action=payment`,
    },
    {
      id: 'revisions',
      label: 'Revision History',
      icon: History,
      href: `/dashboard/gst-invoices/detail/${id}?action=revisions`,
    },
    handlers.hasDownload
      ? { id: 'download', label: 'Download PDF', icon: Download, action: 'download' }
      : { id: 'download', label: 'Download PDF', icon: Download, href: `/dashboard/gst-invoices/preview/${id}` },
    handlers.hasShare
      ? { id: 'share', label: 'Share Invoice', icon: Share2, action: 'share' }
      : { id: 'share', label: 'Share Invoice', icon: Share2, href: `/dashboard/gst-invoices/detail/${id}?action=share` },
    handlers.hasPrint
      ? { id: 'print', label: 'Print Invoice', icon: Printer, action: 'print' }
      : { id: 'print', label: 'Print Invoice', icon: Printer, href: `/dashboard/gst-invoices/preview/${id}` },
    { id: 'cancel', label: 'Cancel Invoice', icon: Ban, action: 'cancel', danger: true },
  ];
}

export default function GstInvoiceActionMenu({
  invoice,
  onDeleteDraft,
  onCancelInvoice,
  onDownloadPdf,
  onShareInvoice,
  onPrintInvoice,
}: GstInvoiceActionMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  const actions = getActionsForStatus(invoice, {
    hasDownload: Boolean(onDownloadPdf),
    hasShare: Boolean(onShareInvoice),
    hasPrint: Boolean(onPrintInvoice),
  });
  const labelRef =
    invoice.invoiceNumber || `Draft #${(invoice._id || invoice.id || '').slice(-6).toUpperCase()}`;

  return (
    <div className="relative inline-block text-left" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for GST invoice ${labelRef}`}
        className="inline-flex items-center justify-center p-1.5 rounded-lg bg-surface-2-app hover:bg-surface-app border border-border-app text-text-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 cursor-pointer transition"
      >
        <MoreVertical className="w-4 h-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={`Actions for ${labelRef}`}
          className="absolute right-0 mt-1.5 w-60 bg-surface-app border border-border-app rounded-xl shadow-lg py-1.5 z-30"
        >
          <div className="px-3 py-1.5 border-b border-border-light text-[10px] font-bold uppercase tracking-wider text-text-muted">
            GST Actions ({invoice.status})
          </div>
          {actions.map((item) => {
            const Icon = item.icon;
            if (item.href) {
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="w-full px-3 py-2 flex items-center justify-between text-left text-xs text-text-primary hover:bg-surface-2-app transition-colors"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  {item.suffixBadge && (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800 shrink-0">
                      {item.suffixBadge}
                    </span>
                  )}
                </Link>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  if (item.action === 'delete') onDeleteDraft?.(invoice);
                  if (item.action === 'cancel') onCancelInvoice?.(invoice);
                  if (item.action === 'download') onDownloadPdf?.(invoice);
                  if (item.action === 'share') onShareInvoice?.(invoice);
                  if (item.action === 'print') onPrintInvoice?.(invoice);
                }}
                className={`w-full px-3 py-2 flex items-center gap-2 text-left text-xs cursor-pointer transition-colors ${
                  item.danger
                    ? 'text-danger-app hover:bg-danger-soft/60'
                    : 'text-text-primary hover:bg-surface-2-app'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
