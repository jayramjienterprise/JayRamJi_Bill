import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { authenticatedUploadRateLimiter } from '../../middleware/rateLimiter';
import { createBoundedMulter } from '../../services/fileSecurity';
import {
  uploadAsset,
  listAssets,
  activateAsset,
  deactivateAsset,
  updateAssetSignatureMode,
} from './asset.controller';

const router = Router();
const upload = createBoundedMulter({
  purpose: 'IMAGE_ONLY',
  maxFileSizeBytes: 5 * 1024 * 1024,
  maxFiles: 1,
  maxFields: 10,
  maxFieldSizeBytes: 32 * 1024,
  maxParts: 15,
});

// Apply auth & business context middleware globally to asset routes
router.use(authenticate);
router.use(requireBusiness);

// Write actions require OWNER or ADMIN roles. STAFF is view-only.
router.post('/', requireRole(['OWNER', 'ADMIN']), authenticatedUploadRateLimiter, upload.single('file'), uploadAsset);
router.patch('/:assetId/activate', requireRole(['OWNER', 'ADMIN']), activateAsset);
router.patch('/:assetId/deactivate', requireRole(['OWNER', 'ADMIN']), deactivateAsset);
router.patch('/:assetId/signature-mode', requireRole(['OWNER', 'ADMIN']), updateAssetSignatureMode);

// STAFF can read/list assets to render template previews
router.get('/', listAssets);

export default router;
