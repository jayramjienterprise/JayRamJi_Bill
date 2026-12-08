'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Eye,
  FileText,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useDashboard } from '../../../layout';
import { apiClient, ApiError } from '../../../../../lib/api/client';
import type { GstPreviewDto } from '../../../../../lib/api/gst-invoice.types';
import {
  downloadBlobAsFile,
  printPdfBlob,
} from '../../../../../lib/utils/gstDocumentActions';
import GstInvoicePreview, {
  mapPreviewDtoToStructuredData,
} from '../../components/GstInvoicePreview';

export default function GstInvoicePreviewPage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params?.id || '';
  const { activeBusinessId } = useDashboard();

  const [previewDto, setPreviewDto] = useState<GstPreviewDto | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [viewMode, setViewMode] = useState<'pdf' | 'structured'>('pdf');
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('gst-invoice.pdf');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [retryingPdf, setRetryingPdf] = useState(false);
  const [printing, setPrinting] = useState(false);

  const requestSeqRef = useRef(0);
  const activePdfUrlRef = useRef<string | null>(null);
  const expectedKey = `${activeBusinessId || ''}:${invoiceId}:${reloadTick}`;
  const loading = Boolean(invoiceId && activeBusinessId && loadedKey !== expectedKey);

  const assignPdfBlobUrl = useCallback((blob: Blob | null, filename?: string) => {
    if (activePdfUrlRef.current) {
      URL.revokeObjectURL(activePdfUrlRef.current);
      activePdfUrlRef.current = null;
    }
    if (blob) {
      const nextUrl = URL.createObjectURL(blob);
      activePdfUrlRef.current = nextUrl;
      setPdfBlob(blob);
      setPdfFilename(filename || 'gst-invoice.pdf');
      setPdfUrl(nextUrl);
    } else {
      setPdfBlob(null);
      setPdfUrl(null);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (activePdfUrlRef.current) {
        URL.revokeObjectURL(activePdfUrlRef.current);
        activePdfUrlRef.current = null;
      }
    };
  }, []);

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

        let effectiveDto = dto;
        if (dto.invoice.status === 'DRAFT' && !dto.invoice.invoiceNumber) {
          try {
            const wsCtx = await apiClient.getGstWorkspaceContext({
              businessId: activeBusinessId,
              signal: controller.signal,
            });
            if (wsCtx?.nextNumber) {
              effectiveDto = {
                ...dto,
                invoice: {
                  ...dto.invoice,
                  invoiceNumber: wsCtx.nextNumber,
                },
              };
            }
          } catch {
            // Leave provisional number null if sequence unavailable
          }
        }
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;

        setPreviewDto(effectiveDto);
        setError(null);
        setLoadedKey(keySnapshot);

        if (dto.invoice.status === 'DRAFT') {
          setViewMode('structured');
          assignPdfBlobUrl(null);
          setPdfError(null);
          return;
        }

        setViewMode('pdf');
        setPdfLoading(true);
        setPdfError(null);
        try {
          const doc = await apiClient.downloadGstPdfBlob(invoiceId, {
            businessId: activeBusinessId,
            disposition: 'inline',
            signal: controller.signal,
          });
          if (controller.signal.aborted || seq !== requestSeqRef.current) return;
          assignPdfBlobUrl(doc.blob, doc.filename);
          setPdfError(null);
        } catch (pdfErr: unknown) {
          if (
            controller.signal.aborted ||
            seq !== requestSeqRef.current ||
            (pdfErr instanceof Error && pdfErr.name === 'AbortError')
          ) {
            return;
          }
          assignPdfBlobUrl(null);
          setPdfError(
            pdfErr instanceof ApiError || pdfErr instanceof Error
              ? pdfErr.message
              : 'Failed to load GST PDF document.'
          );
        } finally {
          if (!controller.signal.aborted && seq === requestSeqRef.current) {
            setPdfLoading(false);
          }
        }
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setPreviewDto(null);
        assignPdfBlobUrl(null);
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
  }, [invoiceId, activeBusinessId, reloadTick, assignPdfBlobUrl]);

  const structuredData = useMemo(
    () => (previewDto ? mapPreviewDtoToStructuredData(previewDto) : null),
    [previewDto]
  );

  async function handleDownloadPdf() {
    if (!invoiceId || !activeBusinessId) return;
    if (pdfBlob) {
      downloadBlobAsFile(pdfBlob, pdfFilename);
      return;
    }
    setPdfLoading(true);
    setPdfError(null);
    try {
      const doc = await apiClient.downloadGstPdfBlob(invoiceId, {
        businessId: activeBusinessId,
        disposition: 'attachment',
      });
      assignPdfBlobUrl(doc.blob, doc.filename);
      downloadBlobAsFile(doc.blob, doc.filename);
    } catch (err: unknown) {
      setPdfError(
        err instanceof Error && err.message ? err.message : 'Failed to download PDF.'
      );
    } finally {
      setPdfLoading(false);
    }
  }

  async function handlePrintPdf() {
    if (!invoiceId || !activeBusinessId) return;
    setPrinting(true);
    setPdfError(null);
    try {
      let targetBlob = pdfBlob;
      if (!targetBlob) {
        const doc = await apiClient.downloadGstPdfBlob(invoiceId, {
          businessId: activeBusinessId,
          disposition: 'inline',
        });
        assignPdfBlobUrl(doc.blob, doc.filename);
        targetBlob = doc.blob;
      }
      await printPdfBlob(targetBlob);
    } catch (err: unknown) {
      setPdfError(
        err instanceof Error && err.message ? err.message : 'Failed to print GST PDF.'
      );
    } finally {
      setPrinting(false);
    }
  }

  async function handleRetryGeneration() {
    if (!invoiceId || !activeBusinessId) return;
    setRetryingPdf(true);
    setPdfError(null);
    try {
      await apiClient.retryGstPdf(invoiceId, { businessId: activeBusinessId });
      setReloadTick((t) => t + 1);
    } catch (err: unknown) {
      setPdfError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to regenerate GST PDF document.'
      );
    } finally {
      setRetryingPdf(false);
    }
  }

  if (!activeBusinessId) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="p-6 bg-surface-app border border-border-app rounded-2xl text-center text-sm text-text-secondary">
          Select an active business workspace to preview this GST invoice.
        </div>
      </div>
    );
  }

  const isDraft = previewDto?.invoice.status === 'DRAFT';

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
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
            <h1 className="text-lg font-bold text-text-primary">
              {previewDto?.invoice.invoiceNumber
                ? `GST Preview · ${previewDto.invoice.invoiceNumber}`
                : 'GST Invoice Preview'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {previewDto && (
            <>
              <div className="inline-flex rounded-xl border border-border-app bg-surface-app p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('pdf')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition ${
                    viewMode === 'pdf'
                      ? 'bg-primary-600 text-white'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  Official A4 PDF
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('structured')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition ${
                    viewMode === 'structured'
                      ? 'bg-primary-600 text-white'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  Structured View
                </button>
              </div>

              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={pdfLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold shadow-sm disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {isDraft ? 'Download Draft PDF' : 'Download PDF'}
              </button>

              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={printing || pdfLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {printing ? 'Preparing Print...' : 'Print'}
              </button>
            </>
          )}

          <Link
            href="/dashboard/gst-invoices"
            className="text-xs font-semibold text-primary-700 hover:underline px-2"
          >
            All GST Invoices
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="h-[72vh] bg-surface-app border border-border-app rounded-2xl animate-pulse" />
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
          <div className="p-3.5 bg-primary-soft/60 border border-primary-500/20 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-primary-800">
            <div className="flex items-start gap-2.5">
              <FileText className="w-4 h-4 shrink-0 mt-0.5 text-primary-600" />
              <div>
                <p className="font-semibold">
                  {isDraft
                    ? 'Draft Invoice Preview (Watermarked)'
                    : `Tax Invoice Revision #${previewDto.invoice.revisionNumber}`}
                </p>
                <p className="opacity-90 mt-0.5">
                  {previewDto.renderContract?.message ||
                    'Authoritative Pre-Tax GST tax invoice document.'}
                </p>
              </div>
            </div>

            {!isDraft && (
              <button
                type="button"
                onClick={handleRetryGeneration}
                disabled={retryingPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-primary-500/30 bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-primary-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingPdf ? 'animate-spin' : ''}`} />
                {retryingPdf ? 'Regenerating...' : 'Regenerate PDF'}
              </button>
            )}
          </div>

          {viewMode === 'pdf' ? (
            <div className="bg-surface-app border border-border-app rounded-2xl overflow-hidden shadow-sm">
              {pdfLoading ? (
                <div className="h-[75vh] flex flex-col items-center justify-center gap-3 text-xs text-text-secondary">
                  <RefreshCw className="w-5 h-5 animate-spin text-primary-600" />
                  <span>Rendering official A4 GST tax invoice PDF...</span>
                </div>
              ) : pdfError ? (
                <div
                  role="alert"
                  className="p-6 bg-danger-soft/60 text-danger-app space-y-3 text-xs"
                >
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{pdfError}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRetryGeneration}
                      disabled={retryingPdf}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-danger-app text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${retryingPdf ? 'animate-spin' : ''}`} />
                      Retry PDF Generation
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('structured')}
                      className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-text-primary font-semibold cursor-pointer"
                    >
                      View Structured Summary
                    </button>
                  </div>
                </div>
              ) : pdfUrl ? (
                <iframe
                  src={pdfUrl}
                  title="Official GST Tax Invoice PDF"
                  className="w-full h-[80vh] border-0 bg-white"
                />
              ) : (
                <div className="p-8 text-center text-xs text-text-secondary space-y-3">
                  <p>Click Download PDF or switch to Official A4 PDF to generate the preview.</p>
                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-600 text-white font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Generate &amp; Preview PDF
                  </button>
                </div>
              )}
            </div>
          ) : (
            <GstInvoicePreview data={structuredData} title="A4 Document Preview" />
          )}
        </>
      )}
    </div>
  );
}
