'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../../../lib/api/client';

interface AccountSecurityState {
  twoFactorEnabled: boolean;
  twoFactorEnrolledAt: string | null;
  remainingRecoveryCodes: number;
  passwordChangedAt: string | null;
  lastLoginAt: string | null;
  hasRecentSensitiveAuth: boolean;
  isPrivileged: boolean;
  twoFactorRecommended: boolean;
  recentEvents: Array<{
    _id: string;
    category: string;
    eventType: string;
    severity: string;
    summary: string;
    createdAt: string;
  }>;
}

interface WorkspaceSecuritySummary {
  windowHours: number;
  counts: Record<string, number>;
  activeAlerts7d: number;
  privilegedAccounts: {
    totalOwnersAndAdmins: number;
    twoFactorEnabledCount: number;
  };
  pdfQueue: {
    activeRenders: number;
    queuedRenders: number;
    maxConcurrent: number;
    maxQueued: number;
  };
}

export default function AccountSecurityManager() {
  const [loading, setLoading] = useState(true);
  const [security, setSecurity] = useState<AccountSecurityState | null>(null);
  const [wsSummary, setWsSummary] = useState<WorkspaceSecuritySummary | null>(null);
  const [wsEvents, setWsEvents] = useState<Array<{ _id: string; eventType: string; severity: string; summary: string; createdAt: string; isAlertTriggered: boolean }>>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Enrollment state
  const [enrollPassword, setEnrollPassword] = useState('');
  const [pendingEnrollment, setPendingEnrollment] = useState<{
    qrCodeDataUrl: string;
    manualEntryKey: string;
    expiresAt: string;
  } | null>(null);
  const [showManualKey, setShowManualKey] = useState(false);
  const [confirmCode, setConfirmCode] = useState('');
  const [revealedRecoveryCodes, setRevealedRecoveryCodes] = useState<string[] | null>(null);

  // Disable 2FA state
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');

  // Regenerate recovery codes state
  const [regenPassword, setRegenPassword] = useState('');
  const [regenCode, setRegenCode] = useState('');

  // Change password state
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '', code: '' });

  // Revoke other sessions state
  const [revokePassword, setRevokePassword] = useState('');

  const refreshSecurityData = useCallback(async () => {
    try {
      const acct = await apiClient.getAccountSecurity();
      setSecurity(acct);
      if (acct.isPrivileged) {
        const [summaryRes, eventsRes] = await Promise.all([
          apiClient.getSecuritySummary().catch(() => null),
          apiClient.getSecurityEvents({ limit: 8 }).catch(() => null),
        ]);
        if (summaryRes) setWsSummary(summaryRes);
        if (eventsRes?.events) setWsEvents(eventsRes.events);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load security status';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const acct = await apiClient.getAccountSecurity();
        if (!active) return;
        setSecurity(acct);
        if (acct.isPrivileged) {
          const [summaryRes, eventsRes] = await Promise.all([
            apiClient.getSecuritySummary().catch(() => null),
            apiClient.getSecurityEvents({ limit: 8 }).catch(() => null),
          ]);
          if (!active) return;
          if (summaryRes) setWsSummary(summaryRes);
          if (eventsRes?.events) setWsEvents(eventsRes.events);
        }
      } catch (err: unknown) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Failed to load security status';
        setFeedback({ type: 'error', message: msg });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadSecurityData = refreshSecurityData;

  async function handleStartEnrollment(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('enroll_start');
    setFeedback(null);
    try {
      const data = await apiClient.startTwoFactorEnrollment({
        currentPassword: enrollPassword || undefined,
      });
      setPendingEnrollment({
        qrCodeDataUrl: data.qrCodeDataUrl,
        manualEntryKey: data.manualEntryKey,
        expiresAt: data.expiresAt,
      });
      setEnrollPassword('');
      setConfirmCode('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to start 2FA enrollment';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmEnrollment(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('enroll_confirm');
    setFeedback(null);
    try {
      const res = await apiClient.confirmTwoFactorEnrollment(confirmCode.trim());
      setPendingEnrollment(null);
      setShowManualKey(false);
      setConfirmCode('');
      setRevealedRecoveryCodes(res.recoveryCodes);
      setFeedback({
        type: 'success',
        message: 'Two-factor authentication is now enabled. Store your recovery codes in a safe place.',
      });
      await loadSecurityData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to verify authenticator code';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisable2fa(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('disable_2fa');
    setFeedback(null);
    try {
      await apiClient.disableTwoFactor({
        currentPassword: disablePassword,
        code: disableCode.includes('-') ? undefined : disableCode.trim(),
        recoveryCode: disableCode.includes('-') ? disableCode.trim() : undefined,
      });
      setDisablePassword('');
      setDisableCode('');
      setRevealedRecoveryCodes(null);
      setFeedback({ type: 'success', message: 'Two-factor authentication disabled.' });
      await loadSecurityData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to disable 2FA';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegenerateCodes(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('regen_codes');
    setFeedback(null);
    try {
      const res = await apiClient.regenerateRecoveryCodes({
        currentPassword: regenPassword,
        code: regenCode.trim(),
      });
      setRegenPassword('');
      setRegenCode('');
      setRevealedRecoveryCodes(res.recoveryCodes);
      setFeedback({
        type: 'success',
        message: 'Generated 10 new single-use recovery codes. Older recovery codes are now invalid.',
      });
      await loadSecurityData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to regenerate recovery codes';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setFeedback({ type: 'error', message: 'New password and confirmation do not match.' });
      return;
    }
    setBusyAction('change_pw');
    setFeedback(null);
    try {
      const res = await apiClient.changePassword({
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
        code: pwForm.code.trim() || undefined,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '', code: '' });
      setFeedback({ type: 'success', message: res.message });
      await loadSecurityData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update password';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeOtherSessions(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('revoke_sessions');
    setFeedback(null);
    try {
      const res = await apiClient.revokeOtherSessions({
        currentPassword: revokePassword || undefined,
      });
      setRevokePassword('');
      setFeedback({ type: 'success', message: res.message });
      await loadSecurityData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to revoke other sessions';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="bg-surface-app border border-border-app rounded-xl p-8 text-center">
        <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary-700 mx-auto mb-3" />
        <p className="text-sm text-text-secondary">Loading account security settings...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium ${
            feedback.type === 'success'
              ? 'bg-success-soft border-success-app/20 text-success-app'
              : 'bg-danger-soft border-danger-app/20 text-danger-app'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {security?.twoFactorRecommended && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          <span className="font-bold">Security Recommendation:</span> Your account holds{' '}
          <span className="font-semibold">OWNER/ADMIN</span> privileges. Enable Authenticator App Two-Factor
          Authentication below to protect financial settings and approvals.
        </div>
      )}

      {revealedRecoveryCodes && (
        <div className="bg-surface-app border-2 border-primary-700 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border-light pb-3">
            <div>
              <h3 className="text-base font-bold text-text-primary">Save Your Backup Recovery Codes</h3>
              <p className="text-xs text-text-secondary">
                Each code works once. Store them offline — they cannot be viewed again after you close this panel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(revealedRecoveryCodes.join('\n')).catch(() => {});
              }}
              className="px-3 py-1.5 text-xs font-semibold border border-border-app rounded-lg hover:bg-surface-2-app cursor-pointer"
            >
              Copy All Codes
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {revealedRecoveryCodes.map((code) => (
              <div
                key={code}
                className="px-2.5 py-2 bg-surface-2-app border border-border-app rounded-lg text-center font-mono text-xs font-bold text-text-primary"
              >
                {code}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setRevealedRecoveryCodes(null)}
            className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            I Have Saved These Recovery Codes
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Two-Factor Authentication */}
        <div className="bg-surface-app border border-border-app rounded-xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-border-light pb-3">
            <div>
              <h2 className="text-base font-bold text-text-primary">Two-Factor Authentication (TOTP)</h2>
              <p className="text-xs text-text-secondary mt-0.5">
                Authenticator app verification for account logins
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                security?.twoFactorEnabled
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-surface-2-app text-text-secondary border border-border-app'
              }`}
            >
              {security?.twoFactorEnabled ? 'ENABLED' : 'NOT ENABLED'}
            </span>
          </div>

          {!security?.twoFactorEnabled ? (
            !pendingEnrollment ? (
              <form onSubmit={handleStartEnrollment} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Confirm Current Password
                  </label>
                  <input
                    id="enroll-2fa-password"
                    type="password"
                    required
                    value={enrollPassword}
                    onChange={(e) => setEnrollPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus"
                  />
                </div>
                <button
                  id="start-2fa-enroll-btn"
                  type="submit"
                  disabled={busyAction === 'enroll_start'}
                  className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'enroll_start' ? 'Preparing Setup...' : 'Set Up Authenticator App'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleConfirmEnrollment} className="space-y-4">
                <p className="text-xs text-text-secondary">
                  Scan this QR code with Google Authenticator, Authy, or Microsoft Authenticator, then enter the 6-digit code below.
                </p>
                <div className="flex flex-col items-center p-4 bg-white border border-border-app rounded-xl">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={pendingEnrollment.qrCodeDataUrl}
                    alt="Authenticator enrollment QR code"
                    className="w-44 h-44"
                  />
                  <button
                    type="button"
                    onClick={() => setShowManualKey((v) => !v)}
                    className="mt-2 text-xs text-primary-600 hover:underline cursor-pointer"
                  >
                    {showManualKey ? 'Hide setup key' : 'Can’t scan QR? Reveal manual setup key'}
                  </button>
                  {showManualKey && (
                    <code className="mt-2 px-3 py-1 bg-surface-2-app rounded text-xs font-mono break-all">
                      {pendingEnrollment.manualEntryKey}
                    </code>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Verification Code
                  </label>
                  <input
                    id="confirm-2fa-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="000000"
                    value={confirmCode}
                    onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg font-mono text-center tracking-widest text-sm text-text-primary focus:outline-none focus:border-border-focus"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    id="confirm-2fa-enroll-btn"
                    type="submit"
                    disabled={busyAction === 'enroll_confirm'}
                    className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'enroll_confirm' ? 'Verifying...' : 'Verify & Enable 2FA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingEnrollment(null);
                      setShowManualKey(false);
                    }}
                    className="px-4 py-2 border border-border-app rounded-lg text-sm font-medium text-text-secondary hover:bg-surface-2-app cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )
          ) : (
            <div className="space-y-6">
              <div className="p-3 bg-surface-2-app rounded-lg border border-border-light flex items-center justify-between text-xs">
                <span className="text-text-secondary">Unused Single-Use Recovery Codes</span>
                <span className="font-mono font-bold text-text-primary">
                  {security.remainingRecoveryCodes} remaining
                </span>
              </div>

              <form onSubmit={handleRegenerateCodes} className="space-y-3 border-t border-border-light pt-4">
                <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
                  Regenerate Recovery Codes
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="password"
                    required
                    placeholder="Current password"
                    value={regenPassword}
                    onChange={(e) => setRegenPassword(e.target.value)}
                    className="px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="6-digit TOTP code"
                    value={regenCode}
                    onChange={(e) => setRegenCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="px-3 py-1.5 bg-surface-app border border-border-app rounded-lg font-mono text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction === 'regen_codes'}
                  className="px-3.5 py-1.5 bg-surface-2-app hover:bg-surface-3-app border border-border-app rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {busyAction === 'regen_codes' ? 'Generating...' : 'Regenerate Recovery Codes'}
                </button>
              </form>

              <form onSubmit={handleDisable2fa} className="space-y-3 border-t border-border-light pt-4">
                <h3 className="text-xs font-bold text-danger-app uppercase tracking-wider">
                  Disable Two-Factor Authentication
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="password"
                    required
                    placeholder="Current password"
                    value={disablePassword}
                    onChange={(e) => setDisablePassword(e.target.value)}
                    className="px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
                  />
                  <input
                    type="text"
                    required
                    placeholder="6-digit code or recovery code"
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    className="px-3 py-1.5 bg-surface-app border border-border-app rounded-lg font-mono text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction === 'disable_2fa'}
                  className="px-3.5 py-1.5 border border-danger-app/40 text-danger-app hover:bg-danger-soft rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {busyAction === 'disable_2fa' ? 'Disabling...' : 'Disable 2FA'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Card 2: Password & Sessions */}
        <div className="bg-surface-app border border-border-app rounded-xl p-6 space-y-6 shadow-sm">
          <h2 className="text-base font-bold text-text-primary border-b border-border-light pb-3">
            Password & Active Sessions
          </h2>

          <form onSubmit={handleChangePassword} className="space-y-3">
            <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
              Change Account Password
            </h3>
            <input
              type="password"
              required
              placeholder="Current password"
              value={pwForm.currentPassword}
              onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
              className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
            />
            <input
              type="password"
              required
              minLength={15}
              placeholder="New password (min 15 characters)"
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
              className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
            />
            <input
              type="password"
              required
              minLength={15}
              placeholder="Confirm new password"
              value={pwForm.confirmPassword}
              onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
              className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
            />
            {security?.twoFactorEnabled && (
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                placeholder="Current 6-digit authenticator code"
                value={pwForm.code}
                onChange={(e) => setPwForm({ ...pwForm, code: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg font-mono text-sm"
              />
            )}
            <button
              type="submit"
              disabled={busyAction === 'change_pw'}
              className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'change_pw' ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>

          <form onSubmit={handleRevokeOtherSessions} className="space-y-3 border-t border-border-light pt-4">
            <h3 className="text-xs font-bold text-text-secondary uppercase tracking-wider">
              Sign Out All Other Devices
            </h3>
            <p className="text-xs text-text-secondary">
              Immediately invalidates previously issued browser cookies and session tokens on all other devices.
            </p>
            <input
              id="revoke-sessions-password"
              type="password"
              required
              placeholder="Confirm current password"
              value={revokePassword}
              onChange={(e) => setRevokePassword(e.target.value)}
              className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm"
            />
            <button
              id="revoke-sessions-btn"
              type="submit"
              disabled={busyAction === 'revoke_sessions'}
              className="px-4 py-2 border border-border-app bg-surface-2-app hover:bg-surface-3-app rounded-lg text-xs font-semibold text-text-primary cursor-pointer"
            >
              {busyAction === 'revoke_sessions' ? 'Revoking...' : 'Sign Out Other Sessions'}
            </button>
          </form>
        </div>
      </div>

      {/* Privileged Workspace Security Telemetry (OWNER / ADMIN only) */}
      {security?.isPrivileged && wsSummary && (
        <div className="bg-surface-app border border-border-app rounded-xl p-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border-light pb-3">
            <div>
              <h2 className="text-base font-bold text-text-primary">Workspace Security Monitor (24h)</h2>
              <p className="text-xs text-text-secondary">
                Privileged 2FA Coverage: {wsSummary.privilegedAccounts.twoFactorEnabledCount}/
                {wsSummary.privilegedAccounts.totalOwnersAndAdmins} OWNER/ADMIN accounts | Active PDF Queue:{' '}
                {wsSummary.pdfQueue.activeRenders}/{wsSummary.pdfQueue.maxConcurrent}
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-surface-2-app border border-border-app">
              7d Alerts: {wsSummary.activeAlerts7d}
            </span>
          </div>

          {wsEvents.length === 0 ? (
            <p className="text-xs text-text-secondary">No recent workspace security events recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-text-secondary uppercase border-b border-border-light">
                  <tr>
                    <th className="py-2 pr-4">Time</th>
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">Severity</th>
                    <th className="py-2">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-light">
                  {wsEvents.map((ev) => (
                    <tr key={ev._id}>
                      <td className="py-2 pr-4 whitespace-nowrap text-text-secondary">
                        {new Date(ev.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2 pr-4 font-mono font-semibold text-text-primary">{ev.eventType}</td>
                      <td className="py-2 pr-4">{ev.severity}</td>
                      <td className="py-2 text-text-secondary">{ev.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
