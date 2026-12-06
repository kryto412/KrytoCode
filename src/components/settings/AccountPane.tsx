import { useEffect, useRef, useState, type FormEvent } from 'react';
import Avatar, { usePhotoUpload } from '../Avatar';

function IconCheckCircle({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}
function IconChevronDown({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}
function IconChevronUp({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <polyline points="18 15 12 9 6 15" />
    </svg>
  );
}
function IconKey({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="7.5" cy="15.5" r="5.5" />
      <path d="m21 2-9.6 9.6" />
      <path d="m15.5 7.5 3 3L22 7l-3-3" />
    </svg>
  );
}
function IconLogOut({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}
function IconMail({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect width="20" height="16" x="2" y="4" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}
function IconRefresh({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </svg>
  );
}
function IconShieldCheck({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
import {
  clearAuthConfig,
  getAuthConfig,
  resendEmailOtp,
  saveAuthConfig,
  sendEmailOtp,
  signIn,
  signInWithEmailPassword,
  signOut,
  signUpWithEmail,
  syncSessionNow,
  useAuthState,
  verifyEmailOtp,
} from '../../lib/auth';
import { errorMessage } from '../../lib/platform';

type AuthMode = 'signin' | 'signup' | 'otp';

const SIGN_IN_MODES: ReadonlyArray<readonly [AuthMode, string]> = [
  ['signin', 'Sign In'],
  ['signup', 'Sign Up'],
  ['otp', 'Email Code'],
];

export default function AccountPane() {
  const auth = useAuthState();
  const { configured, user, displayName, email, verified } = auth;
  const photo = usePhotoUpload();
  const uploadButton = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<AuthMode>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [pendingVerification, setPendingVerification] = useState<{
    email: string;
    type: 'signup' | 'email';
  } | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<'google' | 'github' | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [showConfig, setShowConfig] = useState(!configured);
  const savedCfg = getAuthConfig();
  const [urlInput, setUrlInput] = useState(savedCfg?.url ?? '');
  const [anonKeyInput, setAnonKeyInput] = useState(savedCfg?.anonKey ?? '');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  const clearFeedback = () => {
    setError('');
    setNotice('');
  };

  const handleModeChange = (next: AuthMode) => {
    setMode(next);
    setPendingVerification(null);
    setOtpInput('');
    clearFeedback();
  };

  const handlePrimarySubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const targetEmail = emailInput.trim();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setError('Enter a valid email address.');
      return;
    }

    if (mode !== 'otp' && passwordInput.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        const res = await signUpWithEmail(targetEmail, passwordInput);
        if (res.needsVerification) {
          setPendingVerification({ email: targetEmail, type: 'signup' });
          setResendCooldown(60);
          setNotice(`Verification code sent to ${targetEmail}.`);
        } else {
          setNotice('Account created and signed in.');
        }
      } else if (mode === 'signin') {
        await signInWithEmailPassword(targetEmail, passwordInput);
        setPasswordInput('');
      } else {
        await sendEmailOtp(targetEmail);
        setPendingVerification({ email: targetEmail, type: 'email' });
        setResendCooldown(60);
        setNotice(`6-digit sign-in code sent to ${targetEmail}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingVerification) return;
    clearFeedback();
    const token = otpInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(token)) {
      setError('Enter the 6-digit verification code.');
      return;
    }

    setBusy(true);
    try {
      await verifyEmailOtp(pendingVerification.email, token, pendingVerification.type);
      setPendingVerification(null);
      setOtpInput('');
      setPasswordInput('');
      setNotice('Email verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (!pendingVerification || resendCooldown > 0 || busy) return;
    clearFeedback();
    setBusy(true);
    try {
      await resendEmailOtp(pendingVerification.email, pendingVerification.type);
      setResendCooldown(60);
      setNotice(`New code sent to ${pendingVerification.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setBusy(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'github') => {
    clearFeedback();
    setOauthBusy(provider);
    try {
      await signIn(provider);
    } catch (err) {
      setError(err instanceof Error ? errorMessage(err) : `${provider} sign-in failed.`);
    } finally {
      setOauthBusy(null);
    }
  };

  const handleSync = async () => {
    clearFeedback();
    setSyncBusy(true);
    try {
      await syncSessionNow();
      setNotice('Session synced.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync session.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSignOut = async () => {
    clearFeedback();
    setBusy(true);
    try {
      await signOut();
      setNotice('Signed out.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign out.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const cleanUrl = urlInput.trim();
    const cleanKey = anonKeyInput.trim();
    if (!cleanUrl || !cleanKey) {
      setError('Both Supabase URL and Anon Key are required.');
      return;
    }
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      setError('Enter a valid Supabase project URL (https://...).');
      return;
    }
    saveAuthConfig({ url: cleanUrl, anonKey: cleanKey });
    setShowConfig(false);
    setNotice('Auth backend connected.');
  };

  const handleResetConfig = () => {
    clearFeedback();
    clearAuthConfig();
    setUrlInput('');
    setAnonKeyInput('');
    setNotice('Custom auth config cleared.');
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-sidebar p-5">
        {user ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                {photo.input}
                <button type="button" className="shrink-0 rounded-full hover:opacity-80 aria-disabled:opacity-50" aria-label={auth.photo ? 'Change photo' : 'Upload photo'} title={auth.photo ? 'Change photo' : 'Upload photo'} aria-disabled={photo.busy} onClick={photo.pick}>
                  <Avatar auth={auth} className="size-11 text-base" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-ink truncate">
                      {displayName || email || 'KrytoCode User'}
                    </span>
                    {verified && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        <IconCheckCircle className="h-3 w-3" />
                        Verified
                      </span>
                    )}
                  </div>
                  {email && (
                    <p className="text-xs text-muted truncate">{email}</p>
                  )}
                  <div className="mt-1 flex gap-3 text-xs">
                    <button ref={uploadButton} type="button" className="text-ink underline underline-offset-2 aria-disabled:opacity-50" aria-disabled={photo.busy} aria-live="polite" onClick={photo.pick}>
                      {photo.busy ? 'Saving…' : auth.photo ? 'Change photo' : 'Upload photo'}
                    </button>
                    {auth.photo && (
                      <button
                        type="button"
                        className="text-muted underline underline-offset-2 aria-disabled:opacity-50"
                        aria-disabled={photo.busy}
                        onClick={() => {
                          uploadButton.current?.focus(); // this button disappears once the photo is gone
                          photo.remove();
                        }}
                      >
                        Remove photo
                      </button>
                    )}
                  </div>
                  {photo.error && (
                    <p role="alert" className="text-xs text-warn">{photo.error}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSync}
                  disabled={syncBusy || busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-[background-color,opacity] hover:border-white/15 hover:bg-raised disabled:opacity-50"
                >
                  <IconRefresh className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
                  Sync Now
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-[background-color,opacity] hover:border-red-500/30 hover:text-red-300 disabled:opacity-50"
                >
                  <IconLogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-medium text-ink">
                  {pendingVerification ? 'Verify your email' : 'Sign in to KrytoCode'}
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  {pendingVerification
                    ? `Enter the 6-digit code sent to ${pendingVerification.email}`
                    : 'Sync your session and preferences across desktop and web.'}
                </p>
              </div>
              {!configured && (
                <span className="shrink-0 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                  Backend required
                </span>
              )}
            </div>

            {pendingVerification ? (
              <form onSubmit={handleVerifyOtp} className="space-y-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-center font-mono text-lg tracking-[0.35em] text-ink placeholder:text-muted/70 focus:border-white/25 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={resendCooldown > 0 || busy}
                      className="text-xs text-muted transition-[background-color,opacity] hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : 'Resend code'}
                    </button>
                    <span className="text-muted/60">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingVerification(null);
                        setOtpInput('');
                        clearFeedback();
                      }}
                      className="text-xs text-muted transition-[background-color,opacity] hover:text-ink"
                    >
                      Change email
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={busy || otpInput.length !== 6}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-ink transition-[background-color,opacity] hover:opacity-90 disabled:opacity-50"
                  >
                    <IconShieldCheck className="h-3.5 w-3.5" />
                    {busy ? 'Verifying…' : 'Verify Code'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {/* Sign Up and Email Code need the Supabase "Confirm signup" and "Magic Link" templates to show
                    {{ .Token }} (the 6-digit code), which needs custom SMTP. See docs/email-setup.md. */}
                {SIGN_IN_MODES.length > 1 && (
                <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
                  {SIGN_IN_MODES.map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleModeChange(id)}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-[background-color,opacity] ${
                        mode === id
                          ? 'bg-surface text-ink shadow-sm'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                )}

                <form onSubmit={handlePrimarySubmit} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">
                      Email
                    </label>
                    <div className="relative">
                      <IconMail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="you@example.com"
                        disabled={!configured || busy}
                        className="w-full rounded-lg border border-line bg-canvas py-2 pl-9 pr-3 text-[13px] text-ink placeholder:text-muted focus:border-white/25 focus:outline-none disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {mode !== 'otp' && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted">
                        Password
                      </label>
                      <div className="relative">
                        <IconKey className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                        <input
                          type="password"
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          placeholder={mode === 'signup' ? 'Minimum 6 characters' : 'Your password'}
                          disabled={!configured || busy}
                          className="w-full rounded-lg border border-line bg-canvas py-2 pl-9 pr-3 text-[13px] text-ink placeholder:text-muted focus:border-white/25 focus:outline-none disabled:opacity-50"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!configured || busy}
                    className="w-full rounded-lg bg-accent px-3.5 py-2 text-[13px] font-medium text-accent-ink transition-[background-color,opacity] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy
                      ? 'Working…'
                      : mode === 'signup'
                        ? 'Create Account'
                        : mode === 'otp'
                          ? 'Send 6-Digit Code'
                          : 'Sign In'}
                  </button>
                </form>

                <div className="relative py-1">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-line" />
                  </div>
                  <div className="relative flex justify-center">
                    <span className="bg-sidebar px-2 text-[11px] text-muted">
                      or continue with
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleOAuth('google')}
                    disabled={!configured || busy || oauthBusy !== null}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-[background-color,opacity] hover:border-white/15 hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {oauthBusy === 'google' ? 'Opening…' : 'Sign in with Google'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOAuth('github')}
                    disabled={!configured || busy || oauthBusy !== null}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-[background-color,opacity] hover:border-white/15 hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {oauthBusy === 'github' ? 'Opening…' : 'Sign in with GitHub'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {notice}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-line bg-sidebar">
        <button
          type="button"
          onClick={() => setShowConfig((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-muted transition-[background-color,opacity] hover:text-ink"
        >
          <span>Configure Auth Backend</span>
          <span className="inline-flex items-center gap-2 text-[11px] text-muted">
            {configured ? 'Connected' : 'Not configured'}
            {showConfig ? <IconChevronUp className="h-3.5 w-3.5" /> : <IconChevronDown className="h-3.5 w-3.5" />}
          </span>
        </button>

        {showConfig && (
          <form
            onSubmit={handleSaveConfig}
            className="space-y-3 border-t border-line px-4 py-3.5"
          >
            <p className="text-[11px] leading-relaxed text-muted">
              Paste your Supabase Project URL and Anon Key to enable real email verification and
              OAuth without rebuilding. Overrides <code className="text-ink">VITE_SUPABASE_URL</code>{' '}
              and <code className="text-ink">VITE_SUPABASE_ANON_KEY</code>.
            </p>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Supabase URL
              </label>
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://your-project.supabase.co"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-white/25 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Supabase Anon Key
              </label>
              <input
                type="password"
                value={anonKeyInput}
                onChange={(e) => setAnonKeyInput(e.target.value)}
                placeholder="eyJ..."
                className="w-full rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-white/25 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleResetConfig}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-muted transition-[background-color,opacity] hover:text-ink"
              >
                Reset
              </button>
              <button
                type="submit"
                className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-ink transition-[background-color,opacity] hover:opacity-90"
              >
                Save &amp; Connect
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
