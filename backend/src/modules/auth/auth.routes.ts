import { Router } from 'express';
import {
  register,
  login,
  logout,
  me,
  forgotPassword,
  resetPassword,
  acceptInvitation,
  verifyTwoFactorLogin,
  getAccountSecurity,
  reauthenticateSession,
  startTwoFactorEnrollment,
  confirmTwoFactorEnrollment,
  disableTwoFactorAuth,
  regenerateRecoveryCodes,
  changePassword,
  revokeOtherSessions,
} from './auth.controller';
import { authenticate } from '../../middleware/auth';
import {
  registerRateLimiter,
  loginAccountRateLimiter,
  loginIpRateLimiter,
  forgotPasswordAccountRateLimiter,
  forgotPasswordIpRateLimiter,
  resetPasswordRateLimiter,
  twoFactorVerifyRateLimiter,
  recoveryCodeRateLimiter,
  reauthRateLimiter,
} from '../../middleware/rateLimiter';

const router = Router();

const conditionalRecoveryRateLimiter = (req: any, res: any, next: any) =>
  typeof req.body?.recoveryCode === 'string' && req.body.recoveryCode.trim().length > 0
    ? recoveryCodeRateLimiter(req, res, next)
    : twoFactorVerifyRateLimiter(req, res, next);

// Public auth routes
router.post('/register', registerRateLimiter, register);
router.post('/login', loginIpRateLimiter, loginAccountRateLimiter, login);
router.post('/2fa/verify-login', conditionalRecoveryRateLimiter, verifyTwoFactorLogin);
router.post('/logout', logout);
router.post('/forgot-password', forgotPasswordIpRateLimiter, forgotPasswordAccountRateLimiter, forgotPassword);
router.post('/reset-password', resetPasswordRateLimiter, resetPassword);
router.post('/accept-invitation', resetPasswordRateLimiter, acceptInvitation);

// Protected auth & account security routes
router.get('/me', authenticate, me);
router.get('/security', authenticate, getAccountSecurity);
router.post('/reauthenticate', authenticate, reauthRateLimiter, reauthenticateSession);
router.post('/2fa/enroll/start', authenticate, reauthRateLimiter, startTwoFactorEnrollment);
router.post('/2fa/enroll/confirm', authenticate, twoFactorVerifyRateLimiter, confirmTwoFactorEnrollment);
router.post('/2fa/disable', authenticate, twoFactorVerifyRateLimiter, disableTwoFactorAuth);
router.post('/2fa/recovery-codes/regenerate', authenticate, recoveryCodeRateLimiter, regenerateRecoveryCodes);
router.post('/change-password', authenticate, resetPasswordRateLimiter, changePassword);
router.post('/sessions/revoke-others', authenticate, reauthRateLimiter, revokeOtherSessions);

export default router;
