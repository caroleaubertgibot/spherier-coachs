-- Additive metadata only. Existing assessments, notes and journal stay untouched.
begin;
create table if not exists public.tour_completions (
  client_id uuid primary key,
  completed_at timestamptz not null default clock_timestamp()
);
alter table public.tour_completions enable row level security;
revoke all on public.tour_completions from public, anon, authenticated, service_role;
grant select on public.tour_completions to service_role;

-- One permanent completion per member. Replays and retries keep the first date.
create or replace function public.complete_spherier_tour(p_client_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare saved public.tour_completions;
begin
  insert into public.tour_completions(client_id) values(p_client_id)
    on conflict(client_id) do nothing returning * into saved;
  if saved.client_id is null then
    select * into saved from public.tour_completions where client_id=p_client_id;
  end if;
  return jsonb_build_object('completed_at',saved.completed_at);
end $$;
revoke all on function public.complete_spherier_tour(uuid) from public;
grant execute on function public.complete_spherier_tour(uuid) to service_role;
commit;
