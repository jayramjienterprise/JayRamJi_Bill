import { Router } from 'express';
import { authenticate, requireBusiness, requireRole } from '../../middleware/auth';
import {
  listConditions,
  createCondition,
  updateCondition,
  deleteCondition,
} from './condition.controller';

const router = Router();

// Apply auth & business context middleware
router.use(authenticate);
router.use(requireBusiness);

router.get('/', listConditions);
router.post('/', requireRole(['OWNER', 'ADMIN']), createCondition);
router.put('/:id', requireRole(['OWNER', 'ADMIN']), updateCondition);
router.delete('/:id', requireRole(['OWNER', 'ADMIN']), deleteCondition);

export default router;
