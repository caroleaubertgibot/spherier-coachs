-- Optional administrative provenance for imports from a dated JSON archive.
-- Does not freeze a source, install routing, or change application tables/rights.
begin;
do $$ begin
  if to_regclass('spherier_members.identity') is null
    or to_regclass('spherier_recette.identity') is not null
    or to_regclass('spherier_handoff.identity') is not null then
    raise exception 'Members destination required for archive imports';
  end if;
end $$;
create table if not exists spherier_members.archive_imports (
  import_id uuid primary key,
  source_project_ref text not null check(source_project_ref ~ '^[a-z]{20}$'),
  source_id uuid not null,
  target_id uuid not null unique references public.member_access(client_id),
  archive_sha256 text not null check(archive_sha256 ~ '^[a-f0-9]{64}$'),
  archive_exported_at timestamptz not null,
  import_mode text not null default 'archive' check(import_mode='archive'),
  source_writes_fenced boolean not null default false check(not source_writes_fenced),
  source_links_routed boolean not null default false check(not source_links_routed),
  fingerprint jsonb not null,
  imported_at timestamptz not null default clock_timestamp(),
  activated_at timestamptz,
  unique(source_project_ref,source_id)
);
revoke all on spherier_members.archive_imports from public, anon, authenticated, service_role;
commit;
