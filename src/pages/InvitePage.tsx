import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { acceptInvite, forgetInvite, invitePreview, rememberInvite } from '../lib/api/invites';
import { qk } from '../lib/hooks';
import { friendlyError } from '../lib/errors';
import { Logo } from '../components/Logo';
import { Alert, Button, Card, PageLoader } from '../components/ui';
import { t, tx } from '../lib/i18n';

/** /invite/:token — join a review from a co-reviewer invitation. */
export function InvitePage() {
  const { token = '' } = useParams();
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const preview = useQuery({ queryKey: ['invite', token], queryFn: () => invitePreview(token), retry: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!user && token) rememberInvite(token); }, [user, token]);

  if (loading || preview.isLoading) return <PageLoader label={t('Opening your invitation…')} />;
  const inv = preview.data;
  const here = `/invite/${token}`;

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const projectId = await acceptInvite(token);
      forgetInvite();
      await qc.invalidateQueries({ queryKey: qk.projects });
      nav(`/p/${projectId}`, { replace: true });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 bg-canvas px-4 py-10">
      <Logo tagline />
      <Card className="w-full max-w-md p-6">
        <div className="space-y-4" data-testid="invite-page">
          {!inv ? (
            <>
              <h1 className="text-xl font-semibold text-ink-900">{t('Invitation not found')}</h1>
              <p className="text-sm text-slate-600">{t('The link may be incomplete or withdrawn. Ask the person who invited you for a new one.')}</p>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-ink-900">{t('Join a systematic review')}</h1>
              <p className="text-sm text-slate-700">
                {tx(inv.role === 'viewer' ? '{who} invited {email} to view “{review}” in ScreenLab.' : '{who} invited {email} to review with them on “{review}” in ScreenLab.', {
                  who: inv.invited_by ? <strong>{inv.invited_by}</strong> : t('The project owner'), email: <strong>{inv.email}</strong>, review: <strong>{inv.project_title}</strong>,
                })}
              </p>
              {inv.status === 'expired' && <Alert kind="warning">{t('This invitation has expired. Ask {who} for a new link.', { who: inv.invited_by ?? t('the project owner') })}</Alert>}
              {inv.status === 'revoked' && <Alert kind="warning">{t('This invitation was withdrawn. Ask {who} for a new link.', { who: inv.invited_by ?? t('the project owner') })}</Alert>}
              {inv.status === 'accepted' && (
                <Alert kind="success">{t('This invitation has been accepted.')}{' '}{user && <Link className="underline" to="/projects">{t('Open my projects')}</Link>}</Alert>
              )}
              {inv.status === 'open' && (user ? (
                <>
                  {user.email?.toLowerCase() !== inv.email.toLowerCase() && (
                    <Alert kind="warning">{t('You are signed in as {me}. This invitation is for {email}: sign out and sign in (or create an account) with that address.', { me: user.email ?? '', email: inv.email })}</Alert>
                  )}
                  {error && <Alert>{error}</Alert>}
                  <Button variant="primary" className="w-full" loading={busy} onClick={() => void join()} data-testid="invite-accept"
                    disabled={user.email?.toLowerCase() !== inv.email.toLowerCase()}>
                    {t('Join the review')}
                  </Button>
                </>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-slate-600">{tx('Sign in, or create a free account, with {email} to accept.', { email: <strong>{inv.email}</strong> })}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="primary" onClick={() => nav('/signup', { state: { from: here, email: inv.email } })} data-testid="invite-signup">{t('Create account')}</Button>
                    <Button variant="secondary" onClick={() => nav('/login', { state: { from: here } })} data-testid="invite-signin">{t('Sign in')}</Button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
