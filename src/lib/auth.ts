// Supabase Auth client with .env + runtime in-app configuration, 6-digit OTP verification, and Electron loopback OAuth.
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

const ENV_URL: string | undefined = import.meta.env.VITE_SUPABASE_URL;
const ENV_KEY: string | undefined = import.meta.env.VITE_SUPABASE_ANON_KEY;
const CONFIG_KEY = 'kryto.supabase.config';
const DESKTOP_REDIRECT = 'http://127.0.0.1:54321/auth/callback'; // matches electron/backend/oauth.ts

export interface AuthConfig {
  url: string;
  anonKey: string;
}

export function getAuthConfig(): AuthConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AuthConfig>;
      if (parsed?.url?.trim() && parsed?.anonKey?.trim()) {
        return { url: parsed.url.trim().replace(/\/+$/, ''), anonKey: parsed.anonKey.trim() };
      }
    }
  } catch {
    // ignore storage errors
  }
  if (ENV_URL?.trim() && ENV_KEY?.trim()) {
    return { url: ENV_URL.trim().replace(/\/+$/, ''), anonKey: ENV_KEY.trim() };
  }
  return null;
}

export let authConfigured = Boolean(getAuthConfig());

let client: Promise<SupabaseClient> | null = null;
const configListeners = new Set<() => void>();

export function saveAuthConfig(cfg: AuthConfig): void {
  const clean = { url: cfg.url.trim().replace(/\/+$/, ''), anonKey: cfg.anonKey.trim() };
  if (!clean.url || !clean.anonKey) throw new Error('Both Supabase URL and Anon Key are required.');
  new URL(clean.url); // validates URL format
  localStorage.setItem(CONFIG_KEY, JSON.stringify(clean));
  client = null;
  authConfigured = true;
  configListeners.forEach((fn) => fn());
}

export function clearAuthConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
  client = null;
  authConfigured = Boolean(getAuthConfig());
  configListeners.forEach((fn) => fn());
}

const supabase = (): Promise<SupabaseClient> => {
  const cfg = getAuthConfig();
  if (!cfg) return Promise.reject(new Error('Supabase Auth is not configured. Open Configure Auth Backend below.'));
  return (client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(cfg.url, cfg.anonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !window.krytocode,
        storageKey: 'kryto.supabase.session',
      },
    }),
  ));
};

export function formatAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/invalid login credentials/i.test(msg)) return 'Invalid email or password.';
  if (/email not confirmed/i.test(msg)) return 'Email not verified yet. Enter your 6-digit verification code.';
  if (/token has expired|otp.*expired/i.test(msg)) return 'Verification code expired. Request a new code.';
  if (/invalid.*otp|token.*invalid|invalid token/i.test(msg)) return 'Invalid 6-digit code. Check your email and try again.';
  if (/rate limit|too many requests|for security purposes/i.test(msg)) return 'Too many requests. Please wait a moment before trying again.';
  if (/unable to validate email|invalid email/i.test(msg)) return 'Enter a valid email address.';
  return msg;
}

export async function signUpWithEmail(email: string, password: string): Promise<{ needsVerification: boolean }> {
  const db = await supabase();
  const { data, error } = await db.auth.signUp({ email: email.trim(), password });
  if (error) throw new Error(formatAuthError(error));
  return { needsVerification: !data.session };
}

export async function signInWithEmailPassword(email: string, password: string): Promise<void> {
  const db = await supabase();
  const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(formatAuthError(error));
}

export async function sendEmailOtp(email: string): Promise<void> {
  const db = await supabase();
  const { error } = await db.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
  if (error) throw new Error(formatAuthError(error));
}

export async function verifyEmailOtp(email: string, token: string, type: 'signup' | 'email'): Promise<void> {
  const db = await supabase();
  const { error } = await db.auth.verifyOtp({ email: email.trim(), token: token.trim(), type });
  if (error) throw new Error(formatAuthError(error));
}

export async function resendEmailOtp(email: string, type: 'signup' | 'email'): Promise<void> {
  const db = await supabase();
  if (type === 'signup') {
    const { error } = await db.auth.resend({ type: 'signup', email: email.trim() });
    if (error) throw new Error(formatAuthError(error));
  } else {
    await sendEmailOtp(email);
  }
}

