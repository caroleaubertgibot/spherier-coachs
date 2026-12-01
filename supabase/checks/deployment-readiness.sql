-- Read-only inventory. Inspect the output before applying migrations remotely.
begin read only;
set local statement_timeout = '30s';
select table_name,column_name,data_type,is_nullable,column_default
from information_schema.columns
where table_schema='public' and table_name in ('snapshots','notes','journal_entries','tour_completions')
order by table_name,ordinal_position;
select tablename,rowsecurity from pg_tables
where schemaname='public' and tablename in ('snapshots','notes','journal_entries','tour_completions') order by tablename;
select tablename,policyname,roles,cmd from pg_policies
where schemaname='public' and tablename in ('snapshots','notes','journal_entries','tour_completions');
select tablename,indexname,indexdef from pg_indexes
where schemaname='public' and tablename in ('snapshots','notes','journal_entries','tour_completions') order by tablename,indexname;
select c.relname as table_name,t.tgname as trigger_name,p.proname as function_name
from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('snapshots','notes') and not t.tgisinternal;
select blob->>'referential_version' as reference_version,count(*) as snapshots
from public.snapshots group by blob->>'referential_version' order by reference_version;
select routine_name,grantee,privilege_type from information_schema.routine_privileges
where routine_schema='public' and (routine_name like '%spherier%') order by routine_name,grantee;
select table_name,grantee,privilege_type from information_schema.table_privileges
where table_schema='public' and table_name in ('snapshots','notes','journal_entries','tour_completions')
  and grantee in ('PUBLIC','anon','authenticated','service_role') order by table_name,grantee,privilege_type;
commit;
