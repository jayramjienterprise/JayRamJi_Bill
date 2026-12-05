import { Router } from 'express';
import multer from 'multer';
import { authenticate, requireBusiness } from '../../middleware/auth';
import { idempotency } from '../../middleware/idempotency';
import { validateRequest } from '../../middleware/requestValidator';
import {
  calculateGstPreview,
  cancelGstInvoice,
  createGstInvoiceDraft,
  deleteGstInvoiceDraft,
  finalizeGstInvoice,
  getGstInvoice,
  getGstInvoicePreview,
  getGstInvoiceRevisions,
  getNextGstInvoiceNumber,
  gstDocumentNotImplemented,
  listGstInvoices,
  listGstPayments,
  recordGstPayment,
  reverseGstPayment,
  updateGstInvoice,
  uploadGstPaymentProof,
} from './gst-invoice.controller';
import {
  calculateGstPreviewSchema,
  cancelGstInvoiceSchema,
  createGstInvoiceSchema,
  finalizeGstInvoiceSchema,
  idParamSchema,
  listGstInvoicesSchema,
  recordGstPaymentSchema,
  reverseGstPaymentSchema,
  updateGstInvoiceSchema,
} from './gst-invoice.validation';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.use(authenticate);
router.use(requireBusiness);

router.get('/number/next', getNextGstInvoiceNumber);
router.post('/calculate', validateRequest(calculateGstPreviewSchema), calculateGstPreview);

router.post('/', idempotency, validateRequest(createGstInvoiceSchema), createGstInvoiceDraft);
router.get('/', validateRequest(listGstInvoicesSchema), listGstInvoices);
router.get('/:id', validateRequest(idParamSchema), getGstInvoice);
router.get('/:id/preview', validateRequest(idParamSchema), getGstInvoicePreview);
router.get('/:id/revisions', validateRequest(idParamSchema), getGstInvoiceRevisions);
router.patch('/:id', idempotency, validateRequest(updateGstInvoiceSchema), updateGstInvoice);
router.delete('/:id', validateRequest(idParamSchema), deleteGstInvoiceDraft);

router.post('/:id/finalize', idempotency, validateRequest(finalizeGstInvoiceSchema), finalizeGstInvoice);
router.post('/:id/cancel', validateRequest(cancelGstInvoiceSchema), cancelGstInvoice);

// Explicitly deferred to Phase 6
router.get('/:id/download', validateRequest(idParamSchema), gstDocumentNotImplemented);
router.post('/:id/share', validateRequest(idParamSchema), gstDocumentNotImplemented);

// Payment routes
router.get('/:id/payments', validateRequest(idParamSchema), listGstPayments);
router.post('/:id/payments', idempotency, validateRequest(recordGstPaymentSchema), recordGstPayment);
router.post('/:id/payments/proof', validateRequest(idParamSchema), upload.single('file'), uploadGstPaymentProof);
router.post('/:id/payments/:paymentId/reverse', validateRequest(reverseGstPaymentSchema), reverseGstPayment);

export default router;
