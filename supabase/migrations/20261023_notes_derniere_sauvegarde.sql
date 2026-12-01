-- Apply after 20260925_progression.sql, on an isolated preview first.
-- Last save received wins. Existing notes remain unchanged by this migration.
begin;

create or replace function public.save_spherier_note_v2(
  p_client_id uuid, p_code text, p_text text, p_base_revision bigint
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare current_row public.notes; saved public.notes;
begin
  perform pg_advisory_xact_lock(hashtextextended('spherier.note:' || p_client_id::text || ':' || p_code, 0));
  select * into current_row from public.notes where client_id = p_client_id and code = p_code;
  -- A repeated request for exactly the same text is already satisfied.
  if current_row.id is not null and current_row.texte = p_text then
    return jsonb_build_object('note', to_jsonb(current_row));
  end if;
  insert into public.notes(client_id, code, texte, revision, maj_le)
    values(p_client_id, p_code, p_text, 1, clock_timestamp())
    on conflict (client_id, code) do update set texte = excluded.texte,
      revision = notes.revision + 1, maj_le = clock_timestamp()
    returning * into saved;
  return jsonb_build_object('note', to_jsonb(saved));
end $$;

revoke all on function public.save_spherier_note_v2(uuid, text, text, bigint) from public;
grant execute on function public.save_spherier_note_v2(uuid, text, text, bigint) to service_role;
commit;
