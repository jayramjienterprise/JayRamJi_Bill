import { Router } from 'express';
import {
  getPublicInvoice,
  downloadPublicInvoicePdf,
  downloadPublicInvoicePng,
  downloadPublicInvoiceAsset,
} from './public.controller';
import { publicShareRateLimiter, publicPdfRateLimiter } from '../../middleware/rateLimiter';

const router = Router();

router.get('/:token', publicShareRateLimiter, getPublicInvoice);
router.get('/:token/pdf', publicPdfRateLimiter, downloadPublicInvoicePdf);
router.get('/:token/png', publicPdfRateLimiter, downloadPublicInvoicePng);
router.get('/:token/download', publicPdfRateLimiter, downloadPublicInvoicePdf);
router.get('/:token/asset/:kind', publicShareRateLimiter, downloadPublicInvoiceAsset);

export default router;
