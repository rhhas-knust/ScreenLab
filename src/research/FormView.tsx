import { useMemo, useRef, useState } from 'react';
import { isUpload, scaleRange, type AnswerValue, type PublicForm, type SubmitMeta } from '../lib/api/research';
import { buildPayload, localize, quotaMessage, validate, visibleFields, type LocalField } from '../lib/research/logic';
import { optionOrder, pipe, randomOrder, withScores } from '../lib/research/formula';
import { FileInput, SignaturePad, UPLOAD_ACCEPT, type PickedFile } from './UploadInputs';
import { friendlyError } from '../lib/errors';
import { fmtDate } from '../lib/hooks';
import { Alert, Button, Input, Textarea, cx } from '../components/ui';
import { t } from '../lib/i18n';

const CLOSED_TEXT: Record<string, string> = {
  closed: 'This questionnaire is closed and no longer accepts responses. Thank you for your interest.',
  deadline: 'The deadline for this questionnaire has passed, so it no longer accepts responses. Thank you for your interest.',
  full: 'This questionnaire has received all the responses it needs. Thank you for your interest.',
};

/**
 * A questionnaire as respondents see it: header, language choice, information
 * sheet and consent, then the questions (with skip logic). Also the builder's preview.
 */
/** What happened to a submission: sent now, or kept on this device until it is back online. */
export type SubmitOutcome = 'sent' | 'queued';

