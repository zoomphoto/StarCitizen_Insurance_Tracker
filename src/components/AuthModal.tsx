import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Loader2,
  LogOut,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  UploadCloud,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  formatFirebaseAuthError,
  isFirebaseConfigured,
  resetPasswordEmail,
  signInWithEmail,
  signInWithGoogle,
  signOutFirebase,
  signUpWithEmail,
} from '../services/firebase';
import { sanitizeAvatarUrl } from '../services/security';
import { FleetDockLockup } from './FleetDockBrand';

export type CloudSyncState = 'local' | 'loading' | 'syncing' | 'synced' | 'error';

interface AuthModalProps {
  user: User | null;
  cloudSyncState: CloudSyncState;
  cloudError: string | null;
  isAdmin?: boolean;
  blockedReason?: string | null;
  isBlocked?: boolean;
  required?: boolean;
  shipCount: number;
  screenshotCount: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenDataDrawer: () => void;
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
  required = false,
  shipCount,
  screenshotCount,
  theme,
  onToggleTheme,
  onOpenDataDrawer,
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
      if (!required) onClose();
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
      if (!required) onClose();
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

  const isStandaloneGate = required && !user;

  const card = (
    <div
      className={`flex ${isStandaloneGate ? 'w-full max-w-md' : 'max-h-[90vh] w-full max-w-md'} flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-fd-steel">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-fd-olive/40 bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream">
            {isFirebaseConfigured ? (
              <Cloud className="h-5 w-5" />
            ) : (
              <CloudOff className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
              {user
                ? 'Cloud Hangar Account'
                : isStandaloneGate
                  ? 'Sign In to FleetDock'
                  : 'Sign In to Cloud Sync'}
            </h2>
            <p className="font-mono text-xs text-fd-khaki-dark dark:text-fd-khaki">
              {isFirebaseConfigured
                ? isStandaloneGate
                  ? 'Pilot login required'
                  : 'Cloud Sync'
                : 'Firebase environment not configured yet'}
            </p>
          </div>
        </div>
        {!isStandaloneGate && (
          <button
            onClick={onClose}
            aria-label="Close account dialog"
            className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-4 py-3 text-sm text-fd-vermilion dark:text-fd-cream">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-fd-vermilion" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-olive/45 border-l-4 border-l-fd-olive bg-fd-olive/12 px-4 py-3 text-sm text-fd-charcoal dark:text-fd-cream">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
              <span>{infoMsg}</span>
            </div>
          )}

          {!isFirebaseConfigured ? (
            <div className="space-y-4">
              <div className="rounded-[4px] border border-fd-pending/40 bg-fd-pending/10 p-4 text-sm text-fd-charcoal dark:text-fd-cream">
                Firebase keys are not set in this build yet. FleetDock is currently saving
                everything locally in your browser.
              </div>
              <ol className="space-y-2.5 rounded-[4px] border border-slate-200 bg-fd-cream p-4 text-sm text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-cream/85">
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
              <div className="flex items-center gap-3.5 rounded-[4px] border border-slate-200 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
                {sanitizeAvatarUrl(user.photoURL) ? (
                  <img
                    src={sanitizeAvatarUrl(user.photoURL)}
                    alt={user.displayName || user.email || 'Account'}
                    className="h-12 w-12 rounded-[4px] border border-slate-200 object-cover dark:border-fd-steel"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-[4px] bg-fd-vermilion font-display text-lg font-bold text-fd-cream">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="truncate font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                      {user.displayName || 'FleetDock Pilot'}
                    </div>
                    {isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-fd-vermilion/15 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-fd-vermilion dark:text-fd-cream">
                        <ShieldCheck className="h-3 w-3 text-fd-vermilion" />
                        Admin
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-xs text-fd-khaki-dark dark:text-fd-khaki">
                    {user.email}
                  </div>
                </div>
              </div>

              {isBlocked && (
                <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/10 p-4 text-sm text-fd-vermilion dark:text-fd-cream">
                  <Ban className="mt-0.5 h-4 w-4 shrink-0 text-fd-vermilion" />
                  <div>
                    <div className="font-display font-bold uppercase">Cloud Sync Disabled</div>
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
                  className="inline-flex w-full items-center justify-center gap-2 rounded-[4px] border border-fd-olive/60 bg-fd-olive/15 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Open Admin Panel
                </button>
              )}

              {/* Cloud Sync Summary */}
              <div className="rounded-[4px] border border-slate-200 p-4 dark:border-fd-steel">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                    Cloud Status
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono text-xs font-semibold ${
                      cloudSyncState === 'synced'
                        ? 'text-fd-olive dark:text-fd-olive-pale'
                        : cloudSyncState === 'error'
                          ? 'text-fd-vermilion'
                          : 'text-fd-pending'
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
                <div className="mt-2.5 flex items-center justify-between font-mono text-xs tabular-nums text-fd-khaki-dark dark:text-fd-khaki">
                  <span>{shipCount} tracked ships in Firestore</span>
                  <span>{screenshotCount} screenshots in Storage</span>
                </div>
                {cloudError && (
                  <div className="mt-2.5 rounded-[4px] bg-fd-vermilion/10 px-3 py-2 text-xs text-fd-vermilion dark:text-fd-cream">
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
                      'Refreshed fleet and manifest from Firebase.',
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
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
                  className="inline-flex items-center justify-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  Push Local
                </button>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignOut()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream disabled:opacity-50 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              <p className="text-sm text-slate-600 dark:text-fd-cream/85">
                {isStandaloneGate
                  ? 'Sign in or create an account to access your FleetDock hangar, manifest, blueprint progression, and cloud-synced ship loadouts.'
                  : 'Sign in once to automatically back up your ships, RSI pledge tags, manifest, and loadout screenshots to your Firebase account across devices.'}
              </p>

              {/* Google Sign-In */}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogle()}
                className="inline-flex w-full items-center justify-center gap-3 rounded-[4px] border border-slate-300 bg-fd-cream px-4 py-2.5 text-sm font-semibold text-fd-charcoal transition hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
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
                <div className="flex-grow border-t border-slate-200 dark:border-fd-steel" />
                <span className="mx-3 shrink-0 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-khaki">
                  or with email
                </span>
                <div className="flex-grow border-t border-slate-200 dark:border-fd-steel" />
              </div>

              {/* Sign In / Create Account Switch */}
              <div className="grid grid-cols-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle p-1 dark:border-fd-steel dark:bg-fd-charcoal">
                <button
                  type="button"
                  onClick={() => {
                    setTab('signin');
                    setErrorMsg(null);
                  }}
                  className={`rounded-[3px] py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                    tab === 'signin'
                      ? 'bg-fd-vermilion text-fd-cream'
                      : 'text-slate-600 dark:text-fd-khaki'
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
                  className={`rounded-[3px] py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                    tab === 'signup'
                      ? 'bg-fd-vermilion text-fd-cream'
                      : 'text-slate-600 dark:text-fd-khaki'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
                <div>
                  <label className="mb-1 block font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                    Email
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="pilot@example.com"
                    className="w-full rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none focus:ring-2 focus:ring-fd-vermilion/20 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                      Password
                    </label>
                    {tab === 'signin' && (
                      <button
                        type="button"
                        onClick={() => void handleForgotPassword()}
                        className="text-xs font-medium text-fd-vermilion hover:underline cursor-pointer"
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
                    className="w-full rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none focus:ring-2 focus:ring-fd-vermilion/20 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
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

          {/* App Preferences: Theme & Backup/Cache */}
          <div className="border-t border-slate-200 pt-4 dark:border-fd-steel">
            <div className="mb-2.5 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
              {isStandaloneGate ? 'Appearance' : 'Appearance & Local Data'}
            </div>
            <div className={isStandaloneGate ? 'grid grid-cols-1' : 'grid grid-cols-2 gap-2.5'}>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center justify-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="h-3.5 w-3.5 text-fd-cream" />
                    Light Mode
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5 text-fd-olive" />
                    Dark Mode
                  </>
                )}
              </button>
              {!isStandaloneGate && (
                <button
                  type="button"
                  onClick={onOpenDataDrawer}
                  className="inline-flex items-center justify-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  <Database className="h-3.5 w-3.5" />
                  Backup &amp; Cache
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
  );

  if (isStandaloneGate) {
    return (
      <div className="fd-grid-bg flex min-h-screen flex-col bg-fd-cream text-fd-charcoal transition-colors duration-200 dark:bg-fd-charcoal dark:text-fd-cream">
        <div className="flex h-[2px] w-full">
          <div className="w-24 bg-fd-vermilion" />
          <div className="w-16 bg-fd-olive" />
          <div className="flex-1 bg-transparent" />
        </div>
        <div className="flex flex-1 flex-col items-center justify-center px-4 py-10">
          <div className="mb-6">
            <FleetDockLockup />
          </div>
          {card}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
      {card}
    </div>
  );
}
