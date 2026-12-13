import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { idempotency } from '../../middleware/idempotency';
import { validateRequest } from '../../middleware/requestValidator';
import { authenticatedUploadRateLimiter, privateDocumentRateLimiter } from '../../middleware/rateLimiter';
import { createBoundedMulter } from '../../services/fileSecurity';
import {
  attachGstPaymentProof,
  auditGstReconciliation,
  calculateGstPreview,
  cancelGstInvoice,
  createGstInvoiceDraft,
  deleteGstInvoiceDraft,
  disableGstShareLink,
  downloadGstInvoiceFile,
  enableGstShareLink,
  finalizeGstInvoice,
  getGstInvoice,
  getGstInvoicePreview,
  getGstInvoiceReconciliation,
  getGstInvoiceRevisions,
  getGstWorkspaceContext,
  getNextGstInvoiceNumber,
  checkGstInvoiceNumber,
  listGstInvoices,
  listGstPayments,
  recordGstPayment,
  retryGstPdfGeneration,
  reverseGstPayment,
  updateGstInvoice,
  uploadGstPaymentProof,
} from './gst-invoice.controller';
import {
  attachGstPaymentProofSchema,
  auditGstReconciliationSchema,
  calculateGstPreviewSchema,
  cancelGstInvoiceSchema,
  createGstInvoiceSchema,
  downloadGstInvoiceSchema,
  finalizeGstInvoiceSchema,
  idParamSchema,
  listGstInvoicesSchema,
  recordGstPaymentSchema,
  reverseGstPaymentSchema,
  shareGstInvoiceSchema,
  updateGstInvoiceSchema,
} from './gst-invoice.validation';

const router = Router();
const upload = createBoundedMulter({
  purpose: 'PROOF',
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 10,
  maxFieldSizeBytes: 32 * 1024,
  maxParts: 15,
});

router.use(authenticate);
router.use(requireBusiness);

router.get('/number/next', getNextGstInvoiceNumber);
router.get('/number/check', checkGstInvoiceNumber);
router.get('/workspace-context', getGstWorkspaceContext);
router.get('/reconciliation', requireRole(['OWNER', 'ADMIN']), validateRequest(auditGstReconciliationSchema), auditGstReconciliation);
router.post('/calculate', validateRequest(calculateGstPreviewSchema), calculateGstPreview);

router.post('/', idempotency, validateRequest(createGstInvoiceSchema), createGstInvoiceDraft);
router.get('/', validateRequest(listGstInvoicesSchema), listGstInvoices);
router.get('/:id', validateRequest(idParamSchema), getGstInvoice);
router.get('/:id/preview', validateRequest(idParamSchema), getGstInvoicePreview);
router.get('/:id/reconciliation', validateRequest(idParamSchema), getGstInvoiceReconciliation);
router.get('/:id/revisions', validateRequest(idParamSchema), getGstInvoiceRevisions);
router.patch('/:id', idempotency, validateRequest(updateGstInvoiceSchema), updateGstInvoice);
router.delete('/:id', validateRequest(idParamSchema), deleteGstInvoiceDraft);

router.post('/:id/finalize', idempotency, validateRequest(finalizeGstInvoiceSchema), finalizeGstInvoice);
router.post('/:id/cancel', requireRole(['OWNER', 'ADMIN']), validateRequest(cancelGstInvoiceSchema), cancelGstInvoice);

// Phase 6: PDF download, retry, and public share management
router.get('/:id/download', privateDocumentRateLimiter, validateRequest(downloadGstInvoiceSchema), downloadGstInvoiceFile);
router.post('/:id/documents/pdf/retry', privateDocumentRateLimiter, validateRequest(idParamSchema), retryGstPdfGeneration);
router.post('/:id/share', idempotency, validateRequest(shareGstInvoiceSchema), enableGstShareLink);
router.post('/:id/share/disable', requireRole(['OWNER', 'ADMIN']), validateRequest(idParamSchema), disableGstShareLink);
router.delete('/:id/share', requireRole(['OWNER', 'ADMIN']), validateRequest(idParamSchema), disableGstShareLink);

// Payment routes
router.get('/:id/payments', validateRequest(idParamSchema), listGstPayments);
router.post('/:id/payments', idempotency, validateRequest(recordGstPaymentSchema), recordGstPayment);
router.post('/:id/payments/proof', authenticatedUploadRateLimiter, validateRequest(idParamSchema), upload.single('file'), uploadGstPaymentProof);
router.patch(
  '/:id/payments/:paymentId/proof',
  idempotency,
  validateRequest(attachGstPaymentProofSchema),
  attachGstPaymentProof
);
router.post(
  '/:id/payments/:paymentId/reverse',
  requireRole(['OWNER', 'ADMIN']),
  idempotency,
  validateRequest(reverseGstPaymentSchema),
  reverseGstPayment
);

export default router;
