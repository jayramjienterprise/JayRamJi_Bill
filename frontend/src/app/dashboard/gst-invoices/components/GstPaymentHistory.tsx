'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Eye,
  FileImage,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { apiClient, createOperationIdempotencyKey } from '../../../../lib/api/client';
import type { PaymentProof } from '../../../../lib/api/types';
import type {
  GstInvoiceStatus,
  GstPaymentRecord,
} from '../../../../lib/api/gst-invoice.types';
import { formatGstDate, formatInrFromMinor } from '../../../../lib/utils/gstFormat';
import PaymentProofUploader from '../../invoices/components/PaymentProofUploader';

interface GstPaymentHistoryProps {
  invoiceId: string;
  invoiceNumber?: string | null;
  invoiceStatus: GstInvoiceStatus;
  payments: GstPaymentRecord[];
  businessId: string;
  loading?: boolean;
  onRecordPayment?: () => void;
  onPaymentReversed: () => Promise<void> | void;
  onProofAttached?: () => Promise<void> | void;
}

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  QR_CODE: 'QR Code',
  BANK_TRANSFER: 'Bank Transfer',
  CHEQUE: 'Cheque',
};

export default function GstPaymentHistory({
  invoiceId,
  invoiceNumber,
  invoiceStatus,
  payments,
  businessId,
  loading = false,
  onRecordPayment,
  onPaymentReversed,
  onProofAttached,
}: GstPaymentHistoryProps) {
  const [reverseTarget, setReverseTarget] = useState<GstPaymentRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [proofPreview, setProofPreview] = useState<(PaymentProof & { paymentId?: string }) | null>(null);

  const [attachTarget, setAttachTarget] = useState<GstPaymentRecord | null>(null);
  const [pendingProof, setPendingProof] = useState<PaymentProof | null>(null);
  const [attachingProof, setAttachingProof] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);

  const handleConfirmAttachProof = async () => {
    if (!attachTarget || !pendingProof?.secureUrl) return;
    const paymentId = attachTarget._id || attachTarget.id;
    setAttachingProof(true);
    setAttachError(null);
    try {
      await apiClient.attachGstPaymentProof(invoiceId, paymentId, pendingProof, {
        businessId,
        idempotencyKey: createOperationIdempotencyKey('gst-attach-proof', `${invoiceId}-${paymentId}`),
      });
      setAttachTarget(null);
      setPendingProof(null);
      if (onProofAttached) {
        await onProofAttached();
      } else {
        await onPaymentReversed();
      }
    } catch (err: unknown) {
      setAttachError(
        err instanceof Error && err.message ? err.message : 'Failed to attach payment proof.'
      );
    } finally {
      setAttachingProof(false);
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseTarget) return;
    const paymentId = reverseTarget._id || reverseTarget.id;
    setReversing(true);
    setReverseError(null);
    try {
      await apiClient.reverseGstPayment(
        invoiceId,
        paymentId,
        reverseReason.trim() || undefined,
        { businessId }
      );
      setReverseTarget(null);
      setReverseReason('');
      await onPaymentReversed();
    } catch (err: unknown) {
      setReverseError(
        err instanceof Error && err.message ? err.message : 'Failed to reverse payment.'
      );
    } finally {
      setReversing(false);
    }
  };

  return (
    <section
      id="payments"
      className="bg-surface-app border border-border-app rounded-2xl shadow-sm overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-border-app bg-surface-2-app/50 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary">Payment History</h2>
          <p className="text-xs text-text-secondary">
            Confirmed and reversed payment transactions recorded against this GST invoice.
          </p>
        </div>
        {invoiceStatus === 'FINALIZED' && onRecordPayment && (
          <button
            type="button"
            onClick={onRecordPayment}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Record Payment
          </button>
        )}
      </div>

      {reverseError && (
        <div
          role="alert"
          className="m-4 p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{reverseError}</span>
        </div>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-text-muted">Loading payment records...</div>
      ) : payments.length === 0 ? (
        <div className="p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-text-primary">No payments recorded yet</p>
          <p className="text-xs text-text-secondary">
            {invoiceStatus === 'FINALIZED'
              ? 'Use Record Payment to log cash, UPI, bank transfer, or cheque payments.'
              : 'Payments can be recorded once this invoice is finalized.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border-app">
          {payments.map((p) => {
            const pid = p._id || p.id;
            const isReversed = p.status === 'REVERSED';
            const proofUrl = p.proof?.secureUrl || null;
            return (
              <div
                key={pid}
                className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isReversed ? 'opacity-65 bg-surface-2-app/30' : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-text-primary tabular-nums">
                      {formatInrFromMinor(p.amountMinor)}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-2-app border border-border-app text-text-secondary">
                      {METHOD_LABELS[p.method] || p.method}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                        isReversed
                          ? 'bg-danger-soft text-danger-app border border-danger-app/20'
                          : 'bg-success-soft text-success-app border border-success-app/20'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>

                  <p className="text-xs text-text-secondary">
                    Date: <span className="font-medium text-text-primary">{formatGstDate(p.paidAt)}</span>
                    {p.paymentAccountSnapshot?.displayName && (
                      <> · Account: <span className="font-medium text-text-primary">{p.paymentAccountSnapshot.displayName}</span></>
                    )}
                    {p.referenceNumber && <> · Ref: <span className="font-mono">{p.referenceNumber}</span></>}
                    {p.chequeDetails?.chequeNumber && (
                      <> · Cheque #{p.chequeDetails.chequeNumber}</>
                    )}
                  </p>
                  {p.notes && <p className="text-[11px] text-text-muted italic">{p.notes}</p>}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {proofUrl ? (
                    <button
                      type="button"
                      onClick={() => setProofPreview(p.proof ? { ...p.proof, paymentId: p._id || p.id } : null)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-secondary cursor-pointer transition"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      View Proof
                    </button>
                  ) : (
                    !isReversed &&
                    invoiceStatus === 'FINALIZED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAttachTarget(p);
                          setPendingProof(null);
                          setAttachError(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-primary-500/30 bg-primary-soft/60 hover:bg-primary-soft text-xs font-semibold text-primary-800 cursor-pointer transition"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        Add Proof
                      </button>
                    )
                  )}

                  {!isReversed && invoiceStatus !== 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => {
                        setReverseTarget(p);
                        setReverseReason('');
                        setReverseError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-danger-app/30 bg-danger-soft/50 hover:bg-danger-soft text-xs font-semibold text-danger-app cursor-pointer transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Reverse
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reverse Payment Confirmation Modal */}
      {reverseTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gst-reverse-payment-title"
        >
          <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="gst-reverse-payment-title" className="text-base font-bold text-text-primary">
                  Reverse Payment ({formatInrFromMinor(reverseTarget.amountMinor)})?
                </h3>
                <p className="text-xs text-text-secondary mt-1">
                  This marks the payment record as REVERSED and increases the invoice balance due accordingly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                disabled={reversing}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label
                htmlFor="gst-reverse-reason"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Reason for Reversal (Optional)
              </label>
              <input
                id="gst-reverse-reason"
                type="text"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. Duplicate entry or bounced cheque"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                disabled={reversing}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Keep Payment
              </button>
              <button
                type="button"
                onClick={handleConfirmReverse}
                disabled={reversing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-danger-app text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {reversing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Reversing...
                  </>
                ) : (
                  'Confirm Reversal'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attach Proof Later Modal */}
      {attachTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gst-attach-proof-title"
        >
          <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="gst-attach-proof-title" className="text-base font-bold text-text-primary">
                  Add Payment Proof ({formatInrFromMinor(attachTarget.amountMinor)})
                </h3>
                <p className="text-xs text-text-secondary mt-1">
                  Upload from this device or scan QR from your phone. Payment amount and totals remain unchanged.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAttachTarget(null);
                  setPendingProof(null);
                }}
                disabled={attachingProof}
                className="p-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {attachError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-danger-soft border border-danger-app/25 text-xs text-danger-app flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{attachError}</span>
              </div>
            )}

            <PaymentProofUploader
              proof={pendingProof}
              onProofChange={setPendingProof}
              invoiceId={invoiceId}
              onDirectUpload={(file) =>
                apiClient.uploadGstPaymentProof(invoiceId, file, { businessId })
              }
              metadata={{
                invoiceNumber: invoiceNumber || undefined,
                amountMinor: attachTarget.amountMinor,
                method: attachTarget.method,
              }}
            />

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-app">
              <button
                type="button"
                onClick={() => {
                  setAttachTarget(null);
                  setPendingProof(null);
                }}
                disabled={attachingProof}
                className="px-3.5 py-2 rounded-xl border border-border-app bg-surface-app text-xs font-semibold text-text-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAttachProof}
                disabled={attachingProof || !pendingProof?.secureUrl}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 disabled:opacity-50 cursor-pointer"
              >
                {attachingProof ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Saving Proof...
                  </>
                ) : (
                  'Save Payment Proof'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Proof Lightbox Modal */}
      {proofPreview?.secureUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Payment proof preview"
          onClick={() => setProofPreview(null)}
        >
          <div
            className="bg-surface-app border border-border-app rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border-app flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-text-primary">
                <FileImage className="w-4 h-4 text-primary-600" />
                <span>Payment Proof</span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={
                    apiClient.resolveProtectedFileUrl(
                      proofPreview.secureUrl,
                      proofPreview.paymentId ? `/files/proofs/${proofPreview.paymentId}` : undefined
                    ) || proofPreview.secureUrl
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border-app text-xs font-semibold text-primary-700 hover:bg-surface-2-app"
                >
                  Open Original <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setProofPreview(null)}
                  className="p-1 rounded-lg text-text-muted hover:text-text-primary cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 flex items-center justify-center max-h-[75vh] overflow-auto">
              {proofPreview.format?.toLowerCase() === 'pdf' ||
              proofPreview.fileType?.includes('pdf') ? (
                <iframe
                  src={
                    apiClient.resolveProtectedFileUrl(
                      proofPreview.secureUrl,
                      proofPreview.paymentId ? `/files/proofs/${proofPreview.paymentId}` : undefined
                    ) || proofPreview.secureUrl
                  }
                  title="Payment Proof PDF"
                  className="w-full h-[65vh] rounded border border-border-app bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    apiClient.resolveProtectedFileUrl(
                      proofPreview.secureUrl,
                      proofPreview.paymentId ? `/files/proofs/${proofPreview.paymentId}` : undefined
                    ) || proofPreview.secureUrl
                  }
                  alt="Payment proof receipt"
                  className="max-w-full max-h-[65vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
