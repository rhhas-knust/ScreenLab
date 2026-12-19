// Automatic and manual backups of a review's work (see the project_snapshots migration).
import { supabase } from '../supabase';
import { must } from '../errors';

export interface Snapshot {
  id: string; project_id: string; kind: 'auto' | 'manual' | 'before_restore'; created_at: string; created_by: string | null;
  summary: { records?: number; screened?: number; votes?: number; extractions?: number; finals?: number };
}
export const sk = { list: (projectId: string) => ['snapshots', projectId] as const };

export async function listSnapshots(projectId: string): Promise<Snapshot[]> {
  return must(await supabase.from('project_snapshots').select('id,project_id,kind,created_at,created_by,summary')
    .eq('project_id', projectId).order('created_at', { ascending: false }).limit(60)) as Snapshot[];
}
export async function autoSnapshot(projectId: string): Promise<string | null> {
  return (must(await supabase.rpc('auto_snapshot', { p_project_id: projectId })) ?? null) as string | null;
}
export async function snapshotNow(projectId: string): Promise<string> {
  return must(await supabase.rpc('snapshot_now', { p_project_id: projectId })) as string;
}
export async function restoreSnapshot(id: string): Promise<void> {
  must(await supabase.rpc('restore_snapshot', { p_snapshot_id: id }));
}
export async function snapshotData(id: string): Promise<unknown> {
  return must(await supabase.rpc('snapshot_data', { p_snapshot_id: id }));
}

/** At most once per review per browser session: the database decides whether a daily backup is due. */
const tried = new Set<string>();
export function autoSnapshotOnce(projectId: string) {
  if (tried.has(projectId)) return;
  tried.add(projectId);
  void autoSnapshot(projectId).catch(() => { /* backups are best-effort; never disturb the user */ });
}
