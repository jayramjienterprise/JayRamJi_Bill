import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User, IUser } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember, IBusinessMember } from '../database/models/BusinessMember';
import { AppError } from './errorHandler';
import { extractRequestContext, recordSecurityEvent } from '../services/securityMonitor';

// Extend Express Request interface within global namespace
declare global {
  namespace Express {
    interface Request {
      user?: IUser;
      businessId?: string;
      membership?: IBusinessMember;
    }
  }
}

interface DecodedToken {
  userId: string;
  email: string;
  tokenVersion?: number;
  tokenType?: 'SESSION' | 'PRE_AUTH_2FA';
  iat?: number;
  iss?: string;
  aud?: string;
}

/**
 * Authentication middleware validating the JWT token (cookie or header)
 * and resolving the multi-tenant business context for the user.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    let token = req.cookies?.token;

    // Fallback to Bearer token in Authorization header
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return next(new AppError('Authentication session token is missing', 401, 'UNAUTHORIZED'));
    }

    let decoded: DecodedToken;
    try {
      const verifyOptions: jwt.VerifyOptions = {
        algorithms: ['HS256'],
      };
      if (env.NODE_ENV !== 'test') {
        verifyOptions.issuer = env.JWT_ISSUER;
        verifyOptions.audience = env.JWT_AUDIENCE;
      }
      decoded = jwt.verify(token, env.JWT_SECRET, verifyOptions) as DecodedToken;

      if (decoded.tokenType && decoded.tokenType !== 'SESSION') {
        return next(
          new AppError(
            'Two-factor authentication verification is required before accessing protected resources',
            401,
            'TWO_FACTOR_CHALLENGE_TOKEN_REJECTED'
          )
        );
      }

      if (decoded.iss !== undefined && decoded.iss !== env.JWT_ISSUER) {
        return next(new AppError('Session token issuer is invalid', 401, 'UNAUTHORIZED'));
      }
      if (decoded.aud !== undefined && decoded.aud !== env.JWT_AUDIENCE) {
        return next(new AppError('Session token audience is invalid', 401, 'UNAUTHORIZED'));
      }
    } catch (err) {
      return next(new AppError('Session token is invalid or expired', 401, 'UNAUTHORIZED'));
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      return next(new AppError('Authorized user profile not found', 401, 'UNAUTHORIZED'));
    }

    if (user.status !== 'ACTIVE') {
      return next(new AppError('This user account has been suspended', 403, 'FORBIDDEN'));
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return next(new AppError('Session has been invalidated. Please sign in again.', 401, 'SESSION_INVALIDATED'));
    }

    if (user.passwordChangedAt && decoded.iat) {
      const changedAtSeconds = Math.floor(user.passwordChangedAt.getTime() / 1000);
      if (decoded.iat < changedAtSeconds) {
        return next(new AppError('Session invalidated after password change. Please sign in again.', 401, 'SESSION_INVALIDATED'));
      }
    }

    req.user = user;

    // Resolve current business tenant context
    const rawHeader = req.headers['x-business-id'];
    const requestedBusinessId = typeof rawHeader === 'string' ? rawHeader.trim() : '';
    let membership: IBusinessMember | null = null;

    if (requestedBusinessId) {
      if (!Types.ObjectId.isValid(requestedBusinessId)) {
        return next(new AppError('Invalid business workspace identifier', 400, 'BAD_REQUEST'));
      }

      membership = await BusinessMember.findOne({
        businessId: requestedBusinessId,
        userId: user._id,
        status: 'ACTIVE',
      });

      if (!membership) {
        const ctx = extractRequestContext(req);
        recordSecurityEvent({
          businessId: requestedBusinessId,
          actorId: user._id,
          category: 'TENANCY',
          eventType: 'CROSS_TENANT_ACCESS',
          severity: 'HIGH',
          clientIp: ctx.clientIp,
          correlationId: ctx.correlationId,
          path: ctx.path,
          method: ctx.method,
          statusCode: 403,
          summary: 'Rejected unauthorized cross-business workspace header access attempt',
        }).catch(() => {});

        return next(
          new AppError(
            'You do not have active access to the requested business workspace',
            403,
            'FORBIDDEN'
          )
        );
      }

      const requestedBusiness = await Business.findOne({
        _id: membership.businessId,
        status: 'ACTIVE',
      }).select('_id status');

      if (!requestedBusiness) {
        return next(
          new AppError(
            'Requested business workspace does not exist or is inactive',
            403,
            'FORBIDDEN'
          )
        );
      }
    } else {
      // Only fall back when the client did not specify an x-business-id header
      membership = await BusinessMember.findOne({
        userId: user._id,
        status: 'ACTIVE',
      });
    }

    if (membership) {
      req.businessId = membership.businessId.toString();
      req.membership = membership;
    }

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Guard middleware verifying that a request has a resolved business context.
 */
export function requireBusiness(req: Request, _res: Response, next: NextFunction): void {
  if (!req.businessId || !req.membership) {
    return next(
      new AppError(
        'An active business workspace context is required to access this resource',
        400,
        'BAD_REQUEST'
      )
    );
  }
  next();
}

/**
 * Guard middleware verifying that a user membership role satisfies authorization rules.
 */
export function requireRole(allowedRoles: ('OWNER' | 'ADMIN' | 'STAFF')[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.membership) {
      return next(new AppError('No business workspace context resolved', 401, 'UNAUTHORIZED'));
    }

    if (!allowedRoles.includes(req.membership.role)) {
      const ctx = extractRequestContext(req);
      recordSecurityEvent({
        businessId: req.businessId || null,
        actorId: req.user?._id || null,
        actorRole: req.membership.role,
        category: 'TENANCY',
        eventType: 'AUTH_FAILURE',
        severity: 'MEDIUM',
        clientIp: ctx.clientIp,
        correlationId: ctx.correlationId,
        path: ctx.path,
        method: ctx.method,
        statusCode: 403,
        summary: `Role ${req.membership.role} blocked from privileged action requiring ${allowedRoles.join('/')}`,
      }).catch(() => {});

      return next(
        new AppError(
          'You do not have the required permissions to perform this operation',
          403,
          'FORBIDDEN',
          {
            requiredRoles: allowedRoles,
            userRole: req.membership.role,
          }
        )
      );
    }

    next();
  };
}

const SENSITIVE_REAUTH_WINDOW_MS = 10 * 60 * 1000;

export function hasRecentSensitiveAuthentication(user?: IUser | null): boolean {
  if (!user) return false;
  const timestamps = [user.lastSensitiveAuthAt, user.lastLoginAt].filter(
    (d): d is Date => d instanceof Date && !Number.isNaN(d.getTime())
  );
  if (timestamps.length === 0) return false;
  const mostRecent = Math.max(...timestamps.map((d) => d.getTime()));
  return Date.now() - mostRecent <= SENSITIVE_REAUTH_WINDOW_MS;
}

export function requireOptionalSensitiveReauth(req: Request, _res: Response, next: NextFunction): void {
  if (String(process.env.REQUIRE_SENSITIVE_REAUTH ?? env.REQUIRE_SENSITIVE_REAUTH) !== 'true') {
    return next();
  }
  if (!req.user || !hasRecentSensitiveAuthentication(req.user)) {
    return next(
      new AppError(
        'Recent identity re-authentication is required to perform this sensitive change',
        401,
        'REAUTH_REQUIRED'
      )
    );
  }
  next();
}
