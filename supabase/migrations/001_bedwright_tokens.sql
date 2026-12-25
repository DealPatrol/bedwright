-- Bedwright accounts, tokens and photo-to-3D jobs.
-- Run once in the Supabase SQL editor (or `supabase db push`). Safe to run again.

create table if not exists public.bw_wallets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tokens integer not null default 0 check (tokens >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bw_ledger (
  id bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  delta integer not null,
  reason text not null,
  ref text,
  created_at timestamptz not null default now()
);
create unique index if not exists bw_ledger_ref_key on public.bw_ledger (ref) where ref is not null;
create index if not exists bw_ledger_user_idx on public.bw_ledger (user_id, created_at desc);

create table if not exists public.bw_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  chat_messages integer not null default 0,
  primary key (user_id, day)
);

create table if not exists public.bw_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  model text not null,
  quality text not null,
  tokens integer not null,
  name text,
  status text not null default 'queued',
  fal_request_id text,
  status_url text,
  response_url text,
  result jsonb,
  error text,
  refunded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bw_jobs_user_idx on public.bw_jobs (user_id, created_at desc);

alter table public.bw_wallets enable row level security;
alter table public.bw_ledger enable row level security;
alter table public.bw_usage enable row level security;
alter table public.bw_jobs enable row level security;

-- People can read their own rows from the app; every change goes through the server functions below.
drop policy if exists bw_wallets_read on public.bw_wallets;
create policy bw_wallets_read on public.bw_wallets for select using (auth.uid() = user_id);
drop policy if exists bw_ledger_read on public.bw_ledger;
create policy bw_ledger_read on public.bw_ledger for select using (auth.uid() = user_id);
drop policy if exists bw_jobs_read on public.bw_jobs;
create policy bw_jobs_read on public.bw_jobs for select using (auth.uid() = user_id);

-- Welcome tokens, once per account.
create or replace function public.bw_ensure_wallet(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare t integer;
begin
  insert into bw_wallets (user_id, tokens) values (p_user, 0) on conflict (user_id) do nothing;
  insert into bw_ledger (user_id, delta, reason, ref) values (p_user, 10, 'welcome', 'welcome:' || p_user)
    on conflict do nothing;
  if found then update bw_wallets set tokens = tokens + 10, updated_at = now() where user_id = p_user; end if;
  select tokens into t from bw_wallets where user_id = p_user;
  return t;
end $$;

create or replace function public.bw_wallet(p_user uuid) returns json
language plpgsql security definer set search_path = public as $$
declare t integer; c integer;
begin
  t := bw_ensure_wallet(p_user);
  select chat_messages into c from bw_usage where user_id = p_user and day = (now() at time zone 'utc')::date;
  return json_build_object('tokens', t, 'chat_today', coalesce(c, 0));
end $$;

-- Takes tokens, or fails with not_enough_tokens. A ref can only be charged once.
create or replace function public.bw_spend(p_user uuid, p_amount integer, p_reason text, p_ref text) returns integer
language plpgsql security definer set search_path = public as $$
declare t integer;
begin
  perform bw_ensure_wallet(p_user);
  update bw_wallets set tokens = tokens - p_amount, updated_at = now()
    where user_id = p_user and tokens >= p_amount returning tokens into t;
  if not found then raise exception 'not_enough_tokens'; end if;
  insert into bw_ledger (user_id, delta, reason, ref) values (p_user, -p_amount, p_reason, p_ref);
  return t;
end $$;

-- Adds tokens (purchase or refund). The same ref is never credited twice.
create or replace function public.bw_credit(p_user uuid, p_amount integer, p_reason text, p_ref text) returns integer
language plpgsql security definer set search_path = public as $$
declare t integer;
begin
  perform bw_ensure_wallet(p_user);
  insert into bw_ledger (user_id, delta, reason, ref) values (p_user, p_amount, p_reason, p_ref) on conflict do nothing;
  if found then update bw_wallets set tokens = tokens + p_amount, updated_at = now() where user_id = p_user; end if;
  select tokens into t from bw_wallets where user_id = p_user;
  return t;
end $$;

-- Counts one helper message. The first p_free each day are free; after that each costs p_cost tokens.
create or replace function public.bw_chat_tick(p_user uuid, p_free integer, p_cost integer) returns json
language plpgsql security definer set search_path = public as $$
declare c integer; t integer;
begin
  t := bw_ensure_wallet(p_user);
  insert into bw_usage (user_id) values (p_user) on conflict (user_id, day) do nothing;
  select chat_messages into c from bw_usage where user_id = p_user and day = (now() at time zone 'utc')::date for update;
  if c >= p_free then
    update bw_wallets set tokens = tokens - p_cost, updated_at = now() where user_id = p_user and tokens >= p_cost returning tokens into t;
    if not found then raise exception 'not_enough_tokens'; end if;
    insert into bw_ledger (user_id, delta, reason) values (p_user, -p_cost, 'helper_chat');
  end if;
  update bw_usage set chat_messages = chat_messages + 1 where user_id = p_user and day = (now() at time zone 'utc')::date;
  return json_build_object('tokens', t, 'chat_today', c + 1);
end $$;

-- Only the server (service key) may call these.
revoke all on function public.bw_ensure_wallet(uuid) from public, anon, authenticated;
revoke all on function public.bw_wallet(uuid) from public, anon, authenticated;
revoke all on function public.bw_spend(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.bw_credit(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.bw_chat_tick(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.bw_ensure_wallet(uuid) to service_role;
grant execute on function public.bw_wallet(uuid) to service_role;
grant execute on function public.bw_spend(uuid, integer, text, text) to service_role;
grant execute on function public.bw_credit(uuid, integer, text, text) to service_role;
grant execute on function public.bw_chat_tick(uuid, integer, integer) to service_role;
