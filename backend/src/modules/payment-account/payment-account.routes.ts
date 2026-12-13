import { Router } from 'express';
import { authenticate, requireBusiness, requireOptionalSensitiveReauth, requireRole } from '../../middleware/auth';
import { sensitiveMutationRateLimiter } from '../../middleware/rateLimiter';
import {
  listPaymentAccounts,
  getPaymentAccount,
  createPaymentAccount,
  updatePaymentAccount,
  deactivatePaymentAccount,
  activatePaymentAccount,
} from './payment-account.controller';

const router = Router();

// Apply auth & business context middleware to all payment account endpoints
router.use(authenticate);
router.use(requireBusiness);

router.get('/', listPaymentAccounts);
router.post('/', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, createPaymentAccount);
router.get('/:id', getPaymentAccount);
router.patch('/:id', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, updatePaymentAccount);
router.post('/:id/deactivate', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, deactivatePaymentAccount);
router.post('/:id/activate', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, activatePaymentAccount);

export default router;
