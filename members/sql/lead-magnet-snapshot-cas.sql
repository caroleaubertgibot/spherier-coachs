-- Prepared migration. Apply only after the documented source checks and backup.
-- Historical lead magnet only. Do not include in the members migration bundle.
-- Preconditions outside SQL:
-- 1. Confirm the source database identity with an authorized SQL connection.
-- 2. Capture schema, owners, table/column grants, role memberships, triggers and
--    every callable SECURITY DEFINER function that can write snapshots.
--    An existing privileged writer is a blocker until reviewed and closed.
-- 3. Complete and restore-test a private source backup; freeze the matching
--    JS package and approve the cutover window. Keep prospect emails/notes live.
-- 4. The new reader must filter referential_version in SQL and order by
--    cree_le DESC, id DESC. The browser must send base_snapshot_id explicitly.
-- This one-shot migration intentionally fails on an existing function/index.
-- A repeated installation requires checking the prior installation receipt.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.snapshots') is null
     or to_regclass('public.notes') is null then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_schema_missing';
  end if;
  if to_regnamespace('spherier_members') is not null
     or to_regnamespace('spherier_recette') is not null then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_wrong_product';
  end if;
  if current_user in ('service_role', 'anon', 'authenticated') then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_admin_required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_isolation_invalid';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.snapshots'::regclass
                 and relkind = 'r' and relrowsecurity) then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_table_unexpected';
  end if;
end $$;

-- Wait for earlier table users, then hold the write boundary through COMMIT.
-- A lock/statement timeout aborts the transaction instead of partially applying it.
lock table public.snapshots in access exclusive mode;

create index legacy_snapshots_client_version_recent
  on public.snapshots(client_id, (blob->>'referential_version'), cree_le desc, id desc);
create index legacy_snapshots_client_version_save_recent
  on public.snapshots(client_id, (blob->>'referential_version'), (blob->>'client_save_id'), cree_le desc, id desc);

-- Both scalar subqueries share this single SQL statement's MVCC snapshot.
-- STABLE also preserves the calling statement's snapshot if it had to wait
-- before invoking the function. Never split the head and proof into HTTP reads.
create function public.read_spherier_legacy_snapshot(
  p_client_id uuid,
  p_reference_version integer,
  p_client_save_id uuid default null
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'snapshot', (
      select to_jsonb(s) from public.snapshots s
      where s.client_id = p_client_id
        and s.blob->>'referential_version' = p_reference_version::text
      order by s.cree_le desc, s.id desc limit 1
    ),
    'acknowledged', (
      select to_jsonb(s) from public.snapshots s
      where p_client_save_id is not null
        and s.client_id = p_client_id
        and s.blob->>'referential_version' = p_reference_version::text
        and s.blob->>'client_save_id' = p_client_save_id::text
      order by s.cree_le desc, s.id desc limit 1
    )
  );
$$;

revoke all on function public.read_spherier_legacy_snapshot(uuid,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.read_spherier_legacy_snapshot(uuid,integer,uuid)
  to service_role;

create function public.save_spherier_legacy_snapshot(
  p_client_id uuid,
  p_base_snapshot_id uuid,
  p_libelle text,
  p_blob jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  current_row public.snapshots;
  saved public.snapshots;
  wall_time timestamptz;
  last_time timestamptz;
  saved_time timestamptz;
begin
  if p_client_id is null or p_blob is null
     or jsonb_typeof(p_blob) <> 'object'
     or jsonb_typeof(p_blob->'referential_version') is distinct from 'number'
     or (p_blob->>'referential_version') !~ '^[1-9][0-9]{0,8}$' then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_payload_invalid';
  end if;
  -- READ COMMITTED gives this statement a fresh view after the advisory wait.
  -- REPEATABLE READ could retain an obsolete view while holding the same lock.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_isolation_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('spherier.snapshot:' || p_client_id::text, 0));
  select * into current_row
    from public.snapshots
    where client_id = p_client_id
      and blob->>'referential_version' = p_blob->>'referential_version'
    order by cree_le desc, id desc limit 1;

  if current_row.id is distinct from p_base_snapshot_id then
    return jsonb_build_object('conflict', true, 'current',
      case when current_row.id is null then null else to_jsonb(current_row) end);
  end if;

  wall_time := clock_timestamp();
  -- All versions share the audit lock. Advance beyond every existing timestamp
  -- for this audit, not merely the matching referential version.
  select max(cree_le) into last_time from public.snapshots where client_id = p_client_id;
  if last_time is not null and
     (not isfinite(last_time) or last_time > wall_time + interval '5 minutes') then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_clock_invalid';
  end if;
  saved_time := greatest(wall_time, last_time + interval '1 microsecond');

  insert into public.snapshots(client_id, libelle, blob, cree_le)
    values(p_client_id, p_libelle, p_blob, saved_time)
    returning * into saved;
  return jsonb_build_object('conflict', false, 'snapshot', to_jsonb(saved));
end $$;

revoke all on function public.save_spherier_legacy_snapshot(uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_spherier_legacy_snapshot(uuid,uuid,text,jsonb)
  to service_role;

-- Table grants and column grants are independent. Close both. Do not touch notes.
revoke insert, update, delete, truncate, references, trigger
  on table public.snapshots from public, anon, authenticated, service_role;
do $$
declare col record;
begin
  for col in select attname from pg_attribute
             where attrelid = 'public.snapshots'::regclass
               and attnum > 0 and not attisdropped loop
    execute format('revoke insert (%I), update (%I), references (%I) on table public.snapshots from public, anon, authenticated, service_role',
                   col.attname, col.attname, col.attname);
  end loop;
end $$;

-- Effective checks detect privileges inherited from another role, table owners,
-- superuser API roles and forgotten column grants. Abort rather than changing
-- unrelated roles or widening the migration to other applications.
do $$
declare api_role text; col record;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(api_role, 'public.snapshots',
                           'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception using errcode = 'P0001', message = 'legacy_snapshot_direct_write_still_allowed';
    end if;
    for col in select attname from pg_attribute
               where attrelid = 'public.snapshots'::regclass
                 and attnum > 0 and not attisdropped loop
      if has_column_privilege(api_role, 'public.snapshots', col.attname, 'INSERT,UPDATE,REFERENCES') then
        raise exception using errcode = 'P0001', message = 'legacy_snapshot_column_write_still_allowed';
      end if;
    end loop;
  end loop;
  if not has_table_privilege('service_role', 'public.snapshots', 'SELECT') then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_read_unavailable';
  end if;
  if has_function_privilege('anon', 'public.save_spherier_legacy_snapshot(uuid,uuid,text,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.save_spherier_legacy_snapshot(uuid,uuid,text,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.read_spherier_legacy_snapshot(uuid,integer,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.read_spherier_legacy_snapshot(uuid,integer,uuid)', 'EXECUTE') then
    raise exception using errcode = 'P0001', message = 'legacy_snapshot_rpc_exposed';
  end if;
end $$;

commit;

-- Rollback after activation: retain this write boundary and deploy a compatible
-- RPC client, or temporarily refuse snapshot writes. Never reopen blind INSERT
-- merely to run an old JS package. No existing row is changed by this migration.
