import { useFocusTrap } from '../lib/a11y/useFocusTrap';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchMatchingIds, fetchQueue, getReference, listReferences, neighbor, setDuplicateStatus, type ListPage,
} from '../lib/api/references';
import { createReason } from '../lib/api/tags';
import { reviewerStats } from '../lib/api/references';
import { updateSettings } from '../lib/api/projects';
import { friendlyError } from '../lib/errors';
import { fmt, pct, qk, useCriteriaTerms, useFacets, useProject, useReasons, useSettings, useStats, useTags } from '../lib/hooks';
import { hasPico, hasTerms } from '../lib/criteria';
import { useSelection } from '../lib/useSelection';
import { BulkDecisionBar } from '../components/BulkDecision';
import { BulkTag } from '../components/BulkTag';
import { KeywordCheck } from '../components/CriteriaKeywords';
import { PicoCheck } from '../components/Pico';
import { outbox } from '../lib/outbox';
import { useFilterParams } from '../lib/useFilterParams';
import { useMediaQuery } from '../lib/useMediaQuery';
import type { Decision, Reference, ReferenceListItem, Stage } from '../lib/types';
import { DECISION_META, DecisionBadge, DecisionIcon } from '../components/Decision';
import { FiltersForm, SortControl } from '../components/FiltersForm';
import { FacetsPanel } from './FacetsPanel';
import { IconCompass, IconDoc, IconFilter } from '../components/icons';
import { SimilarPanel } from './SimilarPanel';
import { Stars } from './RelevancePanel';
import { stars } from '../lib/relevance';
import { CriteriaView } from '../components/CriteriaView';
import { Alert, Button, Input, Modal, PageLoader, ProgressBar, Spinner, cx } from '../components/ui';
import { useToast } from '../components/Toast';
import { ArticleView } from './ArticleView';
import { FullTextFinder } from './FullTextFinder';
import { AiPanel } from './AiPanel';
import { ConfirmChangeBar, DecisionButtons, ReasonPicker, type PendingChange } from './DecisionPanel';
import { NotesEditor } from './NotesEditor';
import { TagEditor } from './TagEditor';
import { FullTextPanel } from './FullTextPanel';
import { HistoryPanel } from './HistoryPanel';
import { ReviewedByFilter, ReviewerChips, ReviewerDecisions, people } from './Reviewers';
import { listTeam, xk } from '../lib/api/extraction';
import { useAuth } from '../auth/AuthProvider';
import { ShortcutsHelp } from './ShortcutsHelp';
import { t, tn, tx } from '../lib/i18n';

const PAGE_SIZE = 50;

interface UndoEntry {
  refId: string;
  stage: Stage;
  title: string | null;
  prevDecision: Decision | null;
  prevReason: string | null;
  newDecision: Decision;
  newReason: string | null;
}

/** The decision shown and changed by this reviewer: the shared one, or in dual screening their own. */
function decisionOf(r: Partial<Reference>, stage: Stage, mine = false): Decision | null {
  if (mine) return (stage === 'title_abstract' ? r.my_title_abstract_decision : r.my_full_text_decision) ?? null;
  return (stage === 'title_abstract' ? r.title_abstract_decision : r.full_text_decision) ?? null;
}
function reasonOf(r: Partial<Reference>, stage: Stage, mine = false): string | null {
  if (mine) return (stage === 'title_abstract' ? r.my_title_abstract_exclusion_reason : r.my_full_text_exclusion_reason) ?? null;
  return (stage === 'title_abstract' ? r.title_abstract_exclusion_reason : r.full_text_exclusion_reason) ?? null;
}
function decisionText(d: Decision | null, reason: string | null) {
  const m = DECISION_META[d ?? 'unscreened'];
  return `${m.icon} ${t(m.label)}${reason ? ` — ${reason}` : ''}`;
}

function readLocal(key: string, fallback: boolean) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

