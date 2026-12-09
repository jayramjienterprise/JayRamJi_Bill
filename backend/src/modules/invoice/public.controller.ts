import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { Invoice } from '../../database/models/Invoice';
import { Asset } from '../../database/models/Asset';
import { AppError } from '../../middleware/errorHandler';
import { DocumentGenerationService } from '../../services/DocumentGenerationService';
import { GstInvoiceService } from '../gst-invoice/gst-invoice.service';
import { fetchTrustedDocumentBuffer, sanitizeDownloadFilename } from '../../services/PdfSecurityHelper';

async function resolveInvoiceAssets(invoice: any) {
  let assetData = invoice.assetSnapshot;
  if (!assetData || (!assetData.logo && !assetData.stamp && !assetData.signature)) {
    const activeAssets = await Asset.find({ businessId: invoice.businessId, active: true });
    const logo = activeAssets.find((a) => a.type === 'LOGO');
    const stamp = activeAssets.find((a) => a.type === 'STAMP');
    const signature = activeAssets.find((a) => a.type === 'SIGNATURE');

    assetData = {
      logo: logo ? { assetId: logo._id, cloudinaryPublicId: logo.cloudinaryPublicId, secureUrl: logo.secureUrl } : null,
      stamp: stamp ? { assetId: stamp._id, cloudinaryPublicId: stamp.cloudinaryPublicId, secureUrl: stamp.secureUrl } : null,
      signature: signature ? { assetId: signature._id, cloudinaryPublicId: signature.cloudinaryPublicId, secureUrl: signature.secureUrl } : null,
    };
  }
  return assetData;
}

function buildPublicRenderData(invoice: any, assetData: any) {
  const formattedItems = invoice.items.map((item: any, index: number) => ({
    serialNumber: index + 1,
    description: item.description,
    uom: item.uom || 'Unit',
    quantity: item.quantity,
    unitPrice: item.unitPriceMinor / 100,
    amount: (item.quantity * item.unitPriceMinor) / 100,
    taxAmount: (item.taxAmountMinor || 0) / 100,
    lineTotal: (item.lineTotalMinor || (item.quantity * item.unitPriceMinor)) / 100,
    type: item.type,
    section: item.section,
  }));

  const formattedTotals = {
    subtotal: (invoice.totals.subtotalMinor || 0) / 100,
    discount: (invoice.totals.discountMinor || 0) / 100,
    taxableAmount: (invoice.totals.taxableAmountMinor || 0) / 100,
    taxes: (invoice.totals.taxes || []).map((t: any) => ({
      type: t.type,
      rateBps: t.rateBps,
      amount: (t.amountMinor || 0) / 100,
    })),
    taxTotal: (invoice.totals.taxTotalMinor || 0) / 100,
    rounding: (invoice.totals.roundingMinor || 0) / 100,
    grandTotal: (invoice.totals.grandTotalMinor || 0) / 100,
    currency: invoice.totals.currency || 'INR',
  };

  return {
    invoice: {
      id: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      amountInWords: invoice.amountInWords,
      paymentTerms: invoice.paymentTerms,
      notes: invoice.notes,
    },
    business: invoice.businessSnapshot || {},
    customer: invoice.customerSnapshot || {},
    items: formattedItems,
    totals: formattedTotals,
    assets: assetData || invoice.assetSnapshot || { logo: null, stamp: null, signature: null },
  };
}

