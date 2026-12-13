import crypto from 'crypto';
import mongoose from 'mongoose';
import { Request } from 'express';
import { SecurityEvent, SecurityEventCategory, SecurityEventSeverity } from '../database/models/SecurityEvent';

export interface SecurityEventInput {
  businessId?: unknown;
  actorId?: unknown;
  actorRole?: string | null;
  category: SecurityEventCategory;
  eventType: string;
  severity?: SecurityEventSeverity;
  clientIp?: string | null;
  correlationId?: string | null;
  path?: string | null;
  method?: string | null;
  statusCode?: number | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
}

const ALERT_WINDOW_MS = 10 * 60 * 1000;
const ALERT_COOLDOWN_MS = 10 * 60 * 1000;
const alertCounters = new Map<string, number[]>();
const alertCooldowns = new Map<string, number>();

const THRESHOLD_RULES: Record<string, number> = {
  FAILED_LOGIN: 5,
  TWO_FACTOR_FAILED: 5,
  RECOVERY_CODE_FAILED: 3,
  CROSS_TENANT_ACCESS: 3,
  SUSPICIOUS_UPLOAD_REJECTED: 5,
  RATE_LIMIT_EXCEEDED: 10,
  FORGOT_PASSWORD_BURST: 5,
};

/**
 * Redacts public share tokens, mobile QR tokens, reset tokens, and sensitive query params from logged URLs.
 */
export function sanitizeLoggedPath(rawUrl?: string | null): string {
  const input = String(rawUrl || '');
  if (!input) return '';
  return input
    .replace(/(\/public\/invoices\/)([^/?#\s]+)/gi, '$1[REDACTED_TOKEN]')
    .replace(/(\/upload-sessions\/public\/)([^/?#\s]+)/gi, '$1[REDACTED_TOKEN]')
    .replace(/(\/share\/)([^/?#\s]+)/gi, '$1[REDACTED_TOKEN]')
    .replace(/(\/upload-proof\/)([^/?#\s]+)/gi, '$1[REDACTED_TOKEN]')
    .replace(/([?&](?:token|resetToken|challenge|code|signature|sig|X-Amz-Signature)=)([^&#\s]+)/gi, '$1[REDACTED]');
}

export function hashClientIpForLog(ip?: string | null): string | null {
  const normalized = String(ip || '').trim().replace(/^::ffff:/, '');
  if (!normalized || normalized === 'unknown') return null;
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function redactObjectValues(obj?: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!obj || typeof obj !== 'object') return null;
  const sensitiveKeyPattern = /password|secret|token|recovery|otp|totp|signedUrl|secureUrl|authorization|cookie/i;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (sensitiveKeyPattern.test(k)) {
      clean[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      clean[k] = sanitizeLoggedPath(v).slice(0, 240);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = redactObjectValues(v as Record<string, unknown>);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

function evaluateAlertThreshold(eventType: string, scopeKey: string): boolean {
  const threshold = THRESHOLD_RULES[eventType];
  if (!threshold) {
    return eventType === 'RATE_LIMIT_STORAGE_FAILURE' || eventType === 'RECONCILIATION_DISCREPANCY';
  }
  const now = Date.now();
  const key = `${eventType}:${scopeKey}`;
  const recent = (alertCounters.get(key) || []).filter((ts) => now - ts < ALERT_WINDOW_MS);
  recent.push(now);
  alertCounters.set(key, recent);

  if (alertCounters.size > 500) {
    const firstKey = alertCounters.keys().next().value;
    if (firstKey) alertCounters.delete(firstKey);
  }

  if (recent.length >= threshold) {
    const lastAlerted = alertCooldowns.get(key) || 0;
    if (now - lastAlerted >= ALERT_COOLDOWN_MS) {
      alertCooldowns.set(key, now);
      return true;
    }
  }
  return false;
}

export function resetSecurityMonitorState(): void {
  alertCounters.clear();
  alertCooldowns.clear();
}

export function extractRequestContext(req?: Request | null): {
  clientIp: string | null;
  correlationId: string | null;
  path: string | null;
  method: string | null;
} {
  if (!req) {
    return { clientIp: null, correlationId: null, path: null, method: null };
  }
  const rawCorr = req.headers?.['x-correlation-id'] || req.headers?.['x-request-id'];
  const correlationId = typeof rawCorr === 'string' && rawCorr.trim() ? rawCorr.trim().slice(0, 128) : null;
  const rawIp = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;
  return {
    clientIp: rawIp,
    correlationId,
    path: sanitizeLoggedPath(req.originalUrl || req.url || req.path),
    method: req.method || null,
  };
}

export async function recordSecurityEvent(input: SecurityEventInput): Promise<void> {
  try {
    const ipHash = hashClientIpForLog(input.clientIp);
    const scopeKey = String(input.businessId || input.actorId || ipHash || 'global');
    const isAlertTriggered = evaluateAlertThreshold(input.eventType, scopeKey);
    const safeMetadata = redactObjectValues(input.metadata);
    const safePath = sanitizeLoggedPath(input.path);
    const severity: SecurityEventSeverity =
      isAlertTriggered && (!input.severity || input.severity === 'LOW' || input.severity === 'INFO')
        ? 'HIGH'
        : input.severity || 'INFO';

    if (isAlertTriggered || severity === 'HIGH' || severity === 'CRITICAL') {
      console.warn(
        JSON.stringify({
          tag: isAlertTriggered ? 'SECURITY_ALERT' : 'SECURITY_EVENT',
          category: input.category,
          eventType: input.eventType,
          severity,
          businessId: input.businessId ? String(input.businessId) : null,
          actorId: input.actorId ? String(input.actorId) : null,
          ipHash,
          correlationId: input.correlationId || null,
          path: safePath || null,
          summary: input.summary,
          timestamp: new Date().toISOString(),
        })
      );
    }

    if (mongoose.connection.readyState !== 1) return;

    await SecurityEvent.create({
      businessId:
        input.businessId && mongoose.Types.ObjectId.isValid(String(input.businessId))
          ? new mongoose.Types.ObjectId(String(input.businessId))
          : null,
      actorId:
        input.actorId && mongoose.Types.ObjectId.isValid(String(input.actorId))
          ? new mongoose.Types.ObjectId(String(input.actorId))
          : null,
      actorRole: input.actorRole || null,
      category: input.category,
      eventType: input.eventType,
      severity,
      clientIpHash: ipHash,
      correlationId: input.correlationId || null,
      path: safePath || null,
      method: input.method || null,
      statusCode: input.statusCode ?? null,
      summary: String(input.summary || input.eventType).slice(0, 500),
      metadata: safeMetadata,
      isAlertTriggered,
      createdAt: new Date(),
    });
  } catch (err: any) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[SecurityMonitor] Event persistence error:', err?.message || err);
    }
  }
}
