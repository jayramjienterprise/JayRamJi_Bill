import { Router } from 'express';
import { register, login, logout, me, forgotPassword, resetPassword, acceptInvitation } from './auth.controller';
import { authenticate } from '../../middleware/auth';
import {
  registerRateLimiter,
  loginAccountRateLimiter,
  loginIpRateLimiter,
  forgotPasswordAccountRateLimiter,
  forgotPasswordIpRateLimiter,
  resetPasswordRateLimiter,
} from '../../middleware/rateLimiter';

const router = Router();

// Public auth routes
router.post('/register', registerRateLimiter, register);
router.post('/login', loginIpRateLimiter, loginAccountRateLimiter, login);
router.post('/logout', logout);
router.post('/forgot-password', forgotPasswordIpRateLimiter, forgotPasswordAccountRateLimiter, forgotPassword);
router.post('/reset-password', resetPasswordRateLimiter, resetPassword);
router.post('/accept-invitation', resetPasswordRateLimiter, acceptInvitation);

// Protected auth routes
router.get('/me', authenticate, me);

export default router;
