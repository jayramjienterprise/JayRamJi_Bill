import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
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
router.post('/', requireRole(['OWNER', 'ADMIN']), createPaymentAccount);
router.get('/:id', getPaymentAccount);
router.patch('/:id', requireRole(['OWNER', 'ADMIN']), updatePaymentAccount);
router.post('/:id/deactivate', requireRole(['OWNER', 'ADMIN']), deactivatePaymentAccount);
router.post('/:id/activate', requireRole(['OWNER', 'ADMIN']), activatePaymentAccount);

export default router;
