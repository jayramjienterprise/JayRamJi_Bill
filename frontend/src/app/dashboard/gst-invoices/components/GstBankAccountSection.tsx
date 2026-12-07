'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Landmark, PenTool } from 'lucide-react';
import type { Asset, PaymentAccount } from '../../../../lib/api/types';
import type { GstBankAccountSnapshot } from '../../../../lib/api/gst-invoice.types';

interface GstBankAccountSectionProps {
  bankAccounts: PaymentAccount[];
  selectedBankAccountId: string;
  onSelectBankAccount: (accountId: string) => void;
  frozenBankSnapshot?: GstBankAccountSnapshot | null;
  isFinalized: boolean;
  isIssuedOrReported: boolean;
  activeSignatureAsset: Asset | null;
  frozenSignatureUrl?: string | null;
}

export default function GstBankAccountSection({
  bankAccounts,
  selectedBankAccountId,
  onSelectBankAccount,
  frozenBankSnapshot,
  isFinalized,
  isIssuedOrReported,
  activeSignatureAsset,
  frozenSignatureUrl,
}: GstBankAccountSectionProps) {
  const selectedAccount = bankAccounts.find(
    (a) => (a.id || (a as { _id?: string })._id) === selectedBankAccountId
  );

  const displayBank = selectedAccount
    ? {
        bankName: selectedAccount.bankName || selectedAccount.name,
        accountHolderName: selectedAccount.accountHolderName,
        accountNumber: selectedAccount.accountNumber || selectedAccount.maskedAccountNumber,
        ifsc: selectedAccount.ifsc,
        branch: selectedAccount.branch,
      }
    : frozenBankSnapshot || null;

  const hasSignature = Boolean(
    isFinalized ? frozenSignatureUrl || activeSignatureAsset?.secureUrl : activeSignatureAsset?.secureUrl
  );

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            4. Printed Bank Details &amp; Signatory Readiness
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Select the bank account displayed on the GST tax invoice. Required for finalization.
          </p>
        </div>

        <Link
          href="/dashboard/settings/payment-accounts"
          className="text-xs font-semibold text-primary-700 hover:underline"
        >
          Manage Bank Accounts →
        </Link>
      </div>

      {/* Bank Account Picker */}
      <div className="space-y-3">
        <label
          htmlFor="gst-bank-account-select"
          className="block text-xs font-semibold text-text-secondary uppercase"
        >
          Bank Account for Invoice <span className="text-danger-app">*</span>
        </label>

        {bankAccounts.length === 0 && !frozenBankSnapshot ? (
          <div className="p-3 bg-warning-soft border border-warning-app/20 text-warning-app text-xs rounded-lg font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              No active BANK payment accounts configured. Add a bank account in{' '}
              <Link href="/dashboard/settings/payment-accounts" className="underline font-bold">
                Settings → Payment Accounts
              </Link>
              .
            </span>
          </div>
        ) : (
          <select
            id="gst-bank-account-select"
            disabled={isIssuedOrReported}
            value={selectedBankAccountId}
            onChange={(e) => onSelectBankAccount(e.target.value)}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <option value="">-- Select Printed Bank Account --</option>
            {bankAccounts.map((acc) => {
              const aid = acc.id || (acc as { _id?: string })._id || '';
              return (
                <option key={aid} value={aid}>
                  {acc.displayName || acc.bankName || acc.name}{' '}
                  {acc.ifsc ? `(${acc.ifsc})` : ''} {acc.isDefault ? '[Default]' : ''}
                </option>
              );
            })}
          </select>
        )}

        {displayBank && (
          <div className="p-3.5 bg-surface-2-app/60 border border-border-app rounded-xl text-xs grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex items-center gap-2 sm:col-span-2 font-bold text-text-primary">
              <Landmark className="w-4 h-4 text-primary-700 shrink-0" aria-hidden="true" />
              <span>{displayBank.bankName || 'Bank Account'}</span>
            </div>
            <div>
              <span className="text-text-muted">Account Holder: </span>
              <span className="font-semibold text-text-primary">
                {displayBank.accountHolderName || '—'}
              </span>
            </div>
            <div>
              <span className="text-text-muted">Account No.: </span>
              <span className="font-mono font-semibold text-text-primary">
                {displayBank.accountNumber || '—'}
              </span>
            </div>
            <div>
              <span className="text-text-muted">IFSC Code: </span>
              <span className="font-mono font-semibold text-text-primary">
                {displayBank.ifsc || '—'}
              </span>
            </div>
            <div>
              <span className="text-text-muted">Branch: </span>
              <span className="font-semibold text-text-primary">{displayBank.branch || '—'}</span>
            </div>
          </div>
        )}
      </div>

      {/* Signature Readiness Banner */}
      <div
        className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
          hasSignature
            ? 'bg-success-soft/70 border-success-app/20 text-success-app'
            : 'bg-warning-soft border-warning-app/30 text-warning-app'
        }`}
      >
        <div className="flex items-center gap-2 font-semibold">
          {hasSignature ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <PenTool className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {hasSignature
              ? 'Authorized signature asset is active and ready for finalization.'
              : 'No active signature asset found. Finalizing a GST invoice requires an uploaded signature.'}
          </span>
        </div>

        <Link href="/dashboard/branding" className="underline font-bold shrink-0">
          {hasSignature ? 'Branding Assets' : 'Upload Signature →'}
        </Link>
      </div>
    </div>
  );
}
