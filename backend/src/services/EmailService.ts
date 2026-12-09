import nodemailer from 'nodemailer';
import { env } from '../config/env';

/**
 * Service managing email delivery via Gmail SMTP.
 */
class EmailService {
  private transporter: nodemailer.Transporter | null = null;

  private createTransporter(options?: { port?: number; secure?: boolean; useService?: boolean }): nodemailer.Transporter | null {
    if (!env.EMAIL_USER || !env.EMAIL_PASS) {
      console.warn('⚠️ [EmailService] EMAIL_USER or EMAIL_PASS not configured. Email sending will be skipped.');
      return null;
    }

    // If explicit service 'gmail' is requested or specified in env
    if (options?.useService || (env.EMAIL_SERVICE && env.EMAIL_SERVICE.toLowerCase() === 'gmail')) {
      return nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: env.EMAIL_USER,
          pass: env.EMAIL_PASS,
        },
        connectionTimeout: 15000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      });
    }

    const port = options?.port ?? (env.EMAIL_PORT || 587);
    const secure = options?.secure ?? (port === 465 ? true : (env.EMAIL_SECURE ?? false));

    return nodemailer.createTransport({
      host: env.EMAIL_HOST || 'smtp.gmail.com',
      port,
      secure,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      dnsTimeout: 8000,
      auth: {
        user: env.EMAIL_USER,
        pass: env.EMAIL_PASS,
      },
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
    });
  }

  private getTransporter(): nodemailer.Transporter | null {
    if (!this.transporter) {
      this.transporter = this.createTransporter();
    }
    return this.transporter;
  }

  private createFallbackTransporter(): nodemailer.Transporter | null {
    // If primary was port 465, fallback to 587 STARTTLS or service: 'gmail'
    if (env.EMAIL_PORT === 465) {
      return this.createTransporter({ port: 587, secure: false });
    }
    // Otherwise fallback to service: 'gmail'
    return this.createTransporter({ useService: true });
  }

  /**
   * Pre-warms and verifies SMTP connection asynchronously on application startup
   */
  async verifyConnection(): Promise<boolean> {
    const transporter = this.getTransporter();
    if (!transporter) return false;

    try {
      await transporter.verify();
      console.log('✅ [EmailService] SMTP connection verified and ready.');
      return true;
    } catch (err: any) {
      console.warn(`⚠️ [EmailService] Primary SMTP connection attempt failed (${err.message}). Trying fallback transport...`);
      try {
        const fallback = this.createFallbackTransporter();
        if (fallback) {
          await fallback.verify();
          this.transporter = fallback;
          console.log('✅ [EmailService] Fallback SMTP connection verified and ready.');
          return true;
        }
      } catch (fallbackErr: any) {
        console.warn('⚠️ [EmailService] Fallback SMTP connection also failed:', fallbackErr.message);
      }
      return false;
    }
  }

  /**
   * Sends password reset email with secure 30-minute reset link
   */
  async sendPasswordResetEmail(toEmail: string, resetUrl: string, recipientName?: string): Promise<boolean> {
    const greeting = recipientName ? `Hello ${recipientName},` : 'Hello,';
    const transporter = this.getTransporter();

    if (!transporter) {
      if (env.EMAIL_RELAY_URL && env.INTERNAL_EMAIL_SECRET) {
        return this.sendViaRelay({
          to: toEmail,
          subject: 'Reset your Jay Ramji Enterprise password',
          text: `Jay Ramji Enterprise password reset requested. ${greeting}`,
          html: `<p>Use your password reset link:</p><p><a href="${resetUrl}">Reset Your Password</a></p>`,
        });
      }
      console.warn(`⚠️ [EmailService] Email transport unconfigured; password reset delivery skipped for ${toEmail}`);
      return false;
    }

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset your Jay Ramji Enterprise password</title>
</head>
<body style="margin: 0; padding: 0; background-color: #F7F8FA; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #17212B;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #F7F8FA; padding: 36px 16px;">
    <tr>
      <td align="center">
        <table width="100%" max-width="520" border="0" cellspacing="0" cellpadding="0" style="max-width: 520px; background-color: #FFFFFF; border-radius: 16px; border: 1px solid #D9E0E7; overflow: hidden; box-shadow: 0 4px 20px rgba(0, 0, 0, 0.05);">
          
          <!-- Header -->
          <tr>
            <td style="padding: 32px 32px 24px 32px; text-align: center; border-bottom: 1px solid #E8EDF2; background-color: #FFFFFF;">
              <div style="display: inline-block; width: 48px; height: 48px; line-height: 48px; background-color: #17324D; border-radius: 12px; font-weight: 900; color: #FFFFFF; font-size: 18px; margin-bottom: 12px; box-shadow: 0 2px 8px rgba(23, 50, 77, 0.2);">
                JRE
              </div>
              <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 0.5px; color: #17324D; text-transform: uppercase;">
                Jay Ramji Enterprise
              </h1>
              <p style="margin: 4px 0 0 0; font-size: 12px; color: #52606D; font-weight: 600;">
                Billing & Invoice Engine
              </p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding: 32px;">
              <h2 style="margin: 0 0 16px 0; font-size: 18px; font-weight: 700; color: #17212B;">
                Password Reset Request
              </h2>
              
              <p style="margin: 0 0 14px 0; font-size: 14px; line-height: 1.6; color: #52606D;">
                ${greeting}
              </p>
              
              <p style="margin: 0 0 24px 0; font-size: 14px; line-height: 1.6; color: #52606D;">
                We received a request to reset the password for your account. Click the button below to choose a new password:
              </p>

              <!-- CTA Button -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0;">
                <tr>
                  <td align="center">
                    <a href="${resetUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 14px 36px; background-color: #245A82; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.5px; box-shadow: 0 4px 12px rgba(36, 90, 130, 0.25);">
                      Reset Your Password
                    </a>
                  </td>
                </tr>
              </table>

              <div style="background-color: #F1F4F7; border-radius: 10px; padding: 14px; border: 1px solid #D9E0E7; margin-top: 24px;">
                <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #52606D;">
                  <strong style="color: #17212B;">Notice:</strong> This password reset link expires in <strong>30 minutes</strong> and can only be used once.
                </p>
              </div>

              <p style="margin: 20px 0 0 0; font-size: 13px; line-height: 1.5; color: #7B8794;">
                If you did not request this reset, you can safely ignore this email. Your password will remain unchanged.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 16px 32px; background-color: #F8FAFC; border-top: 1px solid #E8EDF2; text-align: center; font-size: 11px; color: #7B8794; font-weight: 500;">
              © Jay Ramji Enterprise • Secure Billing Engine
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;

    const textContent = `Jay Ramji Enterprise\n\nPassword Reset Request\n\n${greeting}\n\nWe received a request to reset the password for your account.\n\nReset Your Password:\n${resetUrl}\n\nThe link expires in 30 minutes.\n\nIf you did not request this reset, you can safely ignore this email.`;

    const mailPayload = {
      from: `"Jay Ramji Enterprise" <${env.EMAIL_USER}>`,
      to: toEmail,
      subject: 'Reset your Jay Ramji Enterprise password',
      text: textContent,
      html: htmlContent,
    };

    // If explicit EMAIL_RELAY_URL is provided, prioritize HTTPS relay to bypass cloud SMTP blocks
    if (env.EMAIL_RELAY_URL) {
      const relayed = await this.sendViaRelay(mailPayload);
      if (relayed) return true;
    }

    try {
      await transporter.sendMail(mailPayload);
      console.log(`✅ [EmailService] Password reset email delivered successfully to ${toEmail}`);
      return true;
    } catch (err: any) {
      console.warn(`⚠️ [EmailService] Primary send attempt failed (${err.message}). Trying fallback transport...`);
      try {
        const fallback = this.createFallbackTransporter();
        if (fallback) {
          await fallback.sendMail(mailPayload);
          this.transporter = fallback;
          console.log(`✅ [EmailService] Password reset email delivered via fallback transport to ${toEmail}`);
          return true;
        }
      } catch (fallbackErr: any) {
        console.warn('⚠️ [EmailService] Fallback SMTP send failed:', fallbackErr.message);
      }

      // If direct SMTP failed (e.g. Render blocks SMTP), attempt HTTPS relay via Vercel frontend endpoint
      console.log('📡 [EmailService] Attempting HTTPS relay via frontend /api/send-email endpoint...');
      const relayed = await this.sendViaRelay(mailPayload);
      if (relayed) return true;

      console.error('❌ [EmailService] All email delivery options (Direct SMTP, Fallback SMTP, and HTTPS Relay) failed.');
      return false;
    }
  }

  /**
   * Sends a single-use technician/staff invitation email with an explicit acceptance link.
   */
  public async sendTechnicianInviteEmail(
    toEmail: string,
    inviteUrl: string,
    recipientName: string,
    businessName: string
  ): Promise<boolean> {
    const mailPayload = {
      from: `"Jay Ramji Enterprise" <${env.EMAIL_USER}>`,
      to: toEmail,
      subject: `Invitation to join ${businessName} on Jay Ramji Enterprise`,
      text: `Hello ${recipientName},\n\nYou have been invited as a staff technician for ${businessName}.\nAccept your invitation and set up your login credentials here:\n${inviteUrl}\n\nThis invitation expires in 48 hours. If you did not expect this invitation, you can ignore this email.`,
      html: `<p>Hello ${recipientName.replace(/[&<>"']/g, '')},</p><p>You have been invited as a staff technician for <strong>${businessName.replace(/[&<>"']/g, '')}</strong>.</p><p><a href="${inviteUrl}">Accept Invitation</a> (expires in 48 hours).</p>`,
    };

    if (env.EMAIL_RELAY_URL) {
      const relayed = await this.sendViaRelay(mailPayload);
      if (relayed) return true;
    }

    const transporter = this.getTransporter();
    if (!transporter) {
      if (env.NODE_ENV === 'development') {
        console.warn(`⚠️ [EmailService] Email transport unconfigured; technician invite dispatched for ${toEmail} (token omitted from logs).`);
      }
      return false;
    }

    try {
      await transporter.sendMail(mailPayload);
      return true;
    } catch (err: any) {
      console.warn(`⚠️ [EmailService] Failed sending technician invite (${err.message}).`);
      return false;
    }
  }

  /**
   * Dispatches email via secure HTTPS API route to bypass cloud container SMTP blocks (e.g. Render/AWS)
   */
  private async sendViaRelay(payload: { to: string; subject: string; text?: string; html?: string }): Promise<boolean> {
    const relayUrl = env.EMAIL_RELAY_URL ? env.EMAIL_RELAY_URL.trim() : '';
    const internalSecret = env.INTERNAL_EMAIL_SECRET ? env.INTERNAL_EMAIL_SECRET.trim() : '';

    if (!relayUrl || !internalSecret || internalSecret.length < 32) {
      console.warn('⚠️ [EmailService] EMAIL_RELAY_URL or valid 32+ char INTERNAL_EMAIL_SECRET not configured; relay skipped.');
      return false;
    }

    try {
      console.log(`📡 [EmailService] Relaying email via configured HTTPS relay.`);
      const res = await fetch(relayUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${internalSecret}`,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.error(`❌ [EmailService] Relay endpoint returned error ${res.status}:`, errText);
        return false;
      }

      const json: any = await res.json();
      if (json.success) {
        console.log(`✅ [EmailService] Email dispatched via Vercel HTTPS relay successfully to ${payload.to}`);
        return true;
      }
      return false;
    } catch (err: any) {
      console.error('❌ [EmailService] HTTPS Relay request failed:', err.message);
      return false;
    }
  }
}

export const emailService = new EmailService();
export default emailService;