export async function getPublicInvoice(req: Request, res: Response, next: NextFunction) {
  try {
    const { token } = req.params;
    if (!token) {
      return next(new AppError('Token is required', 400, 'VALIDATION_ERROR'));
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const invoice = await Invoice.findOne({
      'publicAccess.tokenHash': tokenHash,
      'publicAccess.enabled': true,
    });

    if (!invoice) {
      return next(new AppError('Public invoice not found or link disabled', 404, 'PUBLIC_INVOICE_NOT_FOUND'));
    }

    if (invoice.publicAccess.expiresAt && new Date() > invoice.publicAccess.expiresAt) {
      return next(new AppError('This bill link has expired', 400, 'PUBLIC_LINK_EXPIRED'));
    }

    if (invoice.invoiceType === 'GST') {
      const gstPublicData = await GstInvoiceService.getPublicGstInvoiceData(token);
      res.status(200).json({
        success: true,
        data: gstPublicData,
      });
      return;
    }

    const assetData = await resolveInvoiceAssets(invoice);

    res.status(200).json({
      success: true,
      data: {
        invoice: {
          id: invoice._id.toString(),
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          business: invoice.businessSnapshot,
          customer: invoice.customerSnapshot,
          items: invoice.items,
          totals: invoice.totals,
          amountInWords: invoice.amountInWords,
          paymentTerms: invoice.paymentTerms,
          notes: invoice.notes,
          assets: assetData,
          status: invoice.status,
          snapshotUrl: `/api/public/invoices/${token}/png`,
          pdfUrl: `/api/public/invoices/${token}/pdf`,
          currency: invoice.currency,
        },
      },
    });
  } catch (err: any) {
    next(err);
  }
}

export async function downloadPublicInvoicePdf(req: Request, res: Response, next: NextFunction) {
  try {
    const { token } = req.params;
    if (!token) {
      return next(new AppError('Token is required', 400, 'VALIDATION_ERROR'));
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const invoice = await Invoice.findOne({
      'publicAccess.tokenHash': tokenHash,
      'publicAccess.enabled': true,
    });

    if (!invoice) {
      return next(new AppError('Public invoice not found or link disabled', 404, 'PUBLIC_INVOICE_NOT_FOUND'));
    }

    if (invoice.publicAccess.expiresAt && new Date() > invoice.publicAccess.expiresAt) {
      return next(new AppError('This bill link has expired', 400, 'PUBLIC_LINK_EXPIRED'));
    }

    if (invoice.invoiceType === 'GST') {
      const artifact = await GstInvoiceService.downloadPublicGstPdf(token);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${artifact.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(artifact.pdfBuffer);
      return;
    }

    const safeFilename = sanitizeDownloadFilename(
      `Invoice-${invoice.invoiceNumber || 'bill'}.pdf`,
      'Invoice-bill.pdf'
    );

    let pdfBuffer: Buffer | null = null;
    if (invoice.pdf?.secureUrl) {
      pdfBuffer = await fetchTrustedDocumentBuffer(invoice.pdf.secureUrl);
    }

    if (!pdfBuffer) {
      const assetData = await resolveInvoiceAssets(invoice);
      const renderData = buildPublicRenderData(invoice, assetData);
      const generated = await DocumentGenerationService.generateBuffers(renderData as any);
      pdfBuffer = generated.pdfBuffer;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pdfBuffer);
  } catch (err: any) {
    next(err);
  }
}

export async function downloadPublicInvoicePng(req: Request, res: Response, next: NextFunction) {
  try {
    const { token } = req.params;
    if (!token) {
      return next(new AppError('Token is required', 400, 'VALIDATION_ERROR'));
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const invoice = await Invoice.findOne({
      'publicAccess.tokenHash': tokenHash,
      'publicAccess.enabled': true,
    });

    if (!invoice) {
      return next(new AppError('Public invoice not found or link disabled', 404, 'PUBLIC_INVOICE_NOT_FOUND'));
    }

    if (invoice.publicAccess.expiresAt && new Date() > invoice.publicAccess.expiresAt) {
      return next(new AppError('This bill link has expired', 400, 'PUBLIC_LINK_EXPIRED'));
    }

    if (invoice.invoiceType === 'GST') {
      const { pngBuffer, filename } = await GstInvoiceService.downloadPublicGstPng(token);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(pngBuffer);
      return;
    }

    const safeFilename = sanitizeDownloadFilename(
      `Invoice-${invoice.invoiceNumber || 'bill'}.png`,
      'Invoice-bill.png'
    );

    let pngBuffer: Buffer | null = null;
    if (invoice.snapshot?.secureUrl) {
      pngBuffer = await fetchTrustedDocumentBuffer(invoice.snapshot.secureUrl);
    }

    if (!pngBuffer) {
      const assetData = await resolveInvoiceAssets(invoice);
      const renderData = buildPublicRenderData(invoice, assetData);
      const generated = await DocumentGenerationService.generateBuffers(renderData as any);
      pngBuffer = generated.pngBuffer;
    }

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pngBuffer);
  } catch (err: any) {
    next(err);
  }
}
