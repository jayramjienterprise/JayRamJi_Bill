import { Router } from 'express';
import { authenticate, requireBusiness } from '../../middleware/auth';
import {
  authenticatedUploadRateLimiter,
  publicShareRateLimiter,
  publicUploadRateLimiter,
  uploadSessionStatusRateLimiter,
} from '../../middleware/rateLimiter';
import { createBoundedMulter } from '../../services/fileSecurity';
import {
  createUploadSession,
  getUploadSessionStatus,
  cancelUploadSession,
  getPublicUploadSession,
  uploadPublicProof,
  directProofUpload,
} from './upload-session.controller';

const upload = createBoundedMulter({
  purpose: 'PROOF',
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 10,
  maxFieldSizeBytes: 32 * 1024,
  maxParts: 15,
});

const router = Router();

// Public routes (Used by mobile phone scanning QR code)
router.get('/public/:token', publicShareRateLimiter, getPublicUploadSession);
router.post('/public/:token/upload', publicUploadRateLimiter, upload.single('file'), uploadPublicProof);

// Protected routes (Used by authenticated desktop/laptop billing user)
router.post('/', authenticate, requireBusiness, authenticatedUploadRateLimiter, createUploadSession);
router.get('/:id/status', authenticate, requireBusiness, uploadSessionStatusRateLimiter, getUploadSessionStatus);
router.post('/:id/cancel', authenticate, requireBusiness, cancelUploadSession);
router.post('/direct-upload', authenticate, requireBusiness, authenticatedUploadRateLimiter, upload.single('file'), directProofUpload);

export default router;
