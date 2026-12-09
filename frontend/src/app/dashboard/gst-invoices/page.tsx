'use client';

import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  BarChart3,
  ChevronRight,
  Clock,
  FileText,
  IndianRupee,
  Plus,
  Receipt,
  RefreshCw,
  X,
} from 'lucide-react';
import { useDashboard } from '../layout';
import { apiClient, ApiError } from '../../../lib/api/client';
import type { Customer } from '../../../lib/api/types';
import type { GstInvoice, GstInvoiceListSummary } from '../../../lib/api/gst-invoice.types';
import { formatInrFromMinor } from '../../../lib/utils/gstFormat';
import GstInvoiceFilters, { type GstFilterValues } from './components/GstInvoiceFilters';
import GstInvoiceTable from './components/GstInvoiceTable';
import GstInvoiceSkeleton from './components/GstInvoiceSkeleton';
import GstInvoiceEmptyState from './components/GstInvoiceEmptyState';
import GstShareModal from './components/GstShareModal';
import {
  downloadBlobAsFile,
  printPdfBlob,
} from '../../../lib/utils/gstDocumentActions';

const DEFAULT_FILTERS: GstFilterValues = {
  search: '',
  status: '',
  paymentStatus: '',
  supplyType: '',
  financialYear: '',
  customerId: '',
  from: '',
  to: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
};

interface FetchState {
  businessId: string | null;
  invoices: GstInvoice[];
  summary: GstInvoiceListSummary | null;
  totalPages: number;
  totalItems: number;
  loading: boolean;
  refreshing: boolean;
  error: {
    message: string;
    isWorkspaceError?: boolean;
  } | null;
}

type FetchAction =
  | { type: 'START'; businessId: string | null; background: boolean }
  | {
      type: 'SUCCESS';
      businessId: string;
      invoices: GstInvoice[];
      summary: GstInvoiceListSummary | null;
      totalPages: number;
      totalItems: number;
    }
  | { type: 'ERROR'; businessId: string | null; message: string; isWorkspaceError?: boolean }
  | { type: 'IDLE'; businessId: string | null };

function fetchReducer(state: FetchState, action: FetchAction): FetchState {
  switch (action.type) {
    case 'START': {
      const sameWorkspace = state.businessId === action.businessId;
      const keepVisible = action.background && sameWorkspace && state.invoices.length > 0;
      return {
        ...state,
        businessId: action.businessId,
        invoices: sameWorkspace ? state.invoices : [],
        summary: sameWorkspace ? state.summary : null,
        totalPages: sameWorkspace ? state.totalPages : 1,
        totalItems: sameWorkspace ? state.totalItems : 0,
        loading: !keepVisible,
        refreshing: keepVisible,
        error: null,
      };
    }
    case 'SUCCESS':
      return {
        businessId: action.businessId,
        invoices: action.invoices,
        summary: action.summary,
        totalPages: Math.max(1, action.totalPages),
        totalItems: action.totalItems,
        loading: false,
        refreshing: false,
        error: null,
      };
    case 'ERROR':
      return {
        businessId: action.businessId,
        invoices: [],
        summary: null,
        totalPages: 1,
        totalItems: 0,
        loading: false,
        refreshing: false,
        error: {
          message: action.message,
          isWorkspaceError: action.isWorkspaceError,
        },
      };
    case 'IDLE':
      return {
        businessId: action.businessId,
        invoices: [],
        summary: null,
        totalPages: 1,
        totalItems: 0,
        loading: false,
        refreshing: false,
        error: null,
      };
    default:
      return state;
  }
}

const INITIAL_FETCH_STATE: FetchState = {
  businessId: null,
  invoices: [],
  summary: null,
  totalPages: 1,
  totalItems: 0,
  loading: true,
  refreshing: false,
  error: null,
};

