import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAll, saveFinal, xk, type ProgressRow } from '../lib/api/extraction';
import { agreedFinal, MODULES, type ExtractionData, type ExtractionForm, type ModuleKind } from '../lib/extraction/form';
import { friendlyError } from '../lib/errors';
import { Button, Card, ProgressBar } from '../components/ui';
import { useToast } from '../components/Toast';
import { t, tn, tx } from '../lib/i18n';

/**
 * Save the agreed final for every study at once where it is already settled:
 * all completed answers agree (or, working alone, the one completed answer).
 * Studies where reviewers disagree are left for the reviewers to compare.
 */
export function BulkFinalise({ kind, projectId, form, progress, reviewers, onShowDisagreements }: {
  kind: ModuleKind; projectId: string; form: ExtractionForm; progress: ProgressRow[]; reviewers: number; onShowDisagreements: () => void;
}) {
  const M = MODULES[kind];
  const qc = useQueryClient();
  const toast = useToast();
  const all = useQuery({ queryKey: xk.all(projectId, kind), queryFn: () => getAll(projectId, kind) });
  const [single, setSingle] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);

  const plan = useMemo(() => {
    const ready: { id: string; data: ExtractionData }[] = [];
    let disagree = 0;
    if (!all.data) return { ready, disagree };
    const done = new Map<string, ExtractionData[]>();
    for (const e of all.data.extractions) if (e.status === 'complete') done.set(e.reference_id, [...(done.get(e.reference_id) ?? []), e.data]);
    const need = reviewers >= 2 && !single ? 2 : 1;
    for (const p of progress) {
      if (p.has_final) continue;
      const datas = done.get(p.reference_id) ?? [];
      if (datas.length < need) continue;
      const m = agreedFinal(form, datas);
      if (m.conflicts.length) disagree++;
      else ready.push({ id: p.reference_id, data: m.data });
    }
    return { ready, disagree };
  }, [all.data, progress, form, reviewers, single]);

  const singleOnly = reviewers >= 2 && !single && all.data
    ? progress.filter((p) => !p.has_final && all.data!.extractions.filter((e) => e.reference_id === p.reference_id && e.status === 'complete').length === 1).length
    : 0;
  if (!all.data || (!plan.ready.length && !plan.disagree && !singleOnly)) return null;

  const run = async () => {
    setBusy({ done: 0, total: plan.ready.length });
    let done = 0;
    try {
      for (const r of plan.ready) {
        await saveFinal(projectId, r.id, r.data, kind);
        setBusy({ done: ++done, total: plan.ready.length });
      }
      toast(tn(done, 'Saved the agreed final {noun} for {done} study', 'Saved the agreed final {noun} for {done} studies', { noun: M.noun, done }));
    } catch (e) {
      toast(t('{e} ({done} saved before the error)', { e: friendlyError(e), done }), { kind: 'error' });
    } finally {
      await Promise.all([qc.invalidateQueries({ queryKey: xk.progress(projectId, kind) }), qc.invalidateQueries({ queryKey: xk.all(projectId, kind) }), qc.invalidateQueries({ queryKey: ['extraction', kind, 'ref'] })]);
      setBusy(null);
      setConfirm(false);
    }
  };

  return (
    <Card className="border-lens-200 bg-lens-50/60 p-4">
      <div className="space-y-2 text-sm" data-testid="bulk-finalise">
        <p className="font-semibold text-ink-900">
          {plan.ready.length ? tn(plan.ready.length, '{n} study is ready for the agreed final {noun}', '{n} studies are ready for the agreed final {noun}', { noun: M.noun }) : t('No study is ready to finalise in one go')}
        </p>
        <p className="text-slate-700">
          {!plan.ready.length ? (reviewers >= 2 && !single ? t('A study is ready once two reviewers have completed it with the same answers.') : '') : reviewers >= 2 && !single ? t('Every completed {noun} for {v} gives the same answers, so the agreed final is those answers.', { noun: M.noun, v: plan.ready.length === 1 ? t('it') : t('these') }) : t('The completed {noun} becomes the agreed final for each study.', { noun: M.noun })}
          {plan.disagree > 0 && <> {tx(plan.disagree === 1 ? '{n} study has disagreements: {compare} one at a time.' : '{n} studies have disagreements: {compare} one at a time.', { n: plan.disagree, compare: <button type="button" className="font-medium text-ink-900 underline" onClick={onShowDisagreements}>{plan.disagree === 1 ? t('compare it') : t('compare them')}</button> })}</>}
        </p>
        {reviewers >= 2 && (singleOnly > 0 || single) && (
          <label className="flex items-start gap-2 text-slate-700">
            <input type="checkbox" className="mt-1" checked={single} onChange={(e) => setSingle(e.target.checked)} data-testid="bulk-finalise-single" />
            <span>{t('Also finalise studies that only one reviewer has completed{v}, for example {noun}s imported from a file you both agreed.', { v: singleOnly ? ` (${singleOnly})` : '', noun: M.noun })}</span>
          </label>
        )}
        {busy ? <ProgressBar value={busy.done} max={busy.total} label={t('Saving agreed final {noun}s', { noun: M.noun })} /> : confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-800">{tn(plan.ready.length, 'Save the agreed final for {n} study? Reviewers’ own {noun}s stay as they are.', 'Save the agreed final for {n} studies? Reviewers’ own {noun}s stay as they are.', { noun: M.noun })}</span>
            <Button variant="primary" size="sm" onClick={() => void run()} data-testid="bulk-finalise-confirm">{t('Yes, finalise')}</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>{t('Cancel')}</Button>
          </div>
        ) : (
          <Button variant="primary" size="sm" disabled={!plan.ready.length} onClick={() => setConfirm(true)} data-testid="bulk-finalise-go">
            {plan.ready.length ? t('Finalise {n} agreed', { n: plan.ready.length }) : t('Finalise agreed')}
          </Button>
        )}
      </div>
    </Card>
  );
}
