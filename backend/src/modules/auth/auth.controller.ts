import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env';
import { User } from '../../database/models/User';
import { Business } from '../../database/models/Business';
import { BusinessMember } from '../../database/models/BusinessMember';
import { AmcTechnician } from '../../database/models/AmcTechnician';
import { PasswordResetToken } from '../../database/models/PasswordResetToken';
import { TwoFactorChallenge } from '../../database/models/TwoFactorChallenge';
import { SecurityEvent } from '../../database/models/SecurityEvent';
import { emailService } from '../../services/EmailService';
import { AppError } from '../../middleware/errorHandler';
import { hasRecentSensitiveAuthentication } from '../../middleware/auth';
import { extractRequestContext, recordSecurityEvent } from '../../services/securityMonitor';
import {
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpEnrollmentMaterial,
  hashRecoveryCode,
  renderTotpQrDataUrl,
  verifyTotpCode,
} from '../../services/twoFactorService';

const COMMON_PASSWORDS = new Set([
  'password1234567',
  '123456789012345',
  '1234567890123456',
  'qwertyuiopasdfg',
  'admin1234567890',
  'welcome12345678',
  'jayramji1234567',
  'jayramji@123456',
  'tech@123',
  'letmein12345678',
]);

const passwordPolicySchema = z
  .string()
  .min(15, 'Password must be at least 15 characters long')
  .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
    message: 'Password must not exceed 72 UTF-8 bytes',
  })
  .refine((val) => !COMMON_PASSWORDS.has(val.trim().toLowerCase()), {
    message: 'This password is too common. Please choose a stronger passphrase.',
  })
  .refine((val) => !/^([a-zA-Z0-9\W_])\1+$/.test(val.trim()), {
    message: 'Password cannot consist of a single repeated character.',
  });

