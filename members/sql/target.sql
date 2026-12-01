-- Members database ONLY. Kept outside general migrations to protect the lead magnet.
begin;
do $$ begin
  if to_regclass('spherier_recette.identity') is not null or to_regclass('spherier_handoff.identity') is not null then
    raise exception 'A staging or source database cannot become the members database';
  end if;
end $$;
create schema if not exists spherier_members;
revoke all on schema spherier_members from public, anon, authenticated, service_role;
create table if not exists spherier_members.identity (
  singleton boolean primary key default true check(singleton),
  environment_id uuid not null unique,
  project_ref text not null check(project_ref ~ '^[a-z]{20}$')
);
create table if not exists public.member_access (
  client_id uuid primary key,
  status text not null check(status in ('pending','active','suspended')),
  activated_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.member_access enable row level security;
revoke all on public.member_access from public, anon, authenticated, service_role;
grant select on public.member_access to service_role;
create table if not exists spherier_members.imports (
  migration_id uuid primary key,
  source_environment uuid not null,
  source_id uuid not null,
  target_id uuid not null unique,
  fingerprint jsonb not null,
  imported_at timestamptz not null default clock_timestamp(),
  activated_at timestamptz,
  unique(source_environment, source_id)
);
create or replace function public.spherier_members_identity()
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('environmentId',environment_id,'projectRef',project_ref) from spherier_members.identity where singleton;
$$;
revoke all on function public.spherier_members_identity() from public, anon, authenticated;
grant execute on function public.spherier_members_identity() to service_role;

-- An API request already accepted by the HTTP guard must still see suspension.
create or replace function spherier_members.guard_write()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare id uuid;
begin
  if current_setting('spherier.migration_admin',true) = 'on'
    and coalesce(current_setting('role',true),'none') not in ('service_role','anon','authenticated') then
    if TG_OP='DELETE' then return OLD; else return NEW; end if;
  end if;
  for id in select distinct value from unnest(case when TG_OP='INSERT' then array[NEW.client_id]
    when TG_OP='DELETE' then array[OLD.client_id] else array[OLD.client_id,NEW.client_id] end) value order by value loop
    perform pg_advisory_xact_lock_shared(hashtextextended('spherier:access:'||id::text,0));
    if not exists(select 1 from public.member_access where client_id=id and status='active') then
      raise exception 'Member access unavailable' using errcode='42501';
    end if;
  end loop;
  if TG_OP='DELETE' then return OLD; else return NEW; end if;
end $$;
create or replace function spherier_members.lock_access()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('spherier:access:'||coalesce(NEW.client_id,OLD.client_id)::text,0));
  if TG_OP='DELETE' then return OLD; else NEW.updated_at=clock_timestamp(); return NEW; end if;
end $$;
drop trigger if exists member_access_lock on public.member_access;
create trigger member_access_lock before insert or update or delete on public.member_access
for each row execute function spherier_members.lock_access();
do $$ declare name text; begin
  foreach name in array array['snapshots','notes','journal_entries','tour_completions'] loop
    if to_regclass('public.'||name) is null then raise exception 'Missing members table'; end if;
    execute format('drop trigger if exists member_access_guard on public.%I',name);
    execute format('create trigger member_access_guard before insert or update or delete on public.%I for each row execute function spherier_members.guard_write()',name);
  end loop;
end $$;
revoke all on function spherier_members.guard_write(), spherier_members.lock_access() from public, anon, authenticated, service_role;
commit;
