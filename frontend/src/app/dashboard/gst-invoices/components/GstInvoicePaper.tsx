'use client';

import React, { useMemo } from 'react';
import { apiClient } from '../../../../lib/api/client';
import type {
  GstAssetSnapshot,
  GstBankAccountSnapshot,
  GstBusinessSnapshot,
  GstCustomerSnapshot,
  GstInvoiceItem,
  GstInvoiceStatus,
  GstInvoiceTotals,
  GstPlaceOfSupply,
  GstSupplyType,
} from '../../../../lib/api/gst-invoice.types';
function formatIstDdMmYyyy(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  return `${d}/${m}/${y}`;
}

export interface GstStructuredPreviewData {
  status: GstInvoiceStatus;
  invoiceNumber: string | null;
  invoiceDate: string;
  dueDate?: string | null;
  paymentTerms?: string | null;
  placeOfSupply?: GstPlaceOfSupply | null;
  supplyType?: GstSupplyType | null;
  business: GstBusinessSnapshot;
  customer: GstCustomerSnapshot;
  bankDetails: GstBankAccountSnapshot | null;
  assets: GstAssetSnapshot;
  items: GstInvoiceItem[];
  totals: GstInvoiceTotals | null;
  amountInWords: string;
  totalTaxInWords?: string | null;
  termsAndConditions: string[];
  notes?: string | null;
  cancellationReason?: string | null;
}

export interface GstInvoicePaperProps {
  data: GstStructuredPreviewData;
  isCalculating?: boolean;
  isTotalsPending?: boolean;
}

