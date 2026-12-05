import { Request, Response, NextFunction } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { GstInvoiceService } from './gst-invoice.service';

export async function getNextGstInvoiceNumber(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await GstInvoiceService.getNextNumber(req.businessId!);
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

export function gstDocumentNotImplemented(_req: Request, _res: Response, next: NextFunction): void {
  next(
    new AppError(
      'GST invoice PDF download and public sharing are scheduled for Phase 6 and are not enabled yet',
      501,
      'GST_PDF_NOT_AVAILABLE'
    )
  );
}
