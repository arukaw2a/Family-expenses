-- Adaptive forecast of the daily photo limit.
--  * receipt_history keeps only numbers about each recognition attempt for 120 days: no receipt content.
--    The forecast learns the cost of a photo from it; receipt_requests stays the 24-hour budget window.
--  * The reservation charged at claim grows to the most expensive measured attempt of the last 30 days,
--    so the last scan the forecast promises can always start.
--  * A daily limit reported by Groq (429 on tokens or requests per day) blocks claims until its retry time.
--  * The ledger returns the attempts for the cost model and the moments the 24-hour window releases budget,
--    with signed headroom: a scan can cost more than was left, and that debt must not vanish from the forecast.
--  * p_usage has a default and the answer keeps `samples`, so the Edge Function deployed before this migration
--    keeps working until the new one is deployed.
begin;
create table tracker_private.receipt_history (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  id uuid not null,
  created_at timestamptz not null,
  outcome text not null check (outcome in ('done','unreadable','failed','limited')),
  tokens integer not null check (tokens >= 0),
  prompt_tokens integer check (prompt_tokens >= 0),
  completion_tokens integer check (completion_tokens >= 0),
  image_bytes integer check (image_bytes >= 0),
  items integer check (items >= 0),
  primary key (family_id, id)
);
create index receipt_history_recent on tracker_private.receipt_history (family_id, created_at desc);
alter table tracker_private.receipt_history enable row level security;
-- Finished attempts of the current 24-hour window seed the history, so the forecast starts from real costs.
insert into tracker_private.receipt_history (family_id, id, created_at, outcome, tokens)
  select family_id, id, created_at, state, tokens from tracker_private.receipt_requests
  where state in ('done','failed','limited')
on conflict do nothing;
alter table tracker_private.receipt_limits add column blocked_until timestamptz;

drop function public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer);

