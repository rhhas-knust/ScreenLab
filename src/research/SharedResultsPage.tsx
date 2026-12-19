import { useEffect, useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { getSharedResults } from '../lib/api/research';
import { fieldStats, overview } from '../lib/research/analytics';
import { scoreResponses } from '../lib/research/formula';
import { computeWeights } from '../lib/research/weights';
import { friendlyError } from '../lib/errors';
import { fmt, fmtDate } from '../lib/hooks';
import { Alert, PageLoader, Stat, cx } from '../components/ui';
import { PerDayChart } from './Charts';
import { QuestionStats } from './QuestionStats';
import { ChartStudio } from './ChartStudio';
import { DashboardPanel } from './DashboardPanel';
import { buildDataset } from '../lib/research/studio';
import { t } from '../lib/i18n';

/** Read-only results for a supervisor or co-author, opened from /r/<token>. No account needed. */
export function SharedResultsPage() {
  const { token = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const view = params.get('view');
  const q = useQuery({ queryKey: ['rh', 'shared', token], queryFn: () => getSharedResults(token), retry: 1 });
  const d = useMemo(() => (q.data ? { ...q.data, responses: scoreResponses(q.data.fields, q.data.responses) } : q.data), [q.data]);
  const weighting = useMemo(() => (d?.weighting?.enabled && d.weighting.targets?.length ? computeWeights(d.fields, d.responses, d.weighting.targets) : null), [d]);
  const weights = weighting && !weighting.errors.length ? weighting.weights : null;
  const dashboard = d?.dashboard ?? [];
  // The supervisor lands on the dashboard when the researcher has made one.
  const tab = view === 'studio' || view === 'summary' || (view === 'dashboard' && dashboard.length) ? view : dashboard.length ? 'dashboard' : 'summary';
  const ds = useMemo(() => (d ? buildDataset(d.fields, d.responses, weights) : null), [d, weights]);
  const stats = useMemo(() => (d ? d.fields.map((f) => fieldStats(f, d.responses, weights)) : []), [d, weights]);
  const ov = useMemo(() => (d ? overview(d.fields, d.responses) : null), [d]);
  useEffect(() => {
    if (d) document.title = `${d.title} — results`;
    return () => { document.title = 'ScreenLab'; };
  }, [d]);

  if (q.isLoading) return <PageLoader label={t('Loading results…')} />;
  if (q.error || !d || !ov) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Alert>{q.error ? friendlyError(q.error) : t('This results link is not valid. It may have been turned off or replaced — ask the researcher for a new one.')}</Alert>
      </div>
    );
  }
  const meta = [d.university, d.department, d.year].filter(Boolean).join(' · ');

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6" data-testid="rh-shared-results">
      <header className="space-y-1">
        <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{t('Survey results · read-only')}</p>
        <h1 className="text-2xl font-semibold text-ink-900">{d.title}</h1>
        {meta && <p className="text-sm text-slate-600">{meta}</p>}
        {d.description && <p className="max-w-3xl pt-1 text-sm text-slate-700">{d.description}</p>}
      </header>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('Responses')} value={fmt(ov.responses)} />
        <Stat label={t('Questions shown')} value={d.fields.length} />
        <Stat label={t('Avg. completion')} value={`${ov.completion}%`} />
        <Stat label={t('Collected')} value={<span className="text-base">{fmtDate(ov.first, false)}</span>} sub={ov.last && ov.first?.slice(0, 10) !== ov.last.slice(0, 10) ? t('to {last}', { last: fmtDate(ov.last, false) }) : undefined} />
      </div>
      <div role="tablist" aria-label={t('Results view')} className="flex gap-1 border-b border-slate-200">
        {([...(dashboard.length ? [['dashboard', 'Dashboard'] as const] : []), ['summary', 'Summary'] as const, ['studio', 'Chart studio'] as const]).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams({ view: k }, { replace: true })}
            className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-lens-600 text-ink-900' : 'border-transparent text-slate-600 hover:text-ink-900')}>
            {label}
          </button>
        ))}
      </div>
      {d.responses.length === 0 ? (
        <p className="text-sm text-slate-600">{t('No responses yet.')}</p>
      ) : tab === 'dashboard' && ds ? (
        <DashboardPanel items={dashboard} ds={ds} completion={ov.completion} />
      ) : tab === 'studio' ? (
        <ChartStudio key={params.get('x') ?? ''} title={d.title} fields={d.fields} responses={d.responses} weights={weights} initialVar={params.get('x')} includeEmail={false} />
      ) : (
        <div className="space-y-3">
          {ov.perDay.length > 1 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-2 text-sm font-semibold text-ink-900">{t('Responses per day')}</h2>
              <PerDayChart days={ov.perDay} />
            </div>
          )}
          {stats.map((s, i) => <QuestionStats key={s.fieldId} s={s} index={i} onChart={(x) => setParams({ view: 'studio', x }, { replace: true })} />)}
        </div>
      )}
      <p className="text-xs text-slate-500">
        {t('Shared from ResearchHub (ScreenLab).{v} Email-address answers are never shown{v2}. Question numbers (Q1, Q2 …) follow the questions shown here.', { v: weights ? ' ' + t('Percentages and means are weighted to population targets.') : '', v2: d.include_text ? '' : t(', and open-text answers are hidden') })}
      </p>
    </div>
  );
}
