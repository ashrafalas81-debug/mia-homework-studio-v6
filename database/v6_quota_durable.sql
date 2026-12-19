-- MIA Homework Studio v6: durable service_role-only private quota storage
-- for app-wide hourly fixed windows and shared local-private daily buckets.
-- Keeps the legacy authenticated quota table and RPC contract. Apply after v6_quota.sql.

begin;

create table if not exists public.mia_private_quota (
  bucket_key text primary key,
  window_start timestamptz not null,
  requests integer not null default 0
);

alter table public.mia_private_quota enable row level security;

revoke all on public.mia_private_quota from public, anon, authenticated;
grant all on public.mia_private_quota to service_role;

create or replace function public.mia_take_window_quota(
  p_key text,
  p_limit integer,
  p_window_seconds integer,
  p_utc_day boolean default false
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_window_start timestamptz;
  n integer;
begin
  if p_limit <= 0 then
    return 0;
  end if;

  if p_utc_day then
    v_window_start := (date_trunc('day', v_now at time zone 'utc') at time zone 'utc');
  else
    v_window_start := v_now;
  end if;

  insert into public.mia_private_quota (bucket_key, window_start, requests)
  values (p_key, v_window_start, 1)
  on conflict (bucket_key) do update
  set
    window_start = case
      when (p_utc_day and public.mia_private_quota.window_start < v_window_start)
        or (not p_utc_day and public.mia_private_quota.window_start <= v_now - make_interval(secs => p_window_seconds))
      then v_window_start
      else public.mia_private_quota.window_start
    end,
    requests = case
      when (p_utc_day and public.mia_private_quota.window_start < v_window_start)
        or (not p_utc_day and public.mia_private_quota.window_start <= v_now - make_interval(secs => p_window_seconds))
      then 1
      else public.mia_private_quota.requests + 1
    end
  where
    (p_utc_day and public.mia_private_quota.window_start < v_window_start)
    or (not p_utc_day and public.mia_private_quota.window_start <= v_now - make_interval(secs => p_window_seconds))
    or public.mia_private_quota.requests < p_limit
  returning requests into n;

  return n;
end;
$$;

revoke all on function public.mia_take_window_quota(text, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.mia_take_window_quota(text, integer, integer, boolean) to service_role;

create or replace function public.mia_take_kind_quota(
  user_uuid uuid,
  kind text,
  daily_limit integer
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  if $3 is null or $3 <= 0 then
    return null;
  end if;

  insert into public.mia_daily_kind_quota (user_id, day, kind, requests)
  values ($1, (pg_catalog.timezone('UTC', pg_catalog.now()))::date, $2, 1)
  on conflict on constraint mia_daily_kind_quota_pkey
  do update
    set requests = public.mia_daily_kind_quota.requests + 1
    where public.mia_daily_kind_quota.requests < $3
  returning public.mia_daily_kind_quota.requests into n;

  return n;
end;
$$;

revoke all on function public.mia_take_kind_quota(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.mia_take_kind_quota(uuid, text, integer) to service_role;

commit;