create function public.receipt_scan_ledger(
  p_family uuid, p_action text, p_id uuid, p_fingerprint text, p_result jsonb,
  p_tokens integer, p_remaining integer, p_reset_seconds integer, p_retry_seconds integer,
  p_daily_requests integer, p_daily_tokens integer, p_reserve integer, p_usage jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous tracker_private.receipt_requests%rowtype;
  limits tracker_private.receipt_limits%rowtype;
  used_requests integer;
  used_tokens integer;
  inflight integer;
  outcome text := 'status';
  final_state text;
  response jsonb;
  attempts jsonb;
  releases jsonb;
  samples jsonb;
  request_headroom integer;
  token_headroom integer;
  available_requests integer;
  available_tokens integer;
  oldest timestamptz;
  reserve integer;
  blocked boolean;
  usage jsonb := coalesce(p_usage, '{}'::jsonb);
begin
  perform pg_advisory_xact_lock(hashtextextended('scans:' || p_family::text,0));
  -- An attempt that never finished keeps its reservation charged and is remembered as failed. This runs before
  -- the 24-hour cleanup, so an attempt nobody looked at for a day still reaches the history.
  with stale as (
    update tracker_private.receipt_requests set state = 'failed'
      where family_id = p_family and state = 'processing' and created_at < now() - interval '90 seconds'
      returning id, created_at, tokens
  )
  insert into tracker_private.receipt_history (family_id, id, created_at, outcome, tokens)
    select p_family, id, created_at, 'failed', tokens from stale
  on conflict (family_id, id) do update set
    created_at = excluded.created_at, outcome = excluded.outcome, tokens = excluded.tokens,
    prompt_tokens = null, completion_tokens = null, image_bytes = null, items = null;
  delete from tracker_private.receipt_requests where family_id = p_family and created_at < now() - interval '24 hours';
  delete from tracker_private.receipt_history where family_id = p_family and created_at < now() - interval '120 days';
  select * into previous from tracker_private.receipt_requests where family_id = p_family and id = p_id;

  if p_action = 'finish' and previous.state = 'processing' then
    -- Groq refused before inference (a pause or a daily limit): nothing was spent and no request was used.
    final_state := case when p_result is not null then 'done'
      when p_retry_seconds is not null or (usage->>'daily')::boolean is true then 'limited' else 'failed' end;
    update tracker_private.receipt_requests set
      state = final_state, tokens = coalesce(p_tokens,tokens), result = p_result
    where family_id = p_family and id = p_id;
    insert into tracker_private.receipt_history
      (family_id, id, created_at, outcome, tokens, prompt_tokens, completion_tokens, image_bytes, items)
    values (
      p_family, p_id, previous.created_at,
      case when final_state = 'failed' and (usage->>'unreadable')::boolean is true then 'unreadable' else final_state end,
      coalesce(p_tokens, previous.tokens),
      (usage->>'promptTokens')::integer, (usage->>'completionTokens')::integer,
      (usage->>'imageBytes')::integer, (usage->>'items')::integer
    ) on conflict (family_id, id) do update set
      created_at = excluded.created_at, outcome = excluded.outcome, tokens = excluded.tokens,
      prompt_tokens = excluded.prompt_tokens, completion_tokens = excluded.completion_tokens,
      image_bytes = excluded.image_bytes, items = excluded.items;
    insert into tracker_private.receipt_limits values (
      p_family, p_remaining, now() + make_interval(secs => p_reset_seconds), now() + make_interval(secs => p_retry_seconds),
      case when (usage->>'daily')::boolean is true then now() + make_interval(secs => coalesce(p_retry_seconds, 3600)) end
    ) on conflict (family_id) do update set
      remaining = coalesce(excluded.remaining, receipt_limits.remaining),
      expires_at = coalesce(excluded.expires_at, receipt_limits.expires_at),
      retry_until = excluded.retry_until,
      blocked_until = coalesce(excluded.blocked_until, receipt_limits.blocked_until);
  end if;

  select * into limits from tracker_private.receipt_limits where family_id = p_family;
  blocked := coalesce(limits.blocked_until > now(), false);
  select count(*) filter (where state <> 'limited'), coalesce(sum(tokens),0), count(*) filter (where state = 'processing'), min(created_at)
    into used_requests, used_tokens, inflight, oldest from tracker_private.receipt_requests where family_id = p_family;
  select greatest(p_reserve, least(p_daily_tokens, coalesce(max(tokens), 0))) into reserve
    from tracker_private.receipt_history
    where family_id = p_family and created_at > now() - interval '30 days' and completion_tokens is not null;
  request_headroom := least(p_daily_requests - used_requests,
    case when limits.expires_at > now() then limits.remaining - inflight else p_daily_requests end);
  token_headroom := p_daily_tokens - used_tokens;
  available_requests := greatest(0, request_headroom);
  available_tokens := greatest(0, token_headroom);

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
    elsif blocked or available_requests = 0 or available_tokens < reserve then
      outcome := 'exhausted';
    elsif limits.retry_until > now() or inflight > 0 then
      outcome := 'waiting';
    else
      insert into tracker_private.receipt_requests (family_id,id,fingerprint,tokens) values(p_family,p_id,p_fingerprint,reserve);
      outcome := 'claimed';
      available_requests := available_requests - 1;
      available_tokens := available_tokens - reserve;
      request_headroom := request_headroom - 1;
      token_headroom := token_headroom - reserve;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('tokens',tokens,'at',created_at,'outcome',recent.outcome) order by created_at desc),'[]'::jsonb)
    into attempts from (
      select h.tokens, h.created_at, h.outcome from tracker_private.receipt_history h
      where h.family_id = p_family and h.outcome <> 'limited'
      order by h.created_at desc limit 200
    ) recent;
  select coalesce(jsonb_agg(jsonb_build_object(
      'at',created_at + interval '24 hours','tokens',tokens,'requests',case when state <> 'limited' then 1 else 0 end
    ) order by created_at),'[]'::jsonb)
    into releases from tracker_private.receipt_requests where family_id = p_family;
  -- Read by the Edge Function of the previous release.
  select coalesce(jsonb_agg(tokens),'[]'::jsonb) into samples from
    (select tokens from tracker_private.receipt_requests where family_id = p_family and state = 'done'
      order by created_at desc limit 30) recent_done;
  return jsonb_build_object('state',outcome,'result',response,'requests',available_requests,
    'tokens',available_tokens,'requestHeadroom',request_headroom,'tokenHeadroom',token_headroom,
    'reserve',reserve,'history',attempts,'releases',releases,'samples',samples,'updatedAt',now(),
    'retryUntil',case when limits.retry_until > now() then limits.retry_until
      when inflight > 0 and outcome <> 'claimed' then now() + interval '4 seconds' end,
    'blockedUntil',case when blocked then limits.blocked_until end,
    'resetAt',greatest(oldest + interval '24 hours', limits.expires_at));
end;
$$;
revoke all on function public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer,jsonb)
  from public, anon, authenticated;
grant execute on function public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer,jsonb)
  to service_role;
commit;
