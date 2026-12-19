-- Automatic backups (snapshots) of each review's work, kept in the database.
-- A snapshot holds everything people decide or write in a review: final and
-- per-reviewer screening decisions with reasons, conflict flags, notes,
-- duplicate and full-text status, tags on records, extractions, risk-of-bias
-- appraisals, agreed finals and project settings (forms, keywords, …).
-- Bibliographic records themselves are not copied: they do not change after
-- import, and records imported after a snapshot are kept on restore.
--
-- auto_snapshot() runs when someone opens a review: at most one a day, only
-- if something changed, keeping the 14 most recent. The owner can restore any
-- snapshot; the state just before is saved first, so a restore can be undone.
-- The snapshot contents are not readable directly (they include every
-- reviewer's decisions); download is refused while blind screening is on.

create table if not exists public.project_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('auto', 'manual', 'before_restore')),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  summary jsonb not null default '{}'::jsonb,
  data jsonb not null
);
create index if not exists project_snapshots_project_idx on public.project_snapshots(project_id, created_at desc);
alter table public.project_snapshots enable row level security;
drop policy if exists project_snapshots_member_select on public.project_snapshots;
create policy project_snapshots_member_select on public.project_snapshots for select to authenticated
  using (project_id in (select public.my_project_ids()));
revoke all on public.project_snapshots from anon, authenticated;
grant select (id, project_id, kind, created_at, created_by, summary) on public.project_snapshots to authenticated;

create or replace function public.take_project_snapshot(p_project_id uuid, p_kind text)
returns uuid language plpgsql volatile security definer
set search_path = ''
as $$
declare
  d jsonb;
  rid uuid;
begin
  select jsonb_build_object(
    'version', 1,
    'refs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'ta', r.title_abstract_decision, 'ta_reason', r.title_abstract_exclusion_reason, 'ta_at', r.title_abstract_screened_at,
        'ft', r.full_text_decision, 'ft_reason', r.full_text_exclusion_reason, 'ft_at', r.full_text_screened_at,
        'ta_conflict', r.title_abstract_conflict, 'ft_conflict', r.full_text_conflict, 'ta_resolved', r.title_abstract_resolved, 'ft_resolved', r.full_text_resolved,
        'notes', r.notes, 'dup', r.duplicate_status, 'fts', r.full_text_status))
      from public.study_references r where r.project_id = p_project_id), '[]'::jsonb),
    'votes', coalesce((select jsonb_agg(to_jsonb(x)) from public.reviewer_decisions x where x.project_id = p_project_id), '[]'::jsonb),
    'ref_tags', coalesce((select jsonb_agg(to_jsonb(x)) from public.reference_tags x where x.project_id = p_project_id), '[]'::jsonb),
    'extractions', coalesce((select jsonb_agg(to_jsonb(x)) from public.extractions x where x.project_id = p_project_id), '[]'::jsonb),
    'finals', coalesce((select jsonb_agg(to_jsonb(x)) from public.extraction_final x where x.project_id = p_project_id), '[]'::jsonb),
    'settings', (select s.settings from public.project_settings s where s.project_id = p_project_id))
  into d;
  insert into public.project_snapshots(project_id, kind, data, summary)
  values (p_project_id, p_kind, d, jsonb_build_object(
    'records', jsonb_array_length(d->'refs'),
    'screened', (select count(*) from jsonb_array_elements(d->'refs') e where e->>'ta' is not null),
    'votes', jsonb_array_length(d->'votes'),
    'extractions', jsonb_array_length(d->'extractions'),
    'finals', jsonb_array_length(d->'finals')))
  returning id into rid;
  return rid;
end $$;
revoke all on function public.take_project_snapshot(uuid, text) from public, anon, authenticated;

-- Called when someone opens a review: a daily snapshot if anything changed.
create or replace function public.auto_snapshot(p_project_id uuid)
returns uuid language plpgsql volatile security definer
set search_path = ''
as $$
declare
  last_at timestamptz;
  rid uuid;
begin
  if p_project_id not in (select public.my_project_ids()) then return null; end if;
  select max(created_at) into last_at from public.project_snapshots where project_id = p_project_id;
  if last_at is not null and last_at > now() - interval '20 hours' then return null; end if;
  if last_at is not null and not exists (select 1 from public.activity_logs a where a.project_id = p_project_id and a.created_at > last_at and a.action <> 'backup') then
    return null;
  end if;
  if not exists (select 1 from public.study_references where project_id = p_project_id) then return null; end if;
  rid := public.take_project_snapshot(p_project_id, 'auto');
  delete from public.project_snapshots where id in (
    select id from public.project_snapshots where project_id = p_project_id and kind = 'auto' order by created_at desc offset 14);
  return rid;
end $$;

create or replace function public.snapshot_now(p_project_id uuid)
returns uuid language plpgsql volatile security definer
set search_path = ''
as $$
declare rid uuid;
begin
  if not exists (select 1 from public.project_members m where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role <> 'viewer') then
    raise exception 'Only the review team can make backups' using errcode = '42501';
  end if;
  if (select count(*) from public.project_snapshots where project_id = p_project_id and kind = 'manual') >= 30 then
    delete from public.project_snapshots where id = (select id from public.project_snapshots where project_id = p_project_id and kind = 'manual' order by created_at limit 1);
  end if;
  rid := public.take_project_snapshot(p_project_id, 'manual');
  insert into public.activity_logs(project_id, action, message) values (p_project_id, 'backup', 'Made a backup');
  return rid;
