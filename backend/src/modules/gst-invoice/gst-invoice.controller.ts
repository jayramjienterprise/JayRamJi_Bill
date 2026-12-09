import { Request, Response, NextFunction } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { GstFinancialReconciliationService } from '../../services/GstFinancialReconciliationService';
import { GstInvoiceService } from './gst-invoice.service';

export async function getNextGstInvoiceNumber(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.getNextNumber(req.businessId!);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function checkGstInvoiceNumber(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { invoiceNumber, excludeInvoiceId } = req.query as {
      invoiceNumber?: string;
      excludeInvoiceId?: string;
    };
    const data = await GstInvoiceService.checkNumberAvailability(
      req.businessId!,
      invoiceNumber || '',
      excludeInvoiceId
    );
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstWorkspaceContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.getWorkspaceContext(req.businessId!);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function calculateGstPreview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.calculatePreview(req.businessId!, req.body);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function createGstInvoiceDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }

    const invoice = await GstInvoiceService.createDraft(req.businessId!, actorId, req.body);
    res.status(201).json({
      success: true,
      data: { invoice },
    });
  } catch (err) {
    next(err);
  }
}

export async function listGstInvoices(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const {
      search,
      status,
      paymentStatus,
      supplyType,
      financialYear,
      customerId,
      from,
      to,
      page,
      limit,
      sortBy,
      sortOrder,
    } = req.query as Record<string, string | undefined>;

    const data = await GstInvoiceService.listGstInvoices(req.businessId!, {
      search,
      status: status as any,
      paymentStatus: paymentStatus as any,
      supplyType: supplyType as any,
      financialYear,
      customerId,
      from,
      to,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      sortBy,
      sortOrder: sortOrder as 'asc' | 'desc' | undefined,
    });

    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function getGstInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const invoice = await GstInvoiceService.getGstInvoiceById(req.businessId!, req.params.id);
    res.status(200).json({
      success: true,
      data: { invoice },
    });
  } catch (err) {
    next(err);
  }
}

export async function getGstInvoicePreview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const preview = await GstInvoiceService.getGstInvoicePreview(req.businessId!, req.params.id);
    res.status(200).json({
      success: true,
      data: { preview },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateGstInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const actorName = (req.user as any)?.name || 'System User';

    const data = await GstInvoiceService.updateGstInvoice(
      req.businessId!,
      actorId,
      actorName,
      req.params.id,
      req.body
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteGstInvoiceDraft(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const data = await GstInvoiceService.deleteGstDraft(req.businessId!, actorId, req.params.id);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function finalizeGstInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const actorName = (req.user as any)?.name || 'System User';

    const data = await GstInvoiceService.finalizeGstInvoice(
      req.businessId!,
      actorId,
      actorName,
      req.params.id,
      req.body || {}
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function cancelGstInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const actorName = (req.user as any)?.name || 'System User';

    const data = await GstInvoiceService.cancelGstInvoice(
      req.businessId!,
      actorId,
      actorName,
      req.params.id,
      req.body.reason
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function getGstInvoiceRevisions(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.getRevisions(req.businessId!, req.params.id);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function listGstPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.listPayments(req.businessId!, req.params.id);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function recordGstPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const data = await GstInvoiceService.recordPayment(req.businessId!, actorId, req.params.id, req.body);
    res.status(201).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function reverseGstPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const data = await GstInvoiceService.reversePayment(
      req.businessId!,
      actorId,
      req.params.id,
      req.params.paymentId,
      req.body?.reason
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function uploadGstPaymentProof(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.uploadPaymentProof(req.businessId!, req.params.id, req.file);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function downloadGstInvoiceFile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const format = req.query.format === 'png' ? 'png' : 'pdf';
    const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';

    if (format === 'png') {
      const { pngBuffer, filename } = await GstInvoiceService.ensureGstInvoicePng(
        req.businessId!,
        req.params.id
      );
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(pngBuffer);
      return;
    }

    const artifact = await GstInvoiceService.ensureGstInvoicePdf(req.businessId!, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${artifact.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Gst-Template-Version', artifact.templateVersion);
    res.setHeader('X-Gst-Revision-Number', String(artifact.revisionNumber));
    res.status(200).send(artifact.pdfBuffer);
  } catch (err) {
    next(err);
  }
}

export async function retryGstPdfGeneration(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.retryPdfGeneration(
      req.businessId!,
      req.params.id,
      req.user?._id
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function enableGstShareLink(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.enableShareLink(
      req.businessId!,
      req.params.id,
      req.user?._id,
      req.body?.expiresAt ?? null
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function disableGstShareLink(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.disableShareLink(
      req.businessId!,
      req.params.id,
      req.user?._id
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function attachGstPaymentProof(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actorId = req.user?._id;
    if (!actorId) {
      return next(new AppError('Authenticated user is required', 401, 'UNAUTHORIZED'));
    }
    const data = await GstInvoiceService.attachPaymentProof(
      req.businessId!,
      actorId,
      req.params.id,
      req.params.paymentId,
      req.body.proof
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function getGstInvoiceReconciliation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstFinancialReconciliationService.reconcileGstInvoice(
      req.businessId!,
      req.params.id
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function auditGstReconciliation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const onlyDiscrepancies = req.query.onlyDiscrepancies === 'true';
    const data = await GstFinancialReconciliationService.auditBusinessGstInvoices(req.businessId!, {
      limit,
      onlyDiscrepancies,
    });
    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}
