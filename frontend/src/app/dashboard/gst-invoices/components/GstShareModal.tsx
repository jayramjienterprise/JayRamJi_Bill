'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2Off,
  MessageCircle,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import { apiClient, ApiError } from '../../../../lib/api/client';
import type { GstInvoice } from '../../../../lib/api/gst-invoice.types';
import {
  buildWhatsappInvoiceShareUrl,
  downloadBlobAsFile,
} from '../../../../lib/utils/gstDocumentActions';
import { formatGstDate, formatInrFromMinor } from '../../../../lib/utils/gstFormat';

interface GstShareModalProps {
  invoice: GstInvoice;
  businessId: string;
  open: boolean;
  onClose: () => void;
  onShareUpdated?: () => void;
}

export default function GstShareModal({
  invoice,
  businessId,
  open,
  onClose,
  onShareUpdated,
}: GstShareModalProps) {
  const invoiceId = invoice._id || invoice.id || '';
  const isDraft = invoice.status === 'DRAFT';

  const [shareUrl, setShareUrl] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<string | null>(
    invoice.publicAccess?.expiresAt || null
  );
  const [expiryDays, setExpiryDays] = useState<'none' | '7' | '30' | '90'>('30');
  const [generating, setGenerating] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!open) return null;

  const isCurrentlyShared = Boolean(invoice.publicAccess?.enabled || shareUrl);
  const grandTotalText = formatInrFromMinor(invoice.totals?.grandTotalMinor || 0);
  const businessName = invoice.businessSnapshot?.name || 'Jay Ramji Enterprise';
  const invoiceNumber = invoice.invoiceNumber || 'GST Tax Invoice';

  function computeExpiryIso(daysOption: 'none' | '7' | '30' | '90'): string | null {
    if (daysOption === 'none') return null;
    const days = Number(daysOption);
    const dt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return dt.toISOString();
  }

  async function handleGenerateShareLink() {
    if (!invoiceId || isDraft) return;
    setGenerating(true);
    setError(null);
    setStatusMessage(null);
    setCopied(false);
    try {
      const targetExpiry = computeExpiryIso(expiryDays);
      const res = await apiClient.createGstShareLink(invoiceId, targetExpiry, {
        businessId,
      });
      setShareUrl(res.shareUrl);
      setExpiresAt(res.expiresAt);
      setStatusMessage('Public share link generated and active.');
      onShareUpdated?.();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to generate public share link.'
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleRevokeShareLink() {
    if (!invoiceId) return;
    setRevoking(true);
    setError(null);
    setStatusMessage(null);
    try {
      await apiClient.disableGstShareLink(invoiceId, { businessId });
      setShareUrl('');
      setExpiresAt(null);
      setStatusMessage('Public share link has been revoked.');
      onShareUpdated?.();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to revoke share link.'
      );
    } finally {
      setRevoking(false);
    }
  }

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Clipboard copy failed. Please copy the link manually.');
    }
  }

  async function handleDownloadPdf() {
    if (!invoiceId) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      const { blob, filename } = await apiClient.downloadGstPdfBlob(invoiceId, {
        businessId,
        disposition: 'attachment',
      });
      downloadBlobAsFile(blob, filename);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to download GST invoice PDF.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  }

  const whatsappHref = shareUrl
    ? buildWhatsappInvoiceShareUrl({
        businessName,
        invoiceNumber,
        grandTotalText,
        shareUrl,
        expiryText: expiresAt ? formatGstDate(expiresAt) : null,
      })
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gst-share-modal-title"
    >
      <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-lg p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="gst-share-modal-title"
              className="text-base font-bold text-text-primary flex items-center gap-2"
            >
              <Share2 className="w-4 h-4 text-primary-600" />
              Share GST Invoice {invoiceNumber}
            </h2>
            <p className="text-xs text-text-secondary mt-1">
              Generate a read-only customer link to view, print, or download the official A4 GST PDF.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app"
          >
            {error}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="p-3 rounded-xl bg-success-soft border border-success-app/25 text-xs text-success-app font-semibold"
          >
            {statusMessage}
          </div>
        )}

        {isDraft ? (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Draft GST invoices cannot be shared publicly. Finalize the invoice first to issue a GST
            number and customer share link.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-surface-2-app border border-border-app flex items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-semibold text-text-primary">
                  Public Access:{' '}
                  <span className={isCurrentlyShared ? 'text-success-app' : 'text-text-muted'}>
                    {isCurrentlyShared ? 'Enabled' : 'Disabled'}
                  </span>
                </p>
                {expiresAt && (
                  <p className="text-text-secondary mt-0.5">
                    Expires: {formatGstDate(expiresAt)}
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="font-bold text-text-primary tabular-nums">{grandTotalText}</p>
                <p className="text-[11px] text-text-secondary">{invoice.customerSnapshot?.name}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label
                  htmlFor="gst-share-expiry"
                  className="block text-xs font-semibold text-text-secondary mb-1"
                >
                  Link Validity
                </label>
                <select
                  id="gst-share-expiry"
                  value={expiryDays}
                  onChange={(e) =>
                    setExpiryDays(e.target.value as 'none' | '7' | '30' | '90')
                  }
                  className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-xs font-medium text-text-primary"
                >
                  <option value="7">Expires in 7 days</option>
                  <option value="30">Expires in 30 days</option>
                  <option value="90">Expires in 90 days</option>
                  <option value="none">No expiration</option>
                </select>
              </div>

              <button
                type="button"
                onClick={handleGenerateShareLink}
                disabled={generating || revoking}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {generating ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Generating...
                  </>
                ) : isCurrentlyShared ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Generate New Link
                  </>
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5" />
                    Generate Share Link
                  </>
                )}
              </button>
            </div>

            {shareUrl && (
              <div className="space-y-2.5 p-3.5 rounded-xl bg-surface-2-app border border-border-app">
                <label
                  htmlFor="gst-share-url-input"
                  className="block text-[11px] font-bold uppercase tracking-wider text-text-muted"
                >
                  Customer Share Link
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="gst-share-url-input"
                    type="text"
                    readOnly
                    value={shareUrl}
                    className="flex-1 px-3 py-2 bg-surface-app border border-border-app rounded-lg text-xs font-mono text-text-primary select-all"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-success-app" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Public Page
                  </a>
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Share via WhatsApp
                  </a>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-app">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-primary disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingPdf ? 'Downloading...' : 'Download PDF Copy'}
              </button>

              {isCurrentlyShared && (
                <button
                  type="button"
                  onClick={handleRevokeShareLink}
                  disabled={revoking || generating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-danger-app/30 bg-danger-soft/70 hover:bg-danger-soft text-danger-app text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Link2Off className="w-3.5 h-3.5" />
                  {revoking ? 'Revoking...' : 'Revoke Link'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
