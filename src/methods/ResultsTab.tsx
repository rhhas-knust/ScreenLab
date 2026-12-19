import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAll, getProgress, studyDetails, xk } from '../lib/api/extraction';
import { listSources, mk, prismaManual } from '../lib/api/methods';
import { logActivity } from '../lib/api/projects';
import { prismaCounts } from '../lib/methods/prisma';
import { readForm, tierCounts } from '../lib/extraction/form';
import { downloadBlob, safeFileName } from '../lib/export/formats';
import { friendlyError } from '../lib/errors';
import { useSettings, useStats } from '../lib/hooks';
import { Alert, Button, Card, Spinner, Stat } from '../components/ui';
import { useToast } from '../components/Toast';
import { PrismaDiagram, svgToPng } from './PrismaDiagram';
import { t } from '../lib/i18n';

/** One Word file with the results tables and figures, from the agreed answers. */
export function ResultsTab({ projectId, title }: { projectId: string; title: string }) {
  const toast = useToast();
  const stats = useStats(projectId);
  const settings = useSettings(projectId);
  const sources = useQuery({ queryKey: mk.sources(projectId), queryFn: () => listSources(projectId) });
  const progress = useQuery({ queryKey: xk.progress(projectId), queryFn: () => getProgress(projectId) });
  const ext = useQuery({ queryKey: xk.all(projectId), queryFn: () => getAll(projectId) });
  const rob = useQuery({ queryKey: xk.all(projectId, 'rob'), queryFn: () => getAll(projectId, 'rob') });
  const svgRef = useRef<SVGSVGElement>(null);
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => (stats.data && sources.data && settings.data ? prismaCounts(stats.data, sources.data, prismaManual(settings.data)) : null), [stats.data, sources.data, settings.data]);
  const tiers = useMemo(() => tierCounts(readForm(settings.data), (progress.data ?? []).map((p) => (p.has_final ? p.final_tier : null))), [settings.data, progress.data]);
  if (!counts || !progress.data || !ext.data || !rob.data || !settings.data) return <div className="p-6"><Spinner label={t('Gathering the results…')} /></div>;

  const exForm = readForm(settings.data);
  const robForm = readForm(settings.data, 'rob');
  const included = progress.data;
  const exFinals = ext.data.finals.filter((f) => included.some((p) => p.reference_id === f.reference_id));
  const robFinals = rob.data.finals.filter((f) => included.some((p) => p.reference_id === f.reference_id));

  const download = async () => {
    setBusy(true);
    try {
      const [{ buildResultsDocument }, { Packer }] = await Promise.all([import('./resultsReport'), import('docx')]);
      const details = new Map((await studyDetails(included.map((p) => p.reference_id))).map((d) => [d.id, d]));
      const pick = (finals: { reference_id: string; data: Record<string, string | string[]> }[]) => finals
        .filter((f) => details.has(f.reference_id))
        .map((f) => ({ study: details.get(f.reference_id)!, data: f.data }))
        .sort((a, b) => a.study.seq - b.study.seq);
      let prismaPng = null;
      if (svgRef.current) {
        const blob = await svgToPng(svgRef.current, 2);
        prismaPng = { data: await blob.arrayBuffer(), width: Number(svgRef.current.getAttribute('width')), height: Number(svgRef.current.getAttribute('height')) };
      }
      const doc = buildResultsDocument({
        title, counts, prismaPng, extractionForm: exForm, extraction: pick(exFinals), robForm, rob: pick(robFinals),
        included: [...details.values()],
      });
      downloadBlob(`${safeFileName(title)}_results.docx`, await Packer.toBlob(doc));
      await logActivity(projectId, 'export', 'Downloaded the results pack (Word)');
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="results-tab">
      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-lg font-semibold text-ink-900">{t('Results pack (Word)')}</h2>
          <p className="text-sm text-slate-600">
            {t('One editable Word file for your results section: the PRISMA 2020 flow diagram with its numbers, a table of the characteristics of included studies, the risk-of-bias table coloured by judgement with a summary per item, and the list of included studies. Built from the agreed (final) answers only.')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t('Studies included')} value={counts.included} />
          <Stat label={t('Agreed extractions')} value={`${exFinals.length} / ${included.length}`} tone={exFinals.length < included.length ? 'maybe' : 'include'} />
          <Stat label={t('Agreed appraisals')} value={`${robFinals.length} / ${included.length}`} tone={robFinals.length < included.length ? 'maybe' : 'include'} />
          <Stat label={t('Flow checks')} value={counts.warnings.length || '✓'} tone={counts.warnings.length ? 'maybe' : 'include'} />
        </div>
        {(exFinals.length < included.length || robFinals.length < included.length) && (
          <Alert kind="info">{t('Studies without an agreed extraction or appraisal are left out of those tables. Use “Finalise agreed” on the Extraction and Risk of bias pages to complete them.')}</Alert>
        )}
        {counts.warnings.length > 0 && <Alert kind="warning"><ul className="list-disc pl-4">{counts.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Alert>}
        <Button variant="primary" onClick={() => void download()} loading={busy} data-testid="results-download">{t('Download results pack (.docx)')}</Button>
      </Card>
      {/* Drawn off-screen for the picture in the Word file. */}
      <div hidden><PrismaDiagram ref={svgRef} c={counts} title={title} tiers={tiers?.some((t) => t.n > 0 && t.name !== 'Tier not yet assigned') ? tiers : null} /></div>
    </div>
  );
}
