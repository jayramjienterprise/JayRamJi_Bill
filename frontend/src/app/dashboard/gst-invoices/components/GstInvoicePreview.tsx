'use client';

import React from 'react';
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
import {
  formatGstDate,
  formatInrFromMinor,
  formatSignedInrFromMinor,
} from '../../../../lib/utils/gstFormat';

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
}

function fmtRatePct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
}

export default function GstInvoicePreview({ data }: { data: GstStructuredPreviewData }) {
  const isDraft = data.status === 'DRAFT';
  const isCancelled = data.status === 'CANCELLED';
  const totals = data.totals;
  const taxes = totals?.taxes || [];
  const cgstTotal = taxes.filter((t) => t.type === 'CGST').reduce((s, t) => s + t.amountMinor, 0);
  const sgstTotal = taxes.filter((t) => t.type === 'SGST').reduce((s, t) => s + t.amountMinor, 0);
  const igstTotal = taxes.filter((t) => t.type === 'IGST').reduce((s, t) => s + t.amountMinor, 0);
  const isInterState = data.supplyType === 'INTER_STATE';
  const summaryRows = totals?.gstSummary || [];

  // Determine whether all items share one single non-zero GST slab for right-hand label formatting
  const distinctRates = Array.from(
    new Set(data.items.map((it) => it.gstRateBps ?? 1800))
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

  const businessAddressLine =
    data.business.address?.displayAddress ||
    [
      data.business.address?.line1,
      data.business.address?.line2,
      data.business.address?.city,
      data.business.address?.state,
      data.business.address?.postalCode,
    ]
      .filter(Boolean)
      .join(', ');

  const customerAddressLine = [
    data.customer.address?.line1,
    data.customer.address?.line2,
    data.customer.address?.city,
    data.customer.address?.state,
    data.customer.address?.postalCode,
  ]
    .filter(Boolean)
    .join(', ');

  const businessDisplayName = data.business.displayName || data.business.name || 'Business Name';

  return (
    <div className="bg-white border border-border-app rounded-xl shadow-sm overflow-hidden text-slate-900">
      {/* Phase 5 Notice Bar */}
      <div className="px-4 py-2 bg-surface-2-app border-b border-border-app flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-secondary">
        <span className="font-semibold">
          {isDraft
            ? 'DRAFT PREVIEW — Not an issued Tax Invoice'
            : isCancelled
            ? 'CANCELLED GST INVOICE PREVIEW'
            : 'Preliminary Structured GST Preview'}
        </span>
        <span className="text-text-muted">Final PDF template ships in Phase 6</span>
      </div>

      {/* Document Body following Approved Section Order A-H */}
      <div className="p-4 sm:p-5 space-y-3 text-xs">
        {isDraft && (
          <div className="pointer-events-none select-none inline-block px-2.5 py-0.5 rounded border border-amber-400 bg-amber-50 text-amber-800 text-[10px] font-bold uppercase tracking-widest">
            DRAFT — Provisional Calculation
          </div>
        )}

        {/* Outer Bordered Invoice Container */}
        <div className="border border-slate-400">
          {/* A. Company Header */}
          <div className="p-3 border-b border-slate-400 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              {data.assets.logo?.secureUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={data.assets.logo.secureUrl}
                  alt="Business Logo"
                  className="w-12 h-12 object-contain border border-slate-200 rounded p-0.5 shrink-0"
                />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-extrabold text-slate-900 uppercase tracking-tight">
                  {businessDisplayName}
                </p>
                {data.business.tagline && (
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                    {data.business.tagline}
                  </p>
                )}
                {businessAddressLine && (
                  <p className="text-[10.5px] text-slate-700 leading-snug">{businessAddressLine}</p>
                )}
                <p className="text-[10.5px] text-slate-700">
                  {data.business.contact?.phone ? `Contact No.: ${data.business.contact.phone}` : ''}
                  {data.business.contact?.phone && data.business.contact?.email ? '  ' : ''}
                  {data.business.contact?.email ? `Email: ${data.business.contact.email}` : ''}
                </p>
              </div>
            </div>

            <div className="sm:text-right shrink-0 text-[11px] space-y-0.5">
              <p className="font-bold text-slate-900">
                GSTIN: <span className="font-mono">{data.business.taxProfile?.gstin || '—'}</span>
              </p>
              {data.business.address?.stateCode && (
                <p className="text-[10.5px] text-slate-600">
                  State: {data.business.address.state || 'India'} ({data.business.address.stateCode})
                </p>
              )}
            </div>
          </div>

          {/* B. TAX INVOICE Heading */}
          <div className="py-1.5 px-3 bg-slate-100 border-b border-slate-400 text-center">
            <p className="text-xs font-extrabold uppercase tracking-widest text-slate-900">
              {isCancelled ? 'TAX INVOICE (CANCELLED)' : 'TAX INVOICE'}
            </p>
          </div>

          {/* C. Customer and Invoice Details */}
          <div className="grid grid-cols-1 sm:grid-cols-12 border-b border-slate-400 text-[11px]">
            <div className="sm:col-span-7 p-3 sm:border-r border-b sm:border-b-0 border-slate-400 space-y-0.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">BILL TO:</p>
              <p className="font-bold text-slate-900">{data.customer.name || 'Select a customer'}</p>
              {customerAddressLine && (
                <p className="text-slate-700 leading-snug">{customerAddressLine}</p>
              )}
              {data.customer.contact?.phone && (
                <p className="text-slate-700">Contact No.: {data.customer.contact.phone}</p>
              )}
              <p className="text-slate-800">
                Place of Supply:{' '}
                <span className="font-semibold">
                  {data.placeOfSupply?.stateCode
                    ? `${data.placeOfSupply.state || 'India'}-${data.placeOfSupply.stateCode}`
                    : 'Not set'}
                </span>
              </p>
              <p className="font-mono text-slate-800">
                GSTIN No.: {data.customer.taxProfile?.gstin || 'Unregistered / Not Provided'}
              </p>
            </div>

            <div className="sm:col-span-5 p-3 space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600 font-semibold">Invoice No.:</span>
                <span className="font-bold font-mono text-slate-900">
                  {data.invoiceNumber || 'Pending Finalization'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600 font-semibold">Date:</span>
                <span className="font-semibold text-slate-900">{formatGstDate(data.invoiceDate)}</span>
              </div>
              {data.dueDate && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 font-semibold">Due Date:</span>
                  <span className="font-semibold text-slate-900">{formatGstDate(data.dueDate)}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-600 font-semibold">Payment Terms:</span>
                <span className="font-semibold text-slate-900 text-right">
                  {data.paymentTerms || '—'}
                </span>
              </div>
            </div>
          </div>

          {/* D. Exact 7-Column Pre-Tax Item Table */}
          <div className="overflow-x-auto border-b border-slate-400">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-200/80 border-b border-slate-400 text-slate-900 font-bold">
                  <th className="py-1.5 px-2 border-r border-slate-400 w-9 text-center">No.</th>
                  <th className="py-1.5 px-2 border-r border-slate-400">Description of Goods / Services</th>
                  <th className="py-1.5 px-2 border-r border-slate-400">HSN/SAC</th>
                  <th className="py-1.5 px-2 border-r border-slate-400 text-right">Qty</th>
                  <th className="py-1.5 px-2 border-r border-slate-400 text-right">Rate</th>
                  <th className="py-1.5 px-2 border-r border-slate-400 text-right">GST %</th>
                  <th className="py-1.5 px-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {data.items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4 px-3 text-center text-slate-400 italic">
                      No calculated items yet
                    </td>
                  </tr>
                ) : (
                  data.items.map((item, idx) => {
                    const bps = item.gstRateBps ?? 1800;
                    return (
                      <tr key={`${item.description}-${idx}`} className="border-b border-slate-300 last:border-b-0">
                        <td className="py-1.5 px-2 border-r border-slate-300 text-center text-slate-700">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300 font-medium text-slate-900">
                          {item.description}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300 font-mono text-slate-700">
                          {item.hsnSac || '—'}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right text-slate-700 whitespace-nowrap">
                          {item.quantity} {item.uom}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right text-slate-800 whitespace-nowrap">
                          {formatInrFromMinor(item.unitPriceMinor)}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right text-slate-700 whitespace-nowrap">
                          {fmtRatePct(bps)}
                        </td>
                        <td className="py-1.5 px-2 text-right font-semibold text-slate-900 whitespace-nowrap">
                          {formatInrFromMinor(item.taxableAmountMinor)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* E. Amount in Words and Invoice Totals */}
          {totals && (
            <div className="grid grid-cols-1 sm:grid-cols-12 border-b border-slate-400 text-[11px]">
              <div className="sm:col-span-7 p-3 sm:border-r border-b sm:border-b-0 border-slate-400 flex flex-col justify-between gap-2">
                <p className="text-slate-900">
                  <span>Bill Amount in Words: </span>
                  <strong className="font-bold">{data.amountInWords || '—'}</strong>
                </p>
                <p className="text-slate-700 pt-1 border-t border-slate-200">
                  <span className="font-semibold">Total GST in Words: </span>
                  <span>{data.totalTaxInWords || '—'}</span>
                </p>
              </div>

              <div className="sm:col-span-5 tabular-nums flex flex-col justify-between">
                <div className="p-3 space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-700">Taxable Value</span>
                    <span className="font-semibold text-slate-900">
                      {formatInrFromMinor(totals.taxableAmountMinor)}
                    </span>
                  </div>
                  {isInterState ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-700">{igstLabel}</span>
                      <span className="font-semibold text-slate-900">{formatInrFromMinor(igstTotal)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-700">{cgstLabel}</span>
                        <span className="font-semibold text-slate-900">{formatInrFromMinor(cgstTotal)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-700">{sgstLabel}</span>
                        <span className="font-semibold text-slate-900">{formatInrFromMinor(sgstTotal)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-700">Round Off</span>
                    <span className="font-semibold text-slate-900">
                      {formatSignedInrFromMinor(totals.roundingMinor)}
                    </span>
                  </div>
                </div>
                <div className="px-3 py-2 bg-slate-200/80 border-t border-slate-400 flex justify-between gap-2 text-xs font-extrabold text-slate-900">
                  <span>Grand Total (INR)</span>
                  <span>{formatInrFromMinor(totals.grandTotalMinor)}</span>
                </div>
              </div>
            </div>
          )}

          {/* F. GST Summary Table */}
          {summaryRows.length > 0 && (
            <div className="overflow-x-auto border-b border-slate-400">
              <table className="w-full text-left border-collapse text-[10.5px]">
                <thead>
                  <tr className="bg-slate-200/70 border-b border-slate-400 text-slate-800 font-bold">
                    <th className="py-1.5 px-2 border-r border-slate-400">GST %</th>
                    <th className="py-1.5 px-2 text-right border-r border-slate-400">Taxable Value</th>
                    {isInterState ? (
                      <>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">IGST %</th>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">IGST Amt.</th>
                      </>
                    ) : (
                      <>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">CGST %</th>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">CGST Amt.</th>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">SGST %</th>
                        <th className="py-1.5 px-2 text-right border-r border-slate-400">SGST Amt.</th>
                      </>
                    )}
                    <th className="py-1.5 px-2 text-right">Total Tax</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {summaryRows.map((s) => (
                    <tr key={s.gstRateBps} className="border-b border-slate-300">
                      <td className="py-1.5 px-2 border-r border-slate-300 font-semibold">
                        {fmtRatePct(s.gstRateBps)}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                        {formatInrFromMinor(s.taxableAmountMinor)}
                      </td>
                      {isInterState ? (
                        <>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {fmtRatePct(s.igstRateBps)}
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {formatInrFromMinor(s.igstAmountMinor)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {fmtRatePct(s.cgstRateBps)}
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {formatInrFromMinor(s.cgstAmountMinor)}
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {fmtRatePct(s.sgstRateBps)}
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                            {formatInrFromMinor(s.sgstAmountMinor)}
                          </td>
                        </>
                      )}
                      <td className="py-1.5 px-2 text-right font-semibold">
                        {formatInrFromMinor(s.totalTaxMinor)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-slate-900">
                    <td className="py-1.5 px-2 border-r border-slate-300">Total</td>
                    <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                      {formatInrFromMinor(summaryTaxableTotal)}
                    </td>
                    {isInterState ? (
                      <>
                        <td className="py-1.5 px-2 border-r border-slate-300" />
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                          {formatInrFromMinor(summaryIgstTotal)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="py-1.5 px-2 border-r border-slate-300" />
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                          {formatInrFromMinor(summaryCgstTotal)}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-300" />
                        <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                          {formatInrFromMinor(summarySgstTotal)}
                        </td>
                      </>
                    )}
                    <td className="py-1.5 px-2 text-right">{formatInrFromMinor(summaryTaxTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* G. BANK DETAILS */}
          <div className="p-3 border-b border-slate-400 text-[11px] space-y-0.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-700">BANK DETAILS</p>
            {data.bankDetails ? (
              <div className="text-slate-800 space-y-0.5">
                <p>
                  <span className="font-semibold">Bank Name :</span> {data.bankDetails.bankName || '—'}
                </p>
                <p>
                  <span className="font-semibold">A/c Name :</span>{' '}
                  {data.bankDetails.accountHolderName || '—'}
                </p>
                <p>
                  <span className="font-semibold">Bank A/c No. :</span>{' '}
                  <span className="font-mono">{data.bankDetails.accountNumber || '—'}</span>
                </p>
                <p>
                  <span className="font-semibold">RTGS/IFSC Code :</span>{' '}
                  <span className="font-mono">{data.bankDetails.ifsc || '—'}</span>
                  {data.bankDetails.branch ? ` (Branch: ${data.bankDetails.branch})` : ''}
                </p>
              </div>
            ) : (
              <p className="text-slate-400 italic">No bank account selected</p>
            )}
          </div>

          {/* H. Terms & Conditions and Signature */}
          <div className="grid grid-cols-1 sm:grid-cols-12 text-[11px]">
            <div className="sm:col-span-7 p-3 sm:border-r border-b sm:border-b-0 border-slate-400 space-y-1">
              <p className="font-bold text-slate-800">Terms &amp; Conditions :</p>
              {data.termsAndConditions.length > 0 ? (
                <ol className="list-decimal pl-4 text-slate-700 space-y-0.5">
                  {data.termsAndConditions.map((term, i) => (
                    <li key={i}>{term}</li>
                  ))}
                </ol>
              ) : (
                <p className="text-slate-400 italic">No terms configured</p>
              )}
              {data.notes && (
                <div className="pt-1.5">
                  <p className="text-[10px] font-bold uppercase text-slate-600">Notes:</p>
                  <p className="text-slate-700 whitespace-pre-line">{data.notes}</p>
                </div>
              )}
            </div>

            <div className="sm:col-span-5 p-3 flex flex-col justify-between items-start sm:items-end space-y-2">
              <p className="font-bold text-slate-900">For, {businessDisplayName}</p>
              <div className="flex items-center gap-2">
                {data.assets.stamp?.secureUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={data.assets.stamp.secureUrl}
                    alt="Company Stamp"
                    className="h-12 object-contain"
                  />
                )}
                {data.assets.signature?.secureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={data.assets.signature.secureUrl}
                    alt="Authorized Signature"
                    className="h-12 object-contain border border-dashed border-slate-200 rounded px-2 py-1"
                  />
                ) : (
                  <div className="h-12 px-4 border border-dashed border-slate-300 rounded flex items-center text-[10px] text-slate-400">
                    Signature not configured
                  </div>
                )}
              </div>
              <p className="text-[10.5px] font-semibold text-slate-700">(Authorised Signatory)</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
