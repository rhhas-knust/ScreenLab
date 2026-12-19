import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { getAll, listTeam, studyDetails, xk, type ProgressRow } from '../lib/api/extraction';
import {
  agreement, allExtractionsCsv, characteristicsByFieldCsv, characteristicsCsv, MODULES, optionCounts, OVERALL_KEY, studyLabel, tierCounts, type ExtractionData, type ExtractionForm, type ModuleKind,
} from '../lib/extraction/form';
import { buildPilot, pilotCsv } from '../lib/extraction/pilot';
import { downloadText, safeFileName } from '../lib/export/formats';
import { Button, Card, EmptyState, Select, Spinner, Stat } from '../components/ui';
import { t } from '../lib/i18n';

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

export function AgreementTab({ kind = 'extraction', projectId, title, form, progress }: { kind?: ModuleKind; projectId: string; title: string; form: ExtractionForm; progress: ProgressRow[] }) {
  const M = MODULES[kind];
  const all = useQuery({ queryKey: xk.all(projectId, kind), queryFn: () => getAll(projectId, kind) });
  const team = useQuery({ queryKey: xk.team(projectId), queryFn: () => listTeam(projectId) });
  const [agreedOnly, setAgreedOnly] = useState(true);
  // 'fields': fields down the side, like the PDF report (default). 'studies': one study per row, for analysis.
  const [layout, setLayout] = useState<'fields' | 'studies'>(() => { try { return localStorage.getItem('sl-csv-layout') === 'studies' ? 'studies' : 'fields'; } catch { return 'fields'; } });
  const chooseLayout = (l: 'fields' | 'studies') => { setLayout(l); try { localStorage.setItem('sl-csv-layout', l); } catch { /* private mode */ } };
  if (!all.data) return <div className="p-6"><Spinner /></div>;

  const byRef = new Map<string, ExtractionData[]>();
  for (const e of all.data.extractions) if (e.status === 'complete') byRef.set(e.reference_id, [...(byRef.get(e.reference_id) ?? []), e.data]);
  const pairs = [...byRef.values()].filter((x) => x.length >= 2).map((x) => [x[0], x[1]] as [ExtractionData, ExtractionData]);
  const ag = agreement(form, pairs);
  const tiers = kind === 'rob'
    ? optionCounts(form, OVERALL_KEY, progress.map((p) => (p.has_final ? p.final_overall : null)), 'Not yet agreed', ' risk')
    : tierCounts(form, progress.map((p) => (p.has_final ? p.final_tier : null)));
  const finals = new Map(all.data.finals.map((f) => [f.reference_id, f.data]));
  const base = safeFileName(title);
  const agreedCount = progress.filter((p) => finals.has(p.reference_id)).length;

  const downloadTable = async () => {
    const chosen = agreedOnly ? progress.filter((p) => finals.has(p.reference_id)) : progress;
    const details = new Map((await studyDetails(chosen.map((p) => p.reference_id))).map((d) => [d.id, d]));
    const rows = chosen.map((p) => ({ study: details.get(p.reference_id)!, data: finals.get(p.reference_id) ?? null })).filter((r) => r.study);
    downloadText(kind === 'rob' ? `${base}_risk_of_bias.csv` : `${base}_characteristics_of_included_studies.csv`,
      layout === 'fields' ? characteristicsByFieldCsv(form, rows) : characteristicsCsv(form, rows), 'text/csv');
  };
  const downloadAll = async () => {
    const seq = new Map(progress.map((p) => [p.reference_id, p.seq]));
    const email = (id: string) => team.data?.find((t) => t.user_id === id)?.email ?? id;
    const file = `${base}_all_${kind === 'rob' ? 'appraisals' : 'extractions'}.csv`;
    const mine = all.data!.extractions.filter((e) => seq.has(e.reference_id));
    if (layout === 'studies') {
      downloadText(file, allExtractionsCsv(form, mine.map((e) => ({ seq: seq.get(e.reference_id)!, reviewer: email(e.reviewer_id), status: e.status, data: e.data }))), 'text/csv');
      return;
    }
    // Same blocks as the PDF report: each study, fields down the side, a column per reviewer.
    const ids = [...new Set(mine.map((e) => e.reference_id))];
    const details = new Map((await studyDetails(ids)).map((d) => [d.id, d]));
    const pilot = buildPilot(form, ids.filter((id) => details.has(id)).map((id) => {
      const d = details.get(id)!;
      return {
        seq: d.seq, label: studyLabel(d.authors, d.year), title: d.title, final: finals.get(id) ?? null,
        entries: mine.filter((e) => e.reference_id === id).map((e) => ({ reviewer: `${email(e.reviewer_id)}${e.status === 'complete' ? '' : ' (in progress)'}`, data: e.data })),
      };
    }));
    downloadText(file, pilotCsv(pilot, M.noun), 'text/csv');
  };

  return (
    <div className="space-y-4" data-testid="agreement">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('Included studies')} value={progress.length} />
        <Stat label={t('Final {noun}s', { noun: M.noun })} value={progress.filter((p) => p.has_final).length} tone="include" />
        <Stat label={t('Double-extracted')} value={ag.studies} sub={t('both reviewers complete')} />
        <Stat label={t('Field agreement')} value={pct(ag.agreedCells, ag.cells)} sub={t('{agreedCells} of {cells} answers', { agreedCells: ag.agreedCells, cells: ag.cells })} />
      </div>

      {tiers && (
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink-900">{kind === 'rob' ? t('Overall risk of bias (agreed)') : t('Tiers (final extractions)')}</h3>
          <ul className="flex flex-wrap gap-4 text-sm" data-testid="tier-counts">
            {tiers.map((t) => <li key={t.name}><span className="font-semibold tabular-nums">{t.n}</span> {t.name}</li>)}
          </ul>
        </Card>
      )}

      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-semibold text-ink-900">{t('Agreement between reviewers, by field')}</h3>
        {ag.studies === 0 ? (
          <EmptyState title={t('Nothing to compare yet')}>{t('Agreement appears once both reviewers have completed the same study.')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-left text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-1">{t('Field')}</th><th>{t('Compared')}</th><th>{t('Agreed')}</th><th>{t('Cohen’s κ')}</th></tr></thead>
              <tbody className="tabular-nums">
                {ag.fields.map((x) => (
                  <tr key={x.key} className="border-t border-slate-100">
                    <td className="py-1.5">{x.label}</td><td>{x.compared}</td><td>{x.agreed} ({pct(x.agreed, x.compared)})</td>
                    <td>{x.kappa == null ? '–' : x.kappa.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">{t('Compares the first two completed {noun}s of each study, before discussion. Text answers count as agreeing when they match ignoring case and spacing. κ is shown for one-choice fields.', { noun: M.noun })}</p>
          </div>
        )}
      </Card>

      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-semibold text-ink-900">{t('Export')}</h3>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={downloadTable} disabled={agreedOnly && agreedCount === 0} data-testid="table1-download">{kind === 'rob' ? t('Risk-of-bias table (CSV)') : t('Characteristics table (CSV)')}</Button>
          <Button variant="secondary" onClick={downloadAll}>{t('Every reviewer’s {noun} (CSV)', { noun: M.noun })}</Button>
          <Link to={`/p/${projectId}/pilot-report${kind === 'rob' ? '?kind=rob' : ''}`} className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-ink-900 hover:bg-slate-50" data-testid="pilot-report-link">{t('Pilot report')}</Link>
        </div>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('CSV layout:')}
          <Select aria-label={t('CSV layout')} className="h-8 w-auto py-0.5" value={layout} onChange={(e) => chooseLayout(e.target.value as 'fields' | 'studies')} data-testid="csv-layout">
            <option value="fields">Fields down the side, studies across (like the PDF)</option>
            <option value="studies">One study per row (for Excel analysis, R, meta-analysis)</option>
          </Select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={agreedOnly} onChange={(e) => setAgreedOnly(e.target.checked)} data-testid="agreed-only" />
          {t('Only studies with an agreed {noun} ({count} of {total})', { noun: M.noun, count: agreedCount, total: progress.length })}
        </label>
        <p className="text-xs text-slate-500">{t('The table uses the final agreed {noun}; studies without one have empty cells. CSV files open in Excel and Google Sheets.', { noun: M.noun })}</p>
      </Card>
    </div>
  );
}
