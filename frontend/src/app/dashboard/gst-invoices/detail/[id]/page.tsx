'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileEdit,
  History,
  Lock,
  Printer,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { useDashboard } from '../../../layout';
import { apiClient, ApiError } from '../../../../../lib/api/client';
import type {
  GstInvoice,
  GstInvoiceRevision,
  GstPaymentRecord,
  GstPaymentStatus,
} from '../../../../../lib/api/gst-invoice.types';
import {
  formatFinancialYearLabel,
  formatGstDate,
  formatInrFromMinor,
} from '../../../../../lib/utils/gstFormat';
import GstInvoicePreview, {
  type GstStructuredPreviewData,
} from '../../components/GstInvoicePreview';
import {
  GstLifecycleBadge,
  GstPaymentStatusBadge,
  GstSupplyTypeBadge,
} from '../../components/GstInvoiceStatusBadge';
import GstPaymentHistory from '../../components/GstPaymentHistory';
import GstRecordPaymentModal from '../../components/GstRecordPaymentModal';
import GstRevisionHistory from '../../components/GstRevisionHistory';
import GstShareModal from '../../components/GstShareModal';
import {
  downloadBlobAsFile,
  printPdfBlob,
} from '../../../../../lib/utils/gstDocumentActions';

interface LoadedDetailState {
  key: string;
  invoice: GstInvoice | null;
  provisionalNextNumber: string | null;
  draftWorkspaceBank: GstInvoice['bankAccountSnapshot'];
  draftWorkspaceAssets: GstInvoice['assetSnapshot'] | null;
  payments: GstPaymentRecord[];
  paymentSummary: {
    paidAmountMinor: number;
    dueAmountMinor: number;
    status: GstPaymentStatus;
  } | null;
  revisions: GstInvoiceRevision[];
  revisionsError: string | null;
  error: string | null;
}

