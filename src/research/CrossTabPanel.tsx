import { useState } from 'react';
import type { RhField, RhResponse } from '../lib/api/research';
import { crossTab, crossTabCsv, fmtP, isCategorical, round } from '../lib/research/analytics';
import { downloadText, safeFileName } from '../lib/export/formats';
import { Button, Card, EmptyState, Label, Select } from '../components/ui';
import { t } from '../lib/i18n';

/** Two-way table of two choice/scale questions, with row percentages and a chi-square test. */
export function CrossTabPanel({ title, fields, responses }: { title: string; fields: RhField[]; responses: RhResponse[] }) {
  const usable = fields.filter((f) => isCategorical(f.type));
  const [rowId, setRowId] = useState(usable[0]?.id ?? '');
  const [colId, setColId] = useState(usable[1]?.id ?? '');
  const [showPct, setShowPct] = useState(true);
  if (usable.length < 2) {
    return <EmptyState title={t('Not enough questions to compare')}>{t('Cross-tabulation needs two multiple-choice, checkbox or scale questions.')}</EmptyState>;
  }
  const rowF = usable.find((f) => f.id === rowId) ?? usable[0];
  const colF = usable.find((f) => f.id === colId) ?? usable[1];
  const qn = (f: RhField) => `Q${fields.indexOf(f) + 1}. ${f.label}`;
  const ct = crossTab(rowF, colF, responses);
  const pct = (c: number, of: number) => (of ? `${round((c / of) * 100, 1)}%` : '–');

  return (
    <div data-testid="rh-crosstab"><Card className="space-y-3 p-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label htmlFor="ct-row">{t('Rows')}</Label>
          <Select id="ct-row" value={rowF.id} onChange={(e) => setRowId(e.target.value)}>
            {usable.map((f) => <option key={f.id} value={f.id}>{qn(f).slice(0, 80)}</option>)}
          </Select>
        </div>
        <div>
          <Label htmlFor="ct-col">{t('Columns')}</Label>
          <Select id="ct-col" value={colF.id} onChange={(e) => setColId(e.target.value)}>
            {usable.map((f) => <option key={f.id} value={f.id}>{qn(f).slice(0, 80)}</option>)}
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showPct} onChange={(e) => setShowPct(e.target.checked)} />{' '}{t('Show row percentages')}</label>
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={() => downloadText(`${safeFileName(title)}_crosstab.csv`, crossTabCsv(rowF, colF, ct), 'text/csv')}>{t('Download CSV')}</Button>
      </div>
      {rowF.id === colF.id ? (
        <p className="text-sm text-slate-600">{t('Choose two different questions.')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[24rem] text-sm">
              <thead>
                <tr className="text-xs text-slate-600">
                  <th className="px-2 py-1 text-left font-semibold">{rowF.label} ↓ / {colF.label} →</th>
                  {ct.cols.map((c) => <th key={c} className="px-2 py-1 text-left font-semibold">{c}</th>)}
                  <th className="px-2 py-1 text-left font-semibold">{t('Total')}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {ct.rows.map((r, i) => (
                  <tr key={r} className="border-t border-slate-100">
                    <th className="px-2 py-1 text-left font-medium text-slate-800">{r}</th>
                    {ct.counts[i].map((c, j) => (
                      <td key={j} className="px-2 py-1">{c}{showPct && <span className="text-slate-500"> ({pct(c, ct.rowTotals[i])})</span>}</td>
                    ))}
                    <td className="px-2 py-1 font-medium">{ct.rowTotals[i]}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 font-medium">
                  <th className="px-2 py-1 text-left">{t('Total')}</th>
                  {ct.colTotals.map((c, j) => <td key={j} className="px-2 py-1">{c}</td>)}
                  <td className="px-2 py-1">{ct.total}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-sm text-slate-700" data-testid="rh-chi">
            {ct.respondents}{' '}{t('respondent')}{ct.respondents === 1 ? '' : 's'}{' '}{t('answered both questions.')}{' '}
            {ct.chi ? <>{t('Chi-square test of independence: χ² =')}{' '}{ct.chi.chi2}{t(', df =')}{' '}{ct.chi.df}, p = {fmtP(ct.chi.p)}{ct.chi.p < 0.05 ? ' ' + t('(the two answers are associated at the 5% level)') : ' ' + t('(no evidence of an association at the 5% level)')}.</> : rowF.type === 'checkbox' || colF.type === 'checkbox' ? t('No chi-square test: a checkbox question lets people pick several answers, so the cells overlap.') : t('Not enough data for a chi-square test yet.')}
          </p>
          {ct.chi && ct.chi.lowExpected > 20 && (
            <p className="text-xs text-amber-800">{t('{lowExpected}% of cells have an expected count below 5, so the chi-square result is unreliable. Consider combining categories or using Fisher’s exact test in SPSS or R.', { lowExpected: ct.chi.lowExpected })}</p>
          )}
        </>
      )}
    </Card></div>
  );
}
