-- BATTAL NET Android push notification token registry
create table if not exists public.battal_fcm_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  token text not null,
  platform text not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint battal_fcm_tokens_owner_token_unique unique (owner_id, token)
);

alter table public.battal_fcm_tokens enable row level security;

drop policy if exists "Users manage their own BATTAL NET device tokens" on public.battal_fcm_tokens;
create policy "Users manage their own BATTAL NET device tokens"
on public.battal_fcm_tokens
for all
to authenticated
using (auth.uid() = owner_id)
with check (auth.uid() = owner_id);

grant select, insert, update, delete on public.battal_fcm_tokens to authenticated;
