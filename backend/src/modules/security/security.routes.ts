import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import { listBusinessSecurityEvents, getBusinessSecuritySummary } from './security.controller';

const router = Router();

router.use(authenticate);
router.use(requireBusiness);
router.use(requireRole(['OWNER', 'ADMIN']));

router.get('/events', listBusinessSecurityEvents);
router.get('/summary', getBusinessSecuritySummary);

export default router;
