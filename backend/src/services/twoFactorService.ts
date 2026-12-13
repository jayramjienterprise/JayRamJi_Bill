import crypto from 'crypto';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { getTotpEncryptionKeyBuffer } from '../config/env';
import { AppError } from '../middleware/errorHandler';

const TOTP_ISSUER = 'Jay Ramji Enterprise';
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Generates a fresh 160-bit cryptographically random Base32 TOTP secret.
 */
export function generateTotpEnrollmentMaterial(userEmail: string): {
  base32Secret: string;
  otpauthUrl: string;
} {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label: userEmail,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });

  return {
    base32Secret: secret.base32,
    otpauthUrl: totp.toString(),
  };
}

export async function renderTotpQrDataUrl(otpauthUrl: string): Promise<string> {
  return QRCode.toDataURL(otpauthUrl, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

/**
 * Encrypts a plaintext Base32 TOTP secret at rest using AES-256-GCM and a dedicated key.
 */
export function encryptTotpSecret(plaintextBase32: string): string {
  const key = getTotpEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextBase32, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts a stored AES-256-GCM encrypted TOTP secret cleanly, failing closed on tampering or key mismatch.
 */
export function decryptTotpSecret(encryptedPayload: string): string {
  try {
    const parts = String(encryptedPayload || '').split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('Invalid TOTP secret envelope version');
    }
    const [, ivHex, tagHex, dataHex] = parts;
    const key = getTotpEncryptionKeyBuffer();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new AppError('Unable to verify 2FA authenticator configuration', 500, 'TWO_FACTOR_SECRET_UNREADABLE');
  }
}

/**
 * Verifies a 6-digit TOTP code against an encrypted secret with +/-1 step tolerance (30s steps)
 * and enforces strictly increasing step counter replay protection.
 */
export function verifyTotpCode(params: {
  encryptedSecret: string;
  userEmail: string;
  code: string;
  lastVerifiedStep?: number | null;
  nowMs?: number;
}): { valid: boolean; matchedStep: number | null; replayed: boolean } {
  const normalizedCode = String(params.code || '').replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { valid: false, matchedStep: null, replayed: false };
  }

  const base32 = decryptTotpSecret(params.encryptedSecret);
  const totp = new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label: params.userEmail,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32),
  });

  const nowMs = params.nowMs ?? Date.now();
  const delta = totp.validate({ token: normalizedCode, window: 1, timestamp: nowMs });
  if (delta === null) {
    return { valid: false, matchedStep: null, replayed: false };
  }

  const currentStep = Math.floor(nowMs / 1000 / 30);
  const matchedStep = currentStep + delta;

  if (
    typeof params.lastVerifiedStep === 'number' &&
    matchedStep <= params.lastVerifiedStep
  ) {
    return { valid: false, matchedStep, replayed: true };
  }

  return { valid: true, matchedStep, replayed: false };
}

export function normalizeRecoveryCode(rawCode: string): string {
  return String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

export function hashRecoveryCode(rawCode: string): string {
  const canonical = normalizeRecoveryCode(rawCode);
  const pepper = getTotpEncryptionKeyBuffer();
  return crypto.createHmac('sha256', pepper).update(`recovery:${canonical}`, 'utf8').digest('hex');
}

export function generateRecoveryCodes(count = 10): {
  plaintextCodes: string[];
  hashedEntries: Array<{ codeHash: string; usedAt: Date | null }>;
} {
  const plaintextCodes: string[] = [];
  const hashedEntries: Array<{ codeHash: string; usedAt: Date | null }> = [];
  const seen = new Set<string>();

  while (plaintextCodes.length < count) {
    const bytes = crypto.randomBytes(12);
    let raw = '';
    for (let i = 0; i < 12; i++) {
      raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    plaintextCodes.push(formatted);
    hashedEntries.push({
      codeHash: hashRecoveryCode(formatted),
      usedAt: null,
    });
  }

  return { plaintextCodes, hashedEntries };
}
