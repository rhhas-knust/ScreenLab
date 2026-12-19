import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addMember, listTeam, removeMember, xk } from '../lib/api/extraction';
import { friendlyError } from '../lib/errors';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Button, Input, Label, Spinner } from './ui';
import { useToast } from './Toast';
import { createInvite, ik, inviteStatus, inviteUrl, listInvites, revokeInvite } from '../lib/api/invites';
import { fmtDate } from '../lib/hooks';
import { t, tx } from '../lib/i18n';

const ROLE = { owner: 'Owner', reviewer: 'Reviewer', viewer: 'Viewer' } as const;

export function TeamSection({ projectId, ownerId }: { projectId: string; ownerId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const team = useQuery({ queryKey: xk.team(projectId), queryFn: () => listTeam(projectId) });
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOwner = user?.id === ownerId;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addMember(projectId, email);
      await qc.invalidateQueries({ queryKey: xk.team(projectId) });
      setEmail('');
      toast(t('Co-reviewer added'));
    } catch (err) {
      const msg = friendlyError(err);
      setError(/No ScreenLab account/i.test(msg) ? t('No ScreenLab account uses that email yet. Use “Invite a co-reviewer” above instead: the link lets them sign up and join.') : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 text-sm" data-testid="team">
      <p className="text-slate-600">
        {t('Co-reviewers can screen and extract data in this project. Their extraction answers stay hidden from you, and yours from them, until both of you have completed the same study.')}
      </p>
      {!team.data ? <Spinner /> : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {team.data.map((m) => (
            <li key={m.user_id} className="flex items-center gap-3 px-3 py-2" data-testid="team-member">
              <span className="min-w-0 flex-1 truncate">{m.email}{m.user_id === user?.id && <span className="text-slate-500">{' '}{t('(you)')}</span>}</span>
              <span className="text-xs text-slate-500">{t(ROLE[m.role])}</span>
              {isOwner && m.role !== 'owner' && (
                <Button size="sm" variant="ghost" onClick={async () => {
                  if (!window.confirm(t('Remove {email} from this project? Their extractions stay in the project.', { email: m.email }))) return;
                  try { await removeMember(projectId, m.user_id); await qc.invalidateQueries({ queryKey: xk.team(projectId) }); } catch (err) { toast(friendlyError(err), { kind: 'error' }); }
                }}>{t('Remove')}</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {isOwner ? (
        <>
          <InvitePanel projectId={projectId} />
          <details className="rounded-lg border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer text-slate-700">{t('Add someone who already has a ScreenLab account')}</summary>
            <form onSubmit={add} className="mt-2 space-y-2">
              <Label htmlFor="team-email">{t('Add a co-reviewer by email')}</Label>
              <div className="flex flex-wrap gap-2">
                <Input id="team-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="max-w-sm" placeholder={t('name@university.edu')} />
                <Button type="submit" variant="secondary" loading={busy}>{t('Add')}</Button>
              </div>
              {error && <Alert>{error}</Alert>}
            </form>
          </details>
        </>
      ) : (
        <p className="text-slate-500">{t('Only the project owner can add or remove team members.')}</p>
      )}
    </div>
  );
}

const STATUS_CLS = { waiting: 'bg-sky-50 text-sky-800', joined: 'bg-emerald-50 text-emerald-800', expired: 'bg-amber-50 text-amber-900', withdrawn: 'bg-slate-100 text-slate-600' };

/** Invite people by a personal link (they can sign up first); pending invitations can be withdrawn. */
function InvitePanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const invites = useQuery({ queryKey: ik.list(projectId), queryFn: () => listInvites(projectId) });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'reviewer' | 'viewer'>('reviewer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);

  const make = async (to: string, r: 'reviewer' | 'viewer') => {
    setBusy(true);
    setError(null);
    try {
      const { token } = await createInvite(projectId, to, r);
      setLink({ email: to.trim().toLowerCase(), url: inviteUrl(token) });
      setEmail('');
      await qc.invalidateQueries({ queryKey: ik.list(projectId) });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const message = (url: string) => `I've invited you to join our systematic review in ScreenLab. Open this link, then sign in or create a free account with this email address:\n\n${url}\n\nThe link is personal and expires in 30 days.`;
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); toast(t('Invitation link copied')); } catch { window.prompt(t('Copy this invitation link:'), url); }
  };

  return (
    <div className="space-y-3 rounded-lg border border-lens-200 bg-lens-50/50 p-3" data-testid="invite-panel">
      <form onSubmit={(e) => { e.preventDefault(); void make(email, role); }} className="space-y-2">
        <Label htmlFor="invite-email" hint={t('They don’t need an account yet: the link lets them sign up and join.')}>{t('Invite a co-reviewer')}</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="invite-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="max-w-sm" placeholder={t('name@university.edu')} />
          <select aria-label={t('Role')} value={role} onChange={(e) => setRole(e.target.value as 'reviewer' | 'viewer')} className="rounded-lg border border-slate-300 bg-white px-2 text-sm">
            <option value="reviewer">{t('Reviewer: screens and extracts')}</option>
            <option value="viewer">{t('Viewer: can only look')}</option>
          </select>
          <Button type="submit" variant="primary" loading={busy} data-testid="invite-create">{t('Create invitation')}</Button>
        </div>
        {error && <Alert>{error}</Alert>}
      </form>
      {link && (
        <div className="space-y-2 rounded-lg bg-white p-3 ring-1 ring-slate-200" data-testid="invite-link">
          <p className="text-slate-700">{tx('Send this personal link to {email}. It is shown only now; you can always create a new one.', { email: <strong>{link.email}</strong> })}</p>
          <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label={t('Invitation link')} data-testid="invite-url" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void copy(link.url)}>{t('Copy link')}</Button>
            <a className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-ink-900 hover:bg-slate-50"
              href={`mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent('Join our systematic review in ScreenLab')}&body=${encodeURIComponent(message(link.url))}`}>{t('Email app')}</a>
            <a className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-ink-900 hover:bg-slate-50" target="_blank" rel="noopener"
              href={`https://wa.me/?text=${encodeURIComponent(message(link.url))}`}>{t('WhatsApp')}</a>
          </div>
        </div>
      )}
      {(invites.data?.length ?? 0) > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white" data-testid="invite-list">
          {invites.data!.slice(0, 20).map((i) => {
            const st = inviteStatus(i);
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">{i.email}<span className="text-xs text-slate-500">{' '}{t('· {role} · invited {created_at}', { role: i.role, created_at: fmtDate(i.created_at, false) })}</span></span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLS[st]}`}>{st === 'waiting' ? t('Waiting') : st === 'joined' ? t('Joined') : st === 'expired' ? t('Expired') : t('Withdrawn')}</span>
                {(st === 'waiting' || st === 'expired') && <Button size="sm" variant="ghost" onClick={() => void make(i.email, i.role)}>{t('New link')}</Button>}
                {st === 'waiting' && (
                  <Button size="sm" variant="ghost" className="text-rose-700" onClick={async () => {
                    try { await revokeInvite(i.id); await qc.invalidateQueries({ queryKey: ik.list(projectId) }); toast(t('Invitation withdrawn')); } catch (e) { toast(friendlyError(e), { kind: 'error' }); }
                  }}>{t('Withdraw')}</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
