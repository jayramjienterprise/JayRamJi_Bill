import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

// Load environment variables from .env file
dotenv.config({ path: path.join(__dirname, '../../.env') });

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  MONGODB_URI: z.string().default(''),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  ALLOWED_ORIGINS: z.string().optional().default(''),
  JWT_SECRET: z.string().default('development_jwt_signing_secret_key_1234567890'),
  JWT_ISSUER: z.string().default('jayramji-bill-api'),
  JWT_AUDIENCE: z.string().default('jayramji-bill-app'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  TOTP_ENCRYPTION_KEY: z.string().optional().default(''),
  TRUST_PROXY_HOPS: z.string().optional().default('1'),
  RATE_LIMIT_STORE: z.enum(['mongodb', 'memory']).optional().default('mongodb'),
  REQUIRE_SENSITIVE_REAUTH: z.string().optional().default('false'),
  TWO_FACTOR_CHALLENGE_TTL_SECONDS: z.coerce.number().default(300),
  EMAIL_USER: z.string().optional().default(''),
  EMAIL_PASS: z.string().optional().default(''),
  EMAIL_SERVICE: z.string().optional().default(''),
  EMAIL_HOST: z.string().optional().default('smtp.gmail.com'),
  EMAIL_PORT: z.coerce.number().optional().default(587),
  EMAIL_SECURE: z.coerce.boolean().optional().default(false),
  EMAIL_RELAY_URL: z.string().optional().default(''),
  INTERNAL_EMAIL_SECRET: z.string().optional().default(''),
  NVIDIA_NIM_API_KEY: z.string().optional().default(''),
  NVIDIA_NIM_MODEL: z.string().optional().default('meta/llama-3.2-11b-vision-instruct'),
  NVIDIA_NIM_BASE_URL: z.string().default('https://integrate.api.nvidia.com/v1'),
  PURCHASE_DRAFT_TTL_HOURS: z.coerce.number().default(48),
  PURCHASE_SCANNER_MAX_FILE_SIZE_MB: z.coerce.number().default(15),
  PURCHASE_SCANNER_MAX_PAGES: z.coerce.number().default(10),
  PURCHASE_SCANNER_TARGET_DPI: z.coerce.number().default(150),
  // Phase 5.13.1 / Fix: Realistic NIM timeouts for multimodal vision LLMs.
  // Real multimodal document extraction typically takes 25-45s on NVIDIA NIM cloud.
  // Per-attempt: 60000ms. Total NIM budget: 90000ms. Global scanner deadline: 90000ms.
  PURCHASE_SCANNER_NIM_TIMEOUT_MS: z.coerce.number().default(60000),
  NVIDIA_NIM_REQUEST_TIMEOUT_MS: z.coerce.number().default(60000),
  NVIDIA_NIM_MAX_ATTEMPTS: z.coerce.number().default(2),
  NVIDIA_NIM_TOTAL_TIMEOUT_MS: z.coerce.number().default(90000),
  GLOBAL_SCANNER_DEADLINE_MS: z.coerce.number().default(90000),
  PURCHASE_SCANNER_MAX_NIM_PAYLOAD_MB: z.coerce.number().default(20),
  PURCHASE_SCANNER_MAX_PAGE_IMAGE_MB: z.coerce.number().default(5),
  PURCHASE_SCANNER_NIM_MAX_OUTPUT_TOKENS: z.coerce.number().default(4096),
  PURCHASE_SCANNER_MAX_RESPONSE_MB: z.coerce.number().default(10),
  PURCHASE_CONFIRMATION_LOCK_TIMEOUT_MS: z.coerce.number().default(60000),
});

const parsed = envSchema.safeParse(process.env);

let validatedEnv: z.infer<typeof envSchema>;

