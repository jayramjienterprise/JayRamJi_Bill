'use client';

import { use, useEffect, useState } from 'react';
import { apiClient, ApiError } from '../../../lib/api/client';
import type {
  GstPreviewDto,
  GstPublicInvoicePayload,
} from '../../../lib/api/gst-invoice.types';
import {
  downloadBlobAsFile,
  printPdfBlob,
} from '../../../lib/utils/gstDocumentActions';
import GstInvoicePreview, {
  mapPreviewDtoToStructuredData,
} from '../../dashboard/gst-invoices/components/GstInvoicePreview';
import InvoicePaper from '../../dashboard/invoices/components/InvoicePaper';

interface PublicNormalInvoice {
  id: string;
  invoiceType?: 'NORMAL' | string;
  invoiceNumber: string | null;
  invoiceDate: string;
  paymentTerms?: string | null;
  amountInWords?: string;
  notes?: string | null;
  status: string;
  business: {
    name?: string;
    address?: {
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
    };
    contact?: {
      phone?: string;
    };
    gstin?: string;
    email?: string;
    tagline?: string;
  };
  customer: {
    name?: string;
    contact?: { phone?: string; email?: string };
    address?: { line1?: string; city?: string; state?: string; postalCode?: string };
  };
  items: Array<{
    description: string;
    uom?: string | null;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    type?: 'PRODUCT' | 'SERVICE' | string;
  }>;
  totals: {
    subtotalMinor?: number;
    discountMinor?: number;
    taxTotalMinor?: number;
    roundingMinor?: number;
    grandTotalMinor: number;
    taxes?: Array<{ amountMinor?: number }>;
  };
  assets?: {
    logo?: { secureUrl?: string | null };
    stamp?: { secureUrl?: string | null };
    signature?: { secureUrl?: string | null };
  };
  assetSnapshot?: {
    logo?: { secureUrl?: string | null };
    stamp?: { secureUrl?: string | null };
    signature?: { secureUrl?: string | null };
  };
  snapshotUrl?: string;
  pdfUrl?: string;
}

type PublicInvoiceUnion = PublicNormalInvoice | GstPublicInvoicePayload;

function isGstPublicInvoice(inv: PublicInvoiceUnion): inv is GstPublicInvoicePayload {
  return inv.invoiceType === 'GST' && 'preview' in inv && Boolean((inv as GstPublicInvoicePayload).preview);
}

