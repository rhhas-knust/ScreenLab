// Co-reviewer invitations: a personal link per email address (see the project_invites migration).
import { supabase } from '../supabase';
import { must } from '../errors';

export interface ProjectInvite { id: string; project_id: string; email: string; role: 'reviewer' | 'viewer'; created_at: string; expires_at: string; accepted_at: string | null; revoked_at: string | null }
export interface InvitePreview { project_title: string; email: string; role: 'reviewer' | 'viewer'; invited_by: string | null; status: 'open' | 'accepted' | 'expired' | 'revoked'; project_id: string | null }

export const ik = { list: (projectId: string) => ['invites', projectId] as const };

export const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`;

export async function createInvite(projectId: string, email: string, role: 'reviewer' | 'viewer'): Promise<{ id: string; token: string }> {
  return must(await supabase.rpc('create_project_invite', { p_project_id: projectId, p_email: email.trim(), p_role: role })) as { id: string; token: string };
}
export async function revokeInvite(id: string): Promise<void> {
  must(await supabase.rpc('revoke_project_invite', { p_invite_id: id }));
}
export async function listInvites(projectId: string): Promise<ProjectInvite[]> {
  return must(await supabase.from('project_invites').select('id,project_id,email,role,created_at,expires_at,accepted_at,revoked_at')
    .eq('project_id', projectId).order('created_at', { ascending: false }).limit(200)) as ProjectInvite[];
}
export async function invitePreview(token: string): Promise<InvitePreview | null> {
  return (must(await supabase.rpc('invite_preview', { p_token: token })) ?? null) as InvitePreview | null;
}
export async function acceptInvite(token: string): Promise<string> {
  return must(await supabase.rpc('accept_project_invite', { p_token: token })) as string;
}

export function inviteStatus(i: ProjectInvite): 'joined' | 'withdrawn' | 'expired' | 'waiting' {
  if (i.accepted_at) return 'joined';
  if (i.revoked_at) return 'withdrawn';
  if (new Date(i.expires_at) < new Date()) return 'expired';
  return 'waiting';
}

// An invitation opened before signing in is remembered on this device, so it
// can be resumed after sign-up (which may go through an email confirmation).
const PENDING = 'screenlab.pendingInvite';
export function rememberInvite(token: string) { try { localStorage.setItem(PENDING, token); } catch { /* private mode */ } }
export function pendingInvite(): string | null { try { return localStorage.getItem(PENDING); } catch { return null; } }
export function forgetInvite() { try { localStorage.removeItem(PENDING); } catch { /* private mode */ } }
