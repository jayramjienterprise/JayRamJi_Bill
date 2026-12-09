import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import {
  listVendors,
  getVendor,
  createVendor,
  updateVendor,
  toggleVendorStatus,
} from './vendor.controller';
import { listVendorPayments } from './payment.controller';

const router = Router();

router.use(authenticate);
router.use(requireBusiness);

router.get('/', listVendors);
router.get('/:vendorId', getVendor);
router.get('/:vendorId/payments', listVendorPayments);
router.post('/', requireRole(['OWNER', 'ADMIN']), createVendor);
router.patch('/:vendorId', requireRole(['OWNER', 'ADMIN']), updateVendor);
router.patch('/:vendorId/toggle-status', requireRole(['OWNER', 'ADMIN']), toggleVendorStatus);

export default router;