export default function GstInvoicesPage() {
  const { activeBusinessId, businesses, refreshSession } = useDashboard();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) || null;

  const [state, dispatch] = useReducer(fetchReducer, INITIAL_FETCH_STATE);
  const [customersState, setCustomersState] = useState<{
    businessId: string | null;
    items: Customer[];
  }>({ businessId: null, items: [] });

  const [filters, setFilters] = useState<GstFilterValues>(DEFAULT_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [reloadTick, setReloadTick] = useState(0);

  const [deleteTarget, setDeleteTarget] = useState<GstInvoice | null>(null);
  const [cancelTarget, setCancelTarget] = useState<GstInvoice | null>(null);
  const [shareTarget, setShareTarget] = useState<GstInvoice | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [docActionMessage, setDocActionMessage] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const hasActiveFilters = Boolean(
    filters.search.trim() ||
      filters.status ||
      filters.paymentStatus ||
      filters.supplyType ||
      filters.financialYear ||
      filters.customerId ||
      filters.from ||
      filters.to
  );

  // Debounce keyword search (350ms) and reset pagination to page 1
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(filters.search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [filters.search]);

  // Load customers for filter selector scoped to active business
  useEffect(() => {
    if (!activeBusinessId) return;
    const controller = new AbortController();

    apiClient
      .listCustomers({ limit: 100 })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCustomersState({ businessId: activeBusinessId, items: res.customers || [] });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setCustomersState({ businessId: activeBusinessId, items: [] });
        }
      });

    return () => controller.abort();
  }, [activeBusinessId]);

  const executeFetch = useCallback(
    async (targetPage: number, backgroundRefresh: boolean) => {
      if (!activeBusinessId) {
        dispatch({ type: 'IDLE', businessId: null });
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const seqId = ++requestSeqRef.current;

      dispatch({ type: 'START', businessId: activeBusinessId, background: backgroundRefresh });

      try {
        const res = await apiClient.listGstInvoices(
          {
            page: targetPage,
            limit,
            search: debouncedSearch || undefined,
            status: filters.status || undefined,
            paymentStatus: filters.paymentStatus || undefined,
            supplyType: filters.supplyType || undefined,
            financialYear: filters.financialYear || undefined,
            customerId: filters.customerId || undefined,
            from: filters.from || undefined,
            to: filters.to || undefined,
            sortBy: filters.sortBy,
            sortOrder: filters.sortOrder,
          },
          {
            signal: controller.signal,
            businessId: activeBusinessId,
          }
        );

        if (controller.signal.aborted || seqId !== requestSeqRef.current) {
          return;
        }

        const list = res.invoices || [];
        const pagination = res.pagination || { page: targetPage, limit, total: 0, totalPages: 1 };

        // Guard if current page became empty after data changes
        if (targetPage > 1 && list.length === 0 && pagination.total > 0) {
          setPage(Math.max(1, pagination.totalPages));
          return;
        }

        dispatch({
          type: 'SUCCESS',
          businessId: activeBusinessId,
          invoices: list,
          summary: res.summary ?? null,
          totalPages: pagination.totalPages || 1,
          totalItems: pagination.total || 0,
        });
      } catch (err: unknown) {
        if (
          (err instanceof Error && err.name === 'AbortError') ||
          controller.signal.aborted ||
          seqId !== requestSeqRef.current
        ) {
          return;
        }

        const isWorkspaceError = err instanceof ApiError && (err.status === 400 || err.status === 403);
        const message =
          err instanceof ApiError && err.status === 401
            ? 'Your session has expired. Please sign in again.'
            : isWorkspaceError
            ? err.message || 'Access to the selected business workspace is restricted.'
            : err instanceof Error && err.message
            ? err.message
            : 'Failed to load GST invoices. Please try again.';

        dispatch({
          type: 'ERROR',
          businessId: activeBusinessId,
          message,
          isWorkspaceError,
        });
      }
    },
    [
      activeBusinessId,
      debouncedSearch,
      filters.customerId,
      filters.financialYear,
      filters.from,
      filters.paymentStatus,
      filters.sortBy,
      filters.sortOrder,
      filters.status,
      filters.supplyType,
      filters.to,
      limit,
    ]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void executeFetch(page, true);
    }, 0);
    return () => {
      clearTimeout(timer);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [executeFetch, page, reloadTick]);

  // Never show stale rows/customers from a previously selected business workspace
  const workspaceReady = state.businessId === activeBusinessId;
  const visibleInvoices = workspaceReady ? state.invoices : [];
  const visibleSummary = workspaceReady ? state.summary : null;
  const visibleTotalItems = workspaceReady ? state.totalItems : 0;
  const visibleTotalPages = workspaceReady ? state.totalPages : 1;
  const visibleError = workspaceReady ? state.error : null;
  const isInitialOrWorkspaceLoading = !workspaceReady || state.loading;
  const visibleCustomers =
    customersState.businessId === activeBusinessId ? customersState.items : [];

  function handleFilterChange<K extends keyof GstFilterValues>(field: K, value: GstFilterValues[K]) {
    setFilters((prev) => ({ ...prev, [field]: value }));
    if (field !== 'search') {
      setPage(1);
    }
  }

  function handleClearFilters() {
    setFilters(DEFAULT_FILTERS);
    setDebouncedSearch('');
    setPage(1);
  }

  function handleLimitChange(newLimit: number) {
    setLimit(newLimit);
    setPage(1);
  }

  async function handleDownloadPdf(inv: GstInvoice) {
    if (!activeBusinessId) return;
    const id = inv._id || inv.id || '';
    const label = inv.invoiceNumber || 'GST Invoice';
    setDocActionMessage({ type: 'info', text: `Preparing PDF for ${label}...` });
    try {
      const { blob, filename } = await apiClient.downloadGstPdfBlob(id, {
        businessId: activeBusinessId,
        disposition: 'attachment',
      });
      downloadBlobAsFile(blob, filename);
      setDocActionMessage(null);
    } catch (err: unknown) {
      setDocActionMessage({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : `Failed to download PDF for ${label}.`,
      });
    }
  }

  async function handlePrintInvoice(inv: GstInvoice) {
    if (!activeBusinessId) return;
    const id = inv._id || inv.id || '';
    const label = inv.invoiceNumber || 'GST Invoice';
    setDocActionMessage({ type: 'info', text: `Preparing printable A4 PDF for ${label}...` });
    try {
      const { blob } = await apiClient.downloadGstPdfBlob(id, {
        businessId: activeBusinessId,
        disposition: 'inline',
      });
      await printPdfBlob(blob);
      setDocActionMessage(null);
    } catch (err: unknown) {
      setDocActionMessage({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : `Failed to prepare print preview for ${label}.`,
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="space-y-2">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-text-muted">
          <Link href="/dashboard" className="hover:text-text-primary transition">
            Dashboard
          </Link>
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="text-text-secondary font-medium">Sales &amp; Invoicing</span>
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="text-text-primary font-semibold">GST Invoices</span>
        </nav>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-text-primary">GST Invoices</h1>
            <p className="text-sm text-text-secondary mt-1">
              Manage your GST tax invoices and payments.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={isInitialOrWorkspaceLoading || state.refreshing}
              title="Refresh GST invoice list"
              className="px-3 py-2 bg-surface-app hover:bg-surface-2-app border border-border-app text-text-secondary hover:text-text-primary rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${state.refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            <Link
              href="/dashboard/analytics?scope=GST"
              className="px-3 py-2 bg-surface-app hover:bg-surface-2-app border border-border-app text-text-secondary hover:text-text-primary rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5"
            >
              <BarChart3 className="w-3.5 h-3.5 text-primary-700" aria-hidden="true" />
              <span>View GST Analytics</span>
            </Link>

            <Link
              href="/dashboard/gst-invoices/create"
              className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Create GST Invoice</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Server-Aggregated GST Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-text-secondary font-medium">
            <span>Total GST Invoices</span>
            <FileText className="w-4 h-4 text-primary-700" aria-hidden="true" />
          </div>
          <p className="text-xl font-bold text-text-primary mt-1.5 tabular-nums">
            {isInitialOrWorkspaceLoading && !visibleSummary
              ? '—'
              : `${visibleSummary?.totalInvoices ?? visibleTotalItems}`}
          </p>
          <p className="text-[11px] text-text-muted mt-1">
            {visibleSummary
              ? `${visibleSummary.eligibleFinalizedCount} Finalized · ${visibleSummary.draftCount} Draft · ${visibleSummary.cancelledCount} Cancelled`
              : activeBusiness?.name || 'Matching records'}
          </p>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-text-secondary font-medium">
            <span>Total Invoice Value</span>
            <IndianRupee className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p className="text-xl font-bold text-text-primary mt-1.5 tabular-nums">
            {isInitialOrWorkspaceLoading && !visibleSummary
              ? '—'
              : formatInrFromMinor(visibleSummary?.totalInvoiceValueMinor ?? 0)}
          </p>
          <p className="text-[11px] text-text-muted mt-1">Finalized invoices only</p>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-text-secondary font-medium">
            <span>Total GST Charged</span>
            <Receipt className="w-4 h-4 text-blue-700" aria-hidden="true" />
          </div>
          <p className="text-xl font-bold text-text-primary mt-1.5 tabular-nums">
            {isInitialOrWorkspaceLoading && !visibleSummary
              ? '—'
              : formatInrFromMinor(visibleSummary?.totalGstChargedMinor ?? 0)}
          </p>
          <p className="text-[11px] text-text-muted mt-1">CGST + SGST + IGST</p>
        </div>

        <div className="bg-surface-app border border-border-app rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-text-secondary font-medium">
            <span>Outstanding Amount</span>
            <Clock className="w-4 h-4 text-amber-700" aria-hidden="true" />
          </div>
          <p className="text-xl font-bold text-amber-700 mt-1.5 tabular-nums">
            {isInitialOrWorkspaceLoading && !visibleSummary
              ? '—'
              : formatInrFromMinor(visibleSummary?.outstandingAmountMinor ?? 0)}
          </p>
          <p className="text-[11px] text-text-muted mt-1">
            {visibleSummary && visibleSummary.excessPaidMinor > 0
              ? `Excess paid: ${formatInrFromMinor(visibleSummary.excessPaidMinor)}`
              : 'Balance receivable on filtered finalized bills'}
          </p>
        </div>
      </div>

      {/* Filter & Search Panel */}
      <GstInvoiceFilters
        filters={filters}
        customers={visibleCustomers}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
        hasActiveFilters={hasActiveFilters}
      />

      {/* Error State Banner */}
      {visibleError && (
        <div
          role="alert"
          className="p-4 bg-danger-soft border border-danger-app/20 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-danger-app text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">{visibleError.message}</p>
              {visibleError.isWorkspaceError && (
                <p className="text-xs mt-0.5 opacity-90">
                  Use the Workspace selector in the top bar or reload your authorized workspaces.
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {visibleError.isWorkspaceError && (
              <button
                type="button"
                onClick={() => refreshSession()}
                className="px-3 py-1.5 bg-surface-app border border-border-app hover:bg-surface-2-app text-text-primary rounded-lg text-xs font-semibold cursor-pointer transition"
              >
                Reload Workspaces
              </button>
            )}
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="px-3 py-1.5 bg-danger-app text-white hover:opacity-90 rounded-lg text-xs font-semibold cursor-pointer transition"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Document Action Toast / Error Banner */}
      {docActionMessage && (
        <div
          role={docActionMessage.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl flex items-center justify-between gap-2 text-xs font-semibold border ${
            docActionMessage.type === 'error'
              ? 'bg-danger-soft border-danger-app/25 text-danger-app'
              : 'bg-primary-soft border-primary-500/25 text-primary-800'
          }`}
        >
          <span>{docActionMessage.text}</span>
          <button
            type="button"
            onClick={() => setDocActionMessage(null)}
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Table / Cards Container */}
      <div className="bg-surface-app border border-border-app rounded-xl shadow-sm overflow-visible">
        {isInitialOrWorkspaceLoading ? (
          <GstInvoiceSkeleton />
        ) : visibleError ? null : visibleInvoices.length === 0 ? (
          <GstInvoiceEmptyState
            hasActiveFilters={hasActiveFilters}
            onClearFilters={handleClearFilters}
          />
        ) : (
          <GstInvoiceTable
            invoices={visibleInvoices}
            onDeleteDraft={(inv) => {
              setModalError(null);
              setDeleteTarget(inv);
            }}
            onCancelInvoice={(inv) => {
              setModalError(null);
              setCancelReason('');
              setCancelTarget(inv);
            }}
            onDownloadPdf={handleDownloadPdf}
            onShareInvoice={(inv) => setShareTarget(inv)}
            onPrintInvoice={handlePrintInvoice}
          />
        )}

        {/* Pagination Footer */}
        {!isInitialOrWorkspaceLoading && !visibleError && visibleTotalItems > 0 && (
          <div className="bg-surface-2-app border-t border-border-app px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-b-xl">
            <div className="flex items-center gap-3 text-xs text-text-secondary">
              <span>
                Page <span className="font-semibold text-text-primary">{page}</span> of{' '}
                <span className="font-semibold text-text-primary">{visibleTotalPages}</span> ({visibleTotalItems}{' '}
                {visibleTotalItems === 1 ? 'record' : 'records'})
              </span>
              <div className="flex items-center gap-1.5">
                <label htmlFor="gst-page-size" className="text-text-muted">
                  Rows:
                </label>
                <select
                  id="gst-page-size"
                  value={limit}
                  onChange={(e) => handleLimitChange(Number(e.target.value))}
                  className="px-2 py-1 bg-surface-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none cursor-pointer"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || state.refreshing}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 bg-surface-app border border-border-app hover:bg-surface-2-app text-xs font-semibold rounded-lg text-text-secondary disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= visibleTotalPages || state.refreshing}
                onClick={() => setPage((p) => Math.min(visibleTotalPages, p + 1))}
                className="px-3 py-1.5 bg-surface-app border border-border-app hover:bg-surface-2-app text-xs font-semibold rounded-lg text-text-secondary disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Draft Modal */}
      {deleteTarget && activeBusinessId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="list-delete-draft-title"
        >
          <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="list-delete-draft-title" className="text-base font-bold text-text-primary">
                  Delete GST Draft?
                </h2>
                <p className="text-xs text-text-secondary mt-1">
                  This permanently deletes draft{' '}
                  <span className="font-mono font-semibold">
                    #{(deleteTarget._id || deleteTarget.id || '').slice(-6).toUpperCase()}
                  </span>{' '}
                  without consuming any GST invoice sequence number.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={modalSubmitting}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app"
              >
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={modalSubmitting}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={async () => {
                  const id = deleteTarget._id || deleteTarget.id || '';
                  setModalSubmitting(true);
                  setModalError(null);
                  try {
                    await apiClient.deleteGstInvoiceDraft(id, { businessId: activeBusinessId });
                    setDeleteTarget(null);
                    setReloadTick((t) => t + 1);
                  } catch (err: unknown) {
                    setModalError(
                      err instanceof Error && err.message
                        ? err.message
                        : 'Failed to delete draft.'
                    );
                  } finally {
                    setModalSubmitting(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {modalSubmitting ? 'Deleting...' : 'Delete Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Invoice Modal */}
      {cancelTarget && activeBusinessId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="list-cancel-invoice-title"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!cancelReason.trim()) {
                setModalError('Cancellation reason is required.');
                return;
              }
              const id = cancelTarget._id || cancelTarget.id || '';
              setModalSubmitting(true);
              setModalError(null);
              try {
                await apiClient.cancelGstInvoice(id, cancelReason.trim(), {
                  businessId: activeBusinessId,
                });
                setCancelTarget(null);
                setCancelReason('');
                setReloadTick((t) => t + 1);
              } catch (err: unknown) {
                setModalError(
                  err instanceof Error && err.message
                    ? err.message
                    : 'Failed to cancel invoice.'
                );
              } finally {
                setModalSubmitting(false);
              }
            }}
            className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="list-cancel-invoice-title" className="text-base font-bold text-text-primary">
                  Cancel GST Invoice {cancelTarget.invoiceNumber}?
                </h2>
                <p className="text-xs text-text-secondary mt-1">
                  Marks this invoice CANCELLED in the audit log while preserving its invoice number.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                disabled={modalSubmitting}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app"
              >
                {modalError}
              </div>
            )}

            <div>
              <label
                htmlFor="list-cancel-reason"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Cancellation Reason *
              </label>
              <textarea
                id="list-cancel-reason"
                required
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                disabled={modalSubmitting}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Keep Invoice
              </button>
              <button
                type="submit"
                disabled={modalSubmitting}
                className="px-4 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {modalSubmitting ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Share Invoice Modal */}
      {shareTarget && activeBusinessId && (
        <GstShareModal
          invoice={shareTarget}
          businessId={activeBusinessId}
          open={Boolean(shareTarget)}
          onClose={() => setShareTarget(null)}
          onShareUpdated={() => setReloadTick((t) => t + 1)}
        />
      )}
    </div>
  );
}
