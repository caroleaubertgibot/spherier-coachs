-- Additive checkpoint idempotency. Existing rows and RPC signature stay unchanged.
begin;
create unique index if not exists snapshots_checkpoint_request
  on public.snapshots(client_id, (blob #>> '{checkpoint,id}'))
  where blob->>'kind' = 'checkpoint' and blob #>> '{checkpoint,id}' is not null;

create or replace function public.save_spherier_snapshot(
  p_client_id uuid, p_base_id uuid, p_libelle text, p_blob jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare current_row public.snapshots; saved public.snapshots; previous public.snapshots;
begin
  perform pg_advisory_xact_lock(hashtextextended('spherier.snapshot:' || p_client_id::text, 0));
  if p_blob->>'kind' = 'checkpoint' and p_blob #>> '{checkpoint,id}' is not null then
    select * into previous from public.snapshots where client_id = p_client_id
      and blob->>'kind' = 'checkpoint' and blob #>> '{checkpoint,id}' = p_blob #>> '{checkpoint,id}';
    if previous.id is not null then
      -- The API timestamps and vocabulary may differ on retry. The member's payload must not.
      if previous.libelle is distinct from p_libelle
        or (previous.blob - 'checkpoint') #- '{audit,maj}' is distinct from (p_blob - 'checkpoint') #- '{audit,maj}'
        or previous.blob #>> '{checkpoint,observation}' is distinct from p_blob #>> '{checkpoint,observation}' then
        return jsonb_build_object('reused', true);
      end if;
      return jsonb_build_object('snapshot', to_jsonb(previous));
    end if;
  end if;
  select * into current_row from public.snapshots
    where client_id = p_client_id and blob->>'referential_version' = p_blob->>'referential_version'
    order by cree_le desc, id desc limit 1;
  if current_row.id is distinct from p_base_id then
    return jsonb_build_object('conflict', true, 'current', to_jsonb(current_row));
  end if;
  insert into public.snapshots(client_id, libelle, blob, cree_le)
    values (p_client_id, p_libelle, p_blob, clock_timestamp()) returning * into saved;
  return jsonb_build_object('snapshot', to_jsonb(saved));
end $$;
revoke all on function public.save_spherier_snapshot(uuid, uuid, text, jsonb) from public;
grant execute on function public.save_spherier_snapshot(uuid, uuid, text, jsonb) to service_role;
commit;
