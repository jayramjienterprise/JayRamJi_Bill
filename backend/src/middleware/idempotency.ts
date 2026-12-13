import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { IdempotencyKey } from '../database/models/IdempotencyKey';
import { AppError } from './errorHandler';

function sortCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortCanonicalValue);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = sortCanonicalValue(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

function buildRequestFingerprint(req: Request): { method: string; path: string; requestHash: string } {
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
  const canonicalPath = fullPath.replace(/^\/api(?:\/backend(?:\/api)?)?/, '') || '/';
  const method = req.method.toUpperCase();
  const payload = JSON.stringify({
    method,
    path: canonicalPath,
    body: sortCanonicalValue(req.body ?? {}),
  });
  const requestHash = crypto.createHash('sha256').update(payload).digest('hex');
  return { method, path: canonicalPath, requestHash };
}

export async function idempotency(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawKey = req.headers['idempotency-key'] as string;
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) {
      return next();
    }

    const businessId = req.businessId;
    if (!businessId) {
      return next(new AppError('Business workspace context is required for idempotent requests', 400, 'BAD_REQUEST'));
    }
    const actorId = req.user?._id ? String(req.user._id) : null;
    const actorRole = req.membership?.role || null;

    const { method, path, requestHash } = buildRequestFingerprint(req);

    // 1. Try to find if the key already exists
    let existing = await IdempotencyKey.findOne({ key, businessId });

    if (existing) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        return next(
          new AppError(
            'Idempotency key cannot be reused for a different operation or payload',
            409,
            'IDEMPOTENCY_KEY_REUSE_CONFLICT'
          )
        );
      }
      if (!existing.actorId || !actorId || String(existing.actorId) !== actorId) {
        return next(
          new AppError(
            'Idempotency key cannot be replayed by a different or unverified user account',
            409,
            'IDEMPOTENCY_ACTOR_MISMATCH'
          )
        );
      }
      if (!existing.actorRole || !actorRole || existing.actorRole !== actorRole) {
        return next(
          new AppError(
            'Idempotency replay blocked because actor workspace permissions are missing or have changed',
            403,
            'IDEMPOTENCY_PRIVILEGE_CHANGED'
          )
        );
      }

      if (existing.responseStatus === 0) {
        const ageMs = Date.now() - new Date(existing.createdAt).getTime();
        if (ageMs < 60_000) {
          // Status 0 means a request is currently processing (pending lock)
          return next(new AppError('A request with this idempotency key is already in progress', 409, 'CONFLICT'));
        }
        await IdempotencyKey.deleteOne({ _id: existing._id, responseStatus: 0 });
        existing = null;
      }

      if (existing) {
        // Return cached response
        res.status(existing.responseStatus).json(existing.responseBody);
        return;
      }
    }

    // 2. Lock the key as pending (status: 0)
    try {
      await IdempotencyKey.create({
        key,
        businessId,
        actorId,
        actorRole,
        method,
        path,
        requestHash,
        responseStatus: 0,
        responseBody: { status: 'PENDING' },
      });
    } catch (err: any) {
      // If concurrent insertion occurred, Mongo will throw a duplicate key error (code 11000)
      if (err.code === 11000) {
        const raceExisting = await IdempotencyKey.findOne({ key, businessId });
        if (raceExisting?.requestHash && raceExisting.requestHash !== requestHash) {
          return next(
            new AppError(
              'Idempotency key cannot be reused for a different operation or payload',
              409,
              'IDEMPOTENCY_KEY_REUSE_CONFLICT'
            )
          );
        }
        if (raceExisting && (!raceExisting.actorId || !actorId || String(raceExisting.actorId) !== actorId)) {
          return next(
            new AppError(
              'Idempotency key cannot be replayed by a different user account',
              409,
              'IDEMPOTENCY_ACTOR_MISMATCH'
            )
          );
        }
        if (raceExisting && (!raceExisting.actorRole || !actorRole || raceExisting.actorRole !== actorRole)) {
          return next(
            new AppError(
              'Idempotency replay blocked because actor workspace permissions are missing or have changed',
              403,
              'IDEMPOTENCY_PRIVILEGE_CHANGED'
            )
          );
        }
        if (raceExisting && raceExisting.responseStatus !== 0) {
          res.status(raceExisting.responseStatus).json(raceExisting.responseBody);
          return;
        }
        return next(new AppError('A request with this idempotency key is already in progress', 409, 'CONFLICT'));
      }
      throw err;
    }

    // 3. Intercept res.json to save the response on completion
    const originalJson = res.json;
    res.json = function (body: any): Response {
      res.json = originalJson;

      const status = res.statusCode;
      if (status >= 500 || status === 409) {
        // For server-side crashes/conflicts, release the lock so user can safely retry
        IdempotencyKey.deleteOne({ key, businessId, requestHash })
          .catch((e) => console.error('Error cleaning up failed idempotency key:', e));
      } else {
        IdempotencyKey.updateOne(
          { key, businessId, requestHash },
          { $set: { responseStatus: status, responseBody: body } }
        ).catch((e) => console.error('Error saving idempotency response cache:', e));
      }

      return originalJson.call(this, body);
    };

    next();
  } catch (error) {
    next(error);
  }
}
