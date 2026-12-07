'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, CreditCard, RefreshCw, X } from 'lucide-react';
import { apiClient, ApiError, createOperationIdempotencyKey } from '../../../../lib/api/client';
import type {
  PaymentAccount,
  PaymentMethod,
  PaymentProof,
} from '../../../../lib/api/types';
import type { RecordGstPaymentPayload } from '../../../../lib/api/gst-invoice.types';
import {
  formatInrFromMinor,
  getTodayIstDateString,
  isValidRupeeDraftInput,
  paiseToRupeeInput,
  parseRupeesToPaiseStrict,
} from '../../../../lib/utils/gstFormat';
import PaymentProofUploader from '../../invoices/components/PaymentProofUploader';

interface GstRecordPaymentModalProps {
  isOpen: boolean;
  invoiceId: string;
  invoiceNumber: string | null;
  dueAmountMinor: number;
  grandTotalMinor: number;
  businessId: string;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'QR_CODE', label: 'QR Code' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer (NEFT / IMPS / RTGS)' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CHEQUE', label: 'Cheque' },
];

function getCompatibleAccountTypes(method: PaymentMethod): Array<'BANK' | 'UPI' | 'CASH'> {
  if (method === 'UPI' || method === 'QR_CODE') return ['UPI'];
  if (method === 'BANK_TRANSFER' || method === 'CHEQUE') return ['BANK'];
  return ['CASH'];
}