/** True only when the project says this provider is off; if that cannot be read, sign-in goes ahead. */
async function providerSwitchedOff(provider: string): Promise<boolean> {
  const cfg = getAuthConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/settings`, { headers: { apikey: cfg.anonKey }, signal: AbortSignal.timeout(5000) });
    const settings = (await res.json()) as { external?: Record<string, boolean> };
    return res.ok && settings.external?.[provider] === false;
  } catch {
    return false;
  }
}

export async function signIn(provider: 'google' | 'github'): Promise<void> {
  const db = await supabase();
  // Otherwise the browser opens on a raw "provider is not enabled" error and the app waits for it.
  if (await providerSwitchedOff(provider)) {
    const name = provider === 'github' ? 'GitHub' : 'Google';
    throw new Error(`${name} sign-in is not switched on for this account backend. Turn it on in Supabase under Authentication > Providers, or use your email above.`);
  }
  const desktop = window.krytocode;
  const redirectTo = desktop ? DESKTOP_REDIRECT : window.location.origin + window.location.pathname;
  const { data, error } = await db.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw new Error(formatAuthError(error));
  if (!data?.url) throw new Error('OAuth URL was not returned.');
  if (!desktop) return window.location.assign(data.url);
  const code = desktop.auth.awaitCode(); // listen on 127.0.0.1:54321 before system browser opens
  window.open(data.url);
  const exchanged = await db.auth.exchangeCodeForSession(await code);
  if (exchanged.error) throw new Error(formatAuthError(exchanged.error));
}

export async function syncSessionNow(): Promise<User | null> {
  const db = await supabase();
  const { data, error } = await db.auth.refreshSession();
  if (error) throw new Error(formatAuthError(error));
  return data.user ?? null;
}

export const SIGNED_OUT = 'kryto:signed-out';

export async function signOut(): Promise<void> {
  const { error } = await (await supabase()).auth.signOut({ scope: 'local' });
  if (error) throw new Error(formatAuthError(error));
  window.dispatchEvent(new Event(SIGNED_OUT));
}

// Our own key: GitHub and Google sign-ins write `avatar_url` themselves.
const PHOTO_KEY = 'kryto_avatar';

/** Saves the picture on the signed-in account, or removes it with null. It rides in the access token, so keep it tiny. */
export async function savePhoto(photo: string | null): Promise<void> {
  const { error } = await (await supabase()).auth.updateUser({ data: { [PHOTO_KEY]: photo } });
  if (error) throw new Error(formatAuthError(error));
}

export interface AuthState {
  configured: boolean;
  user: User | null;
  displayName: string | null;
  email: string | null;
  /** Picture from GitHub or Google. */
  avatarUrl: string | null;
  /** Picture the user uploaded; it wins over the provider's. */
  photo: string | null;
  verified: boolean;
}

function toState(configured: boolean, session: Session | null): AuthState {
  const user = session?.user ?? null;
  const meta = user?.user_metadata ?? {};
  const displayName = user ? String(meta.full_name || meta.name || meta.user_name || user.email?.split('@')[0] || 'Signed in') : null;
  const avatarUrl = typeof meta.avatar_url === 'string' ? meta.avatar_url : null;
  const stored: unknown = meta[PHOTO_KEY];
  const photo = typeof stored === 'string' && stored.startsWith('data:image/') ? stored : null;
  const verified = Boolean(user?.email_confirmed_at || user?.confirmed_at);
  return { configured, user, displayName, email: user?.email ?? null, avatarUrl, photo, verified };
}

export function useAuthState(): AuthState {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<AuthState>(() => toState(Boolean(getAuthConfig()), null));

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    configListeners.add(bump);
    return () => {
      configListeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    const cfg = getAuthConfig();
    if (!cfg) {
      setState(toState(false, null));
      return;
    }
    setState((prev) => ({ ...prev, configured: true }));
    let stop = () => {};
    let gone = false;
    void supabase()
      .then(async (db) => {
        const { data: initial } = await db.auth.getSession();
        if (!gone) setState(toState(true, initial.session));
        const { data } = db.auth.onAuthStateChange((_event, session) => {
          if (!gone) setState(toState(true, session));
        });
        stop = () => data.subscription.unsubscribe();
        if (gone) stop();
      })
      .catch(() => {
        if (!gone) setState(toState(true, null));
      });
    return () => {
      gone = true;
      stop();
    };
  }, [tick]);

  return state;
}
