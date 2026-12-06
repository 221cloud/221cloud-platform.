-- Additive NEXUS restoration migration. Existing profiles and missions are preserved.
alter table public.missions
  add column if not exists brief text not null default '',
  add column if not exists metadata jsonb not null default '{}'::jsonb;

-- Keep the original content untouched; copy it into brief only for legacy rows
-- that have no brief yet, so the original text remains recoverable in both fields.
update public.missions
set brief = content
where brief = '' and content <> '';

create table if not exists public.mission_runs (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.missions(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  agent_id text not null,
  model text not null,
  output text not null,
  sources jsonb not null default '[]'::jsonb,
  search_query text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists mission_runs_owner_created_idx
  on public.mission_runs (created_by, created_at desc);

alter table public.mission_runs enable row level security;

drop policy if exists mission_runs_read_authenticated on public.mission_runs;
create policy mission_runs_read_authenticated
  on public.mission_runs for select to authenticated
  using ((select auth.uid()) is not null);

drop policy if exists mission_runs_insert_admin_or_editor on public.mission_runs;
create policy mission_runs_insert_admin_or_editor
  on public.mission_runs for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select public.current_nexus_role()) in ('administrateur', 'editeur')
  );

grant select, insert on public.mission_runs to authenticated;
grant update (brief, metadata, content, status) on public.missions to authenticated;

-- Accept both legacy spellings observed in existing NEXUS profiles.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('administrateur', 'editeur', 'editor', 'lecteur'));

drop policy if exists missions_insert_admin_or_editor on public.missions;
create policy missions_insert_admin_or_editor
  on public.missions for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select public.current_nexus_role()) in ('administrateur', 'editeur', 'editor')
  );

drop policy if exists missions_update_admin_or_editor on public.missions;
create policy missions_update_admin_or_editor
  on public.missions for update to authenticated
  using ((select public.current_nexus_role()) in ('administrateur', 'editeur', 'editor'))
  with check ((select public.current_nexus_role()) in ('administrateur', 'editeur', 'editor'));

drop policy if exists mission_runs_insert_admin_or_editor on public.mission_runs;
create policy mission_runs_insert_admin_or_editor
  on public.mission_runs for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select public.current_nexus_role()) in ('administrateur', 'editeur', 'editor')
  );

-- Admin-only member directory and role management. The functions expose no
-- password hashes or auth tokens and cannot be called by anonymous users.
create or replace function public.list_nexus_members()
returns table (id uuid, email text, full_name text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce((select public.current_nexus_role()), '') <> 'administrateur' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select u.id,
           coalesce(u.email, ''),
           coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', ''),
           coalesce(p.role, 'lecteur')
    from auth.users u
    left join public.profiles p on p.id = u.id
    order by coalesce(u.email, '');
end;
$$;

revoke all on function public.list_nexus_members() from public, anon;
grant execute on function public.list_nexus_members() to authenticated;

create or replace function public.set_nexus_member_role(target_id uuid, next_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
begin
  if actor_id is null or coalesce((select public.current_nexus_role()), '') <> 'administrateur' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if next_role not in ('administrateur', 'editeur', 'lecteur') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  if actor_id = target_id and next_role <> 'administrateur' then
    raise exception 'cannot demote yourself' using errcode = '23514';
  end if;
  if not exists (select 1 from auth.users where id = target_id) then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  insert into public.profiles (id, role)
  values (target_id, next_role)
  on conflict (id) do update set role = excluded.role;

  return jsonb_build_object('success', true, 'user_id', target_id, 'role', next_role);
end;
$$;

revoke all on function public.set_nexus_member_role(uuid, text) from public, anon;
grant execute on function public.set_nexus_member_role(uuid, text) to authenticated;
