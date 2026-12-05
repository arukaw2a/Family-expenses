begin;
create table tracker_private.receipt_requests (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  id uuid not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  state text not null default 'processing',
  tokens integer not null,
  result jsonb,
  primary key (family_id, id)
);
create table tracker_private.receipt_limits (
  family_id uuid primary key references tracker_private.families(id) on delete cascade,
  remaining integer,
  expires_at timestamptz,
  retry_until timestamptz
);
alter table tracker_private.receipt_requests enable row level security;
alter table tracker_private.receipt_limits enable row level security;

create function public.receipt_scan_ledger(
  p_family uuid, p_action text, p_id uuid, p_fingerprint text, p_result jsonb,
  p_tokens integer, p_remaining integer, p_reset_seconds integer, p_retry_seconds integer,
  p_daily_requests integer, p_daily_tokens integer, p_reserve integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous tracker_private.receipt_requests%rowtype;
  limits tracker_private.receipt_limits%rowtype;
  used_requests integer;
  used_tokens integer;
  inflight integer;
  outcome text := 'status';
  response jsonb;
  samples jsonb;
  available_requests integer;
  available_tokens integer;
  oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('scans:' || p_family::text,0));
  delete from tracker_private.receipt_requests where family_id = p_family and created_at < now() - interval '24 hours';
  update tracker_private.receipt_requests set state = 'failed'
    where family_id = p_family and state = 'processing' and created_at < now() - interval '90 seconds';
  select * into previous from tracker_private.receipt_requests where family_id = p_family and id = p_id;

  if p_action = 'finish' and previous.state = 'processing' then
    update tracker_private.receipt_requests set
      state = case when p_result is not null then 'done' when p_retry_seconds is not null then 'limited' else 'failed' end,
      tokens = coalesce(p_tokens,tokens), result = p_result
    where family_id = p_family and id = p_id;
    insert into tracker_private.receipt_limits values (
      p_family, p_remaining, now() + make_interval(secs => p_reset_seconds), now() + make_interval(secs => p_retry_seconds)
    ) on conflict (family_id) do update set
      remaining = coalesce(excluded.remaining, receipt_limits.remaining),
      expires_at = coalesce(excluded.expires_at, receipt_limits.expires_at),
      retry_until = excluded.retry_until;
  end if;

  select * into limits from tracker_private.receipt_limits where family_id = p_family;
  select count(*) filter (where state <> 'limited'), coalesce(sum(tokens),0), count(*) filter (where state = 'processing'), min(created_at)
    into used_requests, used_tokens, inflight, oldest from tracker_private.receipt_requests where family_id = p_family;
  available_requests := greatest(0, least(p_daily_requests - used_requests,
    case when limits.expires_at > now() then limits.remaining - inflight else p_daily_requests end));
  available_tokens := greatest(0,p_daily_tokens - used_tokens);

  if p_action = 'claim' then
    if previous.state = 'limited' and previous.fingerprint = p_fingerprint
      and (limits.retry_until is null or limits.retry_until <= now()) then
      -- Groq refused the request before inference. Allow the same ticket to claim again.
      delete from tracker_private.receipt_requests where family_id = p_family and id = p_id;
      previous.id := null;
    end if;
    if previous.id is not null then
      if previous.fingerprint <> p_fingerprint then
        outcome := 'conflict';
      else
        outcome := previous.state;
        response := previous.result;
      end if;
    elsif available_requests = 0 or available_tokens < p_reserve then
      outcome := 'exhausted';
    elsif limits.retry_until > now() or inflight > 0 then
      outcome := 'waiting';
    else
      insert into tracker_private.receipt_requests (family_id,id,fingerprint,tokens) values(p_family,p_id,p_fingerprint,p_reserve);
      outcome := 'claimed';
      available_requests := available_requests - 1;
      available_tokens := available_tokens - p_reserve;
    end if;
  end if;

  select coalesce(jsonb_agg(tokens),'[]'::jsonb) into samples from
    (select tokens from tracker_private.receipt_requests where family_id = p_family and state = 'done'
      order by created_at desc limit 30) recent;
  return jsonb_build_object('state',outcome,'result',response,'requests',available_requests,
    'tokens',available_tokens,'samples',samples,'updatedAt',now(),
    'retryUntil',case when limits.retry_until > now() then limits.retry_until
      when inflight > 0 and outcome <> 'claimed' then now() + interval '4 seconds' end,
    'resetAt',greatest(oldest + interval '24 hours', limits.expires_at));
end;
$$;
revoke all on function public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer)
  from public, anon, authenticated;
grant execute on function public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer)
  to service_role;
commit;
