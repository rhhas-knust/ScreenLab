-- Invite co-reviewers by link, including people without a ScreenLab account.
-- The project owner creates an invitation for an email address and role and
-- sends the personal link (by email, WhatsApp, …). Only a hash of the link's
-- token is stored. The person signs in or signs up with that same email and
-- accepts; they then join the review. Invitations expire after 30 days and
-- can be withdrawn.

create table if not exists public.project_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null check (char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default 'reviewer' check (role in ('reviewer', 'viewer')),
  token_hash text not null unique,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz
);
create index if not exists project_invites_project_idx on public.project_invites(project_id, created_at desc);
alter table public.project_invites enable row level security;

create or replace function public.is_project_owner(p_project_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.project_members m
                  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role = 'owner')
$$;
revoke all on function public.is_project_owner(uuid) from public, anon;
grant execute on function public.is_project_owner(uuid) to authenticated;

drop policy if exists project_invites_owner_select on public.project_invites;
create policy project_invites_owner_select on public.project_invites for select to authenticated
  using (public.is_project_owner(project_id));
revoke all on public.project_invites from anon, authenticated;
grant select (id, project_id, email, role, created_at, expires_at, accepted_at, revoked_at) on public.project_invites to authenticated;

create or replace function public.create_project_invite(p_project_id uuid, p_email text, p_role text default 'reviewer')
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare
  k text;
  rid uuid;
  e text := lower(btrim(p_email));
begin
  if not public.is_project_owner(p_project_id) then
    raise exception 'Only the project owner can invite people' using errcode = '42501';
  end if;
  if p_role not in ('reviewer', 'viewer') then
    raise exception 'Invalid role' using errcode = '22023';
  end if;
  if exists (select 1 from public.project_members m join auth.users u on u.id = m.user_id
              where m.project_id = p_project_id and lower(u.email) = e) then
    raise exception '% is already on the team', e using errcode = '23505';
  end if;
  if (select count(*) from public.project_invites where project_id = p_project_id and created_at > now() - interval '1 day') >= 100 then
    raise exception 'Too many invitations today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  -- Any earlier open invitation for the same email is replaced by this one.
  update public.project_invites set revoked_at = now()
   where project_id = p_project_id and lower(email) = e and accepted_at is null and revoked_at is null;
  k := 'inv_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.project_invites(project_id, email, role, token_hash)
  values (p_project_id, e, p_role, encode(sha256(convert_to(k, 'UTF8')), 'hex'))
  returning id into rid;
  insert into public.activity_logs(project_id, action, message, details)
  values (p_project_id, 'team', 'Invited ' || e || ' as ' || p_role, jsonb_build_object('email', e, 'role', p_role));
  return jsonb_build_object('id', rid, 'token', k);
end $$;

create or replace function public.revoke_project_invite(p_invite_id uuid)
returns void language sql volatile security definer
set search_path = ''
as $$
  update public.project_invites i set revoked_at = now()
   where i.id = p_invite_id and i.accepted_at is null and i.revoked_at is null and public.is_project_owner(i.project_id)
$$;

-- What a link holder may see before signing in: which review, who invited, for which email.
create or replace function public.invite_preview(p_token text)
returns jsonb language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'project_title', p.title, 'email', i.email, 'role', i.role,
    'invited_by', (select u.email from auth.users u where u.id = i.created_by),
    'status', case when i.revoked_at is not null then 'revoked' when i.accepted_at is not null then 'accepted'
                   when i.expires_at < now() then 'expired' else 'open' end,
    'project_id', case when i.accepted_at is not null then i.project_id end)
    from public.project_invites i join public.projects p on p.id = i.project_id
   where p_token like 'inv\_%' and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;

create or replace function public.accept_project_invite(p_token text)
returns uuid language plpgsql volatile security definer
set search_path = ''
as $$
declare
  inv public.project_invites;
  me uuid := (select auth.uid());
  my_email text := lower(coalesce((select u.email from auth.users u where u.id = (select auth.uid())), ''));
begin
  if me is null then
    raise exception 'Please sign in first' using errcode = '42501';
  end if;
  select * into inv from public.project_invites
   where p_token like 'inv\_%' and token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if not found or inv.revoked_at is not null then
    raise exception 'This invitation is no longer valid. Ask the project owner for a new link.' using errcode = 'P0002';
  end if;
  if inv.accepted_at is not null then
    if inv.accepted_by = me then return inv.project_id; end if;
    raise exception 'This invitation has already been used.' using errcode = 'P0001';
  end if;
  if inv.expires_at < now() then
    raise exception 'This invitation has expired. Ask the project owner for a new link.' using errcode = 'P0001';
  end if;
  if my_email <> lower(inv.email) then
    raise exception 'This invitation is for %. Sign in with that email address to accept it.', inv.email using errcode = '42501';
  end if;
  insert into public.project_members(project_id, user_id, role) values (inv.project_id, me, inv.role)
  on conflict (project_id, user_id) do update set role = excluded.role
   where public.project_members.role = 'viewer' and excluded.role = 'reviewer';
  update public.project_invites set accepted_at = now(), accepted_by = me where id = inv.id;
  insert into public.activity_logs(project_id, action, message, details)
  values (inv.project_id, 'team', my_email || ' joined the review as ' || inv.role, jsonb_build_object('email', my_email, 'role', inv.role));
  return inv.project_id;
end $$;

revoke all on function public.create_project_invite(uuid, text, text) from public, anon;
revoke all on function public.revoke_project_invite(uuid) from public, anon;
revoke all on function public.invite_preview(text) from public;
revoke all on function public.accept_project_invite(text) from public, anon;
grant execute on function public.create_project_invite(uuid, text, text) to authenticated;
grant execute on function public.revoke_project_invite(uuid) to authenticated;
grant execute on function public.invite_preview(text) to anon, authenticated;
grant execute on function public.accept_project_invite(text) to authenticated;
