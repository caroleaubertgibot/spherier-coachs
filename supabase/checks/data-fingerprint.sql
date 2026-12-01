-- Read-only. Run immediately before and after migration, with writes paused.
-- No note text, personal link or member identifier appears in the result.
begin read only;
set local statement_timeout = '30s';
set local time zone 'UTC';
select 'snapshots' as table_name, count(*) as rows, count(distinct client_id) as members,
  md5(coalesce(string_agg(md5(to_jsonb(s)::text), '' order by id), '')) as fingerprint
from public.snapshots s
union all
select 'notes', count(*), count(distinct client_id),
  md5(coalesce(string_agg(md5((to_jsonb(n) - 'revision')::text), '' order by id), ''))
from public.notes n;
commit;
