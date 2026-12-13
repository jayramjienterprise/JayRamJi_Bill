'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiClient } from '../../lib/api/client';

export default function LoginPage() {
  const router = useRouter();
  const [formData, setFormData] = useState({ email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Two-factor verification step state
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);

    try {
      localStorage.removeItem('x-business-id');
      const res = await apiClient.post<{ requiresTwoFactor?: boolean; challengeToken?: string }>('/auth/login', formData);
      if (res?.requiresTwoFactor && res?.challengeToken) {
        setChallengeToken(res.challengeToken);
        setTotpCode('');
        setRecoveryCode('');
        setUseRecoveryMode(false);
        return;
      }
      router.push('/dashboard');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      await apiClient.verifyTwoFactorLogin(
        useRecoveryMode
          ? { challengeToken, recoveryCode: recoveryCode.trim() }
          : { challengeToken, code: totpCode.trim() }
      );
      router.push('/dashboard');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Two-factor verification failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col justify-center items-center min-h-screen bg-background-app p-4">
      <div className="max-w-md w-full bg-surface-app border border-border-app rounded-xl p-8 shadow-sm">
        <div className="text-center mb-8">
          <div className="inline-flex bg-primary-900/5 text-primary-700 w-12 h-12 rounded-lg items-center justify-center font-bold text-2xl shadow-sm mb-4">
            J
          </div>
          <h1 className="text-2xl font-bold text-text-primary">
            {challengeToken ? 'Two-Factor Verification' : 'Welcome Back'}
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            {challengeToken
              ? 'Verify your second factor to finish signing in'
              : 'Log in to JRE Billing & Invoice System'}
          </p>
        </div>

        {errorMsg && (
          <div className="mb-6 p-4 bg-danger-soft border border-danger-app/20 text-danger-app text-sm rounded-lg font-medium">
            {errorMsg}
          </div>
        )}

        {!challengeToken ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                placeholder="operator@example.com"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full px-3.5 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus focus:ring-1 focus:ring-border-focus transition"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs text-primary-600 hover:text-primary-700 hover:underline font-medium transition"
                >
                  Forgot Password?
                </Link>
              </div>
              <input
                id="login-password"
                type="password"
                required
                placeholder="••••••••"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                className="w-full px-3.5 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none focus:border-border-focus focus:ring-1 focus:ring-border-focus transition"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold tracking-wide shadow-sm transition disabled:opacity-50 mt-2 cursor-pointer"
            >
              {loading ? 'Logging in...' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
            {!useRecoveryMode ? (
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                  6-Digit Authenticator Code
                </label>
                <input
                  id="login-totp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full px-3.5 py-2.5 bg-surface-app border border-border-app rounded-lg text-center font-mono text-lg tracking-widest text-text-primary focus:outline-none focus:border-border-focus focus:ring-1 focus:ring-border-focus transition"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                  Single-Use Recovery Code
                </label>
                <input
                  id="login-recovery-code"
                  type="text"
                  required
                  placeholder="XXXX-XXXX-XXXX"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 bg-surface-app border border-border-app rounded-lg text-center font-mono text-sm tracking-widest text-text-primary focus:outline-none focus:border-border-focus focus:ring-1 focus:ring-border-focus transition"
                />
              </div>
            )}

            <button
              id="login-verify-2fa-btn"
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold tracking-wide shadow-sm transition disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Verifying...' : 'Verify & Continue'}
            </button>

            <div className="flex items-center justify-between pt-2 text-xs">
              <button
                type="button"
                id="toggle-recovery-mode-btn"
                onClick={() => {
                  setUseRecoveryMode((prev) => !prev);
                  setErrorMsg(null);
                }}
                className="text-primary-600 hover:underline font-medium cursor-pointer"
              >
                {useRecoveryMode ? 'Use authenticator app code' : 'Use a recovery code instead'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setChallengeToken(null);
                  setErrorMsg(null);
                }}
                className="text-text-secondary hover:text-text-primary cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>
          </form>
        )}

        <div className="border-t border-border-app mt-6 pt-4 text-center">
          <p className="text-xs text-text-secondary">
            Don&apos;t have an account?{' '}
            <Link href="/register" className="text-primary-600 hover:underline font-medium">
              Create Workspace
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
