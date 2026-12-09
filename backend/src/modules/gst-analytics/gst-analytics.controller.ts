import { Request, Response, NextFunction } from 'express';
import GstAnalyticsService, {
  GstAnalyticsFilters,
  GstExportReportType,
} from './gst-analytics.service';

function extractFilters(req: Request): GstAnalyticsFilters {
  const q = req.query;
  return {
    preset: q.preset as string | undefined,
    from: q.from as string | undefined,
    to: q.to as string | undefined,
    groupBy: q.groupBy as string | undefined,
    financialYear: q.financialYear as string | undefined,
    supplyType: q.supplyType as GstAnalyticsFilters['supplyType'],
    paymentStatus: q.paymentStatus as GstAnalyticsFilters['paymentStatus'],
    paymentMode: q.paymentMode as GstAnalyticsFilters['paymentMode'],
    accountId: q.accountId as string | undefined,
    customerId: q.customerId as string | undefined,
    status: q.status as GstAnalyticsFilters['status'],
    search: q.search as string | undefined,
    sortBy: q.sortBy as string | undefined,
    sortOrder: q.sortOrder as GstAnalyticsFilters['sortOrder'],
    page: q.page ? Number(q.page) : undefined,
    limit: q.limit ? Number(q.limit) : undefined,
    basis: q.basis as GstAnalyticsFilters['basis'],
    dueStatus: q.dueStatus as GstAnalyticsFilters['dueStatus'],
    agingAsOf: q.agingAsOf as string | undefined,
    gstRateBps: q.gstRateBps !== undefined ? Number(q.gstRateBps) : undefined,
    itemType: q.itemType as GstAnalyticsFilters['itemType'],
  };
}

export async function getGstAnalyticsOverview(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getOverview(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstSalesTrend(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getSalesTrend(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstTaxBreakdown(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getTaxBreakdown(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstRateBreakdown(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getGstRateBreakdown(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstHsnSacReport(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getHsnSacReport(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstPaymentTrend(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getPaymentTrend(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstPaymentModes(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getPaymentModes(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstPaymentAccounts(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getPaymentAccounts(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstCustomerReport(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getCustomerReport(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstProductReport(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getProductReport(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstOutstandingReport(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getOutstandingReport(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstInvoiceRegister(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getInvoiceRegister(req.businessId!, extractFilters(req));
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getGstReconciliationSummary(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await GstAnalyticsService.getReconciliationSummary(req.businessId!);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function exportGstAnalyticsCsv(req: Request, res: Response, next: NextFunction) {
  try {
    const reportType = req.query.reportType as GstExportReportType;
    const result = await GstAnalyticsService.exportCsv(
      req.businessId!,
      reportType,
      extractFilters(req)
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(result.csv);
  } catch (err) {
    next(err);
  }
}