function RecordPaymentModalBody({
  invoiceId,
  invoiceNumber,
  dueAmountMinor,
  grandTotalMinor,
  businessId,
  onClose,
  onSuccess,
}: Omit<GstRecordPaymentModalProps, 'isOpen'>) {
  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);

  const [amountInput, setAmountInput] = useState(() =>
    dueAmountMinor > 0 ? paiseToRupeeInput(dueAmountMinor) : ''
  );
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [paymentAccountId, setPaymentAccountId] = useState<string>('');
  const [paidAt, setPaidAt] = useState<string>(() => getTodayIstDateString());
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [chequeBankName, setChequeBankName] = useState('');
  const [proof, setProof] = useState<PaymentProof | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(
    createOperationIdempotencyKey('gst-payment', invoiceId)
  );

  const rotateIdempotencyKey = () => {
    idempotencyKeyRef.current = createOperationIdempotencyKey('gst-payment', invoiceId);
  };

  useEffect(() => {
    let active = true;
    apiClient
      .listPaymentAccounts({ active: true })
      .then((res) => {
        if (!active) return;
        const list: PaymentAccount[] = Array.isArray(res) ? res : [];
        setAccounts(list);
        const compatible = getCompatibleAccountTypes('UPI');
        const preferred =
          list.find((a) => compatible.includes(a.type) && a.isDefault) ||
          list.find((a) => compatible.includes(a.type));
        if (preferred) {
          setPaymentAccountId(preferred._id || preferred.id);
        }
      })
      .catch(() => {
        if (active) setAccounts([]);
      })
      .finally(() => {
        if (active) setLoadingAccounts(false);
      });

    return () => {
      active = false;
    };
  }, [businessId]);

  const compatibleAccounts = useMemo(() => {
    const types = getCompatibleAccountTypes(method);
    return accounts.filter((a) => types.includes(a.type));
  }, [accounts, method]);

  const parsedAmount = useMemo(() => parseRupeesToPaiseStrict(amountInput), [amountInput]);
  const exceedsDue =
    parsedAmount.paise !== null && dueAmountMinor >= 0 && parsedAmount.paise > dueAmountMinor;

  const handleMethodChange = (nextMethod: PaymentMethod) => {
    setMethod(nextMethod);
    rotateIdempotencyKey();
    const types = getCompatibleAccountTypes(nextMethod);
    const preferred =
      accounts.find((a) => types.includes(a.type) && a.isDefault) ||
      accounts.find((a) => types.includes(a.type));
    setPaymentAccountId(preferred ? preferred._id || preferred.id : '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const { paise: amountMinor, error: amountError } = parseRupeesToPaiseStrict(amountInput);
    if (amountError || amountMinor === null || amountMinor <= 0) {
      setError(
        amountError || 'Enter a valid payment amount greater than ₹0.00 (up to 2 decimal places).'
      );
      return;
    }

    if (method === 'CHEQUE' && !chequeNumber.trim()) {
      setError('Cheque number is required for cheque payments.');
      return;
    }

    const payload: RecordGstPaymentPayload = {
      amountMinor,
      method,
      paymentAccountId: paymentAccountId || null,
      referenceNumber: referenceNumber.trim() || null,
      paidAt: paidAt ? `${paidAt}T12:00:00.000+05:30` : null,
      notes: notes.trim() || null,
      proof: proof || undefined,
      chequeDetails:
        method === 'CHEQUE'
          ? {
              chequeNumber: chequeNumber.trim(),
              chequeDate: chequeDate || null,
              bankName: chequeBankName.trim() || null,
            }
          : undefined,
    };

    setSubmitting(true);
    try {
      await apiClient.recordGstPayment(invoiceId, payload, {
        businessId,
        idempotencyKey: idempotencyKeyRef.current,
      });
      rotateIdempotencyKey();
      await onSuccess();
      onClose();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 409 && err.status !== 429) {
        rotateIdempotencyKey();
      }
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to record GST payment.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gst-record-payment-title"
    >
      <div className="bg-surface-app border border-border-app rounded-2xl shadow-xl w-full max-w-lg my-8 overflow-hidden">
        <div className="px-5 py-4 border-b border-border-app bg-surface-2-app/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-primary-soft text-primary-600">
              <CreditCard className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="gst-record-payment-title"
                className="text-base font-bold text-text-primary truncate"
              >
                Record Payment
              </h2>
              <p className="text-xs text-text-secondary truncate">
                {invoiceNumber || 'GST Invoice'} · Outstanding: {formatInrFromMinor(dueAmountMinor)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close payment modal"
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-app transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="p-3 bg-danger-soft border border-danger-app/25 rounded-xl flex items-start gap-2 text-xs text-danger-app"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Summary Strip */}
          <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-surface-2-app border border-border-app text-xs">
            <div>
              <p className="text-text-muted">Invoice Total</p>
              <p className="font-bold text-text-primary tabular-nums mt-0.5">
                {formatInrFromMinor(grandTotalMinor)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-text-muted">Current Balance Due</p>
              <p className="font-bold text-primary-700 tabular-nums mt-0.5">
                {formatInrFromMinor(dueAmountMinor)}
              </p>
            </div>
          </div>

          {/* Amount + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="gst-payment-amount"
                  className="block text-xs font-semibold text-text-secondary"
                >
                  Amount Received (₹) *
                </label>
                {dueAmountMinor > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmountInput(paiseToRupeeInput(dueAmountMinor));
                      rotateIdempotencyKey();
                    }}
                    className="text-[11px] font-semibold text-primary-600 hover:underline cursor-pointer"
                  >
                    Fill Full Due
                  </button>
                )}
              </div>
              <input
                id="gst-payment-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '' || isValidRupeeDraftInput(v)) {
                    setAmountInput(v);
                    rotateIdempotencyKey();
                  }
                }}
                placeholder="e.g. 2000.00"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm font-semibold text-text-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
              {exceedsDue && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Exceeds current due ({formatInrFromMinor(dueAmountMinor)}). Server rejects excess payments.
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="gst-payment-date"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Payment Date *
              </label>
              <input
                id="gst-payment-date"
                type="date"
                required
                value={paidAt}
                onChange={(e) => {
                  setPaidAt(e.target.value);
                  rotateIdempotencyKey();
                }}
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
            </div>
          </div>

          {/* Method + Receiving Account */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="gst-payment-method"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Payment Method *
              </label>
              <select
                id="gst-payment-method"
                value={method}
                onChange={(e) => handleMethodChange(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500 cursor-pointer"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="gst-payment-account"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Receiving Account
              </label>
              <select
                id="gst-payment-account"
                value={paymentAccountId}
                disabled={loadingAccounts}
                onChange={(e) => {
                  setPaymentAccountId(e.target.value);
                  rotateIdempotencyKey();
                }}
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500 cursor-pointer"
              >
                <option value="">
                  {loadingAccounts ? 'Loading accounts...' : 'No specific account'}
                </option>
                {compatibleAccounts.map((acc) => {
                  const id = acc._id || acc.id;
                  return (
                    <option key={id} value={id}>
                      {acc.displayName || acc.name}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* Reference + Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="gst-payment-ref"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Reference / UTR / Transaction ID
              </label>
              <input
                id="gst-payment-ref"
                type="text"
                value={referenceNumber}
                onChange={(e) => {
                  setReferenceNumber(e.target.value);
                  rotateIdempotencyKey();
                }}
                placeholder="e.g. UTR123456789"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
            </div>
            <div>
              <label
                htmlFor="gst-payment-notes"
                className="block text-xs font-semibold text-text-secondary mb-1"
              >
                Notes
              </label>
              <input
                id="gst-payment-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional payment note"
                className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-xl text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
            </div>
          </div>

          {method === 'CHEQUE' && (
            <div className="p-3 rounded-xl bg-surface-2-app border border-border-app grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-text-secondary mb-1">
                  Cheque Number *
                </label>
                <input
                  type="text"
                  value={chequeNumber}
                  onChange={(e) => setChequeNumber(e.target.value)}
                  placeholder="6 digits"
                  className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-text-secondary mb-1">
                  Cheque Date
                </label>
                <input
                  type="date"
                  value={chequeDate}
                  onChange={(e) => setChequeDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-text-secondary mb-1">
                  Issuing Bank
                </label>
                <input
                  type="text"
                  value={chequeBankName}
                  onChange={(e) => setChequeBankName(e.target.value)}
                  placeholder="Bank name"
                  className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                />
              </div>
            </div>
          )}

          {/* Proof Uploader */}
          <div>
            <p className="text-xs font-semibold text-text-secondary mb-1.5">
              Payment Proof (Optional)
            </p>
            <PaymentProofUploader
              proof={proof}
              onProofChange={(next) => {
                setProof(next);
                rotateIdempotencyKey();
              }}
              invoiceId={invoiceId}
              onDirectUpload={(file) =>
                apiClient.uploadGstPaymentProof(invoiceId, file, { businessId })
              }
              metadata={{
                invoiceNumber: invoiceNumber || undefined,
                amountMinor: parsedAmount.paise ?? undefined,
                method,
              }}
            />
          </div>

          {/* Actions */}
          <div className="pt-2 border-t border-border-app flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-xl border border-border-app bg-surface-app hover:bg-surface-2-app text-xs font-semibold text-text-secondary cursor-pointer transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold shadow-sm disabled:opacity-50 cursor-pointer transition"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Recording...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Save Payment
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function GstRecordPaymentModal(props: GstRecordPaymentModalProps) {
  if (!props.isOpen) return null;
  return (
    <RecordPaymentModalBody
      key={`${props.invoiceId}-${props.dueAmountMinor}`}
      invoiceId={props.invoiceId}
      invoiceNumber={props.invoiceNumber}
      dueAmountMinor={props.dueAmountMinor}
      grandTotalMinor={props.grandTotalMinor}
      businessId={props.businessId}
      onClose={props.onClose}
      onSuccess={props.onSuccess}
    />
  );
}
