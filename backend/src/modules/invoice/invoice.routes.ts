import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { idempotency } from '../../middleware/idempotency';
import { authenticatedUploadRateLimiter, privateDocumentRateLimiter } from '../../middleware/rateLimiter';
import { createBoundedMulter } from '../../services/fileSecurity';
import {
  createInvoiceDraft,
  getInvoice,
  updateInvoice,
  getInvoiceRevisions,
  deleteInvoiceDraft,
  listInvoices,
  calculatePreview,
  getInvoicePreviewData,
  finalizeInvoice,
  cancelInvoice,
  retrySnapshotGeneration,
  retryPdfGeneration,
  enableShareLink,
  disableShareLink,
  downloadInvoiceFile,
  listPayments,
  recordPayment,
  reversePayment,
  uploadPaymentProof,
  getNextInvoiceNumber,
  checkInvoiceNumberAvailability,
} from './invoice.controller';

const router = Router();
const upload = createBoundedMulter({
  purpose: 'PROOF',
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 10,
  maxFieldSizeBytes: 32 * 1024,
  maxParts: 15,
});

// Apply auth protection & tenancy context to all invoice endpoints
router.use(authenticate);
router.use(requireBusiness);

router.get('/number/next', getNextInvoiceNumber);
router.get('/number/check', checkInvoiceNumberAvailability);

router.post('/', createInvoiceDraft);
router.get('/', listInvoices);
router.post('/calculate', calculatePreview);
router.get('/:id', getInvoice);
router.get('/:id/preview', getInvoicePreviewData);
router.get('/:id/download', privateDocumentRateLimiter, downloadInvoiceFile);
router.get('/:id/revisions', getInvoiceRevisions);
router.patch('/:id', idempotency, updateInvoice);
router.delete('/:id', deleteInvoiceDraft);

router.post('/:id/finalize', idempotency, finalizeInvoice);
router.post('/:id/cancel', requireRole(['OWNER', 'ADMIN']), cancelInvoice);
router.post('/:id/documents/snapshot/retry', privateDocumentRateLimiter, retrySnapshotGeneration);
router.post('/:id/documents/pdf/retry', privateDocumentRateLimiter, retryPdfGeneration);

router.post('/:id/share', idempotency, enableShareLink);
router.post('/:id/share/disable', requireRole(['OWNER', 'ADMIN']), disableShareLink);
router.delete('/:id/share', requireRole(['OWNER', 'ADMIN']), disableShareLink);

// Payments endpoints
router.get('/:id/payments', listPayments);
router.post('/:id/payments', idempotency, recordPayment);
router.post('/:id/payments/proof', authenticatedUploadRateLimiter, upload.single('file'), uploadPaymentProof);
router.post('/:id/payments/:paymentId/reverse', requireRole(['OWNER', 'ADMIN']), reversePayment);

export default router;
