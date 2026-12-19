import { useParams, useSearchParams } from 'react-router';
import { useProject } from '../lib/hooks';
import { cx, PageLoader } from '../components/ui';
import { PrismaTab } from '../methods/PrismaTab';
import { SearchLog } from '../methods/SearchLog';
import { DecisionLog } from '../methods/DecisionLog';
import { AiUse } from '../methods/AiUse';
import { ProsperoTab } from '../methods/ProsperoTab';
import { MethodsDraft } from '../methods/MethodsDraft';
import { Prisma2020Tab } from '../methods/Prisma2020Tab';
import { ResultsTab } from '../methods/ResultsTab';
import { t } from '../lib/i18n';

const TABS = [
  { key: 'prisma', label: 'PRISMA diagram' },
  { key: 'search', label: 'Search log' },
  { key: 'decisions', label: 'Decision log' },
  { key: 'ai', label: 'AI use' },
  { key: 'prospero', label: 'PROSPERO' },
  { key: 'draft', label: 'Draft methods' },
  { key: 'checklist', label: 'PRISMA 2020 checklist' },
  { key: 'results', label: 'Results pack' },
] as const;
type Tab = (typeof TABS)[number]['key'];

/** Everything the methods section needs, from the project's own data. */
export function MethodsPage() {
  const { projectId = '' } = useParams();
  const project = useProject(projectId);
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'prisma') as Tab;
  if (!project.data) return <PageLoader />;
  const title = project.data.title;

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="print:hidden">
        <h1 className="text-2xl font-semibold text-ink-900">{t('Methods')}</h1>
        <p className="text-sm text-slate-600">{t('Flow diagram, search strategy, protocol decisions, AI use, PROSPERO registration and the results pack for your write-up.')}</p>
      </div>
      <div role="tablist" aria-label={t('Methods sections')} className="flex flex-wrap gap-1 border-b border-slate-200 print:hidden">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setParams(t.key === 'prisma' ? {} : { tab: t.key }, { replace: true })}
            className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t.key ? 'border-lens-600 text-ink-900' : 'border-transparent text-slate-600 hover:text-ink-900')}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'prisma' && <PrismaTab projectId={projectId} title={title} />}
      {tab === 'search' && <SearchLog projectId={projectId} title={title} />}
      {tab === 'decisions' && <DecisionLog projectId={projectId} title={title} />}
      {tab === 'ai' && <AiUse projectId={projectId} />}
      {tab === 'prospero' && <ProsperoTab projectId={projectId} />}
      {tab === 'draft' && <MethodsDraft projectId={projectId} title={title} />}
      {tab === 'checklist' && <Prisma2020Tab projectId={projectId} title={title} />}
      {tab === 'results' && <ResultsTab projectId={projectId} title={title} />}
    </div>
  );
}