if (!parsed.success) {
  console.warn('⚠️ Environment schema parsing warnings:');
  console.warn(JSON.stringify(parsed.error.format(), null, 2));
  validatedEnv = {
    PORT: Number(process.env.PORT) || 5000,
    NODE_ENV: (process.env.NODE_ENV as any) || 'development',
    MONGODB_URI: process.env.MONGODB_URI || '',
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || undefined,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || undefined,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || undefined,
    FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || '',
    JWT_SECRET: process.env.JWT_SECRET || 'development_jwt_signing_secret_key_1234567890',
    JWT_ISSUER: process.env.JWT_ISSUER || 'jayramji-bill-api',
    JWT_AUDIENCE: process.env.JWT_AUDIENCE || 'jayramji-bill-app',
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
    TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY || '',
    TRUST_PROXY_HOPS: process.env.TRUST_PROXY_HOPS || '1',
    RATE_LIMIT_STORE: (process.env.RATE_LIMIT_STORE as any) || 'mongodb',
    REQUIRE_SENSITIVE_REAUTH: process.env.REQUIRE_SENSITIVE_REAUTH || 'false',
    TWO_FACTOR_CHALLENGE_TTL_SECONDS: Number(process.env.TWO_FACTOR_CHALLENGE_TTL_SECONDS) || 300,
    EMAIL_USER: process.env.EMAIL_USER || '',
    EMAIL_PASS: process.env.EMAIL_PASS || '',
    EMAIL_SERVICE: process.env.EMAIL_SERVICE || '',
    EMAIL_HOST: process.env.EMAIL_HOST || 'smtp.gmail.com',
    EMAIL_PORT: Number(process.env.EMAIL_PORT) || 587,
    EMAIL_SECURE: process.env.EMAIL_SECURE !== undefined ? process.env.EMAIL_SECURE === 'true' : false,
    EMAIL_RELAY_URL: process.env.EMAIL_RELAY_URL || '',
    INTERNAL_EMAIL_SECRET: process.env.INTERNAL_EMAIL_SECRET || '',
    NVIDIA_NIM_API_KEY: process.env.NVIDIA_NIM_API_KEY || '',
    NVIDIA_NIM_MODEL: process.env.NVIDIA_NIM_MODEL || 'meta/llama-3.2-11b-vision-instruct',
    NVIDIA_NIM_BASE_URL: process.env.NVIDIA_NIM_BASE_URL || 'https://integrate.api.nvidia.com/v1',
    PURCHASE_DRAFT_TTL_HOURS: Number(process.env.PURCHASE_DRAFT_TTL_HOURS) || 48,
    PURCHASE_SCANNER_MAX_FILE_SIZE_MB: Number(process.env.PURCHASE_SCANNER_MAX_FILE_SIZE_MB) || 15,
    PURCHASE_SCANNER_MAX_PAGES: Number(process.env.PURCHASE_SCANNER_MAX_PAGES) || 10,
    PURCHASE_SCANNER_TARGET_DPI: Number(process.env.PURCHASE_SCANNER_TARGET_DPI) || 150,
    PURCHASE_SCANNER_NIM_TIMEOUT_MS: Number(process.env.PURCHASE_SCANNER_NIM_TIMEOUT_MS) || 60000,
    NVIDIA_NIM_REQUEST_TIMEOUT_MS: Number(process.env.NVIDIA_NIM_REQUEST_TIMEOUT_MS) || 60000,
    NVIDIA_NIM_MAX_ATTEMPTS: Number(process.env.NVIDIA_NIM_MAX_ATTEMPTS) || 2,
    NVIDIA_NIM_TOTAL_TIMEOUT_MS: Number(process.env.NVIDIA_NIM_TOTAL_TIMEOUT_MS) || 90000,
    GLOBAL_SCANNER_DEADLINE_MS: Number(process.env.GLOBAL_SCANNER_DEADLINE_MS) || 90000,
    PURCHASE_SCANNER_MAX_NIM_PAYLOAD_MB: Number(process.env.PURCHASE_SCANNER_MAX_NIM_PAYLOAD_MB) || 20,
    PURCHASE_SCANNER_MAX_PAGE_IMAGE_MB: Number(process.env.PURCHASE_SCANNER_MAX_PAGE_IMAGE_MB) || 5,
    PURCHASE_SCANNER_NIM_MAX_OUTPUT_TOKENS: Number(process.env.PURCHASE_SCANNER_NIM_MAX_OUTPUT_TOKENS) || 4096,
    PURCHASE_SCANNER_MAX_RESPONSE_MB: Number(process.env.PURCHASE_SCANNER_MAX_RESPONSE_MB) || 10,
    PURCHASE_CONFIRMATION_LOCK_TIMEOUT_MS: Number(process.env.PURCHASE_CONFIRMATION_LOCK_TIMEOUT_MS) || 60000,
  };
} else {
  validatedEnv = parsed.data;
}

