import { GST_INVOICE_CSS } from './styles';
import { IGstSummaryItem, SupplyType } from '../../../database/models/Invoice';
import { formatQuantityValue, formatQuantityWithUnit } from '../../../utils/quantityFormat';

export interface GstPdfRenderInput {
  invoice: {
    id: string;
    invoiceNumber: string | null;
    invoiceDate: Date | string;
    status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
    supplyType: SupplyType;
    placeOfSupply?: {
      state?: string | null;
      stateCode?: string | null;
    } | null;
    paymentTerms?: string | null;
    termsAndConditions?: string[];
    notes?: string | null;
    amountInWords: string;
    totalTaxInWords?: string | null;
    cancellationReason?: string | null;
    revisionNumber?: number;
  };
  business: {
    name?: string | null;
    legalName?: string | null;
    displayName?: string | null;
    tagline?: string | null;
    address?: {
      line1?: string | null;
      line2?: string | null;
      displayAddress?: string | null;
      city?: string | null;
      state?: string | null;
      stateCode?: string | null;
      postalCode?: string | null;
      country?: string | null;
    } | null;
    contact?: {
      phone?: string | null;
      email?: string | null;
    } | null;
    taxProfile?: {
      gstin?: string | null;
    } | null;
  };
  customer: {
    name?: string | null;
    address?: {
      line1?: string | null;
      line2?: string | null;
      city?: string | null;
      state?: string | null;
      stateCode?: string | null;
      postalCode?: string | null;
      country?: string | null;
    } | null;
    contact?: {
      phone?: string | null;
    } | null;
    taxProfile?: {
      gstin?: string | null;
    } | null;
  };
  bankDetails?: {
    bankName?: string | null;
    accountHolderName?: string | null;
    accountNumber?: string | null;
    ifsc?: string | null;
    branch?: string | null;
  } | null;
  assets: {
    logoDataUri?: string | null;
    signatureDataUri?: string | null;
    stampDataUri?: string | null;
  };
  items: Array<{
    serialNumber: number;
    description: string;
    hsnSac?: string | null;
    quantity: number;
    uom?: string | null;
    unitPriceMinor: number;
    gstRateBps: number;
    taxableAmountMinor: number;
  }>;
  totals: {
    taxableAmountMinor: number;
    taxes: Array<{ type: string; rateBps: number; amountMinor: number }>;
    taxTotalMinor: number;
    roundingMinor: number;
    grandTotalMinor: number;
    gstSummary: IGstSummaryItem[];
  };
}

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatAmountNoSymbol(minor: number): string {
  const value = (Number(minor || 0) / 100);
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatSignedRoundOff(minor: number): string {
  const num = Number(minor || 0);
  if (num === 0) return '0.00';
  const sign = num < 0 ? '-' : '';
  return `${sign}${(Math.abs(num) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatQty(quantity: number): string {
  return formatQuantityValue(quantity);
}

export function formatGstRatePct(rateBps: number): string {
  const bps = Number(rateBps || 0);
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
}

export function formatIstDdMmYyyy(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (isNaN(date.getTime())) return '';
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

function estimateVisualItemLines(description: string): number {
  const rawLines = String(description || '').split(/\r?\n/);
  let count = 0;
  for (const line of rawLines) {
    count += Math.max(1, Math.ceil(line.length / 32));
  }
  return Math.max(1, count);
}

export function computeFillerRowCount(input: GstPdfRenderInput): number {
  const totalEstimatedLines = input.items.reduce(
    (sum, item) => sum + estimateVisualItemLines(item.description),
    0
  );
  const summaryRows = Math.max(1, input.totals.gstSummary.length);
  const extraFooterLines =
    Math.max(0, summaryRows - 1) +
    Math.max(0, (input.invoice.termsAndConditions?.length || 0) - 3) +
    (input.invoice.notes ? 1 : 0);

  // Target total single-page item table capacity of ~19 visual lines matching the approved DOCX
  const targetLines = Math.max(5, 19 - extraFooterLines);
  if (input.items.length > 19 || totalEstimatedLines > targetLines) {
    return 0;
  }
  return Math.max(0, targetLines - totalEstimatedLines);
}

export function renderGstInvoiceHtml(data: GstPdfRenderInput): string {
  const { invoice, business, customer, bankDetails, assets, items, totals } = data;
  const isDraft = invoice.status === 'DRAFT';
  const isCancelled = invoice.status === 'CANCELLED';
  const isInterState = invoice.supplyType === 'INTER_STATE';

  const businessDisplayName = (
    business.displayName ||
    business.legalName ||
    business.name ||
    ''
  ).trim();

  const businessAddress =
    business.address?.displayAddress?.trim() ||
    [
      business.address?.line1,
      business.address?.line2,
      business.address?.city,
      business.address?.state,
      business.address?.postalCode,
    ]
      .filter(Boolean)
      .join(', ');

  const contactLeft: string[] = [];
  if (business.contact?.phone) {
    contactLeft.push(`Contact No.: ${escapeHtml(business.contact.phone)}`);
  }
  if (business.contact?.email) {
    contactLeft.push(`Email: ${escapeHtml(business.contact.email)}`);
  }
  const gstinPart = business.taxProfile?.gstin
    ? `GSTIN: ${escapeHtml(business.taxProfile.gstin)}`
    : '';
  const contactLine =
    contactLeft.length > 0 && gstinPart
      ? `${contactLeft.join(' ')} | ${gstinPart}`
      : contactLeft.length > 0
      ? contactLeft.join(' ')
      : gstinPart;

  const customerCityStatePin = [
    customer.address?.city,
    customer.address?.state,
  ]
    .filter(Boolean)
    .join(', ');
  const customerCityLine = customer.address?.postalCode
    ? customerCityStatePin
      ? `${customerCityStatePin} - ${customer.address.postalCode}`
      : customer.address.postalCode
    : customerCityStatePin;

  const placeOfSupplyDisplay = invoice.placeOfSupply?.stateCode
    ? `${invoice.placeOfSupply.state || 'India'}-${invoice.placeOfSupply.stateCode}`
    : invoice.placeOfSupply?.state || null;
  const customerGstin =
    typeof customer.taxProfile?.gstin === 'string' && customer.taxProfile.gstin.trim() !== ''
      ? customer.taxProfile.gstin.trim().toUpperCase()
      : null;

  // Compute tax line labels and totals
  const cgstTotalMinor = (totals.taxes || [])
    .filter((t) => t.type === 'CGST')
    .reduce((sum, t) => sum + Number(t.amountMinor || 0), 0);
  const sgstTotalMinor = (totals.taxes || [])
    .filter((t) => t.type === 'SGST')
    .reduce((sum, t) => sum + Number(t.amountMinor || 0), 0);
  const igstTotalMinor = (totals.taxes || [])
    .filter((t) => t.type === 'IGST')
    .reduce((sum, t) => sum + Number(t.amountMinor || 0), 0);

  const uniqueRates = Array.from(new Set(items.map((it) => Number(it.gstRateBps ?? 1800))));
  const singleRateBps = uniqueRates.length === 1 && uniqueRates[0] > 0 ? uniqueRates[0] : null;
  const cgstLabel = singleRateBps ? `CGST @ ${formatGstRatePct(singleRateBps / 2)}` : 'CGST';
  const sgstLabel = singleRateBps ? `SGST @ ${formatGstRatePct(singleRateBps / 2)}` : 'SGST';
  const igstLabel = singleRateBps ? `IGST @ ${formatGstRatePct(singleRateBps)}` : 'IGST';

  const fillerCount = computeFillerRowCount(data);

  const itemRowsHtml = items
    .map(
      (item) => `
      <tr class="item-data-row">
        <td class="col-no">${item.serialNumber}</td>
        <td class="col-desc">${escapeHtml(item.description)}</td>
        <td class="col-hsn">${escapeHtml(item.hsnSac || '')}</td>
        <td class="col-qty">${escapeHtml(formatQuantityWithUnit(item.quantity, item.uom))}</td>
        <td class="col-rate">${escapeHtml(formatAmountNoSymbol(item.unitPriceMinor))}</td>
        <td class="col-gst">${escapeHtml(formatGstRatePct(item.gstRateBps))}</td>
        <td class="col-amt">${escapeHtml(formatAmountNoSymbol(item.taxableAmountMinor))}</td>
      </tr>`
    )
    .join('');

  const fillerRowsHtml = Array.from({ length: fillerCount })
    .map(
      () => `
      <tr class="item-filler-row">
        <td class="col-no">&nbsp;</td>
        <td class="col-desc">&nbsp;</td>
        <td class="col-hsn">&nbsp;</td>
        <td class="col-qty">&nbsp;</td>
        <td class="col-rate">&nbsp;</td>
        <td class="col-gst">&nbsp;</td>
        <td class="col-amt">&nbsp;</td>
      </tr>`
    )
    .join('');

  const summaryRows = totals.gstSummary || [];
  const summaryTaxableTotal = summaryRows.reduce((s, r) => s + r.taxableAmountMinor, 0);
  const summaryCgstTotal = summaryRows.reduce((s, r) => s + r.cgstAmountMinor, 0);
  const summarySgstTotal = summaryRows.reduce((s, r) => s + r.sgstAmountMinor, 0);
  const summaryIgstTotal = summaryRows.reduce((s, r) => s + r.igstAmountMinor, 0);
  const summaryTaxTotal = summaryRows.reduce((s, r) => s + r.totalTaxMinor, 0);

  const summaryHeaderHtml = isInterState
    ? `
      <tr>
        <th style="width: 28mm; text-align: left;">GST %</th>
        <th style="width: 40mm; text-align: right;">Taxable Value</th>
        <th style="width: 24mm; text-align: right;">IGST %</th>
        <th style="width: 38mm; text-align: right;">IGST Amt.</th>
        <th style="width: 40mm; text-align: right;">Total Tax</th>
      </tr>`
    : `
      <tr>
        <th style="width: 23mm; text-align: left;">GST %</th>
        <th style="width: 29mm; text-align: right;">Taxable Value</th>
        <th style="width: 17mm; text-align: right;">CGST %</th>
        <th style="width: 25mm; text-align: right;">CGST Amt.</th>
        <th style="width: 17mm; text-align: right;">SGST %</th>
        <th style="width: 25mm; text-align: right;">SGST Amt.</th>
        <th style="width: 34mm; text-align: right;">Total Tax</th>
      </tr>`;

  const summaryBodyHtml = summaryRows
    .map((r) =>
      isInterState
        ? `
      <tr>
        <td style="text-align: left;">${escapeHtml(formatGstRatePct(r.gstRateBps))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.taxableAmountMinor))}</td>
        <td style="text-align: right;">${escapeHtml(formatGstRatePct(r.igstRateBps))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.igstAmountMinor))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.totalTaxMinor))}</td>
      </tr>`
        : `
      <tr>
        <td style="text-align: left;">${escapeHtml(formatGstRatePct(r.gstRateBps))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.taxableAmountMinor))}</td>
        <td style="text-align: right;">${escapeHtml(formatGstRatePct(r.cgstRateBps))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.cgstAmountMinor))}</td>
        <td style="text-align: right;">${escapeHtml(formatGstRatePct(r.sgstRateBps))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.sgstAmountMinor))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(r.totalTaxMinor))}</td>
      </tr>`
    )
    .join('');

  const summaryTotalRowHtml = isInterState
    ? `
      <tr class="gst-summary-total">
        <td style="text-align: left;">Total</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryTaxableTotal))}</td>
        <td></td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryIgstTotal))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryTaxTotal))}</td>
      </tr>`
    : `
      <tr class="gst-summary-total">
        <td style="text-align: left;">Total</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryTaxableTotal))}</td>
        <td></td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryCgstTotal))}</td>
        <td></td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summarySgstTotal))}</td>
        <td style="text-align: right;">${escapeHtml(formatAmountNoSymbol(summaryTaxTotal))}</td>
      </tr>`;

  const termsHtml =
    invoice.termsAndConditions && invoice.termsAndConditions.length > 0
      ? `<ol class="terms-list">${invoice.termsAndConditions
          .map((t) => `<li>${escapeHtml(t)}</li>`)
          .join('')}</ol>`
      : '';

  const invoiceNumberDisplay = invoice.invoiceNumber
    ? escapeHtml(invoice.invoiceNumber)
    : 'DRAFT (NOT ISSUED)';

  const taxRowsRightHtml = isInterState
    ? `<div>${escapeHtml(igstLabel)}</div>`
    : `<div>${escapeHtml(cgstLabel)}</div><div>${escapeHtml(sgstLabel)}</div>`;

  const taxValsRightHtml = isInterState
    ? `<div>${escapeHtml(formatAmountNoSymbol(igstTotalMinor))}</div>`
    : `<div>${escapeHtml(formatAmountNoSymbol(cgstTotalMinor))}</div><div>${escapeHtml(formatAmountNoSymbol(sgstTotalMinor))}</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>GST Tax Invoice - ${invoiceNumberDisplay}</title>
  <style>${GST_INVOICE_CSS}</style>
