import type { ProgressRow } from '../api/extraction';

/** The groups on the Studies tab; a study page steps through the group it was opened from. */
export type StudyFilter = 'all' | 'todo' | 'compare' | 'final';
export const FILTER_LABEL: Record<StudyFilter, string> = { all: 'All studies', todo: 'To do', compare: 'Ready to compare', final: 'Final agreed' };

export function stateOf(r: ProgressRow, reviewers: number): { key: Exclude<StudyFilter, 'all'> | 'waiting'; text: string; cls: string } {
  if (r.has_final) return { key: 'final', text: 'Final agreed', cls: 'bg-emerald-50 text-emerald-800' };
  if (r.my_status !== 'complete') return { key: 'todo', text: r.my_status === 'draft' ? 'Your draft' : 'To do', cls: 'bg-slate-100 text-slate-700' };
  if (r.complete_count >= Math.min(2, Math.max(reviewers, 1))) return { key: 'compare', text: 'Ready to compare', cls: 'bg-amber-50 text-amber-800' };
  return { key: 'waiting', text: 'Waiting for co-reviewer', cls: 'bg-sky-50 text-sky-800' };
}

export const parseFilter = (v: string | null): StudyFilter => (v === 'todo' || v === 'compare' || v === 'final' ? v : 'all');

/**
 * Previous and next study within a group, in list order. The current study
 * keeps its place even if it has just left the group (e.g. was finalised).
 */
export function neighbours(rows: ProgressRow[], currentId: string, inGroup: (r: ProgressRow) => boolean) {
  const idx = rows.findIndex((r) => r.reference_id === currentId);
  const group = rows.filter(inGroup);
  const before = idx < 0 ? [] : rows.slice(0, idx).filter(inGroup);
  const after = idx < 0 ? group : rows.slice(idx + 1).filter(inGroup);
  const here = idx >= 0 && inGroup(rows[idx]);
  return { prev: before[before.length - 1] ?? null, next: after[0] ?? null, position: here ? before.length + 1 : null, total: group.length };
}
