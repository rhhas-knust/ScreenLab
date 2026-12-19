import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { FILTER_LABEL, neighbours, parseFilter, stateOf } from '../lib/extraction/studyState';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteFinal, getForReference, getProgress, listTeam, saveExtraction, saveFinal, xk, type Extraction,
} from '../lib/api/extraction';
import { getReference } from '../lib/api/references';
import { listFiles, signedPdfUrl } from '../lib/api/fulltext';
import {
  display, fillEmpty, isEmpty, mergeForFinal, MODULES, readAiDraft, readForm, sameValue, studyLabel, type ExtractionData, type ExtractionForm, type ModuleKind, type Value,
} from '../lib/extraction/form';
import { friendlyError } from '../lib/errors';
import { useProject, useSettings } from '../lib/hooks';
import { Alert, Button, Card, cx, EmptyState, PageLoader } from '../components/ui';
import { useToast } from '../components/Toast';
import { FieldInput } from './FieldInput';
import { t, tn, tx } from '../lib/i18n';

function PaperPanel({ referenceId }: { referenceId: string }) {
  const toast = useToast();
  const ref = useQuery({ queryKey: ['reference', referenceId], queryFn: () => getReference(referenceId) });
  const files = useQuery({ queryKey: ['files', referenceId], queryFn: () => listFiles(referenceId) });
  const [showAbstract, setShowAbstract] = useState(false);
  const r = ref.data;
  if (!r) return <Card className="p-4"><span className="text-sm text-slate-500">{t('Loading paper…')}</span></Card>;
  return (
    <Card className="space-y-2 p-4" as="article">
      <div className="text-xs font-medium text-slate-500">#{r.seq} · {studyLabel(r.authors, r.year)}</div>
      <h1 className="font-semibold text-ink-900" data-testid="extraction-title">{r.title}</h1>
      <p className="text-sm text-slate-600">{r.authors}</p>
      <p className="text-sm text-slate-600">{[r.journal, r.year].filter(Boolean).join(', ')}</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {r.doi && <a className="text-lens-700 underline" href={`https://doi.org/${r.doi}`} target="_blank" rel="noreferrer">{t('DOI')}</a>}
        {r.full_text_url && <a className="text-lens-700 underline" href={r.full_text_url} target="_blank" rel="noreferrer">{t('Full text link')}</a>}
        {(files.data ?? []).map((f) => (
          <button key={f.id} type="button" className="text-lens-700 underline" onClick={async () => {
            try { window.open(await signedPdfUrl(f), '_blank', 'noopener'); } catch (e) { toast(friendlyError(e), { kind: 'error' }); }
          }}>{t('PDF: {file_name}', { file_name: f.file_name })}</button>
        ))}
      </div>
      {r.tag_names?.length > 0 && <p className="text-xs text-slate-500">{t('Tags: {v}', { v: r.tag_names.join(', ') })}</p>}
      {r.abstract && (
        <div>
          <button type="button" className="text-sm font-medium text-ink-800 underline" onClick={() => setShowAbstract((s) => !s)}>
            {showAbstract ? t('Hide abstract') : t('Show abstract')}
          </button>
          {showAbstract && <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700">{r.abstract}</p>}
        </div>
      )}
    </Card>
  );
}

/** Side-by-side comparison of completed extractions, and the agreed final version. */
function Finalise({ kind, projectId, referenceId, form, sources, existing, names, onSaved, testPrefix = '' }: {
  testPrefix?: string; kind: ModuleKind; projectId: string; referenceId: string; form: ExtractionForm; sources: Extraction[];
  existing: ExtractionData | null; names: (id: string) => string; onSaved: () => void;
}) {
  const toast = useToast();
  const [a, b] = sources;
  const start = useMemo(() => mergeForFinal(form, a.data, b?.data ?? null), [form, a, b]);
  const [data, setData] = useState<ExtractionData>(existing ?? start.data);
  const [busy, setBusy] = useState(false);
  const conflicts = form.fields.filter((fl) => b && !sameValue(a.data[fl.key], b.data[fl.key], fl.type));
  const set = (k: string, v: Value) => setData((d) => ({ ...d, [k]: v }));

  const save = async () => {
    setBusy(true);
    try { await saveFinal(projectId, referenceId, data, kind); toast(t('Final {noun} saved', { noun: MODULES[kind].noun })); onSaved(); } catch (e) { toast(friendlyError(e), { kind: 'error' }); } finally { setBusy(false); }
  };
  return (
    <Card className="space-y-3 p-4">
      <div data-testid={`${testPrefix}finalise`}>
        <h2 className="font-semibold text-ink-900">{b ? t('Compare and agree the final {noun}', { noun: MODULES[kind].noun }) : t('Final {noun}', { noun: MODULES[kind].noun })}</h2>
        <p className="text-sm text-slate-600">
          {b ? conflicts.length ? tn(conflicts.length, '{n} field differ between {reviewer_id} and {reviewer_id2}. Agreed values are filled in; discuss the rest and choose.', '{n} fields differ between {reviewer_id} and {reviewer_id2}. Agreed values are filled in; discuss the rest and choose.', { n: conflicts.length, reviewer_id: names(a.reviewer_id), reviewer_id2: names(b.reviewer_id) }) : t('Both {noun}s agree on every field.', { noun: MODULES[kind].noun }) : t('Only one completed {noun} so far. You can finalise from it, or wait for your co-reviewer.', { noun: MODULES[kind].noun })}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr><th className="w-48 py-1">{t('Field')}</th><th>{names(a.reviewer_id)}</th>{b && <th>{names(b.reviewer_id)}</th>}<th className="w-[34%]">{t('Final')}</th></tr>
          </thead>
          <tbody>
            {form.fields.map((fl) => {
              const differ = b && !sameValue(a.data[fl.key], b.data[fl.key], fl.type);
              return (
                <tr key={fl.key} className={cx('border-t border-slate-100 align-top', differ && 'bg-amber-50')} data-testid={differ ? 'conflict-row' : undefined}>
                  <td className="py-2 pr-2 font-medium text-ink-900">{fl.label}{differ && <span className="ml-1 text-xs font-semibold text-amber-800">{t('differs')}</span>}</td>
                  <td className="py-2 pr-2">
                    <div className="whitespace-pre-line">{display(a.data[fl.key]) || <span className="text-slate-500">{t('blank')}</span>}</div>
                    {differ && <Button size="sm" variant="ghost" onClick={() => set(fl.key, a.data[fl.key] ?? '')}>{t('Use this')}</Button>}
                  </td>
                  {b && (
                    <td className="py-2 pr-2">
                      <div className="whitespace-pre-line">{display(b.data[fl.key]) || <span className="text-slate-500">{t('blank')}</span>}</div>
                      {differ && <Button size="sm" variant="ghost" onClick={() => set(fl.key, b.data[fl.key] ?? '')}>{t('Use this')}</Button>}
                    </td>
                  )}
                  <td className="py-2"><FieldInput field={fl} value={data[fl.key]} onChange={(v) => set(fl.key, v)} idPrefix={`${testPrefix}final`} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button variant="primary" onClick={save} loading={busy} data-testid={`${testPrefix}final-save`}>{t('Save final {noun}', { noun: MODULES[kind].noun })}</Button>
    </Card>
  );
}

/**
 * One study's form for a module. `embedded` renders only the reviewer's form and the
 * agreed-final step, so the risk-of-bias appraisal can sit under the extraction form.
 */
export function StudyExtraction({ kind = 'extraction', embedded = false }: { kind?: ModuleKind; embedded?: boolean }) {
  const M = MODULES[kind];
  const { projectId = '', refId = '' } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useSettings(projectId);
  const project = useProject(projectId);
  const form = readForm(settings.data, kind);
  const q = useQuery({ queryKey: xk.reference(refId, kind), queryFn: () => getForReference(refId, kind) });
  const progress = useQuery({ queryKey: xk.progress(projectId, kind), queryFn: () => getProgress(projectId, kind) });
  const team = useQuery({ queryKey: xk.team(projectId), queryFn: () => listTeam(projectId) });
  const [data, setData] = useState<ExtractionData | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'complete' | null>(null);
  const [search] = useSearchParams();
  const group = parseFilter(search.get('in'));

  useEffect(() => { setData(null); setDirty(false); }, [refId]);
  useEffect(() => { if (q.data && data === null) setData(q.data.mine?.data ?? {}); }, [q.data, data]);

  if (!settings.data || !q.data || data === null) return embedded ? null : <PageLoader />;
  if (!form) {
    if (embedded) {
      return <Alert kind="info">{tx('No {noun} form yet. {b}.', { noun: M.noun, b: <Link className="underline" to={`/p/${projectId}/${M.path}?tab=form`}>{t('Set up the')}{' '}{M.title.toLowerCase()}{' '}{t('form')}</Link> })}</Alert>;
    }
    return <div className="mx-auto max-w-3xl p-6"><EmptyState title={t('No {noun} form yet', { noun: M.noun })} action={<Link className="underline" to={`/p/${projectId}/${M.path}?tab=form`}>{t('Set up the form')}</Link>}>{t('Choose or build the form first.')}</EmptyState></div>;
  }
  const { mine, others, final, me } = q.data;
  const names = (id: string) => (id === me ? 'You' : team.data?.find((t) => t.user_id === id)?.email ?? 'Co-reviewer');
  const rows = progress.data ?? [];
  const idx = rows.findIndex((r) => r.reference_id === refId);
  const nextTodo = rows.slice(idx + 1).concat(rows.slice(0, Math.max(idx, 0))).find((r) => r.my_status !== 'complete' && !r.has_final);
  const reviewerCount = (team.data ?? []).filter((t) => t.role !== 'viewer').length;
  const nb = neighbours(rows, refId, (r) => group === 'all' || stateOf(r, reviewerCount).key === group);
  const go = (r: { reference_id: string } | null) => { if (r) nav(`/p/${projectId}/${M.path}/${r.reference_id}${group !== 'all' ? `?in=${group}` : ''}`); };

  const completeOthers = others.filter((o) => o.status === 'complete');
  const iAmComplete = mine?.status === 'complete';
  const sources = iAmComplete ? [mine!, ...completeOthers] : !mine && completeOthers.length >= 2 ? completeOthers : [];
  const filled = form.fields.filter((fl) => !isEmpty(data[fl.key])).length;
  // AI drafts are the owner's working aid only: a co-reviewer never sees them, so their review stays independent.
  const isOwner = !!project.data && project.data.owner_id === me;
  const aiDraft = isOwner && !iAmComplete ? readAiDraft(settings.data, refId, kind) : null;
  const useAiDraft = () => {
    if (!aiDraft) return;
    const r = fillEmpty(form, data, aiDraft.data);
    setData(r.data);
    if (r.filled) setDirty(true);
    toast(r.filled ? tn(r.filled, 'Filled {filled} empty field from the AI draft. Check each one against the paper before saving.', 'Filled {filled} empty fields from the AI draft. Check each one against the paper before saving.', { filled: r.filled }) : t('No empty fields to fill.'));
  };

  const save = async (status: 'draft' | 'complete') => {
    setBusy(status);
    try {
      await saveExtraction(projectId, refId, data, status, kind);
      setDirty(false);
      await Promise.all([qc.invalidateQueries({ queryKey: xk.reference(refId, kind) }), qc.invalidateQueries({ queryKey: xk.progress(projectId, kind) })]);
      toast(status === 'complete' ? t('{v}{v2} marked complete', { v: M.noun[0].toUpperCase(), v2: M.noun.slice(1) }) : t('Draft saved'));
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const refreshAll = () => Promise.all([qc.invalidateQueries({ queryKey: xk.reference(refId, kind) }), qc.invalidateQueries({ queryKey: xk.progress(projectId, kind) })]);

  const aiPanel = aiDraft && (
    <div data-testid={`ai-draft-${kind}`}><Card className="space-y-2 border-violet-200 bg-violet-50 p-3">
      <p className="text-sm font-semibold text-violet-900">{t('AI draft available (suggestion only)')}</p>
      <p className="text-xs text-violet-900">
        {t('Suggested {v}: {v2} · from {v3}. It is not a reviewer’s {noun} and is not saved unless you save it. Using it fills only your empty fields; verify every answer against the paper. Report AI assistance in your methods.', { v: kind === 'rob' ? t('overall risk of bias') : t('tier'), v2: display(aiDraft.data[M.summaryKey]) || t('not set'), v3: aiDraft.source || t('unknown source'), noun: M.noun })}
      </p>
      <Button size="sm" variant="secondary" onClick={useAiDraft}>{t('Fill empty fields from AI draft')}</Button>
    </Card></div>
  );
  const formCard = (
    <Card className="space-y-4 p-4">
      <div className="flex items-center gap-2" data-testid={embedded ? `${kind}-form` : 'extraction-form'}>
        <h2 className="flex-1 font-semibold text-ink-900">{embedded ? t('{title}: your {noun}', { title: M.title, noun: M.noun }) : t('Your {noun}', { noun: M.noun })}</h2>
        <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', iAmComplete ? 'bg-emerald-50 text-emerald-800' : mine ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600')} data-testid={embedded ? `${kind}-status` : 'my-status'}>
          {iAmComplete ? t('Complete') : mine ? t('Draft') : t('Not started')}
        </span>
        <span className="text-xs text-slate-500">{t('{filled}/{n} fields', { filled, n: form.fields.length })}</span>
      </div>
      {embedded && aiPanel}
      {form.fields.map((fl) => (
        <div key={fl.key}>
          <label htmlFor={`${embedded ? `mine-${kind}` : 'mine'}-${fl.key}`} className="block text-sm font-medium text-ink-900">{fl.label}</label>
          {fl.help && <p className="mb-1 text-xs text-slate-500">{fl.help}</p>}
          <FieldInput field={fl} value={data[fl.key]} idPrefix={embedded ? `mine-${kind}` : 'mine'} onChange={(v) => { setData({ ...data, [fl.key]: v }); setDirty(true); }} />
        </div>
      ))}
      <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-slate-100 bg-white px-4 pt-3">
        <Button variant="secondary" onClick={() => save('draft')} loading={busy === 'draft'} disabled={!!busy}>{t('Save draft')}</Button>
        <Button variant="primary" onClick={() => save('complete')} loading={busy === 'complete'} disabled={!!busy} data-testid={embedded ? `${kind}-complete` : 'extraction-complete'}>
          {iAmComplete ? t('Save changes') : t('Mark complete')}
        </Button>
      </div>
    </Card>
  );
  const agreed = (
    <>
        {sources.length > 0 && (
          <Finalise kind={kind} key={`${final?.updated_at ?? 'new'}-${sources.map((s) => s.updated_at).join()}`} projectId={projectId} referenceId={refId} form={form}
            sources={sources} existing={final?.data ?? null} names={names} onSaved={refreshAll} testPrefix={embedded ? `${kind}-` : ''} />
        )}
        {final && (
          <div className="text-right">
            <Button size="sm" variant="ghost" onClick={async () => {
              if (!window.confirm(t('Remove the agreed final {noun} for this study? The reviewers’ own answers are kept.', { noun: M.noun }))) return;
              try { await deleteFinal(refId, kind); await refreshAll(); } catch (e) { toast(friendlyError(e), { kind: 'error' }); }
            }}>{t('Remove final {noun}', { noun: M.noun })}</Button>
          </div>
        )}
    </>
  );
  if (embedded) return <div className="space-y-4" data-testid={`${kind}-embedded`}>{formCard}{agreed}</div>;

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2" data-testid="study-nav">
        <Link to={`/p/${projectId}/${M.path}${group !== 'all' ? `?show=${group}` : ''}`} className="text-sm text-ink-800 underline">
          ← {group === 'all' ? t('All included studies') : FILTER_LABEL[group]}
        </Link>
        <span className="flex-1" />
        <Button size="sm" variant="secondary" disabled={!nb.prev || dirty} onClick={() => go(nb.prev)} data-testid="study-prev">{t('← Previous')}</Button>
        <span className="min-w-28 text-center text-sm text-slate-600 tabular-nums" data-testid="study-position">
          {group !== 'all' && <span className="block text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{FILTER_LABEL[group]}</span>}
          {nb.position ? t('{position} of {total}', { position: nb.position, total: nb.total }) : t('{total} in this list', { total: nb.total })}
        </span>
        <Button size="sm" variant="secondary" disabled={!nb.next || dirty} onClick={() => go(nb.next)} data-testid="study-next">{t('Next →')}</Button>
        {group !== 'todo' && nextTodo && <Button size="sm" variant="ghost" onClick={() => nav(`/p/${projectId}/${M.path}/${nextTodo.reference_id}`)} disabled={dirty}>{t('Next to do →')}</Button>}
      </div>
      {dirty && <p className="-mt-2 text-right text-xs text-amber-800">{t('Save your changes before moving to another study.')}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <PaperPanel referenceId={refId} />
          {final && <Alert kind="success">{t('The final {noun} for this study has been agreed.', { noun: M.noun })}</Alert>}
          {!iAmComplete && others.length > 0 && (
            <Alert kind="info">{t('{v} started this study. Their answers stay hidden until you mark yours complete, so the two {noun}s are independent.', { v: others.length === 1 ? t('Another reviewer has') : t('{n} reviewers have', { n: others.length }), noun: M.noun })}</Alert>
          )}
          {!embedded && aiPanel}
        </div>

        <div className="min-w-0 space-y-4">
          {formCard}
          {kind === 'extraction' && <StudyExtraction kind="rob" embedded key={`rob-${refId}`} />}
        </div>
      </div>

      {agreed}
    </div>
  );
}