export interface ProductionEnvValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const KNOWN_INSECURE_SECRETS = new Set([
  'development_jwt_signing_secret_key_1234567890',
  'your_jwt_secret_key_change_in_production_1234567890',
  'jre_internal_email_secret_key_2026',
  'dev_totp_encryption_secret_key_not_for_production_123456',
  'your_totp_encryption_key_change_in_production_123456',
  'secret',
  'changeme',
]);

export function resolveExpressTrustProxy(rawValue?: string | null): number | string | string[] | false {
  const raw = String(rawValue ?? '').trim();
  if (!raw || raw.toLowerCase() === 'false' || raw === '0') {
    return false;
  }
  if (raw.toLowerCase() === 'true') {
    // Unbounded true trusts arbitrary client X-Forwarded-For headers; clamp safely outside explicit misconfig error
    return 1;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops > 0 ? Math.min(hops, 10) : false;
  }
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 1) return parts[0];
  return parts.length > 1 ? parts : false;
}

export function getTotpEncryptionKeyBuffer(): Buffer {
  const configured = String(process.env.TOTP_ENCRYPTION_KEY ?? validatedEnv.TOTP_ENCRYPTION_KEY ?? '').trim();
  const nodeEnv = String(process.env.NODE_ENV ?? validatedEnv.NODE_ENV ?? 'development');

  if (!configured) {
    if (nodeEnv === 'production' && !process.env.JEST_WORKER_ID) {
      throw new Error('TOTP_ENCRYPTION_KEY must be configured in production before encrypting or decrypting 2FA secrets.');
    }
    const devFallback = 'dev_totp_encryption_secret_key_not_for_production_123456';
    return cryptoKeyFromSecret(devFallback);
  }

  return cryptoKeyFromSecret(configured);
}

function cryptoKeyFromSecret(secret: string): Buffer {
  const nodeCrypto = require('crypto') as typeof import('crypto');
  if (/^[0-9a-fA-F]{64}$/.test(secret)) {
    return Buffer.from(secret, 'hex');
  }
  return nodeCrypto.createHash('sha256').update(secret, 'utf8').digest();
}

