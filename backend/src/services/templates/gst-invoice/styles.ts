/**
 * Print & PDF Stylesheet for Jay Ramji GST Invoice Template (PreTax Amount Approved DOCX Specification)
 * Reference: ./Jay_Ramji_GST_Invoice_PreTax_Amount(2).docx
 * Page: A4 Portrait (210mm x 297mm), Margins: 10mm top, 19mm right, 5mm bottom, 21mm left -> 170mm printable width.
 */
export const GST_PAGE_MARGINS = {
  topMm: 10,
  rightMm: 19,
  bottomMm: 5,
  leftMm: 21,
} as const;

export const GST_INVOICE_CSS = `
@page {
  size: A4 portrait;
  margin: ${GST_PAGE_MARGINS.topMm}mm ${GST_PAGE_MARGINS.rightMm}mm ${GST_PAGE_MARGINS.bottomMm}mm ${GST_PAGE_MARGINS.leftMm}mm;
}

* {
  box-sizing: border-box;
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}

html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #000000;
  font-family: 'Arial', 'Helvetica Neue', Helvetica, sans-serif;
  font-size: 9pt;
  line-height: 1.25;
}

.gst-doc {
  width: 170mm;
  margin: 0 auto;
  position: relative;
  color: #000000;
  background: #ffffff;
}

.gst-draft-watermark {
  position: fixed;
  top: 42%;
  left: 50%;
  transform: translate(-50%, -50%) rotate(-30deg);
  font-size: 38pt;
  font-weight: 700;
  color: rgba(180, 30, 30, 0.14);
  border: 3px solid rgba(180, 30, 30, 0.22);
  padding: 4mm 10mm;
  letter-spacing: 3px;
  pointer-events: none;
  z-index: 99;
  text-transform: uppercase;
  white-space: nowrap;
}

.gst-draft-banner {
  border: 1px solid #b45309;
  background: #fffbeb;
  color: #92400e;
  font-size: 7.5pt;
  font-weight: 700;
  text-align: center;
  padding: 1mm 2mm;
  margin-bottom: 1.5mm;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}

.gst-cancelled-banner {
  border: 1px solid #991b1b;
  background: #fef2f2;
  color: #991b1b;
  font-size: 7.5pt;
  font-weight: 700;
  text-align: center;
  padding: 1mm 2mm;
  margin-bottom: 1.5mm;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}

table {
  border-collapse: collapse;
  width: 170mm;
  table-layout: fixed;
}

td, th {
  border: 1px solid #000000;
  vertical-align: middle;
  color: #000000;
  font-family: 'Arial', 'Helvetica Neue', Helvetica, sans-serif;
  overflow-wrap: break-word;
  word-wrap: break-word;
}

/* Section A: Company Header (DOCX TBL 0: H=28.7mm, logo 41.13mm, details 127.02mm) */
.header-table td {
  padding: 0.7mm 1.4mm;
  vertical-align: middle;
}

.header-main-cell {
  min-height: 28.5mm;
}

.header-inner {
  width: 100%;
  border-collapse: collapse;
}

.header-inner td {
  border: none;
  padding: 0;
}

.logo-col {
  width: 41mm;
  vertical-align: middle;
  text-align: center;
  padding-right: 1.5mm !important;
}

.logo-img {
  max-width: 36.1mm;
  max-height: 23.65mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: inline-block;
  vertical-align: middle;
}

.company-col {
  vertical-align: middle;
  text-align: center;
}

.company-name {
  margin: 0;
  font-size: 22pt;
  font-weight: 700;
  line-height: 1.08;
  text-transform: uppercase;
  letter-spacing: 0.2px;
}

.company-name.long-name {
  font-size: 16.5pt;
}

.company-tagline {
  margin: 0.4mm 0 0 0;
  font-size: 10pt;
  font-weight: 700;
  line-height: 1.15;
  text-transform: uppercase;
}

.company-address {
  margin: 0.45mm 0 0 0;
  font-size: 8pt;
  font-weight: 700;
  line-height: 1.18;
}

.company-contact {
  margin: 0.25mm 0 0 0;
  font-size: 8pt;
  font-weight: 700;
  line-height: 1.18;
}

/* Section B: TAX INVOICE Heading (DOCX TBL 0 R1: H=4.99mm, 10pt bold) */
.tax-title-row td {
  border-top: none;
  text-align: center;
  font-size: 10pt;
  font-weight: 700;
  height: 5mm;
  padding: 0.55mm 2mm;
  letter-spacing: 0.3px;
}

/* Section C: BILL TO & Invoice Info (DOCX TBL 1: 102mm + 68mm) */
.party-table td {
  border-top: none;
  padding: 1.1mm 1.5mm;
  font-size: 9pt;
  line-height: 1.22;
  vertical-align: top;
}

.party-left {
  width: 102mm;
  vertical-align: middle !important;
}

.party-right {
  width: 68mm;
}

.bill-to-label {
  font-weight: 400;
  margin-bottom: 0;
}

.bill-to-indent {
  padding-left: 8mm;
}

.customer-name {
  font-weight: 400;
}

.meta-line {
  margin: 0;
  font-weight: 700;
}

.meta-line-regular {
  margin: 0;
  font-weight: 400;
}

.payment-terms-heading {
  margin: 0;
  font-weight: 700;
}

.payment-terms-value {
  margin: 0;
  font-weight: 400;
}

/* Section D: 7-Column Item Table */
.items-table {
  border-top: none;
}

.items-table thead {
  display: table-header-group;
}

.items-table tr {
  page-break-inside: avoid;
  break-inside: avoid;
}

.items-table th {
  background-color: #E7E7E7;
  font-size: 9pt;
  font-weight: 700;
  padding: 0.9mm 1.1mm;
  border-top: none;
}

.items-table td {
  font-size: 9pt;
  line-height: 1.18;
  padding: 0.55mm 1.1mm;
  min-height: 5.5mm;
}

.items-table tr.item-data-row {
  height: 5.6mm;
}

.items-table tr.item-filler-row td {
  height: 5.6mm;
  padding: 0 1.1mm;
}

.col-no {
  width: 9mm;
  text-align: center;
}

.col-desc {
  width: 71mm;
  text-align: left;
  white-space: pre-wrap;
}

.col-hsn {
  width: 18mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.col-hsn-head {
  white-space: nowrap;
}

.col-qty {
  width: 10mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.col-rate {
  width: 20mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.col-gst {
  width: 15mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.col-amt {
  width: 27mm;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.totals-and-footer-group {
  page-break-inside: avoid;
  break-inside: avoid;
}

/* Section E: Amount in Words + Totals */
.totals-table td {
  border-top: none;
  padding: 0.9mm 1.8mm;
  font-size: 9pt;
  line-height: 1.22;
}

.words-col {
  width: 102mm;
  vertical-align: middle;
}

.totals-label-col {
  width: 41.45mm;
  vertical-align: middle;
}

.totals-val-col {
  width: 26.55mm;
  text-align: right;
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
}

.words-bold {
  font-weight: 700;
}

.grand-total-row td {
  background-color: #D9D9D9;
  font-weight: 700;
  padding: 0.95mm 1.8mm;
}

/* Section F: GST Summary Table */
.gst-summary-table th {
  background-color: #E7E7E7;
  font-size: 9pt;
  font-weight: 700;
  padding: 0.85mm 1.4mm;
  border-top: none;
}

.gst-summary-table td {
  font-size: 9pt;
  padding: 0.85mm 1.4mm;
  font-variant-numeric: tabular-nums;
}

.gst-summary-total td {
  font-weight: 400;
}

/* Section G: Bank Details & Section H: Terms + Signature */
.bank-terms-table td {
  border-top: none;
  padding: 1.1mm 2mm;
  font-size: 9pt;
  line-height: 1.22;
}

.bank-row td {
  vertical-align: middle;
}

.terms-col {
  width: 102mm;
  vertical-align: top;
}

.terms-title {
  margin: 0 0 0.5mm 0;
  font-weight: 400;
}

.terms-list {
  margin: 0;
  padding-left: 4.5mm;
}

.terms-list li {
  margin-bottom: 0.3mm;
}

.notes-compact {
  margin-top: 1.2mm;
  font-size: 8.5pt;
}

.sign-col {
  width: 68mm;
  vertical-align: top;
}

.sign-inner {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 31mm;
}

.sign-for {
  text-align: left;
  font-weight: 400;
  margin: 0;
}

.sign-assets {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3mm;
  min-height: 22mm;
  margin: 1mm 0;
}

.sign-img {
  max-width: 34mm;
  max-height: 21mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.stamp-img {
  max-width: 26mm;
  max-height: 21mm;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}

.sign-img.solo-asset,
.stamp-img.solo-asset {
  max-width: 58mm;
  max-height: 22mm;
}

.sign-footer {
  text-align: left;
  font-weight: 400;
  margin: 0;
}
`;
