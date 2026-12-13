import { Router } from 'express';
import {
  getBusiness,
  updateBusiness,
  updateGstSeries,
  updateInvoiceSettings,
  updatePaymentSettings,
} from './business.controller';
import { authenticate, requireBusiness, requireOptionalSensitiveReauth, requireRole } from '../../middleware/auth';
import { sensitiveMutationRateLimiter } from '../../middleware/rateLimiter';

const router = Router();

// Secure all endpoints with authentication and business workspace check
router.use(authenticate);
router.use(requireBusiness);

// Read business settings (Allowed for OWNER, ADMIN, STAFF)
router.get('/', getBusiness);

// Write business settings (Restricted to OWNER and ADMIN roles)
router.patch('/', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, updateBusiness);
router.patch('/invoice-settings', requireRole(['OWNER', 'ADMIN']), updateInvoiceSettings);
router.patch('/gst-series', requireRole(['OWNER', 'ADMIN']), sensitiveMutationRateLimiter, requireOptionalSensitiveReauth, updateGstSeries);
router.patch('/payment-settings', requireRole(['OWNER', 'ADMIN']), updatePaymentSettings);

export default router;
