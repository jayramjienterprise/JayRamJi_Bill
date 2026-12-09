import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';

const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 100 * 1024;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Per-instance fixed-window rate guard against relay abuse
const relayHits = new Map<string, { count: number; resetAt: number }>();
const RELAY_WINDOW_MS = 60 * 1000;
const RELAY_MAX_PER_MIN = 30;

function checkRelayRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const entry = relayHits.get(clientKey);
  if (!entry || now > entry.resetAt) {
    relayHits.set(clientKey, { count: 1, resetAt: now + RELAY_WINDOW_MS });
    return true;
  }
  if (entry.count >= RELAY_MAX_PER_MIN) return false;
  entry.count += 1;
  return true;
}

function timingSafeBearerMatch(authHeader: string, expectedSecret: string): boolean {
  if (!expectedSecret || expectedSecret.length < 32) return false;
  const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  try {
    const internalSecret = (process.env.INTERNAL_EMAIL_SECRET || '').trim();
    const emailUser = (process.env.EMAIL_USER || '').trim();
    const emailPass = (process.env.EMAIL_PASS || '').trim();

    if (!internalSecret || internalSecret.length < 32 || !emailUser || !emailPass) {
      return NextResponse.json(
        { success: false, error: 'Email relay service is not configured' },
        { status: 503 }
      );
    }

    const authHeader = req.headers.get('authorization') || '';
    if (!timingSafeBearerMatch(authHeader, internalSecret)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized email relay request' },
        { status: 401 }
      );
    }

    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'internal';
    if (!checkRelayRateLimit(clientIp)) {
      return NextResponse.json(
        { success: false, error: 'Email relay rate limit exceeded' },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request payload' },
        { status: 400 }
      );
    }

    const { to, subject, html, text } = body as Record<string, unknown>;
    if (
      typeof to !== 'string' ||
      !EMAIL_REGEX.test(to.trim()) ||
      typeof subject !== 'string' ||
      subject.trim().length === 0 ||
      subject.length > MAX_SUBJECT_LENGTH ||
      (!html && !text) ||
      (html !== undefined && (typeof html !== 'string' || html.length > MAX_BODY_LENGTH)) ||
      (text !== undefined && (typeof text !== 'string' || text.length > MAX_BODY_LENGTH))
    ) {
      return NextResponse.json(
        { success: false, error: 'Invalid email payload' },
        { status: 400 }
      );
    }

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: emailUser,
        pass: emailPass,
      },
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
    });

    // Always force configured sender; never accept caller-supplied from/cc/bcc/attachments
    const info = await transporter.sendMail({
      from: `"Jay Ramji Enterprise" <${emailUser}>`,
      to: to.trim(),
      subject: subject.trim(),
      text: typeof text === 'string' ? text : '',
      html: typeof html === 'string' ? html : '',
    });

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
      message: 'Email dispatched successfully',
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to relay email',
      },
      { status: 500 }
    );
  }
}
