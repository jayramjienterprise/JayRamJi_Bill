import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { idempotency } from '../../middleware/idempotency';
import { authenticatedUploadRateLimiter, scannerUploadRateLimiter } from '../../middleware/rateLimiter';
import { createBoundedMulter } from '../../services/fileSecurity';
import { env } from '../../config/env';
import {
  listPurchases,
  getPurchase,
  createPurchase,
  cancelPurchase,
  checkDuplicateInvoice,
} from './purchase.controller';
import {
  receivePurchaseProducts,
  listPurchaseReceipts,
} from './receiving.controller';
import {
  recordPurchasePayment,
  listPurchasePayments,
} from './payment.controller';
import { getPurchaseDashboard } from './dashboard.controller';
import {
  extractBillDraft,
  parsePurchaseCsv,
  uploadPurchaseAttachment,
  deletePurchaseAttachment,
} from './automation.controller';
import { purchaseScannerController } from './scanner/purchaseScanner.controller';

const router = Router();
const maxScannerBytes = Math.min(env.PURCHASE_SCANNER_MAX_FILE_SIZE_MB || 15, 15) * 1024 * 1024;

const scannerBounded = createBoundedMulter({
  purpose: 'SCANNER',
  maxFileSizeBytes: maxScannerBytes,
  maxFiles: 1,
  maxFields: 20,
  maxFieldSizeBytes: 64 * 1024,
  maxParts: 25,
});

const attachmentBounded = createBoundedMulter({
  purpose: 'PROOF',
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 15,
  maxFieldSizeBytes: 64 * 1024,
  maxParts: 20,
});

const csvBounded = createBoundedMulter({
  purpose: 'CSV',
  maxFileSizeBytes: 2 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 10,
  maxFieldSizeBytes: 2 * 1024 * 1024,
  maxParts: 15,
});

const scannerUpload = (req: any, res: any, next: any) => {
  scannerBounded.fields([
    { name: 'file', maxCount: 1 },
    { name: 'billFile', maxCount: 1 },
  ])(req, res, (err: any) => {
    if (err) return next(err);
    if (req.files) {
      req.file = req.files['file']?.[0] || req.files['billFile']?.[0];
    }
    next();
  });
};

router.use(authenticate);
router.use(requireBusiness);

// Phase 3 — AI Purchase Bill Scanner -> PurchaseDraft Integration
router.post('/scanner/draft', scannerUploadRateLimiter, scannerUpload, (req, res, next) =>
  purchaseScannerController.createDraftHandler(req, res, next)
);
router.get('/scanner/drafts/:draftId', (req, res, next) =>
  purchaseScannerController.getDraftHandler(req, res, next)
);
router.patch('/scanner/drafts/:draftId', (req, res, next) =>
  purchaseScannerController.patchDraftHandler(req, res, next)
);
router.post('/scanner/drafts/:draftId/accept-calculated-total', requireRole(['OWNER', 'ADMIN']), (req, res, next) =>
  purchaseScannerController.acceptCalculatedTotalHandler(req, res, next)
);
router.post('/scanner/drafts/:draftId/confirm', (req, res, next) =>
  purchaseScannerController.confirmDraftHandler(req, res, next)
);

// Dashboards & Automation (Declared before :purchaseId)
router.get('/dashboard', getPurchaseDashboard);
router.get('/check-duplicate-invoice', checkDuplicateInvoice);
router.post('/extract-bill', scannerUploadRateLimiter, scannerBounded.single('billFile'), extractBillDraft);
router.post('/parse-csv', authenticatedUploadRateLimiter, csvBounded.single('csvFile'), parsePurchaseCsv);

router.get('/', listPurchases);
router.get('/:purchaseId', getPurchase);
router.post('/', createPurchase);
router.patch('/:purchaseId/cancel', requireRole(['OWNER', 'ADMIN']), cancelPurchase);

// Receiving & Inward Stock
router.post('/:purchaseId/receive', receivePurchaseProducts);
router.get('/:purchaseId/receipts', listPurchaseReceipts);

// Vendor Payments
router.post('/:purchaseId/payments', requireRole(['OWNER', 'ADMIN']), idempotency, recordPurchasePayment);
router.get('/:purchaseId/payments', listPurchasePayments);

// Attachments
router.post('/:purchaseId/attachments', authenticatedUploadRateLimiter, attachmentBounded.single('attachment'), uploadPurchaseAttachment);
router.delete('/:purchaseId/attachments/:attachmentId', requireRole(['OWNER', 'ADMIN']), deletePurchaseAttachment);

export default router;
