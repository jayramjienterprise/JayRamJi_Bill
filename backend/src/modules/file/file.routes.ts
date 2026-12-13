import { Router } from 'express';
import { authenticate, requireBusiness } from '../../middleware/auth';
import { privateDocumentRateLimiter } from '../../middleware/rateLimiter';
import {
  streamAuthorizedAsset,
  streamAuthorizedPaymentProof,
  streamAuthorizedPurchaseAttachment,
  streamAuthorizedScannerDraftSource,
  streamAuthorizedUploadSessionProof,
} from './file.controller';

const router = Router();

router.use(authenticate);
router.use(requireBusiness);
router.use(privateDocumentRateLimiter);

router.get('/assets/:assetId', streamAuthorizedAsset);
router.get('/proofs/:paymentId', streamAuthorizedPaymentProof);
router.get('/purchases/:purchaseId/attachments/:attachmentId', streamAuthorizedPurchaseAttachment);
router.get('/purchases/scanner-drafts/:draftId/source', streamAuthorizedScannerDraftSource);
router.get('/upload-sessions/:id/proof', streamAuthorizedUploadSessionProof);

export default router;
