begin;

alter table tracker_private.families add column budget_revision bigint not null default 0;

create table tracker_private.budget_rules (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  effective_month date not null check (
    effective_month between date '1000-01-01' and date '9999-12-01'
    and extract(day from effective_month) = 1
  ),
  amount_cents integer check (amount_cents between 1 and 99999999),
  revision bigint not null,
  primary key (family_id, effective_month)
);

create index budget_rules_by_revision on tracker_private.budget_rules (family_id, revision);

create table tracker_private.applied_budget_operations (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  id uuid not null,
  primary key (family_id, id)
);

alter table tracker_private.budget_rules enable row level security;
alter table tracker_private.applied_budget_operations enable row level security;
revoke all on tracker_private.budget_rules, tracker_private.applied_budget_operations from public, anon, authenticated;

create function public.sync_family_journal_v2(
  p_family uuid, p_after bigint, p_operations jsonb, p_budget_after bigint, p_budget_operations jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  expenses jsonb;
  next_budget_revision bigint;
  operation jsonb;
  operation_id uuid;
  month_start date;
  amount integer;
  changed jsonb;
begin
  -- The v1 function checks membership and holds the shared family lock until commit.
  expenses := public.sync_family_expenses(p_family, p_after, p_operations);
  select f.budget_revision into strict next_budget_revision
  from tracker_private.families f where f.id = p_family;

  if p_budget_after is null or p_budget_after < 0 or p_budget_after > next_budget_revision
     or jsonb_typeof(p_budget_operations) is distinct from 'array' then
    raise exception 'invalid_budget_sync_request' using errcode = '22023';
  end if;
  if jsonb_array_length(p_budget_operations) > 100 then
    raise exception 'invalid_budget_sync_request' using errcode = '22023';
  end if;

  for operation in select value from jsonb_array_elements(p_budget_operations) loop
    operation_id := (operation->>'id')::uuid;
    if operation_id is null or coalesce(operation->>'effectiveMonth', '') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$'
       or coalesce(jsonb_typeof(operation->'amountCents'), '') not in ('number', 'null') then
      raise exception 'invalid_budget_operation' using errcode = '22023';
    end if;
    month_start := (operation->>'effectiveMonth')::date;
    amount := (operation->>'amountCents')::integer;

    insert into tracker_private.applied_budget_operations (family_id, id)
    values (p_family, operation_id) on conflict do nothing;
    if not found then
      continue;
    end if;

    next_budget_revision := next_budget_revision + 1;
    insert into tracker_private.budget_rules (family_id, effective_month, amount_cents, revision)
    values (p_family, month_start, amount, next_budget_revision)
    on conflict (family_id, effective_month) do update
    set amount_cents = excluded.amount_cents, revision = excluded.revision;
  end loop;

  update tracker_private.families f set budget_revision = next_budget_revision
  where f.id = p_family and f.budget_revision <> next_budget_revision;

  select coalesce(jsonb_agg(
    jsonb_build_object('effectiveMonth', to_char(r.effective_month, 'YYYY-MM-DD'), 'amountCents', r.amount_cents)
    order by r.revision
  ), '[]'::jsonb) into changed
  from tracker_private.budget_rules r where r.family_id = p_family and r.revision > p_budget_after;

  return expenses || jsonb_build_object('budgetCursor', next_budget_revision, 'budgetChanges', changed);
end;
$$;

revoke all on function public.sync_family_journal_v2(uuid, bigint, jsonb, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.sync_family_journal_v2(uuid, bigint, jsonb, bigint, jsonb) to authenticated;

commit;
