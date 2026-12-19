import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useLocation } from 'react-router';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Button, Field, Input } from '../components/ui';
import { Logo } from '../components/Logo';
import { LanguagePicker } from '../components/LanguagePicker';
import { t, tx } from '../lib/i18n';

function AuthFrame({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-gradient-to-b from-ink-50 to-slate-50 px-4 py-10">
      <div className="mb-6"><Logo tagline /></div>
      <main className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="mb-4 text-xl font-semibold text-ink-900">{title}</h1>
        {children}
      </main>
      {footer && <div className="mt-4 text-sm text-slate-600">{footer}</div>}
      <div className="mt-6"><LanguagePicker /></div>
      <p className="mt-4 max-w-sm text-center text-xs text-slate-500">
        {t('Your research data belongs to you. Export everything at any time.')}
      </p>
    </div>
  );
}

export function LoginPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={loc.state?.from ?? '/projects'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(friendlyError(error));
    else nav(loc.state?.from ?? '/projects', { replace: true });
  };

  return (
    <AuthFrame title={t('Sign in')} footer={<>{t('New to ScreenLab?')} <Link className="font-medium text-ink-800 underline" to="/signup">{t('Create an account')}</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field id="email" label={t('Email')}>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field id="password" label={t('Password')}>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>{t('Sign in')}</Button>
        <p className="text-center text-sm"><Link className="text-ink-700 underline" to="/forgot-password">{t('Forgot your password?')}</Link></p>
      </form>
    </AuthFrame>
  );
}

export function SignupPage() {
  const { user } = useAuth();
  // Coming from an invitation: return there after sign-up, with its email filled in.
  const loc = useLocation() as { state?: { from?: string; email?: string } };
  const [email, setEmail] = useState(loc.state?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={loc.state?.from ?? '/projects'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError(t('Please use a password with at least 8 characters.'));
    if (password !== confirm) return setError(t('The two passwords do not match.'));
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: `${window.location.origin}${loc.state?.from ?? '/projects'}` },
    });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      return setError(t('An account with this email already exists. Try signing in instead.'));
    }
    if (!data.session) setDone(true);
  };

  if (done) {
    return (
      <AuthFrame title={t('Check your email')}>
        <Alert kind="success">
          {tx('We sent a confirmation link to {email}. Open it on this device to activate your account, then sign in.', { email: <strong>{email}</strong> })}
        </Alert>
        <p className="mt-4 text-sm"><Link className="font-medium text-ink-800 underline" to="/login">{t('Back to sign in')}</Link></p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={t('Create your account')} footer={<>{t('Already have an account?')} <Link className="font-medium text-ink-800 underline" to="/login">{t('Sign in')}</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field id="email" label={t('Email')}>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field id="password" label={t('Password')} hint={t('(at least 8 characters)')}>
          <Input id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field id="confirm" label={t('Confirm password')}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>{t('Create account')}</Button>
      </form>
    </AuthFrame>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(false);
    if (error) setError(friendlyError(error));
    else setSent(true);
  };
  return (
    <AuthFrame title={t('Reset your password')} footer={<Link className="font-medium text-ink-800 underline" to="/login">{t('Back to sign in')}</Link>}>
      {sent ? (
        <Alert kind="success">{tx('If an account exists for {email}, a password-reset link is on its way. Open it to choose a new password.', { email: <strong>{email}</strong> })}</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <Field id="email" label={t('Email')}>
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" className="w-full" loading={busy}>{t('Send reset link')}</Button>
        </form>
      )}
    </AuthFrame>
  );
}

export function ResetPasswordPage() {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError(t('Please use a password with at least 8 characters.'));
    if (password !== confirm) return setError(t('The two passwords do not match.'));
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(friendlyError(error));
    else nav('/projects', { replace: true });
  };
  if (!loading && !user) {
    return (
      <AuthFrame title={t('Reset link expired')}>
        <Alert>{t('This password-reset link is invalid or has expired. Please request a new one.')}</Alert>
        <p className="mt-4 text-sm"><Link className="font-medium text-ink-800 underline" to="/forgot-password">{t('Request a new link')}</Link></p>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={t('Choose a new password')}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field id="password" label={t('New password')} hint={t('(at least 8 characters)')}>
          <Input id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field id="confirm" label={t('Confirm new password')}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>{t('Save new password')}</Button>
      </form>
    </AuthFrame>
  );
}
