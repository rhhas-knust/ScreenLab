import type { RefFilters, RefSort, SortKey } from '../lib/api/references';
import { KW_LABELS, PICO_FILTER_LABELS, SORT_LABELS } from '../lib/api/references';
import type { Facets, Stage, Tag } from '../lib/types';
import { Button, Input, Label, Select, cx } from './ui';
import { t } from '../lib/i18n';

export function FiltersForm({
  filters, setFilters, clearFilters, facets, tags, stage, idPrefix = 'f', criteriaReady = false, picoReady = false, dual = false,
}: {
  filters: RefFilters; setFilters: (f: Partial<RefFilters>) => void; clearFilters: () => void;
  facets: Facets | undefined; tags: Tag[] | undefined; stage: Stage; idPrefix?: string;
  /** True when the project has criteria keywords. */
  criteriaReady?: boolean;
  /** True when the project has PICO keywords. */
  picoReady?: boolean;
  /** Dual screening: statuses are the reviewer's own, plus final decisions and conflicts. */
  dual?: boolean;
}) {
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <div className="grid gap-3 text-sm">
      <div>
        <Label htmlFor={id('status')}>{dual ? t('Status') : t('Screening status')} {stage === 'full_text' ? t('(full text)') : t('(title/abstract)')}</Label>
        <Select id={id('status')} value={filters.status} onChange={(e) => setFilters({ status: e.target.value as RefFilters['status'] })}>
          <option value="all">{t('All')}</option>
          <optgroup label={dual ? t('Your decision') : t('Decision')}>
            <option value="unscreened">○ {dual ? 'Not yet screened by you' : 'Unscreened'}</option>
            <option value="screened">{dual ? 'Screened by you' : 'Screened (any decision)'}</option>
            <option value="include">✓ {dual ? 'You included' : 'Included'}</option>
            <option value="exclude">✕ {dual ? 'You excluded' : 'Excluded'}</option>
            {stage === 'title_abstract' && <option value="maybe">? {dual ? 'You marked Maybe' : 'Maybe'}</option>}
          </optgroup>
          {(dual || filters.status === 'conflict' || filters.status.startsWith('final_')) && (
            <optgroup label={t('Final, after both reviewers')}>
              <option value="conflict">{t('⚠ Conflicts')}</option>
              <option value="final_include">{t('✓ Included (final)')}</option>
              <option value="final_exclude">{t('✕ Excluded (final)')}</option>
            </optgroup>
          )}
        </Select>
      </div>
      <div>
        <Label htmlFor={id('pico')}>{t('PICO elements')}</Label>
        <Select id={id('pico')} value={filters.pico} disabled={!picoReady && !filters.pico}
          onChange={(e) => setFilters({ pico: e.target.value as RefFilters['pico'] })}>
          {(Object.keys(PICO_FILTER_LABELS) as RefFilters['pico'][]).map((k) => <option key={k} value={k}>{t(PICO_FILTER_LABELS[k])}</option>)}
        </Select>
        {!picoReady && <p className="mt-1 text-xs text-slate-500">{t('Add keywords in Settings → PICO keywords to use this filter.')}</p>}
      </div>
      <div>
        <Label htmlFor={id('kw')}>{t('Criteria keywords')}</Label>
        <Select id={id('kw')} value={filters.kw} disabled={!criteriaReady && !filters.kw}
          onChange={(e) => setFilters({ kw: e.target.value as RefFilters['kw'] })}>
          {(Object.keys(KW_LABELS) as RefFilters['kw'][]).map((k) => <option key={k} value={k}>{t(KW_LABELS[k])}</option>)}
        </Select>
        {!criteriaReady && <p className="mt-1 text-xs text-slate-500">{t('Add inclusion/exclusion keywords in Settings → Criteria keywords to use this filter.')}</p>}
      </div>
      <div>
        <Label htmlFor={id('source')}>{t('Database')}</Label>
        <Select id={id('source')} value={filters.source} onChange={(e) => setFilters({ source: e.target.value })}>
          <option value="">{t('All databases')}</option>
          {facets?.sources.map((s) => <option key={s} value={s}>{s}</option>)}
          <option value="__none__">{t('Not specified')}</option>
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={id('yf')}>{t('Year from')}</Label>
          <Input id={id('yf')} inputMode="numeric" placeholder={facets?.min_year ? String(facets.min_year) : ''} value={filters.yearFrom}
            onChange={(e) => setFilters({ yearFrom: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
        </div>
        <div>
          <Label htmlFor={id('yt')}>{t('Year to')}</Label>
          <Input id={id('yt')} inputMode="numeric" placeholder={facets?.max_year ? String(facets.max_year) : ''} value={filters.yearTo}
            onChange={(e) => setFilters({ yearTo: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
        </div>
      </div>
      <div>
        <Label htmlFor={id('pt')}>{t('Publication type')}</Label>
        <Select id={id('pt')} value={filters.pubType} onChange={(e) => setFilters({ pubType: e.target.value })}>
          <option value="">{t('All types')}</option>
          {facets?.publication_types.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>
      <div>
        <Label htmlFor={id('lang')}>{t('Language')}</Label>
        <Select id={id('lang')} value={filters.language} onChange={(e) => setFilters({ language: e.target.value })}>
          <option value="">{t('All languages')}</option>
          {facets?.languages.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>
      <fieldset>
        <legend className="mb-1 block text-sm font-medium text-slate-800">{t('Tags')}{' '}{filters.tags.length > 1 && <span className="font-normal text-slate-500">{t('(has all)')}</span>}</legend>
        {tags && tags.length ? (
          <div className="flex flex-wrap gap-1">
            {tags.map((t) => {
              const on = filters.tags.includes(t.name);
              return (
                <button key={t.id} type="button" aria-pressed={on}
                  onClick={() => setFilters({ tags: on ? filters.tags.filter((x) => x !== t.name) : [...filters.tags, t.name] })}
                  className={`rounded-md border px-2 py-0.5 text-xs ${on ? 'border-ink-900 bg-ink-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                  {on ? '✓ ' : '#'}{t.name}
                </button>
              );
            })}
          </div>
        ) : <p className="text-xs text-slate-500">{t('No tags yet.')}</p>}
      </fieldset>
      <div>
        <Label htmlFor={id('dup')}>{t('Duplicate status')}</Label>
        <Select id={id('dup')} value={filters.dup} onChange={(e) => setFilters({ dup: e.target.value as RefFilters['dup'] })}>
          <option value="active">{t('Hide removed duplicates (default)')}</option>
          <option value="all">{t('Everything, including removed duplicates')}</option>
          <option value="possible">{t('Possible duplicates only')}</option>
          <option value="none">{t('Not flagged')}</option>
          <option value="kept">{t('Reviewed — kept')}</option>
          <option value="duplicate">{t('Marked duplicate')}</option>
          <option value="merged">{t('Merged')}</option>
        </Select>
      </div>
      <div>
        <Label htmlFor={id('fts')}>{t('Full-text status')}</Label>
        <Select id={id('fts')} value={filters.ftStatus} onChange={(e) => setFilters({ ftStatus: e.target.value as RefFilters['ftStatus'] })}>
          <option value="">{t('Any')}</option>
          <option value="not_available">{t('Not available')}</option>
          <option value="available">{t('Available')}</option>
          <option value="reviewed">{t('Reviewed')}</option>
        </Select>
      </div>
      <div>
        <Label htmlFor={id('reason')}>{t('Exclusion reason')}</Label>
        <Select id={id('reason')} value={filters.reason} onChange={(e) => setFilters({ reason: e.target.value })}>
          <option value="">{t('Any')}</option>
          {facets?.reasons.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>
      <Button variant="ghost" size="sm" onClick={clearFilters}>{t('Clear all filters')}</Button>
    </div>
  );
}

export function SortControl({ sort, setSort, id = 'sort', wide = false }: { sort: RefSort; setSort: (s: RefSort) => void; id?: string; /** Fill the available width (narrow panels). */ wide?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <label htmlFor={id} className="sr-only">{t('Sort by')}</label>
      <Select id={id} value={sort.key} onChange={(e) => { const key = e.target.value as SortKey; setSort({ key, dir: key === 'relevance' ? 'desc' : sort.dir }); }} className={cx('min-w-0 py-1.5 pl-2.5 text-xs', wide ? 'flex-1' : 'w-auto max-w-[10rem]')}>
        {Object.entries(SORT_LABELS).map(([k, l]) => <option key={k} value={k}>{t('Sort: {label}', { label: t(l) })}</option>)}
      </Select>
      <Button size="sm" variant="ghost" className="px-2" onClick={() => setSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
        aria-label={sort.dir === 'asc' ? t('Ascending — switch to descending') : t('Descending — switch to ascending')} title={sort.dir === 'asc' ? t('Ascending') : t('Descending')}>
        {sort.dir === 'asc' ? '↑' : '↓'}
      </Button>
    </div>
  );
}
