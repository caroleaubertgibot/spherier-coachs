-- Additive, per-member barrier. Never revoke the lead magnet's general write rights.
begin;
do $$ begin
  if to_regclass('spherier_members.identity') is not null then raise exception 'Members destination cannot be a source'; end if;
end $$;
create schema if not exists spherier_handoff;
revoke all on schema spherier_handoff from public, anon, authenticated, service_role;
create table if not exists spherier_handoff.identity (
  singleton boolean primary key default true check(singleton),
  environment_id uuid not null unique,
  project_ref text not null check(project_ref ~ '^[a-z]{20}$'),
  kind text not null check(kind in ('legacy','staging'))
);
create table if not exists public.member_routes (
  source_id uuid primary key,
  target_id uuid not null unique,
  migration_id uuid not null unique,
  status text not null check(status in ('prepared','migrating','migrated','cancelled')),
  destination_origin text not null check(destination_origin='https://spherier.astraliscoaching.com'),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.member_routes enable row level security;
revoke all on public.member_routes from public, anon, authenticated, service_role;
grant select on public.member_routes to service_role;
create or replace function public.spherier_source_identity()
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('environmentId',environment_id,'projectRef',project_ref,'kind',kind) from spherier_handoff.identity where singleton;
$$;
revoke all on function public.spherier_source_identity() from public, anon, authenticated;
grant execute on function public.spherier_source_identity() to service_role;
create or replace function spherier_handoff.guard_write()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare id uuid;
begin
  for id in select distinct value from unnest(case when TG_OP='INSERT' then array[NEW.client_id]
    when TG_OP='DELETE' then array[OLD.client_id] else array[OLD.client_id,NEW.client_id] end) value order by value loop
    perform pg_advisory_xact_lock_shared(hashtextextended('spherier:handoff:'||id::text,0));
    if exists(select 1 from public.member_routes where source_id=id and status in ('migrating','migrated')) then
      raise exception 'Member migration: reopen the personal link' using errcode='55000';
    end if;
  end loop;
  if TG_OP='DELETE' then return OLD; else return NEW; end if;
end $$;
create or replace function spherier_handoff.lock_route()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('spherier:handoff:'||coalesce(NEW.source_id,OLD.source_id)::text,0));
  if TG_OP='DELETE' then return OLD; else NEW.updated_at=clock_timestamp(); return NEW; end if;
end $$;
drop trigger if exists member_route_lock on public.member_routes;
create trigger member_route_lock before insert or update or delete on public.member_routes
for each row execute function spherier_handoff.lock_route();
do $$ declare name text; begin
  foreach name in array array['snapshots','notes','journal_entries','tour_completions'] loop
    if to_regclass('public.'||name) is not null then
      execute format('drop trigger if exists member_handoff_guard on public.%I',name);
      execute format('create trigger member_handoff_guard before insert or update or delete on public.%I for each row execute function spherier_handoff.guard_write()',name);
    end if;
  end loop;
end $$;
revoke all on function spherier_handoff.guard_write(), spherier_handoff.lock_route() from public, anon, authenticated, service_role;
commit;
