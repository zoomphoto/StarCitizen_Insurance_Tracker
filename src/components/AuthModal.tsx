import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  firebaseProjectId,
  formatFirebaseAuthError,
  isFirebaseConfigured,
  resetPasswordEmail,
  signInWithEmail,
  signInWithGoogle,
  signOutFirebase,
  signUpWithEmail,
} from '../services/firebase';

export type CloudSyncState = 'local' | 'loading' | 'syncing' | 'synced' | 'error';

interface AuthModalProps {
  user: User | null;
  cloudSyncState: CloudSyncState;
  cloudError: string | null;
  isAdmin?: boolean;
  blockedReason?: string | null;
  isBlocked?: boolean;
  shipCount: number;
  screenshotCount: number;
  onForcePullFromCloud: () => Promise<void>;
  onForcePushToCloud: () => Promise<void>;
  onOpenAdmin?: () => void;
  onClose: () => void;
}

type AuthTab = 'signin' | 'signup';

export function AuthModal({
  user,
  cloudSyncState,
  cloudError,
  isAdmin = false,
  blockedReason = null,
  isBlocked = false,
  shipCount,
  screenshotCount,
  onForcePullFromCloud,
  onForcePushToCloud,
  onOpenAdmin,
  onClose,
}: AuthModalProps) {
  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleGoogle = async () => {
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await signInWithGoogle();
      onClose();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email and password.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      if (tab === 'signup') {
        await signUpWithEmail(email, password);
      } else {
        await signInWithEmail(email, password);
      }
      onClose();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setErrorMsg('Enter your email address above first so we know where to send the reset link.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await resetPasswordEmail(email);
      setInfoMsg(`Password reset email sent to ${email.trim()}.`);
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await signOutFirebase();
      onClose();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await fn();
      setInfoMsg(successMessage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cloud sync failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
              {isFirebaseConfigured ? (
                <Cloud className="h-5 w-5" />
              ) : (
                <CloudOff className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {user ? 'Cloud Hangar Account' : 'Sign In to Cloud Sync'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isFirebaseConfigured
                  ? `Firebase · ${firebaseProjectId}`
                  : 'Firebase environment not configured yet'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-6">
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{infoMsg}</span>
            </div>
          )}

          {!isFirebaseConfigured ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                Firebase keys are not set in this build yet. Hangar Ledger is currently saving
                everything locally in your browser.
              </div>
              <ol className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <li>
                  1. Copy <code className="font-mono font-semibold">.env.example</code> to{' '}
                  <code className="font-mono font-semibold">.env.local</code> and fill in your
                  Firebase Web App config.
                </li>
                <li>
                  2. In Firebase Console, enable <strong>Authentication</strong> (Google +
                  Email/Password), <strong>Firestore Database</strong>, and{' '}
                  <strong>Storage</strong>.
                </li>
                <li>
                  3. Paste the rules from{' '}
                  <code className="font-mono">firebase/firestore.rules</code> and{' '}
                  <code className="font-mono">firebase/storage.rules</code> into your Firebase
                  Console.
                </li>
                <li>
                  4. For GitHub Pages, add the same{' '}
                  <code className="font-mono">VITE_FIREBASE_*</code> keys under Repository Settings
                  → Secrets and variables → Actions.
                </li>
              </ol>
            </div>
          ) : user ? (
            <div className="space-y-5">
              {/* Signed-In Profile Card */}
              <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || user.email || 'Account'}
                    className="h-12 w-12 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-base font-bold text-amber-400 dark:bg-amber-500 dark:text-slate-950">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="truncate text-base font-bold text-slate-900 dark:text-white">
                      {user.displayName || 'Hangar Pilot'}
                    </div>
                    {isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                        <ShieldCheck className="h-3 w-3" />
                        Admin
                      </span>
                    )}
                  </div>
                  <div className="truncate text-sm text-slate-500 dark:text-slate-400">
                    {user.email}
                  </div>
                </div>
              </div>

              {isBlocked && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  <Ban className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div>
                    <div className="font-bold">Cloud Sync Disabled</div>
                    <p className="mt-0.5 text-xs">
                      {blockedReason
                        ? `Your account has been blocked by an administrator: ${blockedReason}`
                        : 'Your account has been blocked by an administrator. Contact the site admin for assistance.'}
                    </p>
                  </div>
                </div>
              )}

              {isAdmin && onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdmin();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25 cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Open Admin Panel
                </button>
              )}

              {/* Cloud Sync Summary */}
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Cloud Status
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 font-semibold ${
                      cloudSyncState === 'synced'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : cloudSyncState === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {(cloudSyncState === 'loading' || cloudSyncState === 'syncing') && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {cloudSyncState === 'synced' && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {cloudSyncState === 'error' && <AlertCircle className="h-3.5 w-3.5" />}
                    {cloudSyncState === 'synced'
                      ? 'Synced to Firebase'
                      : cloudSyncState === 'loading'
                        ? 'Loading from Cloud…'
                        : cloudSyncState === 'syncing'
                          ? 'Syncing Changes…'
                          : cloudSyncState === 'error'
                            ? 'Sync Issue'
                            : 'Connected'}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>{shipCount} tracked ships in Firestore</span>
                  <span>{screenshotCount} screenshots in Storage</span>
                </div>
                {cloudError && (
                  <div className="mt-2.5 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                    {cloudError}
                  </div>
                )}
              </div>

              {/* Manual Sync Controls */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busy || isBlocked}
                  onClick={() =>
                    void handleAction(
                      onForcePullFromCloud,
                      'Refreshed fleet and shopping list from Firebase.',
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" />
                  Pull Cloud
                </button>
                <button
                  type="button"
                  disabled={busy || isBlocked}
                  onClick={() =>
                    void handleAction(
                      onForcePushToCloud,
                      'Uploaded all ships and screenshots to Firebase.',
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <UploadCloud className="h-4 w-4" />
                  Push Local
                </button>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignOut()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Sign in once to automatically back up your ships, RSI pledge tags, shopping list,
                and loadout screenshots to your Firebase account across devices.
              </p>

              {/* Google Sign-In */}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogle()}
                className="inline-flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-2xs transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700 cursor-pointer"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#34A853"
                      d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                )}
                Continue with Google
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="mx-3 shrink-0 text-xs font-medium uppercase tracking-wider text-slate-400">
                  or with email
                </span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>

              {/* Sign In / Create Account Switch */}
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setTab('signin');
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-sm font-semibold transition cursor-pointer ${
                    tab === 'signin'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('signup');
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-sm font-semibold transition cursor-pointer ${
                    tab === 'signup'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Email
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="pilot@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Password
                    </label>
                    {tab === 'signin' && (
                      <button
                        type="button"
                        onClick={() => void handleForgotPassword()}
                        className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Mail className="h-4 w-4" />
                  )}
                  {tab === 'signup' ? 'Create Account & Sync' : 'Sign In with Email'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