function fmtAmountNoSymbol(minor: number | undefined | null): string {
  const num = Number(minor || 0) / 100;
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtSignedRoundOff(minor: number | undefined | null): string {
  const num = Number(minor || 0);
  if (num === 0) return '0.00';
  const sign = num < 0 ? '-' : '';
  return `${sign}${(Math.abs(num) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtQty(qty: number): string {
  if (!Number.isFinite(qty)) return '0';
  if (Number.isInteger(qty)) return String(qty);
  return Number(qty.toFixed(3)).toString();
}

function fmtRatePct(bps: number | null | undefined): string {
  const n = Number(bps ?? 0);
  return `${(n / 100).toFixed(n % 100 === 0 ? 0 : 2)}%`;
}

function estimateVisualLines(description: string): number {
  const rawLines = String(description || '').split(/\r?\n/);
  let count = 0;
  for (const line of rawLines) {
    count += Math.max(1, Math.ceil(line.length / 36));
  }
  return Math.max(1, count);
}

interface PageSlice {
  items: Array<GstInvoiceItem & { serialNumber: number }>;
  fillerCount: number;
  showHeaderAndParty: boolean;
  showFooter: boolean;
  pageNumber: number;
  totalPages: number;
}

const GST_PREVIEW_PAGE_MARGINS = {
  topMm: 10,
  rightMm: 19,
  bottomMm: 5,
  leftMm: 21,
} as const;

const SCOPED_A4_CSS = `
.gst-a4-sheet {
  width: 210mm;
  min-height: 297mm;
  padding: ${GST_PREVIEW_PAGE_MARGINS.topMm}mm ${GST_PREVIEW_PAGE_MARGINS.rightMm}mm ${GST_PREVIEW_PAGE_MARGINS.bottomMm}mm ${GST_PREVIEW_PAGE_MARGINS.leftMm}mm;
  background: #ffffff;
  color: #000000;
  font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif;
  font-size: 9pt;
  line-height: 1.22;
  box-sizing: border-box;
  position: relative;
  overflow: hidden;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.gst-a4-sheet * {
  box-sizing: border-box;
  font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif;
}

.gst-a4-doc {
  width: 170mm;
  margin: 0;
  position: relative;
  color: #000000;
  background: #ffffff;
}

.gst-a4-draft-watermark {
  position: absolute;
  top: 42%;
  left: 50%;
  transform: translate(-50%, -50%) rotate(-30deg);
  font-size: 40pt;
  font-weight: 700;
  color: rgba(180, 30, 30, 0.11);
  border: 3px solid rgba(180, 30, 30, 0.18);
  padding: 4mm 10mm;
  letter-spacing: 3px;
  pointer-events: none;
  z-index: 20;
  text-transform: uppercase;
  white-space: nowrap;
}

.gst-a4-cancelled-banner {
  border: 1px solid #991b1b;
  background: #fef2f2;
  color: #991b1b;
  font-size: 7.5pt;
  font-weight: 700;
  text-align: center;
  padding: 1mm 2mm;
  margin-bottom: 1.2mm;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}

.gst-a4-sheet table {
  border-collapse: collapse;
  width: 170mm;
  table-layout: fixed;
  margin: 0;
}

.gst-a4-sheet td,
.gst-a4-sheet th {
  border: 1px solid #000000;
  vertical-align: middle;
  color: #000000;
  font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif;
  overflow-wrap: break-word;
  word-wrap: break-word;
}

.gst-a4-header-table td {
  padding: 0.7mm 1.4mm;
  vertical-align: middle;
}

.gst-a4-header-main-cell {
  min-height: 28.5mm;
}

.gst-a4-header-inner {
  width: 100% !important;
  border-collapse: collapse;
}

.gst-a4-header-inner td {
  border: none !important;
  padding: 0 !important;
}

.gst-a4-logo-col {
  width: 41mm;
  vertical-align: middle !important;
  text-align: center;
  padding-right: 1.5mm !important;
}

.gst-a4-logo-img {
  max-width: 36.1mm;
  max-height: 23.65mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: inline-block;
  vertical-align: middle;
}

.gst-a4-company-col {
  vertical-align: middle !important;
  text-align: center;
}

.gst-a4-company-name {
  margin: 0;
  font-size: 22pt;
  font-weight: 700;
  line-height: 1.08;
  text-transform: uppercase;
  letter-spacing: 0.2px;
  color: #000000;
}

.gst-a4-company-name.long-name {
  font-size: 16.5pt;
}

.gst-a4-company-tagline {
  margin: 0.4mm 0 0 0;
  font-size: 10pt;
  font-weight: 700;
  line-height: 1.15;
  text-transform: uppercase;
  color: #000000;
}

.gst-a4-company-address {
  margin: 0.45mm 0 0 0;
  font-size: 8pt;
  font-weight: 700;
  line-height: 1.18;
  color: #000000;
}

.gst-a4-company-contact {
  margin: 0.25mm 0 0 0;
  font-size: 8pt;
  font-weight: 700;
  line-height: 1.18;
  color: #000000;
}

.gst-a4-tax-title-row td {
  border-top: none;
  text-align: center;
  font-size: 10pt;
  font-weight: 700;
  height: 5mm;
  padding: 0.55mm 2mm;
  letter-spacing: 0.3px;
}

.gst-a4-party-table td {
  border-top: none;
  padding: 1.1mm 1.5mm;
  font-size: 9pt;
  line-height: 1.22;
  vertical-align: top;
}

.gst-a4-party-left {
  width: 102mm;
  vertical-align: middle !important;
}

.gst-a4-party-right {
  width: 68mm;
}

.gst-a4-bill-to-label {
  font-weight: 400;
  margin-bottom: 0;
}

.gst-a4-bill-to-indent {
  padding-left: 8mm;
}

.gst-a4-meta-line {
  margin: 0;
  font-weight: 700;
}

.gst-a4-meta-regular {
  margin: 0;
  font-weight: 400;
}

.gst-a4-payment-terms-heading {
  margin: 0;
  font-weight: 700;
}

.gst-a4-payment-terms-value {
  margin: 0;
  font-weight: 400;
}

.gst-a4-items-table.has-top-section {
  border-top: none;
}

.gst-a4-items-table.has-top-section th {
  border-top: none;
}

.gst-a4-items-table th {
  background-color: #E7E7E7;
  font-size: 9pt;
  font-weight: 700;
  padding: 0.9mm 1.1mm;
}

.gst-a4-items-table td {
  font-size: 9pt;
  line-height: 1.18;
  padding: 0.55mm 1.1mm;
  min-height: 5.5mm;
}

.gst-a4-items-table tr.item-data-row {
  height: 5.6mm;
}

.gst-a4-items-table tr.item-filler-row td {
  height: 5.6mm;
  padding: 0 1.1mm;
}

.gst-a4-col-no {
  width: 9mm;
  text-align: center;
}

.gst-a4-col-desc {
  width: 71mm;
  text-align: left;
  white-space: pre-wrap;
}

.gst-a4-col-hsn {
  width: 18mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gst-a4-col-hsn-head {
  white-space: nowrap;
}

.gst-a4-col-qty {
  width: 10mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gst-a4-col-rate {
  width: 20mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gst-a4-col-gst {
  width: 15mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gst-a4-col-amt {
  width: 27mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gst-a4-totals-table td {
  border-top: none;
  padding: 0.9mm 1.8mm;
  font-size: 9pt;
  line-height: 1.22;
}

.gst-a4-words-col {
  width: 102mm;
  vertical-align: middle;
}

.gst-a4-totals-label-col {
  width: 41.45mm;
  vertical-align: middle;
}

.gst-a4-totals-val-col {
  width: 26.55mm;
  text-align: right;
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
}

.gst-a4-words-bold {
  font-weight: 700;
}

.gst-a4-grand-total-row td {
  background-color: #D9D9D9;
  font-weight: 700;
  padding: 0.95mm 1.8mm;
}

.gst-a4-summary-table th {
  background-color: #E7E7E7;
  font-size: 9pt;
  font-weight: 700;
  padding: 0.85mm 1.4mm;
  border-top: none;
}

.gst-a4-summary-table td {
  font-size: 9pt;
  padding: 0.85mm 1.4mm;
  font-variant-numeric: tabular-nums;
}

.gst-a4-bank-terms-table td {
  border-top: none;
  padding: 1.1mm 2mm;
  font-size: 9pt;
  line-height: 1.22;
}

.gst-a4-bank-row td {
  vertical-align: middle;
}

.gst-a4-terms-col {
  width: 102mm;
  vertical-align: top !important;
}

.gst-a4-terms-title {
  margin: 0 0 0.4mm 0;
  font-weight: 400;
}

.gst-a4-terms-list {
  margin: 0;
  padding-left: 4.5mm;
  list-style-type: decimal;
}

.gst-a4-terms-list li {
  margin-bottom: 0.25mm;
}

.gst-a4-notes-compact {
  margin-top: 1.1mm;
  font-size: 8.5pt;
}

.gst-a4-sign-col {
  width: 68mm;
  vertical-align: top !important;
}

.gst-a4-sign-inner {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 31mm;
}

.gst-a4-sign-for {
  text-align: left;
  font-weight: 400;
  margin: 0;
}

.gst-a4-sign-assets {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3mm;
  min-height: 22mm;
  margin: 1mm 0;
}

.gst-a4-sign-img {
  max-width: 34mm;
  max-height: 21mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.gst-a4-stamp-img {
  max-width: 26mm;
  max-height: 21mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.gst-a4-sign-img.solo-asset,
.gst-a4-stamp-img.solo-asset {
  max-width: 58mm;
  max-height: 22mm;
}

.gst-a4-sign-footer {
  text-align: left;
  font-weight: 400;
  margin: 0;
}

.gst-a4-continuation-tag {
  font-size: 7.5pt;
  font-weight: 700;
  text-align: right;
  margin-bottom: 1mm;
  color: #333333;
}

.gst-a4-pending-val {
  color: #6b7280;
  font-style: italic;
}
`;

export function computeGstPreviewPageCount(data: GstStructuredPreviewData): number {
  const summaryRowsCount = Math.max(1, data.totals?.gstSummary?.length || 0);
  const extraFooterLines =
    Math.max(0, summaryRowsCount - 1) +
    Math.max(0, (data.termsAndConditions?.length || 0) - 3) +
    (data.notes ? 1 : 0) +
    (data.status === 'CANCELLED' ? 1 : 0);

  const singlePageCapacity = Math.max(5, 19 - extraFooterLines);
  const totalLines = data.items.reduce(
    (sum, item) => sum + estimateVisualLines(item.description),
    0
  );
  if (totalLines <= singlePageCapacity && data.items.length <= 19) {
    return 1;
  }

  let pages = 1;
  let currentLines = 0;
  const page1Max = 29;
  const nextPageMax = 38;
  for (let i = 0; i < data.items.length; i++) {
    const lines = estimateVisualLines(data.items[i].description);
    const limit = pages === 1 ? page1Max : nextPageMax;
    if (currentLines > 0 && currentLines + lines > limit) {
      pages += 1;
      currentLines = lines;
    } else {
      currentLines += lines;
    }
  }
  const finalPageFooterThreshold = singlePageCapacity;
  if (currentLines > finalPageFooterThreshold) {
    pages += 1;
  }
  return pages;
}

export default function GstInvoicePaper({
  data,
  isCalculating = false,
  isTotalsPending = false,
}: GstInvoicePaperProps) {
  const isCancelled = data.status === 'CANCELLED';
  const isInterState = data.supplyType === 'INTER_STATE';
  const pendingNums = Boolean(isCalculating || isTotalsPending);

  const totals = data.totals;
  const taxes = totals?.taxes || [];
  const cgstTotal = taxes.filter((t) => t.type === 'CGST').reduce((s, t) => s + t.amountMinor, 0);
  const sgstTotal = taxes.filter((t) => t.type === 'SGST').reduce((s, t) => s + t.amountMinor, 0);
  const igstTotal = taxes.filter((t) => t.type === 'IGST').reduce((s, t) => s + t.amountMinor, 0);
  const summaryRows = totals?.gstSummary || [];

  const distinctRates = Array.from(
    new Set(data.items.map((it) => Number(it.gstRateBps ?? 1800)))
  );
  const singleRateBps = distinctRates.length === 1 && distinctRates[0] > 0 ? distinctRates[0] : null;
  const cgstLabel = singleRateBps ? `CGST @ ${fmtRatePct(singleRateBps / 2)}` : 'CGST';
  const sgstLabel = singleRateBps ? `SGST @ ${fmtRatePct(singleRateBps / 2)}` : 'SGST';
  const igstLabel = singleRateBps ? `IGST @ ${fmtRatePct(singleRateBps)}` : 'IGST';

  const summaryTaxableTotal = summaryRows.reduce((s, r) => s + r.taxableAmountMinor, 0);
  const summaryCgstTotal = summaryRows.reduce((s, r) => s + r.cgstAmountMinor, 0);
  const summarySgstTotal = summaryRows.reduce((s, r) => s + r.sgstAmountMinor, 0);
  const summaryIgstTotal = summaryRows.reduce((s, r) => s + r.igstAmountMinor, 0);
  const summaryTaxTotal = summaryRows.reduce((s, r) => s + r.totalTaxMinor, 0);

  const businessDisplayName = (
    data.business.displayName ||
    data.business.legalName ||
    data.business.name ||
    'Business Name'
  ).trim();

  const businessAddress =
    data.business.address?.displayAddress?.trim() ||
    [
      data.business.address?.line1,
      data.business.address?.line2,
      data.business.address?.city,
      data.business.address?.state,
      data.business.address?.postalCode,
    ]
      .filter(Boolean)
      .join(', ');

  const contactLeft: string[] = [];
  if (data.business.contact?.phone) {
    contactLeft.push(`Contact No.: ${data.business.contact.phone}`);
  }
  if (data.business.contact?.email) {
    contactLeft.push(`Email: ${data.business.contact.email}`);
  }
  const gstinPart = data.business.taxProfile?.gstin
    ? `GSTIN: ${data.business.taxProfile.gstin}`
    : '';
  const contactLine =
    contactLeft.length > 0 && gstinPart
      ? `${contactLeft.join(' ')} | ${gstinPart}`
      : contactLeft.length > 0
      ? contactLeft.join(' ')
      : gstinPart;

  const customerCityStatePin = [data.customer.address?.city, data.customer.address?.state]
    .filter(Boolean)
    .join(', ');
  const customerCityLine = data.customer.address?.postalCode
    ? customerCityStatePin
      ? `${customerCityStatePin} - ${data.customer.address.postalCode}`
      : data.customer.address.postalCode
    : customerCityStatePin;

  const placeOfSupplyDisplay = data.placeOfSupply?.stateCode
    ? `${data.placeOfSupply.state || 'India'}-${data.placeOfSupply.stateCode}`
    : data.placeOfSupply?.state || null;

  const customerGstin =
    typeof data.customer.taxProfile?.gstin === 'string' &&
    data.customer.taxProfile.gstin.trim() !== ''
      ? data.customer.taxProfile.gstin.trim().toUpperCase()
      : null;

  const invoiceNumberDisplay = data.invoiceNumber ? data.invoiceNumber : '—';
  const showSeparateStamp =
    Boolean(data.assets?.stamp?.secureUrl) &&
    data.assets?.stamp?.secureUrl !== data.assets?.signature?.secureUrl;

  const pages = useMemo<PageSlice[]>(() => {
    const numberedItems = data.items.map((item, idx) => ({
      ...item,
      serialNumber: idx + 1,
    }));

    const extraFooterLines =
      Math.max(0, Math.max(1, summaryRows.length) - 1) +
      Math.max(0, (data.termsAndConditions?.length || 0) - 3) +
      (data.notes ? 1 : 0) +
      (isCancelled ? 1 : 0);

    const singlePageTarget = Math.max(5, 19 - extraFooterLines);
    const totalVisualLines = numberedItems.reduce(
      (sum, it) => sum + estimateVisualLines(it.description),
      0
    );

    if (numberedItems.length <= 19 && totalVisualLines <= singlePageTarget) {
      return [
        {
          items: numberedItems,
          fillerCount: Math.max(0, singlePageTarget - totalVisualLines),
          showHeaderAndParty: true,
          showFooter: true,
          pageNumber: 1,
          totalPages: 1,
        },
      ];
    }

    // Multi-page pagination preserving Page 1 full height & unbroken footer on final page
    const chunks: Array<Array<GstInvoiceItem & { serialNumber: number }>> = [];
    let currentChunk: Array<GstInvoiceItem & { serialNumber: number }> = [];
    let currentLines = 0;

    for (const item of numberedItems) {
      const lines = estimateVisualLines(item.description);
      const maxLines = chunks.length === 0 ? 29 : 38;
      if (currentChunk.length > 0 && currentLines + lines > maxLines) {
        chunks.push(currentChunk);
        currentChunk = [item];
        currentLines = lines;
      } else {
        currentChunk.push(item);
        currentLines += lines;
      }
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    const lastChunkLines = chunks[chunks.length - 1].reduce(
      (sum, it) => sum + estimateVisualLines(it.description),
      0
    );
    const needsExtraFooterPage = lastChunkLines > singlePageTarget;
    if (needsExtraFooterPage) {
      chunks.push([]);
    }

    const totalPages = chunks.length;
    return chunks.map((chunk, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === totalPages - 1;
      const chunkLines = chunk.reduce((sum, it) => sum + estimateVisualLines(it.description), 0);
      const fillerCount = isLast ? Math.max(0, 12 - extraFooterLines - chunkLines) : 0;
      return {
        items: chunk,
        fillerCount,
        showHeaderAndParty: isFirst,
        showFooter: isLast,
        pageNumber: idx + 1,
        totalPages,
      };
    });
  }, [data.items, data.termsAndConditions, data.notes, summaryRows.length, isCancelled]);

  return (
    <>
      <style>{SCOPED_A4_CSS}</style>
      <div className="space-y-4">
        {pages.map((page) => (
          <div
            key={page.pageNumber}
            data-testid={`gst-a4-page-${page.pageNumber}`}
            className="gst-a4-sheet border border-slate-300 shadow-2xl mx-auto"
          >
            <div className="gst-a4-doc">
              {page.pageNumber === 1 && isCancelled && (
                <div className="gst-a4-cancelled-banner">
                  CANCELLED TAX INVOICE
                  {data.cancellationReason ? ` — Reason: ${data.cancellationReason}` : ''}
                </div>
              )}

              {!page.showHeaderAndParty && (
                <div className="gst-a4-continuation-tag">
                  TAX INVOICE — {invoiceNumberDisplay} (Page {page.pageNumber} of {page.totalPages})
                </div>
              )}

              {page.showHeaderAndParty && (
                <>
                  {/* Sections A & B: Company Header + TAX INVOICE */}
                  <table className="gst-a4-header-table">
                    <tbody>
                      <tr>
                        <td className="gst-a4-header-main-cell">
                          <table className="gst-a4-header-inner">
                            <tbody>
                              <tr>
                                {data.assets?.logo?.secureUrl ? (
                                  <td className="gst-a4-logo-col">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      className="gst-a4-logo-img"
                                      src={
                                        apiClient.resolveProtectedFileUrl(
                                          data.assets.logo.secureUrl,
                                          (data.assets.logo as any).assetId
                                            ? `/files/assets/${(data.assets.logo as any).assetId}`
                                            : undefined
                                        ) || data.assets.logo.secureUrl
                                      }
                                      alt="Business Logo"
                                    />
                                  </td>
                                ) : null}
                                <td className="gst-a4-company-col">
                                  <h1
                                    className={`gst-a4-company-name${
                                      businessDisplayName.length > 34 ? ' long-name' : ''
                                    }`}
                                  >
                                    {businessDisplayName}
                                  </h1>
                                  {data.business.tagline ? (
                                    <p className="gst-a4-company-tagline">
                                      {data.business.tagline}
                                    </p>
                                  ) : null}
                                  {businessAddress ? (
                                    <p className="gst-a4-company-address">{businessAddress}</p>
                                  ) : null}
                                  {contactLine ? (
                                    <p className="gst-a4-company-contact">{contactLine}</p>
                                  ) : null}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </td>
                      </tr>
                      <tr className="gst-a4-tax-title-row">
                        <td>{isCancelled ? 'TAX INVOICE (CANCELLED)' : 'TAX INVOICE'}</td>
                      </tr>
                    </tbody>
                  </table>

                  {/* Section C: BILL TO & Invoice Details */}
                  <table className="gst-a4-party-table">
                    <tbody>
                      <tr>
                        <td className="gst-a4-party-left">
                          <div className="gst-a4-bill-to-label">BILL TO:</div>
                          <div className="gst-a4-bill-to-indent">
                            {data.customer.name ? <div>{data.customer.name}</div> : null}
                            {data.customer.address?.line1 ? (
                              <div>{data.customer.address.line1}</div>
                            ) : null}
                            {data.customer.address?.line2 ? (
                              <div>{data.customer.address.line2}</div>
                            ) : null}
                            {customerCityLine ? <div>{customerCityLine}</div> : null}
                            {data.customer.contact?.phone ? (
                              <div>MO: {data.customer.contact.phone}</div>
                            ) : null}
                          </div>
                          {customerGstin ? <div>GSTIN No.: {customerGstin}</div> : null}
                        </td>
                        <td className="gst-a4-party-right">
                          <div className="gst-a4-meta-line">
                            Invoice No.: {invoiceNumberDisplay}
                          </div>
                          <div className="gst-a4-meta-line">
                            Date: {formatIstDdMmYyyy(data.invoiceDate)}
                          </div>
                          {isInterState && placeOfSupplyDisplay ? (
                            <div className="gst-a4-meta-regular">
                              Place of Supply: {placeOfSupplyDisplay}
                            </div>
                          ) : null}
                          {data.paymentTerms ? (
                            <>
                              <div className="gst-a4-payment-terms-heading">Payment terms:</div>
                              <div className="gst-a4-payment-terms-value">{data.paymentTerms}</div>
                            </>
                          ) : null}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </>
              )}

              {/* Section D: Exact 7-Column Pre-Tax Item Table */}
              <table
                className={`gst-a4-items-table ${
                  page.showHeaderAndParty ? 'has-top-section' : ''
                }`}
              >
                <thead>
                  <tr>
                    <th className="gst-a4-col-no">No.</th>
                    <th className="gst-a4-col-desc">Description of Goods / Services</th>
                    <th className="gst-a4-col-hsn gst-a4-col-hsn-head">HSN/SAC</th>
                    <th className="gst-a4-col-qty">Qty</th>
                    <th className="gst-a4-col-rate">Rate</th>
                    <th className="gst-a4-col-gst">GST %</th>
                    <th className="gst-a4-col-amt">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((item) => (
                    <tr key={item.serialNumber} className="item-data-row">
                      <td className="gst-a4-col-no">{item.serialNumber}</td>
                      <td className="gst-a4-col-desc">{item.description || '—'}</td>
                      <td className="gst-a4-col-hsn">{item.hsnSac || ''}</td>
                      <td className="gst-a4-col-qty">{fmtQty(item.quantity)}</td>
                      <td className="gst-a4-col-rate">
                        {pendingNums && !totals ? (
                          <span className="gst-a4-pending-val">…</span>
                        ) : (
                          fmtAmountNoSymbol(item.unitPriceMinor)
                        )}
                      </td>
                      <td className="gst-a4-col-gst">{fmtRatePct(item.gstRateBps)}</td>
                      <td className="gst-a4-col-amt">
                        {pendingNums && !totals ? (
                          <span className="gst-a4-pending-val">…</span>
                        ) : (
                          fmtAmountNoSymbol(item.taxableAmountMinor)
                        )}
                      </td>
                    </tr>
                  ))}
                  {Array.from({ length: page.fillerCount }).map((_, idx) => (
                    <tr key={`filler-${page.pageNumber}-${idx}`} className="item-filler-row">
                      <td className="gst-a4-col-no">&nbsp;</td>
                      <td className="gst-a4-col-desc">&nbsp;</td>
                      <td className="gst-a4-col-hsn">&nbsp;</td>
                      <td className="gst-a4-col-qty">&nbsp;</td>
                      <td className="gst-a4-col-rate">&nbsp;</td>
                      <td className="gst-a4-col-gst">&nbsp;</td>
                      <td className="gst-a4-col-amt">&nbsp;</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {page.showFooter && (
                <div>
                  {/* Section E: Words & Financial Totals */}
                  <table className="gst-a4-totals-table">
                    <tbody>
                      <tr>
                        <td className="gst-a4-words-col gst-a4-words-bold">
                          <div>Bill Amount in Words:</div>
                          <div className={pendingNums ? 'gst-a4-pending-val' : ''}>
                            {pendingNums && !data.amountInWords
                              ? 'Calculating amount in words…'
                              : data.amountInWords || 'Zero Rupees Only'}
                          </div>
                        </td>
                        <td className="gst-a4-totals-label-col">
                          <div>Taxable Value</div>
                          {isInterState ? (
                            <div>{igstLabel}</div>
                          ) : (
                            <>
                              <div>{cgstLabel}</div>
                              <div>{sgstLabel}</div>
                            </>
                          )}
                          <div>Round Off</div>
                        </td>
                        <td
                          className={`gst-a4-totals-val-col ${
                            pendingNums ? 'gst-a4-pending-val' : ''
                          }`}
                        >
                          <div>
                            {totals
                              ? fmtAmountNoSymbol(totals.taxableAmountMinor)
                              : pendingNums
                              ? '…'
                              : '0.00'}
                          </div>
                          {isInterState ? (
                            <div>
                              {totals
                                ? fmtAmountNoSymbol(igstTotal)
                                : pendingNums
                                ? '…'
                                : '0.00'}
                            </div>
                          ) : (
                            <>
                              <div>
                                {totals
                                  ? fmtAmountNoSymbol(cgstTotal)
                                  : pendingNums
                                  ? '…'
                                  : '0.00'}
                              </div>
                              <div>
                                {totals
                                  ? fmtAmountNoSymbol(sgstTotal)
                                  : pendingNums
                                  ? '…'
                                  : '0.00'}
                              </div>
                            </>
                          )}
                          <div>
                            {totals
                              ? fmtSignedRoundOff(totals.roundingMinor)
                              : pendingNums
                              ? '…'
                              : '0.00'}
                          </div>
                        </td>
                      </tr>
                      <tr className="gst-a4-grand-total-row">
                        <td
                          className="gst-a4-words-col"
                          style={{ backgroundColor: '#ffffff', fontWeight: 400 }}
                        >
                          <div>Total GST in Words:</div>
                          <div className={pendingNums ? 'gst-a4-pending-val' : ''}>
                            {pendingNums && !data.totalTaxInWords
                              ? 'Calculating GST in words…'
                              : data.totalTaxInWords || 'Zero Rupees Only'}
                          </div>
                        </td>
                        <td className="gst-a4-totals-label-col">Grand Total (INR)</td>
                        <td
                          className={`gst-a4-totals-val-col ${
                            pendingNums ? 'gst-a4-pending-val' : ''
                          }`}
                        >
                          {totals
                            ? fmtAmountNoSymbol(totals.grandTotalMinor)
                            : pendingNums
                            ? '…'
                            : '0.00'}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  {/* Section F: GST Summary Table */}
                  <table className="gst-a4-summary-table">
                    <thead>
                      {isInterState ? (
                        <tr>
                          <th style={{ width: '28mm', textAlign: 'left' }}>GST %</th>
                          <th style={{ width: '40mm', textAlign: 'right' }}>Taxable Value</th>
                          <th style={{ width: '24mm', textAlign: 'right' }}>IGST %</th>
                          <th style={{ width: '38mm', textAlign: 'right' }}>IGST Amt.</th>
                          <th style={{ width: '40mm', textAlign: 'right' }}>Total Tax</th>
                        </tr>
                      ) : (
                        <tr>
                          <th style={{ width: '23mm', textAlign: 'left' }}>GST %</th>
                          <th style={{ width: '29mm', textAlign: 'right' }}>Taxable Value</th>
                          <th style={{ width: '17mm', textAlign: 'right' }}>CGST %</th>
                          <th style={{ width: '25mm', textAlign: 'right' }}>CGST Amt.</th>
                          <th style={{ width: '17mm', textAlign: 'right' }}>SGST %</th>
                          <th style={{ width: '25mm', textAlign: 'right' }}>SGST Amt.</th>
                          <th style={{ width: '34mm', textAlign: 'right' }}>Total Tax</th>
                        </tr>
                      )}
                    </thead>
                    <tbody>
                      {summaryRows.length === 0 ? (
                        isInterState ? (
                          <tr>
                            <td style={{ textAlign: 'left' }}>0%</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                            <td style={{ textAlign: 'right' }}>0%</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                          </tr>
                        ) : (
                          <tr>
                            <td style={{ textAlign: 'left' }}>0%</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                            <td style={{ textAlign: 'right' }}>0%</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                            <td style={{ textAlign: 'right' }}>0%</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                            <td style={{ textAlign: 'right' }}>0.00</td>
                          </tr>
                        )
                      ) : (
                        summaryRows.map((row) =>
                          isInterState ? (
                            <tr key={row.gstRateBps}>
                              <td style={{ textAlign: 'left' }}>{fmtRatePct(row.gstRateBps)}</td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.taxableAmountMinor)}
                              </td>
                              <td style={{ textAlign: 'right' }}>{fmtRatePct(row.igstRateBps)}</td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.igstAmountMinor)}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.totalTaxMinor)}
                              </td>
                            </tr>
                          ) : (
                            <tr key={row.gstRateBps}>
                              <td style={{ textAlign: 'left' }}>{fmtRatePct(row.gstRateBps)}</td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.taxableAmountMinor)}
                              </td>
                              <td style={{ textAlign: 'right' }}>{fmtRatePct(row.cgstRateBps)}</td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.cgstAmountMinor)}
                              </td>
                              <td style={{ textAlign: 'right' }}>{fmtRatePct(row.sgstRateBps)}</td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.sgstAmountMinor)}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                {fmtAmountNoSymbol(row.totalTaxMinor)}
                              </td>
                            </tr>
                          )
                        )
                      )}
                      {isInterState ? (
                        <tr>
                          <td style={{ textAlign: 'left' }}>Total</td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryTaxableTotal)}
                          </td>
                          <td></td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryIgstTotal)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryTaxTotal)}
                          </td>
                        </tr>
                      ) : (
                        <tr>
                          <td style={{ textAlign: 'left' }}>Total</td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryTaxableTotal)}
                          </td>
                          <td></td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryCgstTotal)}
                          </td>
                          <td></td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summarySgstTotal)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {fmtAmountNoSymbol(summaryTaxTotal)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Section G & H: Bank Details + Terms & Signature */}
                  <table className="gst-a4-bank-terms-table">
                    <tbody>
                      <tr className="gst-a4-bank-row">
                        <td colSpan={2}>
                          <div>BANK DETAILS</div>
                          <div>Bank Name : {data.bankDetails?.bankName || '—'}</div>
                          <div>A/c Name   : {data.bankDetails?.accountHolderName || '—'}</div>
                          <div>Bank A/c No. : {data.bankDetails?.accountNumber || '—'}</div>
                          <div>RTGS/IFSC Code : {data.bankDetails?.ifsc || '—'}</div>
                        </td>
                      </tr>
                      <tr>
                        <td className="gst-a4-terms-col">
                          <p className="gst-a4-terms-title">Terms &amp; Conditions :</p>
                          {data.termsAndConditions && data.termsAndConditions.length > 0 ? (
                            <ol className="gst-a4-terms-list">
                              {data.termsAndConditions.map((term, idx) => (
                                <li key={`${idx}-${term.slice(0, 12)}`}>{term}</li>
                              ))}
                            </ol>
                          ) : null}
                          {data.notes ? (
                            <div className="gst-a4-notes-compact">
                              <strong>Notes:</strong> {data.notes}
                            </div>
                          ) : null}
                        </td>
                        <td className="gst-a4-sign-col">
                          <div className="gst-a4-sign-inner">
                            <p className="gst-a4-sign-for">For, {businessDisplayName}</p>
                            <div className="gst-a4-sign-assets">
                              {showSeparateStamp && data.assets?.stamp?.secureUrl ? (
                                <>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    className={`gst-a4-stamp-img${
                                      data.assets?.signature?.secureUrl ? '' : ' solo-asset'
                                    }`}
                                    src={
                                      apiClient.resolveProtectedFileUrl(
                                        data.assets.stamp.secureUrl,
                                        (data.assets.stamp as any).assetId
                                          ? `/files/assets/${(data.assets.stamp as any).assetId}`
                                          : undefined
                                      ) || data.assets.stamp.secureUrl
                                    }
                                    alt="Company Stamp"
                                  />
                                </>
                              ) : null}
                              {data.assets?.signature?.secureUrl ? (
                                <>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    className={`gst-a4-sign-img${
                                      showSeparateStamp && data.assets?.stamp?.secureUrl
                                        ? ''
                                        : ' solo-asset'
                                    }`}
                                    src={
                                      apiClient.resolveProtectedFileUrl(
                                        data.assets.signature.secureUrl,
                                        (data.assets.signature as any).assetId
                                          ? `/files/assets/${(data.assets.signature as any).assetId}`
                                          : undefined
                                      ) || data.assets.signature.secureUrl
                                    }
                                    alt="Authorised Signature"
                                  />
                                </>
                              ) : null}
                            </div>
                            <p className="gst-a4-sign-footer">(Authorised Signatory)</p>
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
