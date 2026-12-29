create table if not exists public.battal_portal_visitors (
  owner_id uuid not null references auth.users(id) on delete cascade,
  visitor_id uuid not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  visit_count integer not null default 1 check (visit_count > 0),
  primary key (owner_id, visitor_id)
);
alter table public.battal_portal_visitors enable row level security;
revoke all on public.battal_portal_visitors from anon, authenticated;
drop policy if exists "owner reads own portal visitor stats" on public.battal_portal_visitors;
create policy "owner reads own portal visitor stats"
on public.battal_portal_visitors for select to authenticated
using (owner_id = auth.uid());

create or replace function public.battal_record_portal_visit(p_owner_id uuid, p_visitor_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare total_visits bigint;
declare unique_visitors bigint;
begin
  if p_owner_id is null or p_visitor_id is null then raise exception 'invalid_visit'; end if;
  if not exists (select 1 from public.battal_workspace w where w.owner_id = p_owner_id) then raise exception 'workspace_not_found'; end if;
  insert into public.battal_portal_visitors(owner_id, visitor_id) values (p_owner_id, p_visitor_id)
  on conflict (owner_id, visitor_id) do update
    set last_seen_at = now(), visit_count = public.battal_portal_visitors.visit_count + 1;
  select coalesce(sum(visit_count),0), count(*) into total_visits, unique_visitors
    from public.battal_portal_visitors where owner_id = p_owner_id;
  return jsonb_build_object('ok', true, 'visits', total_visits, 'visitors', unique_visitors);
end; $$;
revoke all on function public.battal_record_portal_visit(uuid,uuid) from public;
grant execute on function public.battal_record_portal_visit(uuid,uuid) to anon, authenticated;

create or replace function public.battal_get_portal_stats()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare total_visits bigint;
declare unique_visitors bigint;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  select coalesce(sum(visit_count),0), count(*) into total_visits, unique_visitors
    from public.battal_portal_visitors where owner_id = auth.uid();
  return jsonb_build_object('ok', true, 'visits', total_visits, 'visitors', unique_visitors);
end; $$;
revoke all on function public.battal_get_portal_stats() from public;
grant execute on function public.battal_get_portal_stats() to authenticated;