function GstInvoiceDetailContent() {
  const params = useParams<{ id: string }>();
  const invoiceId = params?.id || '';
  const searchParams = useSearchParams();
  const router = useRouter();
  const { activeBusinessId, businesses } = useDashboard();

  const [reloadTick, setReloadTick] = useState(0);
  const [detailState, setDetailState] = useState<LoadedDetailState>({
    key: '',
    invoice: null,
    provisionalNextNumber: null,
    draftWorkspaceBank: null,
    draftWorkspaceAssets: null,
    payments: [],
    paymentSummary: null,
    revisions: [],
    revisionsError: null,
    error: null,
  });

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);
  const [retryingPdf, setRetryingPdf] = useState(false);

  const requestSeqRef = useRef(0);
  const handledActionParamRef = useRef<string | null>(null);
  const workspaceScopePrefix = `${activeBusinessId || ''}:${invoiceId}:`;
  const hasScopeLoaded = Boolean(
    invoiceId && activeBusinessId && detailState.key.startsWith(workspaceScopePrefix)
  );
  const expectedKey = `${workspaceScopePrefix}${reloadTick}`;
  const isLoading = Boolean(invoiceId && activeBusinessId && !hasScopeLoaded);

  const activeBusiness = useMemo(
    () => businesses.find((b) => b.id === activeBusinessId) || null,
    [businesses, activeBusinessId]
  );

  const refreshData = useCallback(() => {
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

        let paymentsList: GstPaymentRecord[] = [];
        let paymentSum: LoadedDetailState['paymentSummary'] = null;
        let revisionsList: GstInvoiceRevision[] = [];
        let revErr: string | null = null;

        const [payRes, revRes, wsCtxRes] = await Promise.allSettled([
          inv.status !== 'DRAFT'
            ? apiClient.getGstInvoicePayments(invoiceId, {
                businessId: activeBusinessId,
                signal: controller.signal,
              })
            : Promise.resolve(null),
          apiClient.getGstInvoiceRevisions(invoiceId, {
            businessId: activeBusinessId,
            signal: controller.signal,
          }),
          inv.status === 'DRAFT'
            ? apiClient.getGstWorkspaceContext({
                businessId: activeBusinessId,
                signal: controller.signal,
              })
            : Promise.resolve(null),
        ]);

        if (controller.signal.aborted || seq !== requestSeqRef.current) return;

        let provisionalNextNumber: string | null = null;
        let draftWorkspaceBank: GstInvoice['bankAccountSnapshot'] = null;
        let draftWorkspaceAssets: GstInvoice['assetSnapshot'] | null = null;
        if (wsCtxRes.status === 'fulfilled' && wsCtxRes.value) {
          provisionalNextNumber = wsCtxRes.value.nextNumber || null;
          draftWorkspaceBank = wsCtxRes.value.bankDetails || null;
          draftWorkspaceAssets = {
            logo: wsCtxRes.value.assets?.logo || null,
            stamp: wsCtxRes.value.assets?.stamp || null,
            signature: wsCtxRes.value.assets?.signature || null,
          };
        }

        if (payRes.status === 'fulfilled' && payRes.value) {
          paymentsList = payRes.value.payments || [];
          paymentSum = payRes.value.paymentSummary || null;
        }
        if (revRes.status === 'fulfilled') {
          revisionsList = revRes.value || [];
        } else {
          revErr =
            revRes.reason instanceof Error
              ? revRes.reason.message
              : 'Failed to load revision history.';
        }

        setDetailState({
          key: keySnapshot,
          invoice: inv,
          provisionalNextNumber,
          draftWorkspaceBank,
          draftWorkspaceAssets,
          payments: paymentsList,
          paymentSummary: paymentSum,
          revisions: revisionsList,
          revisionsError: revErr,
          error: null,
        });
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setDetailState({
          key: keySnapshot,
          invoice: null,
          provisionalNextNumber: null,
          draftWorkspaceBank: null,
          draftWorkspaceAssets: null,
          payments: [],
          paymentSummary: null,
          revisions: [],
          revisionsError: null,
          error:
            err instanceof ApiError
              ? err.message
              : err instanceof Error && err.message
              ? err.message
              : 'Failed to load GST invoice details.',
        });
      }
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [invoiceId, activeBusinessId, reloadTick]);

  // Handle deep-linked action (?action=payment or ?action=revisions) once invoice loads
  const actionParam = searchParams?.get('action') || null;
  useEffect(() => {
    const inv = detailState.invoice;
    if (!inv || detailState.key !== expectedKey || !actionParam) return;
    const dedupKey = `${inv._id || inv.id}:${actionParam}`;
    if (handledActionParamRef.current === dedupKey) return;
    handledActionParamRef.current = dedupKey;

    const t = setTimeout(() => {
      if (actionParam === 'payment' && inv.status === 'FINALIZED') {
        setPaymentModalOpen(true);
      } else if (actionParam === 'share' && inv.status !== 'DRAFT') {
        setShareModalOpen(true);
      } else if (actionParam === 'revisions') {
        const el = document.getElementById('revisions');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 50);

    return () => clearTimeout(t);
  }, [detailState.invoice, detailState.key, expectedKey, actionParam]);

  const invoice = hasScopeLoaded ? detailState.invoice : null;
  const effectiveError = hasScopeLoaded ? detailState.error : null;

  const grandTotalMinor = invoice?.totals?.grandTotalMinor ?? 0;
  const paidAmountMinor =
    invoice?.status === 'DRAFT'
      ? 0
      : detailState.paymentSummary?.paidAmountMinor ??
        invoice?.paymentSummary?.paidAmountMinor ??
        0;
  const dueAmountMinor =
    invoice?.status === 'DRAFT'
      ? grandTotalMinor
      : detailState.paymentSummary?.dueAmountMinor ??
        invoice?.paymentSummary?.dueAmountMinor ??
        Math.max(0, grandTotalMinor - paidAmountMinor);
  const paymentStatus: GstPaymentStatus | undefined =
    invoice?.status === 'DRAFT'
      ? 'UNPAID'
      : detailState.paymentSummary?.status ?? invoice?.paymentSummary?.status;
  const overpaidMinor =
    invoice && invoice.status !== 'DRAFT' ? Math.max(0, paidAmountMinor - grandTotalMinor) : 0;

  const previewData: GstStructuredPreviewData | null = useMemo(() => {
    if (!invoice) return null;
    const isDraftDoc = invoice.status === 'DRAFT';
    return {
      status: invoice.status,
      invoiceNumber:
        invoice.invoiceNumber ||
        (isDraftDoc
          ? invoice.gstMetadata?.preferredInvoiceNumber || detailState.provisionalNextNumber
          : null) ||
        null,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate || null,
      paymentTerms: invoice.paymentTerms || null,
      placeOfSupply: invoice.placeOfSupply || null,
      supplyType: invoice.supplyType || null,
      business: invoice.businessSnapshot || {
        name: activeBusiness?.name || 'Business',
      },
      customer: invoice.customerSnapshot || { name: 'Customer Pending' },
      bankDetails:
        isDraftDoc && !invoice.selectedBankAccountId
          ? detailState.draftWorkspaceBank || invoice.bankAccountSnapshot || null
          : invoice.bankAccountSnapshot || null,
      assets:
        isDraftDoc && detailState.draftWorkspaceAssets
          ? detailState.draftWorkspaceAssets
          : invoice.assetSnapshot || {},
      items: invoice.items || [],
      totals: invoice.totals || null,
      amountInWords: invoice.amountInWords || '',
      totalTaxInWords: invoice.gstMetadata?.totalTaxInWords || null,
      termsAndConditions: invoice.termsAndConditions || [],
      notes: invoice.notes || null,
      cancellationReason: invoice.cancellationReason || null,
    };
  }, [
    invoice,
    activeBusiness,
    detailState.provisionalNextNumber,
    detailState.draftWorkspaceBank,
    detailState.draftWorkspaceAssets,
  ]);

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || !activeBusinessId) return;
    if (!cancelReason.trim()) {
      setCancelError('Please provide a reason for cancelling this GST invoice.');
      return;
    }

    setCancelling(true);
    setCancelError(null);
    try {
      await apiClient.cancelGstInvoice(invoice._id || invoice.id || invoiceId, cancelReason.trim(), {
        businessId: activeBusinessId,
      });
      setCancelModalOpen(false);
      setCancelReason('');
      setActionSuccess('GST invoice has been cancelled.');
      refreshData();
    } catch (err: unknown) {
      setCancelError(err instanceof Error && err.message ? err.message : 'Failed to cancel invoice.');
    } finally {
      setCancelling(false);
    }
  };

  const handleConfirmDeleteDraft = async () => {
    if (!invoice || !activeBusinessId) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiClient.deleteGstInvoiceDraft(invoice._id || invoice.id || invoiceId, {
        businessId: activeBusinessId,
      });
      router.push('/dashboard/gst-invoices');
    } catch (err: unknown) {
      setDeleteError(err instanceof Error && err.message ? err.message : 'Failed to delete draft.');
      setDeleting(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!invoice || !activeBusinessId) return;
    setDownloadingPdf(true);
    setActionError(null);
    try {
      const { blob, filename } = await apiClient.downloadGstPdfBlob(
        invoice._id || invoice.id || invoiceId,
        { businessId: activeBusinessId, disposition: 'attachment' }
      );
      downloadBlobAsFile(blob, filename);
      if (invoice.status !== 'DRAFT') {
        refreshData();
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to download GST invoice PDF.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintPdf = async () => {
    if (!invoice || !activeBusinessId) return;
    setPrintingPdf(true);
    setActionError(null);
    try {
      const { blob } = await apiClient.downloadGstPdfBlob(
        invoice._id || invoice.id || invoiceId,
        { businessId: activeBusinessId, disposition: 'inline' }
      );
      await printPdfBlob(blob);
      if (invoice.status !== 'DRAFT') {
        refreshData();
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load printable GST invoice PDF.'
      );
    } finally {
      setPrintingPdf(false);
    }
  };

  const handleRetryPdf = async () => {
    if (!invoice || !activeBusinessId || invoice.status === 'DRAFT') return;
    setRetryingPdf(true);
    setActionError(null);
    try {
      await apiClient.retryGstPdf(invoice._id || invoice.id || invoiceId, {
        businessId: activeBusinessId,
      });
      setActionSuccess('Official GST PDF regenerated successfully.');
      refreshData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to regenerate GST invoice PDF.'
      );
    } finally {
      setRetryingPdf(false);
    }
  };

  if (!activeBusinessId) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="p-6 bg-surface-app border border-border-app rounded-2xl text-center text-sm text-text-secondary">
          Select an active business workspace to view this GST invoice.
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-4">
        <div className="h-9 w-64 bg-surface-2-app rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="h-24 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
          <div className="h-24 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
          <div className="h-24 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
        </div>
        <div className="h-96 bg-surface-app border border-border-app rounded-2xl animate-pulse" />
      </div>
    );
  }

  if (effectiveError || !invoice) {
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
              <p className="font-bold">Could not load GST invoice</p>
              <p className="text-xs mt-0.5">{effectiveError || 'Invoice not found in this workspace.'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={refreshData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const id = invoice._id || invoice.id || invoiceId;
  const shortDraftRef = `#${id.slice(-6).toUpperCase()}`;
  const isDraft = invoice.status === 'DRAFT';
  const isFinalized = invoice.status === 'FINALIZED';
  const isCancelled = invoice.status === 'CANCELLED';
  const isIssuedOrReported = Boolean(invoice.issuance?.isIssued || invoice.issuance?.isReported);

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      {/* Top Back + Action Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-2">
          <Link
            href="/dashboard/gst-invoices"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to GST Invoices
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-text-primary tracking-tight">
              {invoice.invoiceNumber || `GST Draft (${shortDraftRef})`}
            </h1>
            <GstLifecycleBadge status={invoice.status} />
            <GstPaymentStatusBadge
              invoiceStatus={invoice.status}
              paymentStatus={paymentStatus}
              paidAmountMinor={paidAmountMinor}
              grandTotalMinor={grandTotalMinor}
            />
            <GstSupplyTypeBadge supplyType={invoice.supplyType} />
            <span className="px-2 py-0.5 rounded bg-surface-2-app border border-border-app text-[11px] font-semibold text-text-secondary">
              Rev #{invoice.revisionNumber || 1}
            </span>
            {isIssuedOrReported && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                <Lock className="w-3 h-3" />
                Issued / Reported
              </span>
            )}
          </div>

          <p className="text-xs text-text-secondary">
            Invoice Date: <span className="font-semibold text-text-primary">{formatGstDate(invoice.invoiceDate)}</span>
            {invoice.dueDate && (
              <>
                {' '}
                · Due: <span className="font-semibold text-text-primary">{formatGstDate(invoice.dueDate)}</span>
              </>
            )}
            {invoice.financialYear && (
              <> · FY {formatFinancialYearLabel(invoice.financialYear)}</>
            )}
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          {isDraft && (
            <>
              <Link
                href={`/dashboard/gst-invoices/edit/${id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold shadow-sm transition"
              >
                <FileEdit className="w-3.5 h-3.5" />
                Edit &amp; Finalize Draft
              </Link>
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-danger-app/30 bg-danger-soft/60 hover:bg-danger-soft text-danger-app text-xs font-semibold cursor-pointer transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Draft
              </button>
            </>
          )}

          {isFinalized && (
            <>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold shadow-sm cursor-pointer transition"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Record Payment
              </button>
              <Link
                href={`/dashboard/gst-invoices/edit/${id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-text-primary text-xs font-semibold transition"
              >
                <FileEdit className="w-3.5 h-3.5" />
                Edit Bill
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCancelError(null);
                  setCancelReason('');
                  setCancelModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-danger-app/30 bg-danger-soft/60 hover:bg-danger-soft text-danger-app text-xs font-semibold cursor-pointer transition"
              >
                <Ban className="w-3.5 h-3.5" />
                Cancel Invoice
              </button>
            </>
          )}

          <Link
            href={`/dashboard/gst-invoices/preview/${id}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-secondary transition"
          >
            <Eye className="w-3.5 h-3.5" />
            {isDraft ? 'Draft Preview' : 'PDF Preview'}
          </Link>

          <a
            href="#revisions"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-secondary transition"
          >
            <History className="w-3.5 h-3.5" />
            Revisions ({detailState.revisions.length})
          </a>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf || printingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary disabled:opacity-50 cursor-pointer transition"
          >
            {downloadingPdf ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {isDraft ? 'Draft PDF' : 'Download PDF'}
          </button>

          {!isDraft && (
            <>
              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={printingPdf || downloadingPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary disabled:opacity-50 cursor-pointer transition"
              >
                {printingPdf ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                Print
              </button>

              {isFinalized && (
                <button
                  type="button"
                  onClick={() => setShareModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-primary-500/30 bg-primary-soft/60 hover:bg-primary-soft text-xs font-semibold text-primary-800 cursor-pointer transition"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  {invoice.publicAccess?.enabled ? 'Shared' : 'Share'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Feedback & Status Banners */}
      {actionError && (
        <div
          role="alert"
          className="p-3.5 bg-danger-soft border border-danger-app/25 rounded-xl flex items-center justify-between gap-2 text-xs text-danger-app font-semibold"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {actionError}
          </span>
          <div className="flex items-center gap-2">
            {!isDraft && (
              <button
                type="button"
                onClick={handleRetryPdf}
                disabled={retryingPdf}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-danger-app text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${retryingPdf ? 'animate-spin' : ''}`} />
                Retry PDF
              </button>
            )}
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="p-1 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {!isDraft && invoice.document?.pdf?.status === 'FAILED' && (
        <div
          role="alert"
          className="p-3.5 bg-danger-soft border border-danger-app/25 rounded-xl flex items-center justify-between gap-3 text-xs text-danger-app"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">PDF Generation Attention Needed</p>
              <p className="mt-0.5">
                {invoice.document.pdf.errorMessage ||
                  'Last PDF generation failed. Verify your active signature or stamp asset and retry.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRetryPdf}
            disabled={retryingPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-danger-app text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retryingPdf ? 'animate-spin' : ''}`} />
            {retryingPdf ? 'Retrying...' : 'Retry PDF Generation'}
          </button>
        </div>
      )}
      {actionSuccess && (
        <div
          role="status"
          className="p-3.5 bg-success-soft border border-success-app/25 rounded-xl flex items-center justify-between gap-2 text-xs text-success-app font-semibold"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {actionSuccess}
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {overpaidMinor > 0 && (
        <div
          role="alert"
          className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex items-start gap-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <p className="font-bold">
              Overpayment Detected ({formatInrFromMinor(overpaidMinor)} excess paid)
            </p>
            <p className="mt-0.5">
              Confirmed payments ({formatInrFromMinor(paidAmountMinor)}) exceed the current Grand Total (
              {formatInrFromMinor(grandTotalMinor)}). Review payment history or reverse excess payments if needed.
            </p>
          </div>
        </div>
      )}

      {isCancelled && (
        <div className="p-4 bg-danger-soft border border-danger-app/25 rounded-xl flex items-start gap-2.5 text-xs text-danger-app">
          <Ban className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">This GST invoice has been cancelled.</p>
            <p className="mt-0.5">
              Reason: <span className="font-semibold">{invoice.cancellationReason || 'Not specified'}</span>
              {invoice.cancelledAt && <> · Cancelled on {formatGstDate(invoice.cancelledAt)}</>}
            </p>
          </div>
        </div>
      )}

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-surface-app border border-border-app rounded-2xl shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
            {isDraft ? 'Provisional Grand Total' : 'Invoice Grand Total'}
          </p>
          <p className="text-xl font-bold text-text-primary tabular-nums mt-1">
            {formatInrFromMinor(grandTotalMinor)}
          </p>
          <p className="text-xs text-text-secondary mt-0.5 tabular-nums">
            Taxable: {formatInrFromMinor(invoice.totals?.taxableAmountMinor)} · Tax:{' '}
            {formatInrFromMinor(invoice.totals?.taxTotalMinor)}
          </p>
        </div>

        <div className="p-4 bg-surface-app border border-border-app rounded-2xl shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
            Confirmed Paid Amount
          </p>
          <p className="text-xl font-bold text-success-app tabular-nums mt-1">
            {formatInrFromMinor(paidAmountMinor)}
          </p>
          <p className="text-xs text-text-secondary mt-0.5">
            {detailState.payments.filter((p) => p.status === 'CONFIRMED').length} confirmed payment(s)
          </p>
        </div>

        <div className="p-4 bg-surface-app border border-border-app rounded-2xl shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
            Balance Due
          </p>
          <p className="text-xl font-bold text-primary-700 tabular-nums mt-1">
            {isCancelled ? '₹0.00' : formatInrFromMinor(dueAmountMinor)}
          </p>
          <p className="text-xs text-text-secondary mt-0.5">
            {isDraft
              ? 'Drafts do not accrue receivables until finalized'
              : isCancelled
              ? 'Cancelled invoice'
              : dueAmountMinor === 0
              ? 'Settled in full'
              : 'Awaiting payment'}
          </p>
        </div>
      </div>

      {/* Structured Invoice A4 Preview */}
      {previewData && (
        <GstInvoicePreview
          data={previewData}
          title="A4 Invoice Preview"
        />
      )}

      {/* Payments Section */}
      <GstPaymentHistory
        invoiceId={id}
        invoiceNumber={invoice.invoiceNumber}
        invoiceStatus={invoice.status}
        payments={detailState.payments}
        businessId={activeBusinessId}
        onRecordPayment={isFinalized ? () => setPaymentModalOpen(true) : undefined}
        onPaymentReversed={() => {
          setActionSuccess('Payment reversed and invoice balance updated.');
          refreshData();
        }}
        onProofAttached={() => {
          setActionSuccess('Payment proof attached successfully.');
          refreshData();
        }}
      />

      {/* Revisions Section */}
      <GstRevisionHistory
        revisions={detailState.revisions}
        error={detailState.revisionsError}
        onRetry={refreshData}
      />

      {/* Record Payment Modal */}
      {isFinalized && (
        <GstRecordPaymentModal
          isOpen={paymentModalOpen}
          invoiceId={id}
          invoiceNumber={invoice.invoiceNumber}
          dueAmountMinor={dueAmountMinor}
          grandTotalMinor={grandTotalMinor}
          businessId={activeBusinessId}
          onClose={() => setPaymentModalOpen(false)}
          onSuccess={() => {
            setActionSuccess('Payment recorded successfully.');
            refreshData();
          }}
        />
      )}

      {/* Cancel Invoice Modal */}
      {cancelModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gst-cancel-invoice-title"
        >
          <form
            onSubmit={handleConfirmCancel}
            className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="gst-cancel-invoice-title" className="text-base font-bold text-text-primary">
                  Cancel GST Invoice {invoice.invoiceNumber}?
                </h2>
                <p className="text-xs text-text-secondary mt-1">
                  Cancelling preserves the invoice number ({invoice.invoiceNumber}) in the audit log
                  and marks this GST invoice as CANCELLED. This cannot be undone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                disabled={cancelling}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cancelError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app"
              >
                {cancelError}
              </div>
            )}

            <div>
              <label
                htmlFor="gst-cancel-reason"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Cancellation Reason *
              </label>
              <textarea
                id="gst-cancel-reason"
                required
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Duplicate entry or order cancelled by customer"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-danger-app/30"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                disabled={cancelling}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Keep Invoice
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {cancelling ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Cancelling...
                  </>
                ) : (
                  'Confirm Cancellation'
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Draft Modal */}
      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gst-delete-draft-title"
        >
          <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="gst-delete-draft-title" className="text-base font-bold text-text-primary">
                  Delete GST Draft {shortDraftRef}?
                </h2>
                <p className="text-xs text-text-secondary mt-1">
                  This permanently deletes the unfinalized draft without consuming any GST invoice
                  sequence number.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={deleting}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app"
              >
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={deleting}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteDraft}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Draft'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Share Invoice Modal */}
      {shareModalOpen && activeBusinessId && (
        <GstShareModal
          invoice={invoice}
          businessId={activeBusinessId}
          open={shareModalOpen}
          onClose={() => setShareModalOpen(false)}
          onShareUpdated={() => refreshData()}
        />
      )}
    </div>
  );
}

export default function GstInvoiceDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 max-w-6xl mx-auto">
          <div className="h-10 w-64 bg-surface-2-app rounded-xl animate-pulse" />
        </div>
      }
    >
      <GstInvoiceDetailContent />
    </Suspense>
  );
}
