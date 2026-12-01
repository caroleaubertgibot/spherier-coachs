-- Additive migration. Rehearse on an isolated database before deployment.
begin;
create table if not exists public.journal_entries (
  client_id uuid not null,
  id uuid not null,
  date_observation date not null,
  code text,
  texte text not null check (char_length(btrim(texte)) between 1 and 2000),
  competence_nom text,
  referential_version integer not null check (referential_version > 0),
  cree_le timestamptz not null default clock_timestamp(),
  primary key (client_id,id),
  check ((code is null and competence_nom is null) or
    (code is not null and char_length(code) between 1 and 64 and competence_nom is not null))
);
create index if not exists journal_client_date on public.journal_entries(client_id,date_observation desc,cree_le desc,id desc);
create index if not exists journal_client_code_date on public.journal_entries(client_id,code,date_observation desc,cree_le desc,id desc);
alter table public.journal_entries enable row level security;
revoke all on public.journal_entries from public, anon, authenticated, service_role;
grant select on public.journal_entries to service_role;

create or replace function public.add_spherier_journal_entry(
  p_client_id uuid,p_id uuid,p_date date,p_code text,p_text text,p_version integer,p_label text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare saved public.journal_entries;
begin
  insert into public.journal_entries(client_id,id,date_observation,code,texte,referential_version,competence_nom)
  values(p_client_id,p_id,p_date,p_code,btrim(p_text),p_version,p_label)
  on conflict(client_id,id) do nothing returning * into saved;
  if saved.id is null then
    select * into saved from public.journal_entries where client_id=p_client_id and id=p_id;
    if saved.date_observation is distinct from p_date or saved.code is distinct from p_code or saved.texte is distinct from btrim(p_text) then
      return jsonb_build_object('conflict',true);
    end if;
  end if;
  return jsonb_build_object('entry',to_jsonb(saved));
end $$;
revoke all on function public.add_spherier_journal_entry(uuid,uuid,date,text,text,integer,text) from public;
grant execute on function public.add_spherier_journal_entry(uuid,uuid,date,text,text,integer,text) to service_role;
commit;
