import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { analyticsExportRateLimiter } from '../../middleware/rateLimiter';
import { validateRequest } from '../../middleware/requestValidator';
import {
  exportGstAnalyticsCsv,
  getGstAnalyticsOverview,
  getGstCustomerReport,
  getGstHsnSacReport,
  getGstInvoiceRegister,
  getGstOutstandingReport,
  getGstPaymentAccounts,
  getGstPaymentModes,
  getGstPaymentTrend,
  getGstProductReport,
  getGstRateBreakdown,
  getGstReconciliationSummary,
  getGstSalesTrend,
  getGstTaxBreakdown,
} from './gst-analytics.controller';
import { gstAnalyticsExportSchema, gstAnalyticsQuerySchema } from './gst-analytics.validation';

const router = Router();

router.use(authenticate);
router.use(requireBusiness);

// Analytics & financial reports accessible to active workspace members; exports and reconciliation audit guarded appropriately
router.get('/overview', validateRequest(gstAnalyticsQuerySchema), getGstAnalyticsOverview);
router.get('/sales-trend', validateRequest(gstAnalyticsQuerySchema), getGstSalesTrend);
router.get('/tax-breakdown', validateRequest(gstAnalyticsQuerySchema), getGstTaxBreakdown);
router.get('/gst-rates', validateRequest(gstAnalyticsQuerySchema), getGstRateBreakdown);
router.get('/hsn-sac', validateRequest(gstAnalyticsQuerySchema), getGstHsnSacReport);
router.get('/payment-trend', validateRequest(gstAnalyticsQuerySchema), getGstPaymentTrend);
router.get('/payment-modes', validateRequest(gstAnalyticsQuerySchema), getGstPaymentModes);
router.get('/payment-accounts', validateRequest(gstAnalyticsQuerySchema), getGstPaymentAccounts);
router.get('/customers', validateRequest(gstAnalyticsQuerySchema), getGstCustomerReport);
router.get('/products', validateRequest(gstAnalyticsQuerySchema), getGstProductReport);
router.get('/outstanding', validateRequest(gstAnalyticsQuerySchema), getGstOutstandingReport);
router.get('/invoice-register', validateRequest(gstAnalyticsQuerySchema), getGstInvoiceRegister);
router.get('/reconciliation-summary', requireRole(['OWNER', 'ADMIN']), getGstReconciliationSummary);
router.get('/export', analyticsExportRateLimiter, validateRequest(gstAnalyticsExportSchema), exportGstAnalyticsCsv);

export default router;