export default function PublicInvoiceSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);

  const [invoice, setInvoice] = useState<PublicInvoiceUnion | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pdfActionBusy, setPdfActionBusy] = useState<'download' | 'print' | null>(null);
  const [pdfActionError, setPdfActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;

    async function fetchPublic() {
      setLoading(true);
      setErrorMsg(null);
      try {
        const data = await apiClient.getPublicInvoice(token);
        if (active) {
          setInvoice(data.invoice as PublicInvoiceUnion);
        }
      } catch (err: unknown) {
        if (active) {
          setErrorMsg(
            err instanceof Error && err.message
              ? err.message
              : 'The requested invoice link is not available or has expired.'
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void fetchPublic();
    return () => {
      active = false;
    };
  }, [token]);

  async function handlePublicGstDownload() {
    if (!token) return;
    setPdfActionBusy('download');
    setPdfActionError(null);
    try {
      const { blob, filename } = await apiClient.downloadPublicInvoicePdfBlob(token, 'attachment');
      downloadBlobAsFile(blob, filename);
    } catch (err: unknown) {
      setPdfActionError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to download official GST PDF.'
      );
    } finally {
      setPdfActionBusy(null);
    }
  }

  async function handlePublicGstPrint() {
    if (!token) return;
    setPdfActionBusy('print');
    setPdfActionError(null);
    try {
      const { blob } = await apiClient.downloadPublicInvoicePdfBlob(token, 'inline');
      await printPdfBlob(blob);
    } catch (err: unknown) {
      setPdfActionError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to print official GST PDF.'
      );
    } finally {
      setPdfActionBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-4">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-700 mb-4" />
        <p className="text-sm text-gray-500 font-semibold">Loading official document...</p>
      </div>
    );
  }

  if (errorMsg || !invoice) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md bg-white border border-gray-200 p-8 rounded-2xl shadow-sm space-y-4">
          <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto text-red-600 font-black text-lg">
            !
          </div>
          <h2 className="text-lg font-bold text-gray-900">Document Unavailable</h2>
          <p className="text-sm text-gray-500 leading-relaxed">
            {errorMsg || 'This sharing link has expired, been revoked, or is invalid.'}
          </p>
        </div>
      </div>
    );
  }

  if (isGstPublicInvoice(invoice)) {
    const structuredPreview = mapPreviewDtoToStructuredData(invoice.preview as GstPreviewDto);
    if (structuredPreview.assets) {
      structuredPreview.assets = {
        logo: structuredPreview.assets.logo?.secureUrl
          ? { secureUrl: apiClient.resolveProtectedFileUrl(structuredPreview.assets.logo.secureUrl) || structuredPreview.assets.logo.secureUrl }
          : null,
        stamp: structuredPreview.assets.stamp?.secureUrl
          ? { secureUrl: apiClient.resolveProtectedFileUrl(structuredPreview.assets.stamp.secureUrl) || structuredPreview.assets.stamp.secureUrl }
          : null,
        signature: structuredPreview.assets.signature?.secureUrl
          ? { secureUrl: apiClient.resolveProtectedFileUrl(structuredPreview.assets.signature.secureUrl) || structuredPreview.assets.signature.secureUrl }
          : null,
      };
    }
    const isCancelled = invoice.status === 'CANCELLED';

    return (
      <div className="min-h-screen bg-gray-50 p-4 md:p-8 flex flex-col items-center space-y-5">
        <div className="w-full max-w-5xl bg-white border border-gray-200 p-4 rounded-xl shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-gray-900">
                GST Tax Invoice: {invoice.invoiceNumber || 'Official Copy'}
              </h1>
              {isCancelled && (
                <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold uppercase">
                  Cancelled
                </span>
              )}
            </div>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Issued by {invoice.business?.name || 'Supplier'} to{' '}
              {invoice.customer?.name || 'Customer'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePublicGstPrint}
              disabled={pdfActionBusy !== null}
              className="px-4 py-2 border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 rounded-lg text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              {pdfActionBusy === 'print' ? 'Preparing Print...' : 'Print Invoice'}
            </button>
            <button
              type="button"
              onClick={handlePublicGstDownload}
              disabled={pdfActionBusy !== null}
              className="px-5 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              {pdfActionBusy === 'download' ? 'Preparing PDF...' : 'Download Official PDF'}
            </button>
          </div>
        </div>

        {pdfActionError && (
          <div
            role="alert"
            className="w-full max-w-5xl p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-semibold text-red-700"
          >
            {pdfActionError}
          </div>
        )}

        <div className="w-full max-w-5xl">
          <GstInvoicePreview data={structuredPreview} title="Official GST Tax Invoice (A4)" />
        </div>
      </div>
    );
  }

  const { business, customer, items, totals, assets, pdfUrl } = invoice;

  const partsTotal = items
    .filter((it) => it.type === 'PRODUCT')
    .reduce((sum, it) => sum + it.lineTotalMinor / 100, 0);
  const laborTotal = items
    .filter((it) => it.type === 'SERVICE')
    .reduce((sum, it) => sum + it.lineTotalMinor / 100, 0);

  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-8 flex flex-col items-center space-y-6">
      <div className="w-full max-w-[210mm] bg-white border border-gray-200 p-4 rounded-xl shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-gray-900">Invoice: {invoice.invoiceNumber}</h2>
          <p className="text-[11px] text-gray-500 mt-0.5">
            Issued by {business.name} to {customer.name}
          </p>
        </div>
        {pdfUrl && (
          <a
            href={
              pdfUrl.startsWith('http')
                ? pdfUrl
                : `${apiClient.getBaseUrl()}${pdfUrl.replace('/api', '')}`
            }
            download={`Invoice-${invoice.invoiceNumber || 'bill'}.pdf`}
            target="_blank"
            rel="noreferrer"
            className="px-5 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-bold shadow-sm transition text-center cursor-pointer"
          >
            Download Official PDF
          </a>
        )}
      </div>

      <div className="flex justify-center w-full overflow-x-auto">
        <div className="invoice-paper bg-white text-black border-[1.5px] border-black shadow-lg w-[210mm] min-h-[297mm] h-[297mm] box-border relative select-none">
          <InvoicePaper
            invoice={{
              invoiceNumber: invoice.invoiceNumber ?? null,
              invoiceDate: invoice.invoiceDate,
              paymentTerms: invoice.paymentTerms ?? null,
              amountInWords: invoice.amountInWords || '',
            }}
            business={business as React.ComponentProps<typeof InvoicePaper>['business']}
            customer={customer as React.ComponentProps<typeof InvoicePaper>['customer']}
            items={items.map((it) => ({
              description: it.description,
              uom: it.uom,
              quantity: it.quantity,
              unitPrice: it.unitPriceMinor / 100,
              amount: it.lineTotalMinor / 100,
              type: it.type as 'PRODUCT' | 'SERVICE',
            }))}
            totals={{
              partsTotal,
              laborTotal,
              discount: (totals.discountMinor || 0) / 100,
              taxTotal:
                (totals.taxTotalMinor ||
                  totals.taxes?.reduce((sum, t) => sum + (t.amountMinor || 0), 0) ||
                  0) / 100,
              rounding: (totals.roundingMinor || 0) / 100,
              grandTotal: totals.grandTotalMinor / 100,
              subtotal:
                (totals.subtotalMinor ||
                  totals.grandTotalMinor -
                    (totals.taxTotalMinor || 0) +
                    (totals.discountMinor || 0)) / 100,
            }}
            assets={(() => {
              const rawAssets = assets || invoice.assetSnapshot || {};
              return {
                logo: rawAssets.logo?.secureUrl
                  ? { secureUrl: apiClient.resolveProtectedFileUrl(rawAssets.logo.secureUrl) || rawAssets.logo.secureUrl }
                  : null,
                stamp: rawAssets.stamp?.secureUrl
                  ? { secureUrl: apiClient.resolveProtectedFileUrl(rawAssets.stamp.secureUrl) || rawAssets.stamp.secureUrl }
                  : null,
                signature: rawAssets.signature?.secureUrl
                  ? { secureUrl: apiClient.resolveProtectedFileUrl(rawAssets.signature.secureUrl) || rawAssets.signature.secureUrl }
                  : null,
              } as React.ComponentProps<typeof InvoicePaper>['assets'];
            })()}
            isDraft={invoice.status === 'DRAFT'}
          />
        </div>
      </div>
    </div>
  );
}