export function ScreeningPage() {
  const { projectId = '' } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: project } = useProject(projectId);
  const { data: settings } = useSettings(projectId);
  const dual = settings?.screening_mode === 'dual';
  const { data: stats } = useStats(projectId);
  const { data: reasons = [] } = useReasons(projectId);
  const { data: tags = [] } = useTags(projectId);
  const { data: facets } = useFacets(projectId);
  const { filters: urlFilters, sort, stage: stageParam, refId, update, setFilters, clearFilters, setSort, activeFilterCount } = useFilterParams();
  const criteria = useCriteriaTerms(projectId);
  // The criteria keywords feed the keyword filter; they are not stored in the URL.
  const { user } = useAuth();
  const me = user?.id;
  const teamQuery = useQuery({ queryKey: xk.team(projectId), queryFn: () => listTeam(projectId) });
  const team = useMemo(() => teamQuery.data ?? [], [teamQuery.data]);
  // The "Screened by" filter needs the team, so the first article waits for it.
  // The first article waits for settings too: dual screening changes what "unscreened" means.
  const teamReady = !teamQuery.isPending && !!settings;
  const partners = useMemo(() => team.filter((t) => t.user_id !== me).map((t) => t.user_id), [team, me]);
  const reviewerMap = useMemo(() => people(team, me), [team, me]);
  const hasTeam = partners.length > 0;
  const filters = useMemo(() => ({ ...urlFilters, terms: criteria, me, partners, dual }), [urlFilters, criteria, me, partners, dual]);
  const stage: Stage = settings && !settings.stage2_enabled ? 'title_abstract' : stageParam;
  // Each panel is rendered exactly once: in the side columns on wide screens,
  // in the drawer / below the article / bottom bar on narrow ones.
  const isXl = useMediaQuery('(min-width: 1280px)');
  const isLg = useMediaQuery('(min-width: 1024px)');

  const [current, setCurrent] = useState<Reference | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allDone, setAllDone] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const listDrawerRef = useFocusTrap<HTMLDivElement>(listOpen, () => setListOpen(false));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [searchText, setSearchText] = useState(filters.q);
  const [autoAdvance, setAutoAdvance] = useState(() => readLocal('screenlab:autoAdvance', true));
  const [historyVersion, setHistoryVersion] = useState(0);
  const myStats = useQuery({ queryKey: ['reviewer-stats', projectId, historyVersion], queryFn: () => reviewerStats(projectId), enabled: dual });
  const undoKey = `screenlab:undo:${projectId}`;
  const [undoStack, setUndoStack] = useState<UndoEntry[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(undoKey) ?? '[]') as UndoEntry[];
    } catch {
      return [];
    }
  });

  const queueRef = useRef<Reference[]>([]);
  const decidedRef = useRef<Set<string>>(new Set());
  const recentRef = useRef<Map<string, Reference>>(new Map());
  const searchRef = useRef<HTMLInputElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const navSeq = useRef(0);

  const shortcutsEnabled = settings?.keyboard_shortcuts_enabled ?? true;
  const filterKey = JSON.stringify([stage, filters, sort]);
  const [selectMode, setSelectMode] = useState(false);
  const sel = useSelection(filterKey);
  const terms = useMemo(() => filters.q.toLowerCase().split(/\s+/).filter((t) => t.length > 1), [filters.q]);
  const applicableReasons = useMemo(() => reasons.filter((r) => r.is_active && (r.stage === 'both' || r.stage === stage)), [reasons, stage]);

  useEffect(() => {
    try {
      sessionStorage.setItem(undoKey, JSON.stringify(undoStack.slice(-50)));
    } catch {
      /* ignore */
    }
  }, [undoStack, undoKey]);

  // ---- List (left panel) -------------------------------------------------
  const listQuery = useQuery({
    queryKey: [...qk.refs(projectId), 'list', stage, filters, sort, page],
    queryFn: () => listReferences(projectId, stage, filters, sort, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });

  // ---- Showing references --------------------------------------------------
  const key = (id: string, s: Stage = stage) => `${s}:${id}`;
  const isUnscreened = useCallback((r: Reference) => {
    const o = outbox.overlay(r);
    return decisionOf(o, stage, dual) == null && !decidedRef.current.has(`${stage}:${r.id}`);
  }, [stage, dual]);

  const show = useCallback((r: Reference) => {
    const o = outbox.overlay(r);
    recentRef.current.set(o.id, o);
    if (recentRef.current.size > 200) recentRef.current.delete(recentRef.current.keys().next().value!);
    setCurrent(o);
    setAllDone(false);
    setLoadError(null);
    setReasonOpen(false);
    setPendingChange(null);
    update({ ref: o.id });
    centerRef.current?.scrollTo({ top: 0 });
  }, [update]);

  const openById = useCallback(async (id: string) => {
    const seq = ++navSeq.current;
    const cached = recentRef.current.get(id);
    if (cached) show(cached);
    else setLoading(true);
    try {
      const r = await getReference(id);
      if (seq !== navSeq.current) return;
      if (r.project_id !== projectId) throw { code: 'PGRST116' };
      show(r);
    } catch (e) {
      if (seq !== navSeq.current) return;
      if (!cached) setLoadError(friendlyError(e, 'Could not open this reference.'));
    } finally {
      if (seq === navSeq.current) setLoading(false);
    }
  }, [projectId, show]);

  const refill = useCallback(async (after: Reference | null) => {
    const rows = await fetchQueue(projectId, stage, filters, sort, after, 15);
    const have = new Set(queueRef.current.map((r) => r.id));
    for (const r of rows) if (!have.has(r.id) && isUnscreened(r)) queueRef.current.push(r);
  }, [projectId, stage, filters, sort, isUnscreened]);

  /** Move to the next UNSCREENED reference (never into screened ones). */
  const goNextUnscreened = useCallback(async (after: Reference | null) => {
    const seq = ++navSeq.current;
    queueRef.current = queueRef.current.filter((r) => r.id !== after?.id && isUnscreened(r));
    if (!queueRef.current.length) {
      setLoading(true);
      try {
        await refill(after);
      } catch (e) {
        if (seq === navSeq.current) {
          setLoading(false);
          toast(t('Could not load the next article: {e}', { e: friendlyError(e) }), { kind: 'error' });
        }
        return;
      }
      if (seq !== navSeq.current) return;
      queueRef.current = queueRef.current.filter((r) => r.id !== after?.id && isUnscreened(r));
    }
    setLoading(false);
    const next = queueRef.current.shift();
    if (!next) {
      setCurrent(null);
      setAllDone(true);
      update({ ref: null });
      return;
    }
    show(next);
    if (queueRef.current.length < 5) {
      refill(queueRef.current[queueRef.current.length - 1] ?? next).catch(() => { /* prefetch only */ });
    }
  }, [isUnscreened, refill, show, toast, update]);

  /**
   * Review mode: when the status filter targets already-screened articles
   * (e.g. "Maybe"), step through that filtered list in order instead of
   * looking for unscreened articles. The same applies to "Screened by", which
   * mostly lists papers that already have a decision.
   */
  const reviewMode = (filters.status !== 'all' && filters.status !== 'unscreened') || !!filters.by;
  // Prefetched "next in view" so advancing is instant and works offline.
  const nextInView = useRef<{ afterId: string; key: string; ref: Reference | null } | null>(null);
  const advanceInView = useCallback(async (after: Reference | null) => {
    const seq = ++navSeq.current;
    const pre = nextInView.current;
    if (after && pre && pre.afterId === after.id && pre.key === filterKey) {
      if (pre.ref) show(pre.ref);
      else {
        setCurrent(null);
        setAllDone(true);
        update({ ref: null });
      }
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      toast(t('You are offline — your decision is saved on this device. Open the next article when the connection is back.'));
      return;
    }
    setLoading(true);
    try {
      let r: Reference | null = null;
      if (after) {
        r = await neighbor(projectId, stage, filters, sort, after, 'next');
      } else {
        const first = await listReferences(projectId, stage, filters, sort, 0, 1);
        r = first.rows[0] ? await getReference(first.rows[0].id) : null;
      }
      if (seq !== navSeq.current) return;
      if (r) show(r);
      else {
        setCurrent(null);
        setAllDone(true);
        update({ ref: null });
      }
    } catch (e) {
      if (seq === navSeq.current) toast(t('Could not load the next article: {e}', { e: friendlyError(e) }), { kind: 'error' });
    } finally {
      if (seq === navSeq.current) setLoading(false);
    }
  }, [projectId, stage, filters, sort, show, update, toast, filterKey]);
  const advance = reviewMode ? advanceInView : goNextUnscreened;
  const currentId = current?.id;
  useEffect(() => {
    if (!reviewMode || !current) return;
    const afterId = current.id;
    const key = filterKey;
    neighbor(projectId, stage, filters, sort, current, 'next')
      .then((ref) => { nextInView.current = { afterId, key, ref }; })
      .catch(() => { /* prefetch only */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewMode, currentId, filterKey]);

  // Initial load (open the article in the URL, if any), then whenever the
  // stage / filters / sort change, jump to the first unscreened article.
  // Keyed on filterKey so a repeated effect run (React StrictMode) is a no-op.
  const handledKey = useRef<string | null>(null);
  useEffect(() => {
    if (!teamReady || handledKey.current === filterKey) return;
    const first = handledKey.current === null;
    handledKey.current = filterKey;
    queueRef.current = [];
    setPage(0);
    if (first && refId) void openById(refId);
    else void advance(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, teamReady]);

  useEffect(() => setSearchText(filters.q), [filters.q]);
  useEffect(() => {
    if (searchText === filters.q) return;
    const t = setTimeout(() => setFilters({ q: searchText }), 350);
    return () => clearTimeout(t);
  }, [searchText, filters.q, setFilters]);

  // Keep the current article in sync when its pending changes reach the server
  useEffect(() => outbox.onSynced((op, result) => {
    if (op.kind === 'decision') setHistoryVersion((v) => v + 1);
    setCurrent((c) => (c && c.id === result.id ? outbox.overlay({ ...result }) : c));
  }), []);

  const patchListCache = useCallback((id: string, patch: Partial<Reference>) => {
    qc.setQueriesData<ListPage>({ queryKey: [...qk.refs(projectId), 'list'] }, (old) =>
      old ? { ...old, rows: old.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : old);
  }, [qc, projectId]);

  const applyLocal = useCallback((patch: Partial<Reference>) => {
    setCurrent((c) => {
      if (!c) return c;
      const n = { ...c, ...patch };
      recentRef.current.set(n.id, n);
      patchListCache(n.id, patch);
      return n;
    });
  }, [patchListCache]);

  // ---- Decisions -----------------------------------------------------------
  const decide = useCallback((decision: Decision, reason?: string | null, confirmed = false) => {
    const cur = current;
    if (!cur) return;
    if (stage === 'full_text' && decision === 'maybe') return;
    const prevD = decisionOf(cur, stage, dual);
    const prevR = reasonOf(cur, stage, dual);

    if (decision === 'exclude' && reason === undefined) {
      setPendingChange(null);
      setReasonOpen(true);
      return;
    }
    if (stage === 'full_text' && decision === 'exclude' && !reason) {
      toast(t('Please choose an exclusion reason for full-text exclusions.'), { kind: 'error' });
      setReasonOpen(true);
      return;
    }
    const newReason = decision === 'exclude' ? reason ?? null : null;
    if (prevD === decision && prevR === newReason) {
      setReasonOpen(false);
      if (autoAdvance) void advance(cur);
      return;
    }
    if (prevD && !confirmed) {
      setReasonOpen(false);
      setPendingChange({ decision, reason: newReason });
      return;
    }

    // 1) durable local write + server sync (outbox), 2) optimistic UI, 3) advance
    outbox.enqueueDecision({
      projectId, referenceId: cur.id, title: cur.title, stage, decision, reason: newReason, action: 'decide', dual,
    });
    decidedRef.current.add(key(cur.id));
    setUndoStack((s) => [...s.slice(-49), { refId: cur.id, stage, title: cur.title, prevDecision: prevD, prevReason: prevR, newDecision: decision, newReason }]);
    const updated = outbox.overlay(cur);
    recentRef.current.set(cur.id, updated);
    patchListCache(cur.id, updated);
    setReasonOpen(false);
    setPendingChange(null);
    toast(`${prevD ? `Changed to ${decisionText(decision, newReason)}` : decisionText(decision, newReason)}`, {
      action: { label: t('Undo'), onClick: () => undoRef.current() },
    });
    // Show the new decision immediately; advancing replaces it when the next article is ready.
    setCurrent(updated);
    if (autoAdvance) void advance(cur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, stage, dual, projectId, autoAdvance, advance, patchListCache, toast]);

  /** Dual screening: settle a conflict with one of the reviewers' decisions. */
  const resolve = useCallback((decision: Decision, reason: string | null) => {
    const cur = current;
    if (!cur) return;
    outbox.enqueueDecision({ projectId, referenceId: cur.id, title: cur.title, stage, decision, reason, action: 'resolve', dual });
    const updated = outbox.overlay(cur);
    recentRef.current.set(cur.id, updated);
    patchListCache(cur.id, updated);
    setCurrent(updated);
    toast(t('Conflict resolved: {decision}', { decision: decisionText(decision, reason) }));
  }, [current, projectId, stage, dual, patchListCache, toast]);

  const undo = useCallback(() => {
    const entry = undoStack[undoStack.length - 1];
    if (!entry) {
      toast(t('Nothing to undo in this session.'));
      return;
    }
    outbox.enqueueDecision({
      projectId, referenceId: entry.refId, title: entry.title, stage: entry.stage,
      decision: entry.prevDecision, reason: entry.prevReason, action: 'undo', dual,
    });
    if (entry.prevDecision == null) decidedRef.current.delete(key(entry.refId, entry.stage));
    else decidedRef.current.add(key(entry.refId, entry.stage));
    setUndoStack((s) => s.slice(0, -1));
    const cached = recentRef.current.get(entry.refId);
    if (cached) patchListCache(entry.refId, outbox.overlay(cached));
    toast(t('Undone — restored {prevDecision}', { prevDecision: decisionText(entry.prevDecision, entry.prevReason) }));
    if (entry.stage === stage) void openById(entry.refId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoStack, projectId, stage, dual, openById, patchListCache, toast]);
  const undoRef = useRef(undo);
  undoRef.current = undo;

  const go = useCallback(async (direction: 'next' | 'prev') => {
    if (!current) {
      if (direction === 'next') void goNextUnscreened(null);
      return;
    }
    const seq = ++navSeq.current;
    try {
      const r = await neighbor(projectId, stage, filters, sort, current, direction);
      if (seq !== navSeq.current) return;
      if (r) show(r);
      else toast(direction === 'next' ? t('This is the last article in the list.') : t('This is the first article in the list.'));
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    }
  }, [current, projectId, stage, filters, sort, show, goNextUnscreened, toast]);

  const afterBulk = useCallback(() => {
    sel.clear();
    queueRef.current = [];
    decidedRef.current.clear();
    recentRef.current.clear();
    qc.invalidateQueries({ queryKey: qk.refs(projectId) });
    qc.invalidateQueries({ queryKey: qk.stats(projectId) });
    qc.invalidateQueries({ queryKey: qk.activity(projectId) });
    qc.invalidateQueries({ queryKey: qk.projects });
    setHistoryVersion((v) => v + 1);
    if (current) void openById(current.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, openById, projectId, qc]);

  const addReason = useCallback(async (label: string) => {
    await createReason(projectId, label, (reasons.at(-1)?.sort_order ?? 0) + 1);
    await qc.invalidateQueries({ queryKey: qk.reasons(projectId) });
  }, [projectId, reasons, qc]);

  const toggleShortcuts = async (v: boolean) => {
    try {
      await updateSettings(projectId, { keyboard_shortcuts_enabled: v });
      await qc.invalidateQueries({ queryKey: qk.settings(projectId) });
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    }
  };

  const markDuplicate = async (status: 'duplicate' | 'kept' | 'none') => {
    if (!current) return;
    try {
      const r = await setDuplicateStatus(current.id, status);
      qc.invalidateQueries({ queryKey: qk.stats(projectId) });
      qc.invalidateQueries({ queryKey: qk.refs(projectId) });
      if (status === 'duplicate') {
        toast(t('Marked as duplicate — removed from screening'), { action: { label: t('Undo'), onClick: () => { void setDuplicateStatus(r.id, 'none').then((x) => { show(x); qc.invalidateQueries({ queryKey: qk.stats(projectId) }); }); } } });
        void advance(current);
      } else {
        show(r);
      }
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    }
  };

  // ---- Keyboard shortcuts ------------------------------------------------------
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    // Text fields swallow shortcuts; checkboxes / radios (e.g. list selection) do not.
    const typing = !!target && (target.matches('textarea, select, [contenteditable="true"]')
      || (target.matches('input') && !['checkbox', 'radio', 'button'].includes((target as HTMLInputElement).type)));
    if (e.key === 'Escape') {
      if (reasonOpen) setReasonOpen(false);
      else if (pendingChange) setPendingChange(null);
      else if (listOpen) setListOpen(false);
      else if (typing) target?.blur();
      return;
    }
    if (typing || document.querySelector('dialog[open]')) return;
    if (!shortcutsEnabled) {
      if (e.key === '?') setHelpOpen(true);
      return;
    }
    const k = e.key.toLowerCase();
    if (pendingChange) {
      const confirmKey = { include: 'i', exclude: 'e', maybe: 'm' }[pendingChange.decision];
      if (e.key === 'Enter' || k === confirmKey) {
        e.preventDefault();
        decide(pendingChange.decision, pendingChange.reason ?? null, true);
        return;
      }
    }
    if (reasonOpen && /^[1-9]$/.test(e.key)) {
      const r = applicableReasons[Number(e.key) - 1];
      if (r) {
        e.preventDefault();
        decide('exclude', r.label);
      }
      return;
    }
    const actions: Record<string, () => void> = {
      i: () => decide('include'),
      e: () => decide('exclude'),
      m: () => decide('maybe'),
      n: () => void go('next'),
      p: () => void go('prev'),
      u: () => undo(),
      '/': () => {
        if (!isXl) setListOpen(true);
        setTimeout(() => searchRef.current?.focus(), 30);
      },
      '?': () => setHelpOpen(true),
      c: () => setCriteriaOpen(true),
      l: () => setListOpen((x) => !x),
      // Accept the AI suggestion = the reviewer's own decision (button only exists when a suggestion is shown)
      a: () => (document.querySelector('[data-testid="ai-accept"]') as HTMLButtonElement | null)?.click(),
    };
    const fn = actions[k];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  if (!project || !settings) return <PageLoader />;

  // ---- Progress --------------------------------------------------------------
  // Dual screening: progress is the reviewer's own decisions; the shared count is final decisions.
  const done = dual
    ? myStats.data?.reviewers.find((r) => r.reviewer_id === me && r.stage === stage)?.screened ?? 0
    : stage === 'title_abstract' ? stats?.ta_screened ?? 0 : stats?.ft_screened ?? 0;
  const total = stage === 'title_abstract' ? stats?.after_dedup ?? 0 : stats?.ft_pool ?? 0;
  const curDecision = current ? decisionOf(current, stage, dual) : null;
  const curReason = current ? reasonOf(current, stage, dual) : null;

  const stageTabs = settings.stage2_enabled && (
    <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" role="tablist" aria-label={t('Screening stage')}>
      {(['title_abstract', 'full_text'] as Stage[]).map((s) => (
        <button key={s} role="tab" aria-selected={stage === s} type="button"
          onClick={() => update({ stage: s === 'title_abstract' ? null : s, ref: null, status: null, reason: null })}
          className={cx('flex-1 rounded-md px-2 py-1', stage === s ? 'bg-white text-ink-900 shadow-sm' : 'text-slate-600 hover:text-ink-900')}>
          {s === 'title_abstract' ? t('Title / abstract') : t('Full text{v}', { v: stats ? ` (${fmt(stats.ft_pool)})` : '' })}
        </button>
      ))}
    </div>
  );

  const listPanel = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-slate-200 p-3">
        {stageTabs}
        <div>
          <label htmlFor="screen-search" className="sr-only">{t('Search articles')}</label>
          <Input ref={searchRef} id="screen-search" type="search" placeholder={t('Search articles…  ( / )')} value={searchText}
            title={t('Words are combined with AND. Also: "exact phrase", OR, NOT or -word, and fields such as title:, abstract:, author:, journal:, keyword:, doi:')}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') setFilters({ q: searchText }); }} />
        </div>
        <div className="grid grid-cols-2 gap-1">
          <Button size="sm" className="gap-1.5 whitespace-nowrap" variant={activeFilterCount || filtersOpen ? 'subtle' : 'secondary'} onClick={() => setFiltersOpen((x) => !x)} aria-expanded={filtersOpen}>
            <IconFilter size={15} />{t('Filters')}{activeFilterCount ? ` (${activeFilterCount})` : ''}
          </Button>
          <Button size="sm" className="gap-1.5 whitespace-nowrap" variant={browseOpen ? 'subtle' : 'secondary'} onClick={() => setBrowseOpen((x) => !x)} aria-expanded={browseOpen} data-testid="browse-toggle">
            <IconCompass size={15} />{t('Browse')}
          </Button>
        </div>
        <SortControl sort={sort} setSort={setSort} id="screen-sort" wide />
        {browseOpen && (
          <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
            <FacetsPanel projectId={projectId} stage={stage} filters={filters} setFilters={setFilters} sort={sort} setSort={setSort} />
          </div>
        )}
        {(filters.author || filters.journal || filters.keyword) && (
          <div className="flex flex-wrap gap-1 text-xs" data-testid="facet-chips">
            {([['author', 'Author'], ['journal', 'Journal'], ['keyword', 'Keyword']] as const).filter(([k]) => filters[k]).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setFilters({ [k]: '' })} className="rounded-full bg-ink-900 px-2 py-0.5 text-white" aria-label={t('Remove filter {l}: {v}', { l, v: filters[k] })}>
                {l}: {filters[k]} ✕
              </button>
            ))}
          </div>
        )}
        {(hasTeam || filters.by) && <ReviewedByFilter value={filters.by} onChange={(by) => setFilters({ by })} team={team} me={me} />}
        {filtersOpen && (
          <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
            <FiltersForm filters={filters} setFilters={setFilters} clearFilters={clearFilters} facets={facets} tags={tags} stage={stage} dual={dual} idPrefix="sf" criteriaReady={hasTerms(criteria)} picoReady={hasPico(criteria)} />
          </div>
        )}
        <div className="text-xs text-slate-600">
          <div className="flex justify-between tabular-nums"><span>{tx(dual ? '{done} / {total} screened by you' : '{done} / {total} screened', { done: <strong>{fmt(done)}</strong>, total: fmt(total) })}</span><span>{pct(done, total)}</span></div>
          <div className="mt-1"><ProgressBar value={done} max={total} label={t('Screening progress')} /></div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span>{listQuery.data ? tn(listQuery.data.count, '{count} matches current view', '{count} match current view', { count: fmt(listQuery.data.count) }) : ' '}</span>
            <Button size="sm" variant={selectMode ? 'subtle' : 'ghost'} aria-pressed={selectMode} data-testid="select-mode"
              onClick={() => { setSelectMode((x) => !x); sel.clear(); }}>
              {selectMode ? t('Done selecting') : t('☑ Select')}
            </Button>
          </div>
        </div>
        {selectMode && listQuery.data && listQuery.data.rows.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1">
                <input type="checkbox" aria-label={t('Select all on this page')}
                  checked={listQuery.data.rows.every((r) => sel.has(r.id))}
                  onChange={(e) => sel.setMany(listQuery.data!.rows.map((r) => ({ id: r.id, decision: decisionOf(outbox.overlay(r as Reference), stage, dual) })), e.target.checked)} />
                {t('Select page')}
              </label>
              {listQuery.data.count > listQuery.data.rows.length && !sel.allMatching && (
                <button type="button" className="text-ink-800 underline" onClick={sel.selectAllMatching}>{t('Select all {n} matching', { n: listQuery.data.count })}</button>
              )}
            </div>
            {sel.active && (
              <BulkDecisionBar compact projectId={projectId} stage={stage} count={sel.count(listQuery.data.count)} reasons={reasons}
                getItems={async () => sel.allMatching
                  ? (await fetchMatchingIds(projectId, stage, filters, sort)).map((r) => ({ id: r.id, decision: r.decision }))
                  : [...sel.picked].map(([id, decision]) => ({ id, decision }))}
                onDone={afterBulk} onClear={sel.clear} />
            )}
            {sel.active && (
              <BulkTag projectId={projectId} tags={tags}
                getIds={async () => sel.allMatching ? (await fetchMatchingIds(projectId, stage, filters, sort)).map((r) => r.id) : [...sel.picked.keys()]}
                onDone={afterBulk} />
            )}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={listQuery.isFetching}>
        {listQuery.error ? (
          <div className="p-3"><Alert>{friendlyError(listQuery.error)}</Alert></div>
        ) : !listQuery.data ? (
          <div className="p-4"><Spinner label={t('Loading list…')} /></div>
        ) : listQuery.data.rows.length === 0 ? (
          <p className="p-4 text-sm text-slate-600">{t('No articles match.')}{' '}{activeFilterCount || filters.q ? <button className="underline" type="button" onClick={() => { clearFilters(); setSearchText(''); }}>{t('Clear search & filters')}</button> : null}</p>
        ) : (
          <ul aria-label={t('Articles')}>
            {listQuery.data.rows.map((row: ReferenceListItem) => {
              const o = outbox.overlay(row as Reference);
              const d = decisionOf(o, stage, dual);
              const active = current?.id === row.id;
              const byIds = (stage === 'title_abstract' ? row.title_abstract_reviewers : row.full_text_reviewers) ?? [];
              const screenedBy = me && d && decidedRef.current.has(key(row.id)) && !byIds.includes(me) ? [...byIds, me] : byIds;
              return (
                <li key={row.id} className={cx(selectMode && 'flex items-start')}>
                  {selectMode && (
                    <input type="checkbox" className="mt-3 ml-3 h-4 w-4 shrink-0" aria-label={t('Select: {v}', { v: row.title ?? t('untitled') })}
                      checked={sel.has(row.id)} onChange={() => sel.toggle(row.id, d)} />
                  )}
                  <button type="button" onClick={() => { setListOpen(false); void openById(row.id); }}
                    aria-current={active ? 'true' : undefined}
                    className={cx('flex w-full gap-2 border-b border-slate-100 px-3 py-2 text-left hover:bg-ink-50', active && 'bg-ink-100 hover:bg-ink-100')}>
                    <DecisionIcon decision={d} />
                    <span className="min-w-0 flex-1">
                      <span className={cx('line-clamp-2 text-sm', d ? 'text-slate-600' : 'font-medium text-slate-900')}>{row.title ?? t('[No title]')}</span>
                      <span className="mt-0.5 block truncate text-xs text-slate-500">
                        {[row.authors?.split(';')[0], row.year, row.database_source].filter(Boolean).join(' · ')}
                        {row.duplicate_status === 'possible' && ' · ⚠ possible duplicate'}
                        {dual && (stage === 'title_abstract' ? row.title_abstract_conflict : row.full_text_conflict) && <span className="font-medium text-amber-800">{' '}{t('· ⚠ conflict')}</span>}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {hasTeam && <ReviewerChips ids={screenedBy} map={reviewerMap} />}
                      <Stars n={stars(stage === 'title_abstract' ? row.title_abstract_relevance : row.full_text_relevance)} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {listQuery.data && listQuery.data.count > PAGE_SIZE && (
        <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-xs">
          <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t('← Prev')}</Button>
          <span className="tabular-nums">{t('Page {page} of {pages}', { page: page + 1, pages: Math.ceil(listQuery.data.count / PAGE_SIZE) })}</span>
          <Button size="sm" variant="ghost" disabled={(page + 1) * PAGE_SIZE >= listQuery.data.count} onClick={() => setPage((p) => p + 1)}>{t('Next →')}</Button>
        </div>
      )}
    </div>
  );

  const reasonPicker = reasonOpen && current && (
    <ReasonPicker reasons={reasons} stage={stage} currentReason={curReason}
      onPick={(r) => decide('exclude', r)} onCancel={() => setReasonOpen(false)} onAddReason={addReason} />
  );
  const confirmBar = pendingChange && curDecision && (
    <ConfirmChangeBar from={curDecision} to={pendingChange}
      onConfirm={() => decide(pendingChange.decision, pendingChange.reason ?? null, true)} onCancel={() => setPendingChange(null)} />
  );

  const aidsReady = hasPico(criteria) || hasTerms(criteria);
  const detailPanels = current && (
    <div className="divide-y divide-slate-200 [&>*]:py-4 [&>*:first-child]:pt-0">
      {(hasTeam || dual) && (
        <div>
          <ReviewerDecisions referenceId={current.id} stage={stage} team={team} me={me} version={`${historyVersion}:${curDecision}:${curReason}`}
            dual={dual} blind={settings?.blind ?? true} final={decisionOf(current, stage)}
            conflict={!!(stage === 'title_abstract' ? current.title_abstract_conflict : current.full_text_conflict)}
            canResolve={team.find((t) => t.user_id === me)?.role !== 'viewer'} onResolve={resolve} />
        </div>
      )}
      <div className="space-y-4">
        <AiPanel reference={current} stage={stage} projectId={projectId} onAccept={(d, r) => decide(d, r)} />
        {aidsReady ? (
          <>
            {hasPico(criteria) && <PicoCheck reference={current} terms={criteria} projectId={projectId} />}
            {hasTerms(criteria) && <KeywordCheck reference={current} terms={criteria} projectId={projectId} />}
          </>
        ) : (
          <p className="text-xs text-slate-500" data-testid="aids-tip">
            {tx('Highlight what matters: add {pico} or {criteria}.', { pico: <Link className="underline" to={`/p/${projectId}/settings#pico`}>{t('PICO')}</Link>, criteria: <Link className="underline" to={`/p/${projectId}/settings#criteria`}>{t('criteria keywords')}</Link> })}
          </p>
        )}
      </div>
      <div className="space-y-4">
        <NotesEditor reference={current} projectId={projectId} onLocalChange={(notes) => applyLocal({ notes })} />
        <TagEditor reference={current} tags={tags} projectId={projectId} onChange={(tag_names) => applyLocal({ tag_names })} />
      </div>
      <div><FullTextPanel reference={current} projectId={projectId} onLocalChange={applyLocal} /></div>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold text-ink-900">{t('Duplicate')}</span>
          {current.duplicate_status === 'possible' && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900 ring-1 ring-amber-200">{t('possible')}</span>}
          <span className="flex-1" />
          {current.duplicate_status === 'duplicate' || current.duplicate_status === 'merged' ? (
            <Button size="sm" variant="secondary" onClick={() => markDuplicate('none')}>{t('Restore to screening')}</Button>
          ) : (
            <>
              {current.duplicate_status === 'possible' && <Button size="sm" variant="ghost" onClick={() => markDuplicate('kept')}>{t('Not a duplicate')}</Button>}
              <Button size="sm" variant="secondary" onClick={() => markDuplicate('duplicate')}>{t('Mark as duplicate')}</Button>
            </>
          )}
        </div>
        {current.duplicate_status === 'possible' && <p className="text-xs text-amber-900">{t('Flagged as a possible duplicate.')}{' '}<Link className="underline" to={`/p/${projectId}/duplicates`}>{t('Compare on the Duplicates page')}</Link></p>}
        <SimilarPanel referenceId={current.id} stage={stage} onOpen={(id) => void openById(id)} />
        <HistoryPanel referenceId={current.id} version={`${historyVersion}`} />
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0">
      {/* LEFT: search, filters, list */}
      {isXl && <aside className="w-80 shrink-0 border-r border-slate-200 bg-white" aria-label={t('Article list')}>{listPanel}</aside>}
      {!isXl && listOpen && (
        <div ref={listDrawerRef} className="fixed inset-0 z-40 xl:hidden" role="dialog" aria-modal="true" aria-label={t('Article list')}>
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setListOpen(false)} />
          <div className="absolute inset-y-0 start-0 flex w-[min(24rem,90vw)] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
              <span className="font-semibold text-ink-900">{t('Articles')}</span>
              <Button size="sm" variant="ghost" onClick={() => setListOpen(false)} aria-label={t('Close article list')}>✕</Button>
            </div>
            <div className="min-h-0 flex-1">{listPanel}</div>
          </div>
        </div>
      )}

      {/* CENTRE: article */}
      <section ref={centerRef} className="min-w-0 flex-1 overflow-y-auto bg-white lg:bg-slate-50" aria-label={t('Article details')}>
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
          {!isXl && <Button size="sm" variant="subtle" onClick={() => setListOpen(true)} aria-label={t('Show article list, search and filters')}>{t('☰ List')}</Button>}
          <span className="truncate text-xs text-slate-600 sm:text-sm">
            <strong className="text-ink-900">{stage === 'title_abstract' ? t('Title / abstract screening') : t('Full-text screening')}</strong>
            <span className="tabular-nums"> · {t(dual ? '{done} / {total} screened by you' : '{done} / {total} screened', { done, total })}</span>
            {stage === 'full_text' && total > 0 && (
              <span className="tabular-nums" data-testid="halfway"> · {done >= Math.ceil(total / 2) ? t('✓ past halfway') : t('{v} to halfway', { v: fmt(Math.ceil(total / 2) - done) })}</span>
            )}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setCriteriaOpen(true)} aria-keyshortcuts="C" aria-label={t('Review criteria')} title={t('Review criteria (C)')}><IconDoc size={16} /><span className="hidden sm:inline">{t('Criteria')}</span></Button>
            <Button size="sm" variant="ghost" onClick={() => setHelpOpen(true)} aria-label={t('Keyboard shortcuts')} title={t('Keyboard shortcuts (?)')}>⌨<span className="hidden sm:inline">{' '}{t('Shortcuts')}</span></Button>
          </div>
        </div>
        {loading && !current ? (
          <PageLoader label={t('Loading article…')} />
        ) : loadError ? (
          <div className="mx-auto max-w-xl p-6">
            <Alert>{loadError}</Alert>
            <Button className="mt-3" onClick={() => { setLoadError(null); void goNextUnscreened(null); }}>{t('Go to next unscreened article')}</Button>
          </div>
        ) : allDone || !current ? (
          <div className="mx-auto max-w-xl p-8 text-center">
            <div className="text-4xl" aria-hidden="true">✓</div>
            <h1 className="mt-2 text-xl font-semibold text-ink-900">
              {total === 0 && stage === 'title_abstract' && !activeFilterCount && !filters.q ? t('No references to screen yet') : reviewMode ? t('End of this list') : t('All caught up')}
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {total === 0 && stage === 'title_abstract' && !activeFilterCount && !filters.q ? t('Import references to start screening.') : reviewMode ? t('There are no more articles matching the current filters and search.') : t('There are no unscreened articles{v}.', { v: activeFilterCount || filters.q ? ' ' + t('matching the current search and filters') : ` at the ${stage === 'title_abstract' ? 'title/abstract' : 'full-text'} stage` })}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {total === 0 && stage === 'title_abstract' && <Button variant="primary" onClick={() => nav(`/p/${projectId}/import`)}>{t('Import references')}</Button>}
              {(activeFilterCount > 0 || filters.q) && <Button onClick={() => { clearFilters(); setSearchText(''); }}>{t('Clear search & filters')}</Button>}
              {stage === 'title_abstract' && settings.stage2_enabled && (stats?.ft_unscreened ?? 0) > 0 && (
                <Button variant="primary" onClick={() => update({ stage: 'full_text', ref: null })}>{t('Go to full-text screening ({n})', { n: stats?.ft_unscreened ?? 0 })}</Button>
              )}
              {!isXl && <Button onClick={() => setListOpen(true)}>{t('Browse screened articles')}</Button>}
              <Button variant="ghost" onClick={() => nav(`/p/${projectId}`)}>{t('Back to dashboard')}</Button>
            </div>
          </div>
        ) : (
          <div className={cx(loading && 'opacity-60')}>
            {curDecision && (
              <div className="mx-auto max-w-3xl px-4 pt-4 sm:px-6">
                <p className="text-sm">{dual ? t('Your decision') : t('Current decision')}: <DecisionBadge decision={curDecision} reason={curReason} /></p>
              </div>
            )}
            <ArticleView reference={current} stage={stage} terms={terms} criteria={criteria}
              afterAbstract={stage === 'full_text' ? <FullTextFinder key={current.id} reference={current} projectId={projectId} onLocalChange={applyLocal} /> : undefined} />
            {!isLg && <div className="mx-auto max-w-3xl border-t border-slate-200 px-4 py-5 sm:px-6">{detailPanels}</div>}
            {!isLg && <div className="h-44" aria-hidden="true" />}
          </div>
        )}
      </section>

      {/* RIGHT: decision controls */}
      {isLg && (
      <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-white" aria-label={t('Screening controls')}>
        {current && !allDone && (
          <div className="space-y-4 p-4">
            <div className="space-y-2">
              <h2 className="text-xs font-bold tracking-wide text-slate-500 uppercase">{t('Decision')}</h2>
              <DecisionButtons stage={stage} current={curDecision} onDecide={(d) => decide(d)} />
              {confirmBar}
              {reasonPicker}
              <div className="grid grid-cols-3 gap-1">
                <Button size="sm" onClick={() => void go('prev')} aria-keyshortcuts="P" title={t('Previous article (P)')}>{t('← Prev')}</Button>
                <Button size="sm" onClick={() => void go('next')} aria-keyshortcuts="N" title={t('Next article (N)')}>{t('Next →')}</Button>
                <Button size="sm" onClick={undo} disabled={!undoStack.length} aria-keyshortcuts="U" title={t('Undo last decision (U)')}>{t('↶ Undo')}</Button>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={autoAdvance} onChange={(e) => {
                  setAutoAdvance(e.target.checked);
                  try { localStorage.setItem('screenlab:autoAdvance', e.target.checked ? '1' : '0'); } catch { /* ignore */ }
                }} />
                {t('Automatically open the next article after a decision')}
              </label>
            </div>
            <div className="border-t border-slate-200 pt-4">{detailPanels}</div>
          </div>
        )}
      </aside>
      )}

      {/* MOBILE / TABLET: bottom decision bar */}
      {!isLg && current && !allDone && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/97 p-2 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
          <div className="mx-auto max-w-3xl space-y-2">
            {(reasonOpen || pendingChange) && <div className="max-h-[55vh] overflow-y-auto">{confirmBar}{reasonPicker}</div>}
            <DecisionButtons stage={stage} current={curDecision} onDecide={(d) => decide(d)} size="md" />
            <div className="grid grid-cols-3 gap-1">
              <Button size="sm" onClick={() => void go('prev')}>{t('← Prev')}</Button>
              <Button size="sm" onClick={undo} disabled={!undoStack.length}>{t('Undo')}</Button>
              <Button size="sm" onClick={() => void go('next')}>{t('Next →')}</Button>
            </div>
          </div>
        </div>
      )}

      <Modal open={criteriaOpen} onClose={() => setCriteriaOpen(false)} title={t('Review criteria')} size="lg">
        <CriteriaView project={project} terms={criteria} />
      </Modal>
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} enabled={shortcutsEnabled} onToggle={toggleShortcuts} />
    </div>
  );
}

