-- Apply only in the controlled cutover, after backup and the RPC migrations.
-- Old server instances write directly to these tables; new ones use SECURITY
-- DEFINER functions. Revoking direct writes prevents a stale instance from
-- bypassing version checks. Reads and existing rows remain unchanged.
begin;
revoke insert, update, delete, truncate, references, trigger
  on public.snapshots, public.notes from public, anon, authenticated, service_role;
grant select on public.snapshots, public.notes to service_role;
commit;
