'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Eye, FileText, RefreshCw } from 'lucide-react';
import { useDashboard } from '../../../layout';
import { apiClient, ApiError } from '../../../../../lib/api/client';
import type {
  GstInvoiceItem,
  GstPreviewDto,
  GstTaxComponent,
} from '../../../../../lib/api/gst-invoice.types';
import GstInvoicePreview, {
  type GstStructuredPreviewData,
} from '../../components/GstInvoicePreview';

function mapPreviewDtoToStructuredData(dto: GstPreviewDto): GstStructuredPreviewData {
  const mappedItems: GstInvoiceItem[] = dto.items.map((it) => {
    const taxes: GstTaxComponent[] = [];
    if (it.cgstAmountMinor > 0 || it.cgstRateBps > 0) {
      taxes.push({ type: 'CGST', rateBps: it.cgstRateBps, amountMinor: it.cgstAmountMinor });
    }
    if (it.sgstAmountMinor > 0 || it.sgstRateBps > 0) {
      taxes.push({ type: 'SGST', rateBps: it.sgstRateBps, amountMinor: it.sgstAmountMinor });
    }
    if (it.igstAmountMinor > 0 || it.igstRateBps > 0) {
      taxes.push({ type: 'IGST', rateBps: it.igstRateBps, amountMinor: it.igstAmountMinor });
    }

    return {
      productId: null,
      type: 'PRODUCT',
      description: it.description,
      hsnSac: it.hsnSac,
      uom: it.uom,
      quantity: it.quantity,
      enteredUnitPriceMinor: it.enteredUnitPriceMinor,
      unitPriceMinor: it.unitPriceMinor,
      gstRateBps: it.gstRateBps,
      priceIncludesGst: it.priceIncludesGst,
      taxableAmountMinor: it.taxableAmountMinor,
      taxes,
      taxAmountMinor: it.taxAmountMinor,
      lineTotalMinor: it.lineTotalMinor,
    };
  });

  const totalTaxes: GstTaxComponent[] =
    Array.isArray(dto.totals.taxes) && dto.totals.taxes.length > 0
      ? dto.totals.taxes
      : [
          ...(dto.totals.cgstTotalMinor > 0
            ? [{ type: 'CGST', rateBps: 0, amountMinor: dto.totals.cgstTotalMinor }]
            : []),
          ...(dto.totals.sgstTotalMinor > 0
            ? [{ type: 'SGST', rateBps: 0, amountMinor: dto.totals.sgstTotalMinor }]
            : []),
          ...(dto.totals.igstTotalMinor > 0
            ? [{ type: 'IGST', rateBps: 0, amountMinor: dto.totals.igstTotalMinor }]
            : []),
        ];

  return {
    status: dto.invoice.status,
    invoiceNumber: dto.invoice.invoiceNumber,
    invoiceDate: dto.invoice.invoiceDate,
    dueDate: dto.invoice.dueDate,
    paymentTerms: dto.invoice.paymentTerms,
    placeOfSupply: dto.invoice.placeOfSupply,
    supplyType: dto.invoice.supplyType,
    business: dto.business,
    customer: dto.customer,
    bankDetails: dto.bankDetails,
    assets: dto.assets,
    items: mappedItems,
    totals: {
      subtotalMinor: dto.totals.subtotalMinor,
      discountMinor: dto.totals.discountMinor,
      taxableAmountMinor: dto.totals.taxableAmountMinor,
      taxes: totalTaxes,
      taxTotalMinor: dto.totals.taxTotalMinor,
      roundingMinor: dto.totals.roundingMinor,
      grandTotalMinor: dto.totals.grandTotalMinor,
      currency: 'INR',
      gstSummary: dto.gstSummary,
    },
    amountInWords: dto.invoice.amountInWords,
    totalTaxInWords: dto.invoice.totalTaxInWords,
    termsAndConditions: dto.invoice.termsAndConditions,
    notes: dto.invoice.notes,
  };
}

export default function GstInvoicePreviewPage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params?.id || '';
  const { activeBusinessId } = useDashboard();

  const [previewDto, setPreviewDto] = useState<GstPreviewDto | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const requestSeqRef = useRef(0);
  const expectedKey = `${activeBusinessId || ''}:${invoiceId}:${reloadTick}`;
  const loading = Boolean(invoiceId && activeBusinessId && loadedKey !== expectedKey);

  useEffect(() => {
    if (!invoiceId || !activeBusinessId) return;

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    const keySnapshot = `${activeBusinessId}:${invoiceId}:${reloadTick}`;

    const timer = setTimeout(async () => {
      try {
        const dto = await apiClient.getGstInvoicePreview(invoiceId, {
          businessId: activeBusinessId,
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        setPreviewDto(dto);
        setError(null);
        setLoadedKey(keySnapshot);
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setPreviewDto(null);
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error && err.message
            ? err.message
            : 'Failed to load GST preview data.'
        );
        setLoadedKey(keySnapshot);
      }
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [invoiceId, activeBusinessId, reloadTick]);

  const structuredData = useMemo(
    () => (previewDto ? mapPreviewDtoToStructuredData(previewDto) : null),
    [previewDto]
  );

  if (!activeBusinessId) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="p-6 bg-surface-app border border-border-app rounded-2xl text-center text-sm text-text-secondary">
          Select an active business workspace to preview this GST invoice.
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href={`/dashboard/gst-invoices/detail/${invoiceId}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-secondary"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Details
          </Link>
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-primary-600" />
            <h1 className="text-lg font-bold text-text-primary">Structured GST Preview</h1>
          </div>
        </div>

        <Link
          href="/dashboard/gst-invoices"
          className="text-xs font-semibold text-primary-700 hover:underline"
        >
          All GST Invoices
        </Link>
      </div>

      {loading ? (
        <div className="h-96 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
      ) : error || !structuredData || !previewDto ? (
        <div
          role="alert"
          className="p-5 bg-danger-soft border border-danger-app/25 rounded-2xl flex items-center justify-between gap-3 text-xs text-danger-app"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error || 'Preview data unavailable.'}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-danger-app text-white font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : (
        <>
          <div className="p-3.5 bg-primary-soft/60 border border-primary-500/20 rounded-xl flex items-start gap-2.5 text-xs text-primary-800">
            <FileText className="w-4 h-4 shrink-0 mt-0.5 text-primary-600" />
            <div>
              <p className="font-semibold">Phase 5 Structured Backend Preview</p>
              <p className="opacity-90 mt-0.5">
                {previewDto.renderContract?.message ||
                  'Rendered directly from the authoritative GST preview DTO. Printable PDF layout ships in Phase 6.'}
              </p>
            </div>
          </div>

          <GstInvoicePreview data={structuredData} />
        </>
      )}
    </div>
  );
}
