'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Ban, Eye, RefreshCw } from 'lucide-react';
import { useDashboard } from '../../../layout';
import { apiClient, ApiError } from '../../../../../lib/api/client';
import type { GstInvoice } from '../../../../../lib/api/gst-invoice.types';
import GstInvoiceForm from '../../components/GstInvoiceForm';

export default function EditGstInvoicePage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params?.id || '';
  const { activeBusinessId } = useDashboard();

  const [invoice, setInvoice] = useState<GstInvoice | null>(null);
  const [loadedForKey, setLoadedForKey] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const requestSeqRef = useRef(0);
  const expectedKey = `${activeBusinessId || ''}:${invoiceId}:${reloadTick}`;
  const loading = Boolean(invoiceId && activeBusinessId && loadedForKey !== expectedKey && !error);

  const triggerReload = useCallback(() => {
    setError(null);
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!invoiceId || !activeBusinessId) return;

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    const keySnapshot = `${activeBusinessId}:${invoiceId}:${reloadTick}`;

    const timer = setTimeout(async () => {
      try {
        const inv = await apiClient.getGstInvoice(invoiceId, {
          businessId: activeBusinessId,
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        setInvoice(inv);
        setError(null);
        setLoadedForKey(keySnapshot);
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setInvoice(null);
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error && err.message
            ? err.message
            : 'Failed to load GST invoice for editing.'
        );
        setLoadedForKey(keySnapshot);
      }
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [invoiceId, activeBusinessId, reloadTick]);

  if (!activeBusinessId) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="p-6 bg-surface-app border border-border-app rounded-2xl text-center text-sm text-text-secondary">
          Select an active business workspace to edit this GST invoice.
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-4">
        <div className="h-8 w-56 bg-surface-2-app rounded-lg animate-pulse" />
        <div className="h-64 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div className="p-6 max-w-3xl mx-auto space-y-4">
        <Link
          href="/dashboard/gst-invoices"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to GST Invoices
        </Link>

        <div
          role="alert"
          className="p-5 bg-danger-soft border border-danger-app/25 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-2.5 text-danger-app text-sm">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Unable to load GST invoice</p>
              <p className="text-xs mt-0.5">{error || 'Invoice not found.'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={triggerReload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (invoice.status === 'CANCELLED') {
    const id = invoice._id || invoice.id || invoiceId;
    return (
      <div className="p-6 max-w-3xl mx-auto space-y-4">
        <Link
          href={`/dashboard/gst-invoices/detail/${id}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Invoice Details
        </Link>

        <div className="p-6 bg-surface-app border border-border-app rounded-2xl space-y-3">
          <div className="flex items-center gap-2 text-danger-app">
            <Ban className="w-5 h-5" />
            <h1 className="text-lg font-bold">Cancelled Invoice Cannot Be Edited</h1>
          </div>
          <p className="text-sm text-text-secondary">
            GST Invoice <span className="font-bold text-text-primary">{invoice.invoiceNumber}</span> was
            cancelled and is read-only. You can still view its details and immutable revision history.
          </p>
          <div className="pt-2">
            <Link
              href={`/dashboard/gst-invoices/detail/${id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-600 text-white text-xs font-semibold"
            >
              <Eye className="w-3.5 h-3.5" />
              View Invoice Details
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <GstInvoiceForm
      key={`${invoice._id || invoice.id}:${invoice.revisionNumber}:${reloadTick}`}
      mode="edit"
      initialInvoice={invoice}
      onReloadRequested={triggerReload}
    />
  );
}
