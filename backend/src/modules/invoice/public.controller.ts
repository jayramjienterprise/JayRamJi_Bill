import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { Invoice } from '../../database/models/Invoice';
import { Asset } from '../../database/models/Asset';
import { AppError } from '../../middleware/errorHandler';
import { DocumentGenerationService } from '../../services/DocumentGenerationService';
import { GstInvoiceService } from '../gst-invoice/gst-invoice.service';
import { fetchTrustedDocumentBuffer, fetchTrustedImageAsDataUri, sanitizeDownloadFilename } from '../../services/PdfSecurityHelper';
import { acquireDistributedRenderLock, releaseDistributedRenderLock } from '../../services/pdfDistributedLock';

const inFlightNormalPublicJobs = new Map<string, Promise<{ pdfBuffer: Buffer; pngBuffer: Buffer }>>();

async function getOrRenderNormalPublicArtifacts(invoice: any): Promise<{ pdfBuffer: Buffer; pngBuffer: Buffer }> {
  const rev = invoice.revisionNumber || 1;
  const key = `${invoice.businessId.toString()}:${invoice._id.toString()}:rev-${rev}`;
  if (inFlightNormalPublicJobs.has(key)) {
    return inFlightNormalPublicJobs.get(key)!;
  }

  const job = (async () => {
    const distLockKey = `norm-pub:${key}`;
    const lock = await acquireDistributedRenderLock({
      lockKey: distLockKey,
      businessId: invoice.businessId.toString(),
      entityId: invoice._id.toString(),
      revisionNumber: rev,
    });
    if (!lock.acquired) {
      throw new AppError(
        'Document rendering is currently in progress. Please retry in a few seconds.',
        503,
        'PDF_RENDERER_BUSY'
      );
    }
    try {
      const assetData = await resolveInvoiceAssets(invoice);
      const renderData = buildPublicRenderData(invoice, assetData);
      return await DocumentGenerationService.generateBuffers(renderData as any);
    } finally {
      await releaseDistributedRenderLock(distLockKey, lock.ownerToken);
    }
  })().finally(() => {
    inFlightNormalPublicJobs.delete(key);
  });

  inFlightNormalPublicJobs.set(key, job);
  return job;
}

function sanitizePublicAssetsForJson(assetData: any, token: string) {
  const encodedToken = encodeURIComponent(token);
  const sanitizeOne = (item: any, kind: 'logo' | 'stamp' | 'signature') => {
    if (!item?.secureUrl) return null;
    if (String(item.secureUrl).includes('/authenticated/')) {
      return {
        secureUrl: `/api/public/invoices/${encodedToken}/asset/${kind}`,
      };
    }
    return {
      secureUrl: item.secureUrl,
    };
  };
  return {
    logo: sanitizeOne(assetData?.logo, 'logo'),
    stamp: sanitizeOne(assetData?.stamp, 'stamp'),
    signature: sanitizeOne(assetData?.signature, 'signature'),
  };
}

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
    uom: typeof item.uom === 'string' && item.uom.trim() ? item.uom.trim() : null,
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

    if (invoice.status === 'DRAFT') {
      return next(new AppError('Draft invoices cannot be accessed publicly', 400, 'INVOICE_NOT_EDITABLE'));
    }

    if (invoice.invoiceType === 'GST') {
      const gstPublicData = await GstInvoiceService.getPublicGstInvoiceData(token);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.status(200).json({
        success: true,
        data: gstPublicData,
      });
      return;
    }

    const assetData = await resolveInvoiceAssets(invoice);
    const safeAssets = sanitizePublicAssetsForJson(assetData, token);

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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
          assets: safeAssets,
          status: invoice.status,
          snapshotUrl: `/api/public/invoices/${encodeURIComponent(token)}/png`,
          pdfUrl: `/api/public/invoices/${encodeURIComponent(token)}/pdf`,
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

    if (invoice.status === 'DRAFT') {
      return next(new AppError('Draft invoices cannot be accessed publicly', 400, 'INVOICE_NOT_EDITABLE'));
    }

    if (invoice.invoiceType === 'GST') {
      const artifact = await GstInvoiceService.downloadPublicGstPdf(token);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${artifact.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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
      const generated = await getOrRenderNormalPublicArtifacts(invoice);
      pdfBuffer = generated.pdfBuffer;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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

    if (invoice.status === 'DRAFT') {
      return next(new AppError('Draft invoices cannot be accessed publicly', 400, 'INVOICE_NOT_EDITABLE'));
    }

    if (invoice.invoiceType === 'GST') {
      const { pngBuffer, filename } = await GstInvoiceService.downloadPublicGstPng(token);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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
      const generated = await getOrRenderNormalPublicArtifacts(invoice);
      pngBuffer = generated.pngBuffer;
    }

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(pngBuffer);
  } catch (err: any) {
    next(err);
  }
}

export async function downloadPublicInvoiceAsset(req: Request, res: Response, next: NextFunction) {
  try {
    const { token, kind } = req.params;
    if (!token || !['logo', 'stamp', 'signature'].includes(String(kind))) {
      return next(new AppError('Invalid public invoice asset request', 400, 'VALIDATION_ERROR'));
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

    if (invoice.status === 'DRAFT') {
      return next(new AppError('Draft invoices cannot be accessed publicly', 400, 'INVOICE_NOT_EDITABLE'));
    }

    const assetData = await resolveInvoiceAssets(invoice);
    const assetEntry = (assetData as any)?.[kind];
    if (!assetEntry?.secureUrl) {
      return next(new AppError('Asset not found on shared invoice', 404, 'ASSET_NOT_FOUND'));
    }

    const dataUri = await fetchTrustedImageAsDataUri(String(assetEntry.secureUrl), kind);
    if (!dataUri) {
      return next(new AppError('Asset image unavailable', 404, 'ASSET_NOT_FOUND'));
    }

    const match = dataUri.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) {
      return next(new AppError('Asset image format invalid', 502, 'ASSET_FETCH_FAILED'));
    }

    const contentType = match[1];
    const buffer = Buffer.from(match[2], 'base64');

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${kind}.png"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(buffer);
  } catch (err: any) {
    next(err);
  }
}
