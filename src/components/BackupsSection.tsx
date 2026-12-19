import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listSnapshots, restoreSnapshot, sk, snapshotData, snapshotNow, type Snapshot } from '../lib/api/snapshots';
import { downloadText, safeFileName } from '../lib/export/formats';
import { friendlyError } from '../lib/errors';
import { fmtDate } from '../lib/hooks';
import { Alert, Button, Modal, Spinner } from './ui';
import { useToast } from './Toast';
import { t, tx } from '../lib/i18n';

const KIND = { auto: 'Daily backup', manual: 'Made by hand', before_restore: 'Saved before a restore' } as const;

/** Settings → Backups: the review's snapshots, Back up now, Restore and Download. */
export function BackupsSection({ projectId, title, isOwner }: { projectId: string; title: string; isOwner: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: sk.list(projectId), queryFn: () => listSnapshots(projectId) });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Snapshot | null>(null);

  const now = async () => {
    setBusy('now');
    try { await snapshotNow(projectId); await qc.invalidateQueries({ queryKey: sk.list(projectId) }); toast(t('Backup made')); }
    catch (e) { toast(friendlyError(e), { kind: 'error' }); } finally { setBusy(null); }
  };
  const restore = async (s: Snapshot) => {
    setBusy(s.id);
    try {
      await restoreSnapshot(s.id);
      setConfirm(null);
      await qc.invalidateQueries();
      toast(t('Restored the backup from {created_at}. The state just before was saved too.', { created_at: fmtDate(s.created_at) }));
    } catch (e) { toast(friendlyError(e), { kind: 'error' }); } finally { setBusy(null); }
  };
  const download = async (s: Snapshot) => {
    setBusy(`dl-${s.id}`);
    try { downloadText(`${safeFileName(title)}_backup_${s.created_at.slice(0, 10)}.json`, JSON.stringify(await snapshotData(s.id)), 'application/json'); }
    catch (e) { toast(friendlyError(e), { kind: 'error' }); } finally { setBusy(null); }
  };
  const summary = (s: Snapshot) => [
    s.summary.screened != null && `${s.summary.screened} of ${s.summary.records ?? 0} records screened`,
    s.summary.extractions ? `${s.summary.extractions} extractions and appraisals` : '',
    s.summary.finals ? `${s.summary.finals} agreed finals` : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className="space-y-3 text-sm" data-testid="backups">
      <p className="text-slate-600">
        {t('ScreenLab backs up this review once a day when someone opens it and something has changed, keeping the last 14. A backup holds all decisions and reasons, each reviewer’s decisions, notes, tags, extractions, appraisals, agreed finals and settings. Restoring puts all of that back as it was; references imported since are kept, and the state just before is saved, so a restore can be undone.')}
      </p>
      <Button variant="secondary" onClick={() => void now()} loading={busy === 'now'} data-testid="backup-now">{t('Back up now')}</Button>
      {!list.data ? <Spinner /> : list.data.length === 0 ? <p className="text-slate-500">{t('No backups yet.')}</p> : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200" data-testid="backup-list">
          {list.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-medium text-ink-900">{fmtDate(s.created_at)}</span>
                <span className="text-xs text-slate-500"> · {t(KIND[s.kind])}</span>
                <span className="block text-xs text-slate-500">{summary(s)}</span>
              </span>
              {isOwner && <Button size="sm" variant="ghost" loading={busy === `dl-${s.id}`} onClick={() => void download(s)}>{t('Download')}</Button>}
              {isOwner && <Button size="sm" variant="secondary" onClick={() => setConfirm(s)} data-testid="backup-restore">{t('Restore')}</Button>}
            </li>
          ))}
        </ul>
      )}
      {!isOwner && <p className="text-xs text-slate-500">{t('Only the project owner can restore or download a backup.')}</p>}
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={t('Restore this backup?')}
        footer={<>
          <Button variant="ghost" onClick={() => setConfirm(null)}>{t('Cancel')}</Button>
          <Button variant="danger" loading={!!confirm && busy === confirm.id} onClick={() => confirm && void restore(confirm)} data-testid="backup-restore-confirm">{t('Restore')}</Button>
        </>}>
        {confirm && (
          <div className="space-y-2 text-sm">
            <p>{tx('The review’s decisions, reasons, notes, tags, extractions, appraisals, agreed finals and settings go back to how they were on {date}. Work done since then is replaced.', { date: <strong>{fmtDate(confirm.created_at)}</strong> })}</p>
            <Alert kind="info">{t('The current state is backed up first, so you can undo this by restoring that backup.')}</Alert>
          </div>
        )}
      </Modal>
    </div>
  );
}