end $$;

-- The snapshot as JSON for download (owner only; not while blind screening is on).
create or replace function public.snapshot_data(p_snapshot_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare s public.project_snapshots;
begin
  select * into s from public.project_snapshots where id = p_snapshot_id;
  if not found or not public.is_project_owner(s.project_id) then
    raise exception 'Backup not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.project_settings ps where ps.project_id = s.project_id and ps.screening_mode = 'dual' and ps.blind) then
    raise exception 'Backups cannot be downloaded while blind screening is on, because they contain every reviewer''s decisions.' using errcode = '42501';
  end if;
  return jsonb_build_object('format', 'screenlab-snapshot', 'project_id', s.project_id, 'created_at', s.created_at, 'kind', s.kind, 'summary', s.summary, 'data', s.data);
end $$;

-- Put a review's work back as it was at the snapshot (owner only).
create or replace function public.restore_snapshot(p_snapshot_id uuid)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare
  s public.project_snapshots;
  p uuid;
  saved uuid;
begin
  select * into s from public.project_snapshots where id = p_snapshot_id;
  if not found or not public.is_project_owner(s.project_id) then
    raise exception 'Only the project owner can restore a backup' using errcode = '42501';
  end if;
  p := s.project_id;
  saved := public.take_project_snapshot(p, 'before_restore');

  update public.study_references r set
    title_abstract_decision = e->>'ta', title_abstract_exclusion_reason = e->>'ta_reason', title_abstract_screened_at = (e->>'ta_at')::timestamptz,
    full_text_decision = e->>'ft', full_text_exclusion_reason = e->>'ft_reason', full_text_screened_at = (e->>'ft_at')::timestamptz,
    title_abstract_conflict = coalesce((e->>'ta_conflict')::boolean, false), full_text_conflict = coalesce((e->>'ft_conflict')::boolean, false),
    title_abstract_resolved = coalesce((e->>'ta_resolved')::boolean, false), full_text_resolved = coalesce((e->>'ft_resolved')::boolean, false),
    notes = e->>'notes', duplicate_status = coalesce(e->>'dup', r.duplicate_status), full_text_status = coalesce(e->>'fts', r.full_text_status)
  from jsonb_array_elements(s.data->'refs') e
  where r.project_id = p and r.id = (e->>'id')::uuid;

  delete from public.reviewer_decisions where project_id = p;
  insert into public.reviewer_decisions
  select (jsonb_populate_record(null::public.reviewer_decisions, e)).*
    from jsonb_array_elements(s.data->'votes') e
   where exists (select 1 from public.study_references r where r.id = (e->>'reference_id')::uuid and r.project_id = p)
     and exists (select 1 from auth.users u where u.id = (e->>'reviewer_id')::uuid);

  delete from public.reference_tags where project_id = p;
  insert into public.reference_tags
  select (jsonb_populate_record(null::public.reference_tags, e)).*
    from jsonb_array_elements(s.data->'ref_tags') e
   where exists (select 1 from public.study_references r where r.id = (e->>'reference_id')::uuid and r.project_id = p)
     and exists (select 1 from public.tags t where t.id = (e->>'tag_id')::uuid and t.project_id = p);

  delete from public.extractions where project_id = p;
  insert into public.extractions
  select (jsonb_populate_record(null::public.extractions, e)).*
    from jsonb_array_elements(s.data->'extractions') e
   where exists (select 1 from public.study_references r where r.id = (e->>'reference_id')::uuid and r.project_id = p)
     and exists (select 1 from auth.users u where u.id = (e->>'reviewer_id')::uuid);

  delete from public.extraction_final where project_id = p;
  insert into public.extraction_final
  select (jsonb_populate_record(null::public.extraction_final, e)).*
    from jsonb_array_elements(s.data->'finals') e
   where exists (select 1 from public.study_references r where r.id = (e->>'reference_id')::uuid and r.project_id = p);

  if s.data ? 'settings' and s.data->'settings' is not null and jsonb_typeof(s.data->'settings') = 'object' then
    update public.project_settings set settings = s.data->'settings' where project_id = p;
  end if;

  insert into public.activity_logs(project_id, action, message, details)
  values (p, 'backup', 'Restored the backup from ' || to_char(s.created_at at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
          jsonb_build_object('snapshot', s.id, 'saved_before', saved));
  return jsonb_build_object('saved_before', saved);
end $$;

revoke all on function public.auto_snapshot(uuid) from public, anon;
revoke all on function public.snapshot_now(uuid) from public, anon;
revoke all on function public.snapshot_data(uuid) from public, anon;
revoke all on function public.restore_snapshot(uuid) from public, anon;
grant execute on function public.auto_snapshot(uuid) to authenticated;
grant execute on function public.snapshot_now(uuid) to authenticated;
grant execute on function public.snapshot_data(uuid) to authenticated;
grant execute on function public.restore_snapshot(uuid) to authenticated;