</head>
<body>
  <div class="gst-doc">
    ${isDraft ? '<div class="gst-draft-watermark">DRAFT</div><div class="gst-draft-banner">DRAFT INVOICE — PROVISIONAL CALCULATION — NOT FOR GST INPUT TAX CREDIT</div>' : ''}
    ${isCancelled ? `<div class="gst-cancelled-banner">CANCELLED TAX INVOICE${invoice.cancellationReason ? ` — Reason: ${escapeHtml(invoice.cancellationReason)}` : ''}</div>` : ''}

    <!-- Sections A & B: Company Header + TAX INVOICE -->
    <table class="header-table">
      <tr>
        <td class="header-main-cell">
          <table class="header-inner">
            <tr>
              ${
                assets.logoDataUri
                  ? `<td class="logo-col"><img class="logo-img" src="${assets.logoDataUri}" alt="Business Logo" /></td>`
                  : ''
              }
              <td class="company-col">
                <h1 class="company-name${businessDisplayName.length > 34 ? ' long-name' : ''}">${escapeHtml(businessDisplayName)}</h1>
                ${business.tagline ? `<p class="company-tagline">${escapeHtml(business.tagline)}</p>` : ''}
                ${businessAddress ? `<p class="company-address">${escapeHtml(businessAddress)}</p>` : ''}
                ${contactLine ? `<p class="company-contact">${contactLine}</p>` : ''}
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr class="tax-title-row">
        <td>${isCancelled ? 'TAX INVOICE (CANCELLED)' : 'TAX INVOICE'}</td>
      </tr>
    </table>

    <!-- Section C: BILL TO & Invoice Details -->
    <table class="party-table">
      <tr>
        <td class="party-left">
          <div class="bill-to-label">BILL TO:</div>
          <div class="bill-to-indent">
            ${customer.name ? `<div class="customer-name">${escapeHtml(customer.name)}</div>` : ''}
            ${customer.address?.line1 ? `<div>${escapeHtml(customer.address.line1)}</div>` : ''}
            ${customer.address?.line2 ? `<div>${escapeHtml(customer.address.line2)}</div>` : ''}
            ${customerCityLine ? `<div>${escapeHtml(customerCityLine)}</div>` : ''}
            ${customer.contact?.phone ? `<div>MO: ${escapeHtml(customer.contact.phone)}</div>` : ''}
          </div>
          ${customerGstin ? `<div>GSTIN No.: ${escapeHtml(customerGstin)}</div>` : ''}
        </td>
        <td class="party-right">
          <div class="meta-line">Invoice No.: ${invoiceNumberDisplay}</div>
          <div class="meta-line">Date: ${escapeHtml(formatIstDdMmYyyy(invoice.invoiceDate))}</div>
          ${
            isInterState && placeOfSupplyDisplay
              ? `<div class="meta-line-regular">Place of Supply: ${escapeHtml(placeOfSupplyDisplay)}</div>`
              : ''
          }
          ${
            invoice.paymentTerms
              ? `<div class="payment-terms-heading">Payment terms:</div><div class="payment-terms-value">${escapeHtml(invoice.paymentTerms)}</div>`
              : ''
          }
        </td>
      </tr>
    </table>

    <!-- Section D: Exact 7-Column Pre-Tax Item Table -->
    <table class="items-table">
      <thead>
        <tr>
          <th class="col-no">No.</th>
          <th class="col-desc">Description of Goods / Services</th>
          <th class="col-hsn col-hsn-head">HSN/SAC</th>
          <th class="col-qty">Qty</th>
          <th class="col-rate">Rate</th>
          <th class="col-gst">GST %</th>
          <th class="col-amt">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${itemRowsHtml}
        ${fillerRowsHtml}
      </tbody>
    </table>

    <!-- Sections E, F, G, H kept intact at end -->
    <div class="totals-and-footer-group">
      <!-- Section E: Words & Financial Totals -->
      <table class="totals-table">
        <tr>
          <td class="words-col words-bold">
            <div>Bill Amount in Words:</div>
            <div>${escapeHtml(invoice.amountInWords || '')}</div>
          </td>
          <td class="totals-label-col">
            <div>Taxable Value</div>
            ${taxRowsRightHtml}
            <div>Round Off</div>
          </td>
          <td class="totals-val-col">
            <div>${escapeHtml(formatAmountNoSymbol(totals.taxableAmountMinor))}</div>
            ${taxValsRightHtml}
            <div>${escapeHtml(formatSignedRoundOff(totals.roundingMinor))}</div>
          </td>
        </tr>
        <tr class="grand-total-row">
          <td class="words-col" style="background: #ffffff; font-weight: 400;">
            <div>Total GST in Words:</div>
            <div>${escapeHtml(invoice.totalTaxInWords || 'Zero Rupees Only')}</div>
          </td>
          <td class="totals-label-col">Grand Total (INR)</td>
          <td class="totals-val-col">${escapeHtml(formatAmountNoSymbol(totals.grandTotalMinor))}</td>
        </tr>
      </table>

      <!-- Section F: GST Summary Table -->
      <table class="gst-summary-table">
        <thead>
          ${summaryHeaderHtml}
        </thead>
        <tbody>
          ${summaryBodyHtml}
          ${summaryTotalRowHtml}
        </tbody>
      </table>

      <!-- Section G & H: Bank Details + Terms & Signature -->
      <table class="bank-terms-table">
        <tr class="bank-row">
          <td colspan="2">
            <div>BANK DETAILS</div>
            <div>Bank Name : ${escapeHtml(bankDetails?.bankName || '—')}</div>
            <div>A/c Name   : ${escapeHtml(bankDetails?.accountHolderName || '—')}</div>
            <div>Bank A/c No. : ${escapeHtml(bankDetails?.accountNumber || '—')}</div>
            <div>RTGS/IFSC Code : ${escapeHtml(bankDetails?.ifsc || '—')}</div>
          </td>
        </tr>
        <tr>
          <td class="terms-col">
            <p class="terms-title">Terms &amp; Conditions :</p>
            ${termsHtml}
            ${invoice.notes ? `<div class="notes-compact"><strong>Notes:</strong> ${escapeHtml(invoice.notes)}</div>` : ''}
          </td>
          <td class="sign-col">
            <div class="sign-inner">
              <p class="sign-for">For, ${escapeHtml(businessDisplayName)}</p>
              <div class="sign-assets">
                ${
                  assets.stampDataUri && assets.stampDataUri !== assets.signatureDataUri
                    ? `<img class="stamp-img${assets.signatureDataUri ? '' : ' solo-asset'}" src="${assets.stampDataUri}" alt="Company Stamp" />`
                    : ''
                }
                ${
                  assets.signatureDataUri
                    ? `<img class="sign-img${assets.stampDataUri && assets.stampDataUri !== assets.signatureDataUri ? '' : ' solo-asset'}" src="${assets.signatureDataUri}" alt="Authorised Signature" />`
                    : ''
                }
              </div>
              <p class="sign-footer">(Authorised Signatory)</p>
            </div>
          </td>
        </tr>
      </table>
    </div>
  </div>
</body>
</html>`;
}
