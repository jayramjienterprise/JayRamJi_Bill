'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Landmark, PenTool } from 'lucide-react';
import type { GstBankAccountSnapshot } from '../../../../lib/api/gst-invoice.types';

interface GstBankAccountSectionProps {
  businessBankDetails: GstBankAccountSnapshot | null;
  bankDetailsComplete: boolean;
  missingBankFields: string[];
  frozenBankSnapshot?: GstBankAccountSnapshot | null;
  isFinalized: boolean;
  hasSignatoryAsset: boolean;
  frozenSignatureUrl?: string | null;
  frozenStampUrl?: string | null;
}

export default function GstBankAccountSection({
  businessBankDetails,
  bankDetailsComplete,
  missingBankFields,
  frozenBankSnapshot,
  isFinalized,
  hasSignatoryAsset,
  frozenSignatureUrl,
  frozenStampUrl,
}: GstBankAccountSectionProps) {
  const displayBank = isFinalized ? frozenBankSnapshot || businessBankDetails : businessBankDetails;
  const hasBankReady = isFinalized ? Boolean(displayBank?.bankName) : bankDetailsComplete;
  const hasSignatory = isFinalized
    ? Boolean(frozenSignatureUrl || frozenStampUrl || hasSignatoryAsset)
    : hasSignatoryAsset;

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            4. Business Bank Details &amp; Signatory Status
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Automatically populated from Settings → Business Profile and Branding.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-semibold">
          <Link href="/dashboard/settings" className="text-primary-700 hover:underline">
            Business Settings →
          </Link>
          <Link href="/dashboard/branding" className="text-primary-700 hover:underline">
            Branding →
          </Link>
        </div>
      </div>

      {/* Read-Only Business Bank Summary OR Missing Settings Warning */}
      {!hasBankReady ? (
        <div
          role="alert"
          data-testid="gst-missing-bank-warning"
          className="p-3.5 bg-warning-soft border border-warning-app/30 text-warning-app text-xs rounded-xl font-medium flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Business bank details are incomplete ({missingBankFields.join(', ') || 'Bank Name, Account No., IFSC'}).
              Configure them in Business Profile before finalizing.
            </span>
          </div>
          <Link href="/dashboard/settings" className="underline font-bold shrink-0">
            Configure Bank Details →
          </Link>
        </div>
      ) : displayBank ? (
        <div
          data-testid="gst-auto-bank-summary"
          className="p-3.5 bg-surface-2-app/60 border border-border-app rounded-xl text-xs grid grid-cols-1 sm:grid-cols-2 gap-2"
        >
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <div className="flex items-center gap-2 font-bold text-text-primary">
              <Landmark className="w-4 h-4 text-primary-700 shrink-0" aria-hidden="true" />
              <span>{displayBank.bankName || '—'}</span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success-app">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {isFinalized ? 'Frozen Snapshot' : 'Auto-linked from Settings'}
            </span>
          </div>
          <div>
            <span className="text-text-muted">A/c Name: </span>
            <span className="font-semibold text-text-primary">
              {displayBank.accountHolderName || '—'}
            </span>
          </div>
          <div>
            <span className="text-text-muted">A/c No.: </span>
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
          {displayBank.branch ? (
            <div>
              <span className="text-text-muted">Branch: </span>
              <span className="font-semibold text-text-primary">{displayBank.branch}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Signatory Readiness — Only show warning when neither signature nor stamp is active */}
      {!hasSignatory && (
        <div
          role="alert"
          data-testid="gst-missing-signature-warning"
          className="p-3.5 rounded-xl border text-xs bg-warning-soft border-warning-app/30 text-warning-app flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2 font-semibold">
            <PenTool className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              No active signature or stamp asset found. Upload an authorized Signature or Official Stamp in Branding settings before finalizing.
            </span>
          </div>

          <Link href="/dashboard/branding" className="underline font-bold shrink-0">
            Branding Settings →
          </Link>
        </div>
      )}
    </div>
  );
}
