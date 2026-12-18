'use client';

import React from 'react';
import type {
  GstInvoiceItem,
  GstPreviewDto,
  GstTaxComponent,
} from '../../../../lib/api/gst-invoice.types';
import type { GstStructuredPreviewData } from './GstInvoicePaper';
import GstLiveA4PreviewPanel from './GstLiveA4PreviewPanel';

export type { GstStructuredPreviewData } from './GstInvoicePaper';

export function mapPreviewDtoToStructuredData(dto: GstPreviewDto): GstStructuredPreviewData {
  const mappedItems: GstInvoiceItem[] = dto.items.map((it) => {
    const taxes: GstTaxComponent[] = [];
    if (it.cgstAmountMinor > 0 || it.cgstRateBps > 0) {
      taxes.push({ type: 'CGST', rateBps: it.cgstRateBps, amountMinor: it.cgstAmountMinor });
    }
    if (it.sgstAmountMinor > 0 || it.sgstRateBps > 0) {
      taxes.push({ type: 'SGST', rateBps: it.sgstRateBps, amountMinor: it.sgstAmountMinor });
    }
    if (it.igstAmountMinor > 0 || it.igstRateBps > 0) {
      taxes.push({ type: 'IGST', rateBps: it.igstRateBps, amountMinor: it.igstAmountMinor });
    }

    return {
      productId: null,
      type: 'PRODUCT',
      description: it.description,
      hsnSac: it.hsnSac,
      uom: it.uom ?? null,
      quantity: it.quantity,
      enteredUnitPriceMinor: it.enteredUnitPriceMinor,
      unitPriceMinor: it.unitPriceMinor,
      gstRateBps: it.gstRateBps,
      priceIncludesGst: it.priceIncludesGst,
      taxableAmountMinor: it.taxableAmountMinor,
      taxes,
      taxAmountMinor: it.taxAmountMinor,
      lineTotalMinor: it.lineTotalMinor,
    };
  });

  const totalTaxes: GstTaxComponent[] =
    Array.isArray(dto.totals.taxes) && dto.totals.taxes.length > 0
      ? dto.totals.taxes
      : [
          ...(dto.totals.cgstTotalMinor > 0
            ? [{ type: 'CGST', rateBps: 0, amountMinor: dto.totals.cgstTotalMinor }]
            : []),
          ...(dto.totals.sgstTotalMinor > 0
            ? [{ type: 'SGST', rateBps: 0, amountMinor: dto.totals.sgstTotalMinor }]
            : []),
          ...(dto.totals.igstTotalMinor > 0
            ? [{ type: 'IGST', rateBps: 0, amountMinor: dto.totals.igstTotalMinor }]
            : []),
        ];

  return {
    status: dto.invoice.status,
    invoiceNumber: dto.invoice.invoiceNumber,
    invoiceDate: dto.invoice.invoiceDate,
    dueDate: dto.invoice.dueDate,
    paymentTerms: dto.invoice.paymentTerms,
    placeOfSupply: dto.invoice.placeOfSupply,
    supplyType: dto.invoice.supplyType,
    business: dto.business,
    customer: dto.customer,
    bankDetails: dto.bankDetails,
    assets: dto.assets,
    items: mappedItems,
    totals: {
      subtotalMinor: dto.totals.subtotalMinor,
      discountMinor: dto.totals.discountMinor,
      taxableAmountMinor: dto.totals.taxableAmountMinor,
      taxes: totalTaxes,
      taxTotalMinor: dto.totals.taxTotalMinor,
      roundingMinor: dto.totals.roundingMinor,
      grandTotalMinor: dto.totals.grandTotalMinor,
      currency: 'INR',
      gstSummary: dto.gstSummary,
    },
    amountInWords: dto.invoice.amountInWords,
    totalTaxInWords: dto.invoice.totalTaxInWords,
    termsAndConditions: dto.invoice.termsAndConditions,
    notes: dto.invoice.notes,
    cancellationReason: dto.invoice.cancellationReason || null,
  };
}

export interface GstInvoicePreviewProps {
  data: GstStructuredPreviewData;
  title?: string;
  isCalculating?: boolean;
  isTotalsPending?: boolean;
  showToolbar?: boolean;
  numberUnavailableReason?: string | null;
}

export default function GstInvoicePreview({
  data,
  title = 'Live Bill Preview',
  isCalculating = false,
  isTotalsPending = false,
  showToolbar = true,
  numberUnavailableReason = null,
}: GstInvoicePreviewProps) {
  return (
    <GstLiveA4PreviewPanel
      data={data}
      title={title}
      isCalculating={isCalculating}
      isTotalsPending={isTotalsPending}
      showToolbar={showToolbar}
      numberUnavailableReason={numberUnavailableReason}
    />
  );
}