function signSessionToken(user: { _id: any; email: string; tokenVersion?: number }): string {
  return jwt.sign(
    {
      userId: user._id.toString(),
      email: user.email,
      tokenVersion: user.tokenVersion ?? 0,
      tokenType: 'SESSION',
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
}

function signPreAuthChallengeToken(userId: string, email: string, challengeNonce: string): string {
  return jwt.sign(
    {
      userId,
      email,
      tokenType: 'PRE_AUTH_2FA',
      challengeNonce,
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: `${Math.max(60, Math.min(600, env.TWO_FACTOR_CHALLENGE_TTL_SECONDS || 300))}s`,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
}

// Zod schemas for input validation
const registerSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address'),
  password: passwordPolicySchema,
});

const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address'),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Reset token is required'),
  password: passwordPolicySchema,
  confirmPassword: z.string().optional(),
}).refine((data) => !data.confirmPassword || data.password === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

/**
 * Handles user registration and auto-provisions their initial business
 */
export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = registerSchema.parse(req.body);
    const emailNormalized = validated.email.toLowerCase();

    // Check existing user
    const existingUser = await User.findOne({ email: emailNormalized });
    if (existingUser) {
      return next(new AppError('An account with this email already exists', 409, 'CONFLICT'));
    }

    // Hash password
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(validated.password, saltRounds);

    let user: any;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        // Create User inside transaction
        const [createdUser] = await User.create(
          [
            {
              name: validated.name,
              email: emailNormalized,
              passwordHash,
              status: 'ACTIVE',
            },
          ],
          { session }
        );
        user = createdUser;

        // Auto-create default Business inside transaction
        const [business] = await Business.create(
          [
            {
              name: `${validated.name}'s Shop`,
              legalName: null,
              displayName: `${validated.name}'s Shop`,
              address: {
                line1: 'Enter address line 1',
                line2: null,
                city: 'Mundra',
                state: 'Gujarat',
                postalCode: '370421',
                country: 'India',
              },
              contact: {
                phone: null,
                email: emailNormalized,
                website: null,
              },
              timezone: 'Asia/Kolkata',
              taxProfile: {
                gstin: null,
                pan: null,
                taxRegistrationType: null,
              },
              bankDetails: {
                bankName: null,
                accountHolderName: null,
                accountNumber: null,
                ifsc: null,
                branch: null,
              },
              invoiceSettings: {
                invoiceTitle: 'TAX INVOICE',
                prefix: 'JRE',
                defaultCurrency: 'INR',
                defaultPaymentTerms: 'Within 15 days clear payment',
                defaultTaxMode: 'NONE',
                defaultTaxRateBps: 0,
                numberingMode: 'SEQUENTIAL',
              },
              paymentSettings: {
                defaultPaymentStatus: 'UNPAID',
              },
              status: 'ACTIVE',
            },
          ],
          { session }
        );

        // Create Business Membership inside transaction
        await BusinessMember.create(
          [
            {
              businessId: business._id,
              userId: user._id,
              role: 'OWNER',
              status: 'ACTIVE',
            },
          ],
          { session }
        );
      });
    } catch (transactionErr: any) {
      // If transactions fail because the local DB does not support them, log a loud warning and use fallback
      if (
        transactionErr.message?.includes('replica set') ||
        transactionErr.message?.includes('Transactions are not supported')
      ) {
        console.warn(
          '⚠️ WARNING: MongoDB transactions are not supported by your database deployment (running in standalone mode). Falling back to non-transactional creation for development.'
        );

        user = await User.create({
          name: validated.name,
          email: emailNormalized,
          passwordHash,
          status: 'ACTIVE',
        });

        const business = await Business.create({
          name: `${validated.name}'s Shop`,
          legalName: null,
          displayName: `${validated.name}'s Shop`,
          address: {
            line1: 'Enter address line 1',
            line2: null,
            city: 'Mundra',
            state: 'Gujarat',
            postalCode: '370421',
            country: 'India',
          },
          contact: {
            phone: null,
            email: emailNormalized,
            website: null,
          },
          timezone: 'Asia/Kolkata',
          taxProfile: {
            gstin: null,
            pan: null,
            taxRegistrationType: null,
          },
          bankDetails: {
            bankName: null,
            accountHolderName: null,
            accountNumber: null,
            ifsc: null,
            branch: null,
          },
          invoiceSettings: {
            invoiceTitle: 'TAX INVOICE',
            prefix: 'JRE',
            defaultCurrency: 'INR',
            defaultPaymentTerms: 'Within 15 days clear payment',
            defaultTaxMode: 'NONE',
            defaultTaxRateBps: 0,
            numberingMode: 'SEQUENTIAL',
          },
          paymentSettings: {
            defaultPaymentStatus: 'UNPAID',
          },
          status: 'ACTIVE',
        });

        await BusinessMember.create({
          businessId: business._id,
          userId: user._id,
          role: 'OWNER',
          status: 'ACTIVE',
        });
      } else {
        throw transactionErr;
      }
    } finally {
      await session.endSession();
    }

    // Generate session JWT token
    const token = signSessionToken(user);

    // Set browser HTTP-only session cookie
    res.cookie('token', token, COOKIE_OPTIONS);

    res.status(201).json({
      success: true,
      data: {
        user: {
          id: user._id,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Authenticates user credentials and logs them in
 */
export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = loginSchema.parse(req.body);
    const emailNormalized = validated.email.toLowerCase();
    const ctx = extractRequestContext(req);

    const user = await User.findOne({ email: emailNormalized }).select('+passwordHash');
    if (!user || !user.passwordHash) {
      await recordSecurityEvent({
        category: 'AUTH',
        eventType: 'FAILED_LOGIN',
        severity: 'MEDIUM',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 401,
        summary: 'Failed login attempt (unknown account or unset password)',
      });
      return next(new AppError('Invalid email or password', 401, 'UNAUTHORIZED'));
    }

    if (user.status !== 'ACTIVE') {
      await recordSecurityEvent({
        actorId: user._id,
        category: 'AUTH',
        eventType: 'FAILED_LOGIN',
        severity: 'MEDIUM',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 403,
        summary: 'Blocked login attempt on suspended user account',
      });
      return next(new AppError('This user account has been suspended', 403, 'FORBIDDEN'));
    }

    // Verify password hash
    const isMatch = await bcrypt.compare(validated.password, user.passwordHash);
    if (!isMatch) {
      await recordSecurityEvent({
        actorId: user._id,
        category: 'AUTH',
        eventType: 'FAILED_LOGIN',
        severity: 'MEDIUM',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 401,
        summary: 'Failed login attempt (incorrect password)',
      });
      return next(new AppError('Invalid email or password', 401, 'UNAUTHORIZED'));
    }

    // If TOTP 2FA is enabled, issue a narrowly scoped short-lived pre-auth challenge (NO session cookie)
    if (user.twoFactorEnabled) {
      const challengeNonce = crypto.randomBytes(32).toString('hex');
      const challengeHash = crypto.createHash('sha256').update(challengeNonce).digest('hex');
      const ttlSeconds = Math.max(60, Math.min(600, env.TWO_FACTOR_CHALLENGE_TTL_SECONDS || 300));
      const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

      await TwoFactorChallenge.create({
        challengeHash,
        userId: user._id,
        attempts: 0,
        maxAttempts: 5,
        consumedAt: null,
        expiresAt,
      });

      const challengeToken = signPreAuthChallengeToken(user._id.toString(), user.email, challengeNonce);

      res.status(200).json({
        success: true,
        data: {
          requiresTwoFactor: true,
          challengeToken,
          expiresInSeconds: ttlSeconds,
          methods: ['totp', 'recovery_code'],
        },
      });
      return;
    }

    // Update lastLoginAt & recent sensitive-auth timestamp
    const now = new Date();
    user.lastLoginAt = now;
    user.lastSensitiveAuthAt = now;
    await user.save();

    const privMembership = await BusinessMember.findOne({
      userId: user._id,
      status: 'ACTIVE',
      role: { $in: ['OWNER', 'ADMIN'] },
    }).select('businessId role');

    if (privMembership) {
      await recordSecurityEvent({
        businessId: privMembership.businessId,
        actorId: user._id,
        actorRole: privMembership.role,
        category: 'AUTH',
        eventType: 'PRIVILEGED_LOGIN',
        severity: 'INFO',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 200,
        summary: `Privileged ${privMembership.role} sign-in succeeded`,
      });
    }

    // Generate JWT token
    const token = signSessionToken(user);

    res.cookie('token', token, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        requiresTwoFactor: false,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          twoFactorEnabled: false,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Returns currently logged-in user profile and their business memberships
 */
export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }

    // Query active business memberships and populate business details
    const memberships = await BusinessMember.find({
      userId: req.user._id,
      status: 'ACTIVE',
    }).populate('businessId', 'name displayName status');

    const businesses = memberships
      .filter((m) => m.businessId) // filter out orphaned records
      .map((m: any) => ({
        id: m.businessId._id,
        name: m.businessId.displayName || m.businessId.name,
        role: m.role,
        status: m.status,
      }));

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: req.user._id,
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone,
          status: req.user.status,
          twoFactorEnabled: Boolean(req.user.twoFactorEnabled),
        },
        businesses,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Clears authentication session cookie
 */
export async function logout(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.clearCookie('token', {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    });

    res.status(200).json({
      success: true,
      data: null,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Initiates password reset flow by sending a secure one-time link via Gmail SMTP
 * POST /api/auth/forgot-password
 */
export async function forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = forgotPasswordSchema.parse(req.body);
    const emailNormalized = validated.email.toLowerCase().trim();

    const user = await User.findOne({ email: emailNormalized }).select('+passwordHash');

    if (user && user.status === 'ACTIVE') {
      // Generate cryptographically secure random token
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes expiration

      // Invalidate any existing unused reset tokens for this user
      await PasswordResetToken.updateMany(
        { userId: user._id, usedAt: null },
        { usedAt: new Date() }
      );

      // Save hashed reset token record
      await PasswordResetToken.create({
        userId: user._id,
        tokenHash,
        expiresAt,
      });

      // Construct HTTPS reset URL
      const frontendUrl = env.FRONTEND_URL.replace(/\/$/, '');
      const resetUrl = `${frontendUrl}/reset-password?token=${rawToken}`;

      // Deliver password reset email asynchronously in background so client request is not blocked
      emailService.sendPasswordResetEmail(user.email, resetUrl, user.name).catch((err) => {
        console.error(`❌ [Auth] Background password reset email failed for ${user.email}:`, err);
      });
    }

    // Always return generic response immediately to prevent email enumeration and eliminate client lag
    res.status(200).json({
      success: true,
      data: {
        message: "If an account exists for this email, you'll receive a password reset link.",
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Validates reset token and updates user password
 * POST /api/auth/reset-password
 */
export async function resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = resetPasswordSchema.parse(req.body);

    const now = new Date();
    const tokenHash = crypto.createHash('sha256').update(validated.token).digest('hex');
    const existingRecord = await PasswordResetToken.findOne({ tokenHash }).select('usedAt expiresAt');

    if (!existingRecord) {
      return next(new AppError('This password reset link is invalid or has expired', 400, 'INVALID_OR_EXPIRED_TOKEN'));
    }

    if (existingRecord.usedAt !== null) {
      return next(new AppError('This password reset link has already been used', 400, 'TOKEN_ALREADY_USED'));
    }

    if (now > existingRecord.expiresAt) {
      return next(new AppError('This password reset link has expired', 400, 'TOKEN_EXPIRED'));
    }

    // Atomically claim single-use reset token to prevent concurrent replay during bcrypt hashing
    const resetRecord = await PasswordResetToken.findOneAndUpdate(
      { _id: existingRecord._id, usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { new: true }
    );
    if (!resetRecord) {
      return next(new AppError('This password reset link has already been used', 400, 'TOKEN_ALREADY_USED'));
    }

    const user = await User.findById(resetRecord.userId);
    if (!user) {
      return next(new AppError('User account associated with this token not found', 404, 'USER_NOT_FOUND'));
    }

    // Hash new password using bcrypt (standard 10 rounds)
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(validated.password, saltRounds);

    user.passwordHash = passwordHash;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.passwordChangedAt = new Date();
    await user.save();

    // Invalidate existing sessions (preserving twoFactorEnabled — password reset never bypasses 2FA)
    await recordSecurityEvent({
      actorId: user._id,
      category: 'AUTH',
      eventType: 'PASSWORD_RESET',
      severity: 'MEDIUM',
      clientIp: extractRequestContext(req).clientIp,
      correlationId: extractRequestContext(req).correlationId,
      path: extractRequestContext(req).path,
      method: req.method,
      statusCode: 200,
      summary: 'User password reset completed; all prior sessions invalidated',
    });

    res.clearCookie('token', {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    });

    res.status(200).json({
      success: true,
      data: {
        message: 'Password updated successfully. You can now sign in with your new password.',
      },
    });
  } catch (error) {
    next(error);
  }
}

const acceptInvitationSchema = z.object({
  token: z.string().min(1, 'Invitation token is required'),
  password: passwordPolicySchema.optional(),
});

/**
 * Accepts a technician staff login invitation explicitly via a single-use token.
 * Existing users must authenticate as the invited email before gaining business membership;
 * new users must supply a compliant password.
 * POST /api/auth/accept-invitation
 */
export async function acceptInvitation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = acceptInvitationSchema.parse(req.body);
    const tokenHash = crypto.createHash('sha256').update(validated.token).digest('hex');

    const technician = await AmcTechnician.findOne({ inviteTokenHash: tokenHash, active: true }).select(
      '+inviteTokenHash'
    );
    if (!technician || !technician.email) {
      return next(new AppError('This invitation link is invalid or has already been used.', 400, 'INVALID_INVITATION'));
    }

    if (!technician.inviteExpiresAt || new Date() > technician.inviteExpiresAt) {
      return next(new AppError('This invitation link has expired.', 400, 'INVITATION_EXPIRED'));
    }

    const emailNormalized = technician.email.toLowerCase().trim();
    let user = await User.findOne({ email: emailNormalized });

    if (user) {
      // Existing user must be explicitly authenticated as that account to accept membership
      let sessionToken = req.cookies?.token;
      if (!sessionToken && req.headers.authorization?.startsWith('Bearer ')) {
        sessionToken = req.headers.authorization.split(' ')[1];
      }
      if (!sessionToken) {
        return next(
          new AppError(
            'An account already exists for this email. Sign in first to accept this invitation.',
            401,
            'LOGIN_REQUIRED_FOR_INVITE'
          )
        );
      }
      let decoded: any;
      try {
        decoded = jwt.verify(sessionToken, env.JWT_SECRET, { algorithms: ['HS256'] });
      } catch {
        return next(new AppError('Invalid or expired session token', 401, 'UNAUTHORIZED'));
      }
      if (String(decoded.userId) !== String(user._id)) {
        return next(
          new AppError(
            'Signed-in user does not match the invited email address.',
            403,
            'INVITE_USER_MISMATCH'
          )
        );
      }
      if (user.status !== 'ACTIVE') {
        return next(new AppError('This user account has been suspended.', 403, 'FORBIDDEN'));
      }
    } else {
      if (!validated.password) {
        return next(
          new AppError(
            'A secure password (minimum 15 characters) is required to activate your account.',
            400,
            'PASSWORD_REQUIRED'
          )
        );
      }
      const passwordHash = await bcrypt.hash(validated.password, 10);
      user = await User.create({
        name: technician.name,
        email: emailNormalized,
        phone: technician.phone || null,
        passwordHash,
        status: 'ACTIVE',
      });
    }

    await BusinessMember.findOneAndUpdate(
      { businessId: technician.businessId, userId: user._id },
      { businessId: technician.businessId, userId: user._id, role: 'STAFF', status: 'ACTIVE' },
      { upsert: true, new: true }
    );

    technician.userId = user._id as any;
    technician.inviteStatus = 'ACCEPTED';
    technician.inviteTokenHash = null;
    technician.inviteExpiresAt = null;
    await technician.save();

    const token = signSessionToken(user);
    res.cookie('token', token, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
        },
        businessId: technician.businessId,
        role: 'STAFF',
      },
      message: 'Invitation accepted successfully.',
    });
  } catch (error) {
    next(error);
  }
}


const verifyTwoFactorLoginSchema = z
  .object({
    challengeToken: z.string().min(10, 'Challenge token is required'),
    code: z.string().optional(),
    recoveryCode: z.string().optional(),
  })
  .refine((d) => Boolean(d.code?.trim()) || Boolean(d.recoveryCode?.trim()), {
    message: 'Either an authenticator code or a recovery code is required',
  });

const twoFactorConfirmSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit authenticator code'),
});

const twoFactorEnrollStartSchema = z.object({
  currentPassword: z.string().min(1).optional(),
});

const twoFactorDisableSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required to disable 2FA'),
    code: z.string().optional(),
    recoveryCode: z.string().optional(),
  })
  .refine((d) => Boolean(d.code?.trim()) || Boolean(d.recoveryCode?.trim()), {
    message: 'Current authenticator code or recovery code is required to disable 2FA',
  });

const regenerateRecoverySchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  code: z.string().regex(/^\d{6}$/, 'Current 6-digit authenticator code is required'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: passwordPolicySchema,
  code: z.string().optional(),
});

const reauthenticateSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  code: z.string().optional(),
});

/**
 * Completes login for a 2FA-enabled user via TOTP or single-use recovery code.
 * POST /api/auth/2fa/verify-login
 */
export async function verifyTwoFactorLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validated = verifyTwoFactorLoginSchema.parse(req.body);
    const ctx = extractRequestContext(req);

    let decoded: any;
    try {
      decoded = jwt.verify(validated.challengeToken, env.JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
      });
    } catch {
      return next(new AppError('Two-factor login challenge is invalid or has expired', 401, 'TWO_FACTOR_CHALLENGE_EXPIRED'));
    }

    if (decoded?.tokenType !== 'PRE_AUTH_2FA' || !decoded?.challengeNonce || !decoded?.userId) {
      return next(new AppError('Invalid two-factor authentication challenge', 401, 'INVALID_TWO_FACTOR_CHALLENGE'));
    }

    const challengeHash = crypto.createHash('sha256').update(String(decoded.challengeNonce)).digest('hex');
    const now = new Date();
    const challenge = await TwoFactorChallenge.findOne({ challengeHash, userId: decoded.userId });

    if (!challenge) {
      return next(new AppError('Two-factor login challenge not found', 401, 'INVALID_TWO_FACTOR_CHALLENGE'));
    }
    if (challenge.consumedAt !== null) {
      return next(new AppError('Two-factor login challenge has already been used', 401, 'TWO_FACTOR_CHALLENGE_REPLAYED'));
    }
    if (now > challenge.expiresAt) {
      return next(new AppError('Two-factor login challenge has expired. Please sign in again.', 401, 'TWO_FACTOR_CHALLENGE_EXPIRED'));
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      return next(new AppError('Too many failed verification attempts for this login challenge.', 429, 'TWO_FACTOR_CHALLENGE_LOCKED'));
    }

    const user = await User.findById(decoded.userId).select(
      '+twoFactorSecretEnc +twoFactorLastVerifiedStep +twoFactorRecoveryCodes'
    );
    if (!user) {
      return next(new AppError('Account not found', 401, 'UNAUTHORIZED'));
    }
    if (user.status !== 'ACTIVE') {
      return next(new AppError('This user account has been suspended', 403, 'FORBIDDEN'));
    }
    if (!user.twoFactorEnabled || !user.twoFactorSecretEnc) {
      return next(new AppError('Two-factor authentication is not active for this account', 400, 'TWO_FACTOR_NOT_ENABLED'));
    }

    let usedRecoveryCode = false;
    let finalUser: any = user;

    if (validated.recoveryCode && validated.recoveryCode.trim()) {
      const codeHash = hashRecoveryCode(validated.recoveryCode);
      const hasUnusedCandidate = (user.twoFactorRecoveryCodes || []).some(
        (c) => c.codeHash === codeHash && c.usedAt === null
      );

      if (!hasUnusedCandidate) {
        await TwoFactorChallenge.updateOne({ _id: challenge._id }, { $inc: { attempts: 1 } });
        await recordSecurityEvent({
          actorId: user._id,
          category: 'TWO_FACTOR',
          eventType: 'RECOVERY_CODE_FAILED',
          severity: 'HIGH',
          clientIp: ctx.clientIp,
          correlationId: ctx.correlationId,
          path: ctx.path,
          method: ctx.method,
          statusCode: 401,
          summary: 'Invalid or already consumed recovery code submitted during 2FA login',
        });
        return next(new AppError('Invalid or already used recovery code', 401, 'INVALID_RECOVERY_CODE'));
      }

      const claimedChallenge = await TwoFactorChallenge.findOneAndUpdate(
        { _id: challenge._id, consumedAt: null, expiresAt: { $gt: now }, attempts: { $lt: challenge.maxAttempts } },
        { $set: { consumedAt: now } },
        { new: true }
      );
      if (!claimedChallenge) {
        return next(new AppError('Two-factor login challenge is no longer valid', 401, 'TWO_FACTOR_CHALLENGE_REPLAYED'));
      }

      const updatedUser = await User.findOneAndUpdate(
        {
          _id: user._id,
          status: 'ACTIVE',
          twoFactorEnabled: true,
          twoFactorRecoveryCodes: { $elemMatch: { codeHash, usedAt: null } },
        },
        {
          $set: {
            'twoFactorRecoveryCodes.$.usedAt': now,
            lastLoginAt: now,
            lastSensitiveAuthAt: now,
          },
          $inc: { tokenVersion: 1 },
        },
        { new: true }
      ).select('+twoFactorRecoveryCodes');

      if (!updatedUser) {
        return next(new AppError('Recovery code was already consumed or invalid', 401, 'INVALID_RECOVERY_CODE'));
      }

      usedRecoveryCode = true;
      finalUser = updatedUser;
    } else {
      const check = verifyTotpCode({
        encryptedSecret: user.twoFactorSecretEnc,
        userEmail: user.email,
        code: validated.code || '',
        lastVerifiedStep: user.twoFactorLastVerifiedStep,
      });

      if (!check.valid || check.matchedStep === null) {
        await TwoFactorChallenge.updateOne({ _id: challenge._id }, { $inc: { attempts: 1 } });
        await recordSecurityEvent({
          actorId: user._id,
          category: 'TWO_FACTOR',
          eventType: 'TWO_FACTOR_FAILED',
          severity: 'MEDIUM',
          clientIp: ctx.clientIp,
          correlationId: ctx.correlationId,
          path: ctx.path,
          method: ctx.method,
          statusCode: 401,
          summary: check.replayed
            ? 'Rejected replayed TOTP code within the same verification step'
            : 'Invalid TOTP authenticator code submitted during login',
        });
        return next(
          new AppError(
            check.replayed
              ? 'This authenticator code was already used. Wait for the next 30-second code.'
              : 'Invalid authenticator verification code',
            401,
            check.replayed ? 'TWO_FACTOR_CODE_REPLAYED' : 'INVALID_TWO_FACTOR_CODE'
          )
        );
      }

      const claimedChallenge = await TwoFactorChallenge.findOneAndUpdate(
        { _id: challenge._id, consumedAt: null, expiresAt: { $gt: now }, attempts: { $lt: challenge.maxAttempts } },
        { $set: { consumedAt: now } },
        { new: true }
      );
      if (!claimedChallenge) {
        return next(new AppError('Two-factor login challenge has already been used', 401, 'TWO_FACTOR_CHALLENGE_REPLAYED'));
      }

      const stepUpdatedUser = await User.findOneAndUpdate(
        {
          _id: user._id,
          status: 'ACTIVE',
          twoFactorEnabled: true,
          $or: [
            { twoFactorLastVerifiedStep: null },
            { twoFactorLastVerifiedStep: { $lt: check.matchedStep } },
          ],
        },
        {
          $set: {
            twoFactorLastVerifiedStep: check.matchedStep,
            lastLoginAt: now,
            lastSensitiveAuthAt: now,
          },
        },
        { new: true }
      ).select('+twoFactorRecoveryCodes');

      if (!stepUpdatedUser) {
        return next(new AppError('This authenticator code was already used concurrently', 401, 'TWO_FACTOR_CODE_REPLAYED'));
      }
      finalUser = stepUpdatedUser;
    }

    const privMembership = await BusinessMember.findOne({
      userId: finalUser._id,
      status: 'ACTIVE',
      role: { $in: ['OWNER', 'ADMIN'] },
    }).select('businessId role');

    if (usedRecoveryCode) {
      await recordSecurityEvent({
        businessId: privMembership?.businessId || null,
        actorId: finalUser._id,
        actorRole: privMembership?.role || null,
        category: 'TWO_FACTOR',
        eventType: 'RECOVERY_CODE_USED',
        severity: 'HIGH',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 200,
        summary: 'Single-use recovery code consumed for login; prior sessions invalidated',
      });
    } else if (privMembership) {
      await recordSecurityEvent({
        businessId: privMembership.businessId,
        actorId: finalUser._id,
        actorRole: privMembership.role,
        category: 'AUTH',
        eventType: 'PRIVILEGED_LOGIN',
        severity: 'INFO',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 200,
        summary: `Privileged ${privMembership.role} 2FA sign-in succeeded`,
      });
    }

    const remainingRecoveryCodes = (finalUser.twoFactorRecoveryCodes || []).filter((c: any) => !c.usedAt).length;
    const sessionToken = signSessionToken(finalUser);
    res.cookie('token', sessionToken, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: finalUser._id,
          name: finalUser.name,
          email: finalUser.email,
          twoFactorEnabled: true,
        },
        usedRecoveryCode,
        remainingRecoveryCodes,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Returns non-secret security posture & personal account activity for the logged-in user.
 * GET /api/auth/security
 */