export function validateProductionEnvironment(
  target: Partial<Env> & { PUPPETEER_EXECUTABLE_PATH?: string } = validatedEnv
): ProductionEnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!target.MONGODB_URI || !String(target.MONGODB_URI).trim()) {
    errors.push('MONGODB_URI is required in production.');
  }

  const jwtSecret = String(target.JWT_SECRET || '').trim();
  if (!jwtSecret || KNOWN_INSECURE_SECRETS.has(jwtSecret)) {
    errors.push('JWT_SECRET must be replaced with a cryptographically random production secret.');
  } else if (jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be at least 32 characters in production.');
  }

  const frontendUrl = String(target.FRONTEND_URL || '').trim();
  if (!frontendUrl) {
    errors.push('FRONTEND_URL is required in production.');
  } else {
    try {
      const parsedUrl = new URL(frontendUrl);
      const host = parsedUrl.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
        errors.push('FRONTEND_URL cannot point to localhost or loopback in production.');
      } else if (parsedUrl.protocol !== 'https:') {
        errors.push('FRONTEND_URL must use https:// in production.');
      }
    } catch {
      errors.push('FRONTEND_URL must be a valid URL in production.');
    }
  }

  const emailRelayUrl = String(target.EMAIL_RELAY_URL || '').trim();
  const internalEmailSecret = String(target.INTERNAL_EMAIL_SECRET || '').trim();
  if (emailRelayUrl) {
    if (!internalEmailSecret || KNOWN_INSECURE_SECRETS.has(internalEmailSecret) || internalEmailSecret.length < 32) {
      errors.push('INTERNAL_EMAIL_SECRET must be an independent 32+ character secret when EMAIL_RELAY_URL is configured.');
    } else if (internalEmailSecret === jwtSecret) {
      errors.push('INTERNAL_EMAIL_SECRET must not reuse JWT_SECRET.');
    }
  }

  if (!target.CLOUDINARY_CLOUD_NAME || !target.CLOUDINARY_API_KEY || !target.CLOUDINARY_API_SECRET) {
    warnings.push('Cloudinary credentials (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET) are incomplete; PDF/asset uploads will fail in production.');
  }

  if ('TOTP_ENCRYPTION_KEY' in target) {
    const totpKey = String(target.TOTP_ENCRYPTION_KEY || '').trim();
    if (!totpKey || KNOWN_INSECURE_SECRETS.has(totpKey)) {
      errors.push('TOTP_ENCRYPTION_KEY must be configured with a unique random production secret.');
    } else if (totpKey.length < 32) {
      errors.push('TOTP_ENCRYPTION_KEY must be at least 32 characters (or 64 hex characters) in production.');
    } else if (totpKey === jwtSecret) {
      errors.push('TOTP_ENCRYPTION_KEY must be independent from JWT_SECRET.');
    }
  }

  const rawTrustProxy = String(target.TRUST_PROXY_HOPS ?? '').trim().toLowerCase();
  if (rawTrustProxy === 'true') {
    errors.push('TRUST_PROXY_HOPS cannot be set to unbounded "true" in production. Set an explicit hop count (e.g. 1) or proxy subnet.');
  }

  const execPath = target.PUPPETEER_EXECUTABLE_PATH ?? process.env.PUPPETEER_EXECUTABLE_PATH;
  if (execPath && !fs.existsSync(execPath)) {
    warnings.push(`PUPPETEER_EXECUTABLE_PATH (${execPath}) does not exist on disk.`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function assertValidProductionEnvironment(
  target: Partial<Env> & { PUPPETEER_EXECUTABLE_PATH?: string } = validatedEnv
): void {
  const report = validateProductionEnvironment(target);
  for (const warn of report.warnings) {
    console.warn(`⚠️ CONFIG WARNING: ${warn}`);
  }
  if (!report.ok) {
    for (const err of report.errors) {
      console.error(`❌ CONFIG ERROR: ${err}`);
    }
    throw new Error(`Invalid production environment configuration: ${report.errors.join(' ')}`);
  }
}

// Fail closed in production startup unless inside Jest test runner
if (validatedEnv.NODE_ENV === 'production' && !process.env.JEST_WORKER_ID) {
  assertValidProductionEnvironment(validatedEnv);
} else if (validatedEnv.NODE_ENV === 'development') {
  if (!validatedEnv.MONGODB_URI) {
    validatedEnv.MONGODB_URI = 'mongodb://127.0.0.1:27017/jayramji_bill';
  }
}

export function isSafeTestDatabaseUri(uri: string): boolean {
  if (!uri || uri.startsWith('mongodb+srv://')) return false;
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.toLowerCase();
    const dbName = parsed.pathname.replace(/^\//, '').split('/')[0] || '';
    const isLocalHost = host === '127.0.0.1' || host === 'localhost' || host === 'mongo' || host === 'mongodb';
    return isLocalHost && /test/i.test(dbName);
  } catch {
    return false;
  }
}

// Automatically isolate automated test runs into a dedicated local test database
if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
  const testUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jayramji_bill_test';
  if (!isSafeTestDatabaseUri(testUri)) {
    throw new Error('TEST_MONGODB_URI must point to a local database whose name includes "test".');
  }
  validatedEnv.MONGODB_URI = testUri;
}

export const env = validatedEnv;
export type Env = z.infer<typeof envSchema>;