export function FormView({ form, preview = false, alreadyDone = false, onSubmit }: {
  form: PublicForm;
  preview?: boolean;
  /** This device has already responded to a one-response-per-device form. */
  alreadyDone?: boolean;
  /** files: the picked uploads/signatures by question id, for the page to upload (or keep offline). */
  onSubmit?: (answers: Record<string, AnswerValue>, meta: SubmitMeta, files: Record<string, PickedFile>) => Promise<SubmitOutcome | void>;
}) {
  const langs = form.translations?.items ?? [];
  const [lang, setLang] = useState<string | null>(null);
  const [consent, setConsent] = useState<'pending' | 'agreed' | 'declined'>('pending');
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState<false | SubmitOutcome>(false);
  const [files, setFiles] = useState<Record<string, PickedFile>>({});
  // When the questions first appeared, for the time-taken check (speeders).
  const started = useRef<string | null>(null);
  // Randomised question and option order, fixed for this respondent while the page is open.
  const [order] = useState(() => (form.randomize_questions ? randomOrder(form.fields) : form.fields).map((f) => f.id));
  const [optOrder] = useState(() => Object.fromEntries(form.fields.filter((f) => f.settings?.shuffle_options)
    .map((f) => [f.id, optionOrder(f.options, !!f.settings?.keep_last)])));

  const local = useMemo(() => {
    const l = localize(form, lang);
    const byId = new Map(l.fields.map((f) => [f.id, f]));
    const known = new Set(order);
    return { ...l, fields: [...order.map((id) => byId.get(id)).filter((f): f is LocalField => !!f), ...l.fields.filter((f) => !known.has(f.id))] };
  }, [form, lang, order]);
  const scored = useMemo(() => withScores(form.fields, answers), [form.fields, answers]);
  const shown = visibleFields(local.fields, answers);
  const asked = shown.filter((f) => f.type !== 'calc');
  const closed = form.closed_reason ?? (form.status === 'closed' ? 'closed' : null);
  const needsConsent = !!form.consent_text?.trim();

  const set = (id: string, v: AnswerValue) => {
    setAnswers((a) => ({ ...a, [id]: v }));
    if (errors[id]) setErrors((e) => ({ ...e, [id]: '' }));
  };
  const setFile = (id: string, f: PickedFile | null) => {
    setFiles((x) => { const n = { ...x }; if (f) n[id] = f; else delete n[id]; return n; });
    setAnswers((a) => { const n = { ...a }; if (f) n[id] = f.name; else delete n[id]; return n; });
    if (errors[id]) setErrors((e) => ({ ...e, [id]: '' }));
  };
  // Piped answers show as the respondent saw the option (in their language).
  const pipeLabel = (id: string, v: AnswerValue) => {
    const f = local.fields.find((x) => x.id === id);
    const opt = (o: string) => (f ? f.optionLabels[f.options.indexOf(o)] ?? o : o);
    if (Array.isArray(v)) return v.map(opt).join(', ');
    if (typeof v === 'object') return '';
    return opt(String(v));
  };
  const piped = (t: string | null | undefined) => (t ? pipe(t, scored, form.fields, pipeLabel) : t);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    for (const f of asked) {
      const msg = validate(f, answers[f.id]) ?? quotaMessage(f, answers[f.id], form.full_quotas);
      if (msg) errs[f.id] = msg;
    }
    setErrors(errs);
    const first = asked.find((f) => errs[f.id]);
    if (first) {
      document.getElementById(`field-${first.id}`)?.focus();
      return;
    }
    if (preview || !onSubmit) return;
    setSubmitting(true);
    setServerError(null);
    try {
      const upl = Object.fromEntries(asked.filter((f) => isUpload(f.type) && files[f.id]).map((f) => [f.id, files[f.id]]));
      const outcome = await onSubmit(buildPayload(form.fields, answers), { consent: needsConsent ? consent === 'agreed' : undefined, language: lang, started_at: started.current }, upl);
      setDone(outcome || 'sent');
      window.scrollTo(0, 0);
    } catch (err) {
      setServerError(friendlyError(err, 'Your response could not be submitted. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const header = (
    <header className="mb-5 rounded-xl border-t-8 border-t-ink-800 bg-white p-5 shadow-sm">
      {langs.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('Language')}>
          {[{ code: null as string | null, name: form.translations?.base_name || 'Original' }, ...langs].map((l) => (
            <button key={l.code ?? 'base'} type="button" onClick={() => setLang(l.code)} aria-pressed={lang === l.code}
              className={cx('rounded-full border px-3 py-1 text-sm', lang === l.code ? 'border-ink-900 bg-ink-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50')}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      <h1 className="text-2xl font-semibold text-ink-900">{local.title}</h1>
      {(form.university || form.department) && <p className="mt-1 text-sm text-slate-500">{[form.department, form.university].filter(Boolean).join(' · ')}</p>}
      {local.description && <p className="mt-3 whitespace-pre-wrap text-slate-700">{local.description}</p>}
      {form.closes_at && !closed && <p className="mt-3 text-xs text-slate-500">{t('Open until {closes_at}', { closes_at: fmtDate(form.closes_at) })}</p>}
      {!closed && consent !== 'pending' && asked.some((x) => x.required) && <p className="mt-3 text-xs text-rose-700">{t('* Required')}</p>}
    </header>
  );

  let body: React.ReactNode;
  if (closed && !preview) {
    body = <Alert kind="info">{CLOSED_TEXT[closed] ?? CLOSED_TEXT.closed}</Alert>;
  } else if ((alreadyDone && !preview) || done) {
    body = (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm" role="status">
        <p className="text-3xl" aria-hidden="true">✓</p>
        <h2 className="mt-2 text-xl font-semibold text-ink-900">{t('Thank you!')}</h2>
        <p className="mt-2 whitespace-pre-wrap text-slate-700">
          {done === 'queued' ? t('Your answers are saved on this device. They will be sent automatically when there is an internet connection — keep this page or the app open, or open the link again later.') : done ? local.thank_you_message || t('Your response has been recorded.') : t('A response has already been submitted from this device.')}
        </p>
        {done && shown.some((f) => f.type === 'calc' && f.settings?.show_result && typeof scored[f.id] === 'number') && (
          <dl className="mx-auto mt-4 max-w-sm space-y-1 text-left text-sm" data-testid="rh-final-scores">
            {shown.filter((f) => f.type === 'calc' && f.settings?.show_result && typeof scored[f.id] === 'number').map((f) => (
              <div key={f.id} className="flex justify-between gap-3 rounded-lg bg-slate-50 px-3 py-1.5"><dt>{piped(f.label)}</dt><dd className="font-semibold tabular-nums">{scored[f.id] as number}</dd></div>
            ))}
          </dl>
        )}
        {done && !form.one_per_device && <Button className="mt-5" onClick={() => { setAnswers({}); setFiles({}); setDone(false); started.current = null; }}>{t('Submit another response')}</Button>}
      </div>
    );
  } else if (needsConsent && consent === 'declined') {
    body = (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm" role="status" data-testid="rh-declined">
        <h2 className="text-lg font-semibold text-ink-900">{t('You have chosen not to take part')}</h2>
        <p className="mt-2 text-slate-700">{t('No answers have been recorded. You can close this page.')}</p>
        <Button className="mt-4" variant="ghost" onClick={() => setConsent('pending')}>{t('Go back to the information sheet')}</Button>
      </div>
    );
  } else if (needsConsent && consent === 'pending') {
    body = (
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="rh-consent-h" data-testid="rh-consent">
        <h2 id="rh-consent-h" className="text-lg font-semibold text-ink-900">{t('Information and consent')}</h2>
        <div className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-slate-800">{local.consent_text}</div>
        <p className="text-sm text-slate-700">{t('Taking part is voluntary. By choosing “I agree” you confirm you have read the information above and agree to take part.')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => setConsent('agreed')}>{t('I agree, continue')}</Button>
          <Button variant="secondary" onClick={() => setConsent('declined')}>{t('I do not agree')}</Button>
        </div>
      </section>
    );
  } else {
    body = (
      <form onSubmit={submit} noValidate className="space-y-4" ref={() => { if (!started.current) started.current = new Date().toISOString(); }}>
        {asked.length === 0 && <p className="text-sm text-slate-500">{t('This questionnaire has no questions yet.')}</p>}
        {form.randomize_questions && preview && <Alert kind="info">{t('Questions appear in a random order for each respondent. Reload the preview to see another order.')}</Alert>}
        {shown.map((f) => f.type === 'calc' ? (
          f.settings?.show_result ? (
            <div key={f.id} className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50 px-4 py-3" data-testid="rh-score">
              <span className="font-medium text-ink-900">{piped(f.label)}</span>
              <span className="text-lg font-semibold tabular-nums text-ink-900">{typeof scored[f.id] === 'number' ? scored[f.id] as number : '—'}</span>
            </div>
          ) : null
        ) : (
          <Question key={f.id} f={{ ...f, label: piped(f.label) ?? '', help: piped(f.help) ?? null }} n={asked.indexOf(f) + 1} value={answers[f.id]}
            error={errors[f.id] || quotaMessage(f, answers[f.id], form.full_quotas) || undefined} onChange={(v) => set(f.id, v)}
            optionOrder={optOrder[f.id]} file={files[f.id]} onFile={(x) => setFile(f.id, x)} preview={preview} />
        ))}
        {serverError && <Alert>{serverError}</Alert>}
        {asked.length > 0 && (
          <Button type="submit" variant="primary" size="lg" loading={submitting} disabled={preview} className="w-full sm:w-auto">
            {preview ? t('Submit (disabled in preview)') : t('Submit')}
          </Button>
        )}
      </form>
    );
  }

  return <>{header}{body}</>;
}

function Question({ f: field, n, value: v, error: err, onChange: set, optionOrder: ord, file, onFile, preview }: {
  f: LocalField;
  n: number;
  value: AnswerValue | undefined;
  error?: string;
  onChange: (v: AnswerValue) => void;
  /** Shuffled option order for this respondent (values, not labels). */
  optionOrder?: string[];
  file?: PickedFile;
  onFile: (f: PickedFile | null) => void;
  preview?: boolean;
}) {
  // Options keep their values and translated labels; only the display order changes.
  const f = ord ? { ...field, options: ord, optionLabels: ord.map((o) => field.optionLabels[field.options.indexOf(o)] ?? o) } : field;
  const labelId = `label-${f.id}`;
  const describedBy = [f.help ? `help-${f.id}` : '', err ? `err-${f.id}` : ''].filter(Boolean).join(' ') || undefined;
  const optionLabel = (o: string) => f.optionLabels[f.options.indexOf(o)] ?? o;
  return (
    <fieldset className={cx('rounded-xl border bg-white p-4 shadow-sm', err ? 'border-rose-400' : 'border-slate-200')} aria-labelledby={labelId} aria-describedby={describedBy} data-testid="rh-form-question">
      <legend className="sr-only">{f.label}</legend>
      <div id={labelId} className="font-medium text-ink-900">
        <span className="text-slate-500 tabular-nums">{n}. </span>{f.label}
        {f.required && <span className="text-rose-700" aria-label={t('required')}> *</span>}
      </div>
      {f.help && <p id={`help-${f.id}`} className="mt-0.5 whitespace-pre-wrap text-sm text-slate-600">{f.help}</p>}
      <div className="mt-3">
        {(f.type === 'text' || f.type === 'email' || f.type === 'number') && (
          <Input id={`field-${f.id}`} aria-labelledby={labelId} aria-invalid={!!err}
            type={f.type === 'email' ? 'email' : 'text'} inputMode={f.type === 'number' ? 'decimal' : f.type === 'email' ? 'email' : undefined}
            value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} maxLength={1000} />
        )}
        {f.type === 'date' && (
          <Input id={`field-${f.id}`} aria-labelledby={labelId} aria-invalid={!!err} type="date" className="w-auto"
            value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} />
        )}
        {f.type === 'textarea' && (
          <Textarea id={`field-${f.id}`} aria-labelledby={labelId} aria-invalid={!!err} rows={4}
            value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} maxLength={10000} />
        )}
        {f.type === 'radio' && (
          <div className="space-y-1.5" role="radiogroup" aria-labelledby={labelId}>
            {f.options.map((o, oi) => (
              <label key={o} className="flex cursor-pointer items-center gap-3 rounded-md py-1.5 text-base sm:text-sm">
                <input id={oi === 0 ? `field-${f.id}` : undefined} type="radio" name={f.id} className="h-5 w-5 shrink-0" checked={v === o} onChange={() => set(o)} /> {optionLabel(o)}
              </label>
            ))}
          </div>
        )}
        {f.type === 'checkbox' && (
          <div className="space-y-1.5">
            {f.options.map((o, oi) => {
              const list = (v as string[] | undefined) ?? [];
              return (
                <label key={o} className="flex cursor-pointer items-center gap-3 rounded-md py-1.5 text-base sm:text-sm">
                  <input id={oi === 0 ? `field-${f.id}` : undefined} type="checkbox" className="h-5 w-5 shrink-0" checked={list.includes(o)}
                    onChange={(e) => set(e.target.checked ? [...list, o] : list.filter((x) => x !== o))} /> {optionLabel(o)}
                </label>
              );
            })}
          </div>
        )}
        {f.type === 'scale' && <ScaleInput f={f} v={v} set={set} labelId={labelId} />}
        {f.type === 'grid' && (
          <div className="space-y-3" data-testid="rh-grid">
            {(f.settings?.rows ?? []).map((row, ri) => {
              const cur = (v as Record<string, string> | undefined) ?? {};
              const rowId = `${f.id}-r${ri}`;
              return (
                <div key={row} role="radiogroup" aria-labelledby={rowId} className="border-t border-slate-100 pt-2 first:border-0 first:pt-0">
                  <p id={rowId} className="text-sm text-slate-800">{f.rowLabels[ri] ?? row}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {f.options.map((o, oi) => (
                      <label key={o} className={cx('cursor-pointer rounded-full border px-3 py-1.5 text-sm', cur[row] === o ? 'border-ink-900 bg-ink-900 text-white' : 'border-slate-300 bg-white hover:bg-slate-50')}>
                        <input id={ri === 0 && oi === 0 ? `field-${f.id}` : undefined} type="radio" name={rowId} className="sr-only" checked={cur[row] === o}
                          onChange={() => set({ ...cur, [row]: o })} />
                        {optionLabel(o)}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {f.type === 'ranking' && <RankingInput f={f} v={v as string[] | undefined} set={set} optionLabel={optionLabel} />}
        {f.type === 'file' && <FileInput id={`field-${f.id}`} labelId={labelId} accept={UPLOAD_ACCEPT[f.settings?.accept ?? 'any']} kind={f.settings?.accept ?? 'any'} value={file} onChange={onFile} />}
        {f.type === 'signature' && <SignaturePad id={`field-${f.id}`} labelId={labelId} value={file} onChange={onFile} disabled={preview} />}
      </div>
      {err && <p id={`err-${f.id}`} className="mt-2 text-sm text-rose-700" role="alert">{err}</p>}
    </fieldset>
  );
}

function ScaleInput({ f, v, set, labelId }: { f: LocalField; v: AnswerValue | undefined; set: (v: AnswerValue) => void; labelId: string }) {
  const { points } = scaleRange(f.settings);
  return (
    <div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 2.75rem))` }} role="radiogroup" aria-labelledby={labelId}>
        {points.map((n, i) => (
          <label key={n} className={cx('flex h-11 cursor-pointer items-center justify-center rounded-lg border text-sm font-semibold',
            v === n ? 'border-ink-900 bg-ink-900 text-white' : 'border-slate-300 bg-white hover:bg-slate-50')}>
            <input id={i === 0 ? `field-${f.id}` : undefined} type="radio" name={f.id} className="sr-only" checked={v === n} onChange={() => set(n)}
              aria-label={i === 0 && f.minLabel ? `${n} (${f.minLabel})` : i === points.length - 1 && f.maxLabel ? `${n} (${f.maxLabel})` : undefined} />
            {n}
          </label>
        ))}
      </div>
      {(f.minLabel || f.maxLabel) && (
        <div className="mt-1 flex justify-between gap-4 text-xs text-slate-600" style={{ maxWidth: `${points.length * 3.1}rem` }}>
          <span>{f.minLabel}</span><span className="text-right">{f.maxLabel}</span>
        </div>
      )}
    </div>
  );
}

function RankingInput({ f, v, set, optionLabel }: { f: LocalField; v: string[] | undefined; set: (v: AnswerValue) => void; optionLabel: (o: string) => string }) {
  const order = v && v.length === f.options.length ? v : f.options;
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set(next);
  };
  return (
    <div data-testid="rh-ranking">
      <p className="mb-2 text-xs text-slate-600">{t('Use the arrows to put the options in order, most important first.')}</p>
      <ol className="space-y-1.5">
        {order.map((o, i) => (
          <li key={o} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm">
            <span className="w-5 text-right font-semibold text-slate-500 tabular-nums">{i + 1}.</span>
            <span className="flex-1">{optionLabel(o)}</span>
            <Button id={i === 0 ? `field-${f.id}` : undefined} size="sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('Move {o} up', { o: optionLabel(o) })}>↑</Button>
            <Button size="sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label={t('Move {o} down', { o: optionLabel(o) })}>↓</Button>
          </li>
        ))}
      </ol>
      {!v && <Button className="mt-2" size="sm" variant="secondary" onClick={() => set([...order])}>{t('This order is right')}</Button>}
      {v && <p className="mt-2 text-xs text-emerald-700">{t('Order recorded.')}</p>}
    </div>
  );
}