export async function getAccountSecurity(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }

    const user = await User.findById(req.user._id).select('+twoFactorRecoveryCodes');
    if (!user) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }

    const memberships = await BusinessMember.find({ userId: user._id, status: 'ACTIVE' }).select('role');
    const isPrivileged = memberships.some((m) => m.role === 'OWNER' || m.role === 'ADMIN');

    const recentEvents = await SecurityEvent.find({ actorId: user._id })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('category eventType severity summary createdAt statusCode')
      .lean();

    const remainingRecoveryCodes = (user.twoFactorRecoveryCodes || []).filter((c) => !c.usedAt).length;

    res.status(200).json({
      success: true,
      data: {
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        twoFactorEnrolledAt: user.twoFactorEnrolledAt,
        remainingRecoveryCodes,
        passwordChangedAt: user.passwordChangedAt,
        lastLoginAt: user.lastLoginAt,
        hasRecentSensitiveAuth: hasRecentSensitiveAuthentication(user),
        isPrivileged,
        twoFactorRecommended: isPrivileged && !user.twoFactorEnabled,
        recentEvents,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Verifies current credentials to establish a fresh 10-minute recent-auth window.
 * POST /api/auth/reauthenticate
 */
export async function reauthenticateSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const validated = reauthenticateSchema.parse(req.body);
    const user = await User.findById(req.user._id).select(
      '+passwordHash +twoFactorSecretEnc +twoFactorLastVerifiedStep'
    );
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 401, 'UNAUTHORIZED'));
    }

    const passwordOk = await bcrypt.compare(validated.currentPassword, user.passwordHash);
    if (!passwordOk) {
      return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
    }

    if (user.twoFactorEnabled && user.twoFactorSecretEnc) {
      if (!validated.code) {
        return next(new AppError('Current 6-digit authenticator code is required', 401, 'TWO_FACTOR_CODE_REQUIRED'));
      }
      const totpCheck = verifyTotpCode({
        encryptedSecret: user.twoFactorSecretEnc,
        userEmail: user.email,
        code: validated.code,
        lastVerifiedStep: user.twoFactorLastVerifiedStep,
      });
      if (!totpCheck.valid || totpCheck.matchedStep === null) {
        return next(new AppError('Invalid authenticator code', 401, 'INVALID_TWO_FACTOR_CODE'));
      }
      user.twoFactorLastVerifiedStep = totpCheck.matchedStep;
    }

    user.lastSensitiveAuthAt = new Date();
    await user.save();

    res.status(200).json({
      success: true,
      data: {
        reauthenticatedAt: user.lastSensitiveAuthAt,
        validForSeconds: 600,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Initiates TOTP enrollment without activating 2FA until a live code is confirmed.
 * POST /api/auth/2fa/enroll/start
 */
export async function startTwoFactorEnrollment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const body = twoFactorEnrollStartSchema.parse(req.body || {});
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }
    if (user.twoFactorEnabled) {
      return next(new AppError('Two-factor authentication is already enabled', 409, 'TWO_FACTOR_ALREADY_ENABLED'));
    }

    if (body.currentPassword) {
      const ok = await bcrypt.compare(body.currentPassword, user.passwordHash);
      if (!ok) {
        return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
      }
      user.lastSensitiveAuthAt = new Date();
    } else if (!hasRecentSensitiveAuthentication(user)) {
      return next(new AppError('Confirm your current password to begin 2FA setup', 401, 'REAUTH_REQUIRED'));
    }

    const { base32Secret, otpauthUrl } = generateTotpEnrollmentMaterial(user.email);
    const qrCodeDataUrl = await renderTotpQrDataUrl(otpauthUrl);
    const pendingExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    user.twoFactorPendingSecretEnc = encryptTotpSecret(base32Secret);
    user.twoFactorPendingExpiresAt = pendingExpiresAt;
    await user.save();

    res.status(200).json({
      success: true,
      data: {
        otpauthUrl,
        qrCodeDataUrl,
        manualEntryKey: base32Secret,
        expiresAt: pendingExpiresAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Verifies live TOTP code, enables 2FA, rotates sessions, and returns single-use recovery codes once.
 * POST /api/auth/2fa/enroll/confirm
 */
export async function confirmTwoFactorEnrollment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const validated = twoFactorConfirmSchema.parse(req.body);
    const ctx = extractRequestContext(req);

    const user = await User.findById(req.user._id).select(
      '+twoFactorPendingSecretEnc +twoFactorPendingExpiresAt +twoFactorLastVerifiedStep'
    );
    if (!user) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }
    if (user.twoFactorEnabled) {
      return next(new AppError('Two-factor authentication is already enabled', 409, 'TWO_FACTOR_ALREADY_ENABLED'));
    }
    if (!user.twoFactorPendingSecretEnc || !user.twoFactorPendingExpiresAt || new Date() > user.twoFactorPendingExpiresAt) {
      user.twoFactorPendingSecretEnc = null;
      user.twoFactorPendingExpiresAt = null;
      await user.save();
      return next(new AppError('2FA setup session has expired. Start enrollment again.', 400, 'TWO_FACTOR_ENROLLMENT_EXPIRED'));
    }

    const check = verifyTotpCode({
      encryptedSecret: user.twoFactorPendingSecretEnc,
      userEmail: user.email,
      code: validated.code,
      lastVerifiedStep: null,
    });
    if (!check.valid || check.matchedStep === null) {
      await recordSecurityEvent({
        actorId: user._id,
        category: 'TWO_FACTOR',
        eventType: 'TWO_FACTOR_FAILED',
        severity: 'MEDIUM',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 400,
        summary: 'Rejected invalid TOTP code during 2FA enrollment confirmation',
      });
      return next(new AppError('Invalid 6-digit authenticator verification code', 400, 'INVALID_TWO_FACTOR_CODE'));
    }

    const { plaintextCodes, hashedEntries } = generateRecoveryCodes(10);
    const now = new Date();

    user.twoFactorSecretEnc = user.twoFactorPendingSecretEnc;
    user.twoFactorPendingSecretEnc = null;
    user.twoFactorPendingExpiresAt = null;
    user.twoFactorEnabled = true;
    user.twoFactorEnrolledAt = now;
    user.twoFactorLastVerifiedStep = check.matchedStep;
    user.twoFactorRecoveryCodes = hashedEntries;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.lastSensitiveAuthAt = now;
    await user.save();

    const privMembership = await BusinessMember.findOne({ userId: user._id, status: 'ACTIVE' }).select('businessId role');
    await recordSecurityEvent({
      businessId: privMembership?.businessId || null,
      actorId: user._id,
      actorRole: privMembership?.role || null,
      category: 'TWO_FACTOR',
      eventType: 'TWO_FACTOR_ENROLLED',
      severity: 'INFO',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: 'User enabled TOTP two-factor authentication; prior sessions invalidated',
    });

    const refreshedToken = signSessionToken(user);
    res.cookie('token', refreshedToken, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        enabled: true,
        enrolledAt: now,
        recoveryCodes: plaintextCodes,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Disables 2FA only after verifying BOTH current password AND active 2FA/recovery factor.
 * POST /api/auth/2fa/disable
 */
export async function disableTwoFactorAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const validated = twoFactorDisableSchema.parse(req.body);
    const ctx = extractRequestContext(req);

    const user = await User.findById(req.user._id).select(
      '+passwordHash +twoFactorSecretEnc +twoFactorLastVerifiedStep +twoFactorRecoveryCodes'
    );
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }
    if (!user.twoFactorEnabled || !user.twoFactorSecretEnc) {
      return next(new AppError('Two-factor authentication is not enabled', 400, 'TWO_FACTOR_NOT_ENABLED'));
    }

    const passwordOk = await bcrypt.compare(validated.currentPassword, user.passwordHash);
    if (!passwordOk) {
      return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
    }

    if (validated.recoveryCode && validated.recoveryCode.trim()) {
      const codeHash = hashRecoveryCode(validated.recoveryCode);
      const match = (user.twoFactorRecoveryCodes || []).some((c) => c.codeHash === codeHash && c.usedAt === null);
      if (!match) {
        return next(new AppError('Invalid or already used recovery code', 401, 'INVALID_RECOVERY_CODE'));
      }
    } else {
      const check = verifyTotpCode({
        encryptedSecret: user.twoFactorSecretEnc,
        userEmail: user.email,
        code: validated.code || '',
        lastVerifiedStep: user.twoFactorLastVerifiedStep,
      });
      if (!check.valid) {
        return next(new AppError('Invalid 6-digit authenticator code', 401, 'INVALID_TWO_FACTOR_CODE'));
      }
    }

    user.twoFactorEnabled = false;
    user.twoFactorEnrolledAt = null;
    user.twoFactorSecretEnc = null;
    user.twoFactorPendingSecretEnc = null;
    user.twoFactorPendingExpiresAt = null;
    user.twoFactorLastVerifiedStep = null;
    user.twoFactorRecoveryCodes = [];
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.lastSensitiveAuthAt = new Date();
    await user.save();

    const privMembership = await BusinessMember.findOne({ userId: user._id, status: 'ACTIVE' }).select('businessId role');
    await recordSecurityEvent({
      businessId: privMembership?.businessId || null,
      actorId: user._id,
      actorRole: privMembership?.role || null,
      category: 'TWO_FACTOR',
      eventType: 'TWO_FACTOR_DISABLED',
      severity: 'HIGH',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: 'User disabled two-factor authentication; all previous sessions invalidated',
    });

    const refreshedToken = signSessionToken(user);
    res.cookie('token', refreshedToken, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        enabled: false,
        message: 'Two-factor authentication disabled.',
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Regenerates all recovery codes atomically, invalidating any prior codes.
 * POST /api/auth/2fa/recovery-codes/regenerate
 */
export async function regenerateRecoveryCodes(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const validated = regenerateRecoverySchema.parse(req.body);
    const ctx = extractRequestContext(req);

    const user = await User.findById(req.user._id).select(
      '+passwordHash +twoFactorSecretEnc +twoFactorLastVerifiedStep +twoFactorRecoveryCodes'
    );
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }
    if (!user.twoFactorEnabled || !user.twoFactorSecretEnc) {
      return next(new AppError('Enable two-factor authentication before generating recovery codes', 400, 'TWO_FACTOR_NOT_ENABLED'));
    }

    const passwordOk = await bcrypt.compare(validated.currentPassword, user.passwordHash);
    if (!passwordOk) {
      return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
    }

    const check = verifyTotpCode({
      encryptedSecret: user.twoFactorSecretEnc,
      userEmail: user.email,
      code: validated.code,
      lastVerifiedStep: user.twoFactorLastVerifiedStep,
    });
    if (!check.valid || check.matchedStep === null) {
      return next(new AppError('Invalid authenticator code', 401, 'INVALID_TWO_FACTOR_CODE'));
    }

    const { plaintextCodes, hashedEntries } = generateRecoveryCodes(10);
    user.twoFactorRecoveryCodes = hashedEntries;
    user.twoFactorLastVerifiedStep = check.matchedStep;
    user.lastSensitiveAuthAt = new Date();
    await user.save();

    const privMembership = await BusinessMember.findOne({ userId: user._id, status: 'ACTIVE' }).select('businessId role');
    await recordSecurityEvent({
      businessId: privMembership?.businessId || null,
      actorId: user._id,
      actorRole: privMembership?.role || null,
      category: 'TWO_FACTOR',
      eventType: 'RECOVERY_CODES_REGENERATED',
      severity: 'MEDIUM',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: 'User regenerated backup recovery codes (previous codes invalidated)',
    });

    res.status(200).json({
      success: true,
      data: {
        recoveryCodes: plaintextCodes,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Changes the signed-in user's password after current password (+ 2FA if enabled) verification.
 * POST /api/auth/change-password
 */
export async function changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const validated = changePasswordSchema.parse(req.body);
    const ctx = extractRequestContext(req);

    const user = await User.findById(req.user._id).select(
      '+passwordHash +twoFactorSecretEnc +twoFactorLastVerifiedStep'
    );
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }

    const passwordOk = await bcrypt.compare(validated.currentPassword, user.passwordHash);
    if (!passwordOk) {
      return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
    }

    if (user.twoFactorEnabled && user.twoFactorSecretEnc) {
      if (!validated.code) {
        return next(new AppError('Current 6-digit authenticator code is required', 401, 'TWO_FACTOR_CODE_REQUIRED'));
      }
      const check = verifyTotpCode({
        encryptedSecret: user.twoFactorSecretEnc,
        userEmail: user.email,
        code: validated.code,
        lastVerifiedStep: user.twoFactorLastVerifiedStep,
      });
      if (!check.valid || check.matchedStep === null) {
        return next(new AppError('Invalid authenticator code', 401, 'INVALID_TWO_FACTOR_CODE'));
      }
      user.twoFactorLastVerifiedStep = check.matchedStep;
    }

    user.passwordHash = await bcrypt.hash(validated.newPassword, 10);
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.lastSensitiveAuthAt = new Date();
    await user.save();

    await recordSecurityEvent({
      actorId: user._id,
      category: 'AUTH',
      eventType: 'SESSION_INVALIDATED',
      severity: 'MEDIUM',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: 'User changed password; all previous sessions invalidated',
    });

    const refreshedToken = signSessionToken(user);
    res.cookie('token', refreshedToken, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        message: 'Password changed successfully. Other sessions have been signed out.',
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Invalidates all other active sessions across devices while keeping the current session signed in.
 * POST /api/auth/sessions/revoke-others
 */
export async function revokeOtherSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      return next(new AppError('Not authenticated', 401, 'UNAUTHORIZED'));
    }
    const ctx = extractRequestContext(req);
    const body = twoFactorEnrollStartSchema.parse(req.body || {});
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user || !user.passwordHash) {
      return next(new AppError('User account not found', 404, 'USER_NOT_FOUND'));
    }

    if (body.currentPassword) {
      const ok = await bcrypt.compare(body.currentPassword, user.passwordHash);
      if (!ok) {
        return next(new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD'));
      }
      user.lastSensitiveAuthAt = new Date();
    } else if (!hasRecentSensitiveAuthentication(user)) {
      return next(new AppError('Verify your current password before revoking all other sessions', 401, 'REAUTH_REQUIRED'));
    }

    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    await recordSecurityEvent({
      actorId: user._id,
      category: 'AUTH',
      eventType: 'SESSION_INVALIDATED',
      severity: 'MEDIUM',
      clientIp: ctx.clientIp,
      correlationId: ctx.correlationId,
      path: ctx.path,
      method: ctx.method,
      statusCode: 200,
      summary: 'User revoked all other active sessions via tokenVersion rotation',
    });

    const refreshedToken = signSessionToken(user);
    res.cookie('token', refreshedToken, COOKIE_OPTIONS);

    res.status(200).json({
      success: true,
      data: {
        message: 'All other sessions have been signed out.',
      },
    });
  } catch (error) {
    next(error);
  }
}
