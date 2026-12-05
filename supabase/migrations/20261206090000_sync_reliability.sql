begin;

-- Reliability fixes for the shared journal:
--  * a purchase deleted earlier can be imported again from the same receipt or bank payment;
--  * one invalid operation is rejected on its own instead of failing the whole batch;
--  * the change feed is returned in pages so a fresh phone can catch up on a slow network;
--  * a member of an empty single-person journal can move to the journal they were invited to.

create or replace function public.sync_family_expenses(p_family uuid, p_after bigint, p_operations jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  current_revision bigint;
  revision_before bigint;
  operation jsonb;
  operation_id uuid;
  expense_id uuid;
  operation_kind text;
  expense_amount integer;
  expense_category text;
  expense_date date;
  expense_note text;
  changed jsonb;
  details jsonb;
  merging uuid;
  conflicts jsonb := '[]'::jsonb;
  rejected jsonb := '[]'::jsonb;
  page_end bigint;
  has_more boolean := false;
begin
  -- One lock orders writers and guarantees the feed cursor represents committed changes.
  select f.revision into current_revision from tracker_private.families f
  join tracker_private.members m on m.family_id = f.id
  where f.id = p_family and m.user_id = member_id for update of f;
  if current_revision is null then
    raise exception 'family_required' using errcode = '42501';
  end if;
  if p_after is null or p_after < 0 or p_after > current_revision
     or jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations) > 100 then
    raise exception 'invalid_sync_request' using errcode = '22023';
  end if;

  for operation in select value from jsonb_array_elements(p_operations) loop
    revision_before := current_revision;
    begin
      operation_id := (operation->>'id')::uuid;
      expense_id := (operation->>'expenseId')::uuid;
      operation_kind := operation->>'kind';
      if operation_id is null or expense_id is null or operation_kind is null
         or operation_kind not in ('create', 'update', 'delete') then
        raise exception 'invalid_operation' using errcode = '22023';
      end if;

      if exists (select 1 from tracker_private.applied_operations a where a.family_id = p_family and a.id = operation_id) then
        continue;
      end if;
      details := nullif(operation->'purchase','null'::jsonb);
      merging := (operation->>'mergeExpenseId')::uuid;
      if details is not null then
        if not tracker_private.valid_purchase(details, (operation->>'amountCents')::integer) then
          raise exception 'invalid_purchase' using errcode = '22023';
        end if;
        -- A source can be claimed by only one live purchase, including across devices.
        -- A deleted purchase no longer claims its source: importing it again restores it below.
        if exists (select 1 from tracker_private.expenses e where e.family_id = p_family
          and e.id <> expense_id and e.id is distinct from merging and not e.deleted
          and (e.purchase->>'photoKey' = details->>'photoKey' or e.purchase->>'monoKey' = details->>'monoKey'))
        or exists (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = expense_id and not e.deleted
          and ((e.purchase ? 'photoKey' and e.purchase->>'photoKey' is distinct from details->>'photoKey')
            or (e.purchase ? 'monoKey' and (e.purchase->>'monoKey' is distinct from details->>'monoKey'
              or e.amount_cents is distinct from (operation->>'amountCents')::integer))))
        or (merging is not null and (merging = expense_id or operation_kind <> 'update'
          or not exists (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = merging
            and not e.deleted and not (e.purchase ? 'monoKey') and e.purchase->>'photoKey' = details->>'photoKey')
          or not exists (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = expense_id and not e.deleted)))
        or (operation_kind = 'update' and not exists
          (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = expense_id and not e.deleted)) then
          conflicts := conflicts || jsonb_build_array(operation_id);
          continue;
        end if;
      end if;

      -- If two phones import different breakdowns of the same purchase, keep the first complete breakdown.
      if operation_kind = 'create' and operation ? 'importRoot' and expense_id <> (operation->>'importRoot')::uuid then
        if not exists (
          select 1 from tracker_private.expenses root where root.family_id = p_family
          and root.id = (operation->>'importRoot')::uuid and root.import_batch = (operation->>'importBatch')::uuid
        ) then continue; end if;
      end if;

      insert into tracker_private.applied_operations (family_id, id)
      values (p_family, operation_id) on conflict do nothing;
      if not found then
        continue;
      end if;

      if operation_kind in ('create', 'update') then
        if jsonb_typeof(operation->'amountCents') is distinct from 'number'
           or (operation->>'spentOn') is null or (operation->>'spentOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'invalid_expense' using errcode = '22023';
        end if;
        expense_amount := (operation->>'amountCents')::integer;
        expense_category := operation->>'category';
        expense_date := (operation->>'spentOn')::date;
        expense_note := operation->>'note';
      end if;

      case operation_kind
        when 'create' then
          -- Purchase ids are derived from their source, so a repeated import of a deleted purchase restores it.
          insert into tracker_private.expenses (family_id, id, amount_cents, category, spent_on, note, measure, receipt_ref, import_batch, purchase, revision)
          values (p_family, expense_id, expense_amount, expense_category, expense_date, expense_note, nullif(operation->'measure','null'::jsonb), operation->>'receiptRef', (operation->>'importBatch')::uuid, details, current_revision + 1)
          on conflict (family_id, id) do update
          set amount_cents = excluded.amount_cents, category = excluded.category, spent_on = excluded.spent_on,
              note = excluded.note, measure = excluded.measure, receipt_ref = excluded.receipt_ref,
              import_batch = excluded.import_batch, purchase = excluded.purchase, deleted = false, revision = excluded.revision
          where tracker_private.expenses.deleted and excluded.purchase is not null;
        when 'update' then
          update tracker_private.expenses
          set amount_cents = case when purchase is not null and details is null then amount_cents else expense_amount end,
              purchase = coalesce(details,purchase), receipt_ref = coalesce(operation->>'receiptRef',receipt_ref), category = expense_category, spent_on = expense_date,
              note = expense_note, measure = case when operation ? 'measure' then nullif(operation->'measure','null'::jsonb) else measure end, revision = current_revision + 1
          where family_id = p_family and id = expense_id and not deleted;
        when 'delete' then
          update tracker_private.expenses set deleted = true, revision = current_revision + 1
          where family_id = p_family and id = expense_id and not deleted;
      end case;
      if found then
        current_revision := current_revision + 1;
        if merging is not null and details is not null then
          update tracker_private.expenses set deleted = true, revision = current_revision + 1
          where family_id = p_family and id = merging and not deleted;
          if found then current_revision := current_revision + 1; end if;
        end if;
      end if;
    exception when data_exception or integrity_constraint_violation then
      -- The block's writes are rolled back; report the operation so the phone can drop it and tell the user.
      current_revision := revision_before;
      rejected := rejected || jsonb_build_array(coalesce(operation->'id', 'null'::jsonb));
    end;
  end loop;

  update tracker_private.families set revision = current_revision
  where id = p_family and revision <> current_revision;

  -- Return at most about 200 changes, always ending on a whole revision.
  select max(page.revision) into page_end from (
    select e.revision from tracker_private.expenses e
    where e.family_id = p_family and e.revision > p_after
    order by e.revision limit 200
  ) page;
  if page_end is not null and exists (
    select 1 from tracker_private.expenses e where e.family_id = p_family and e.revision > page_end
  ) then
    has_more := true;
  else
    page_end := current_revision;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object('id', e.id, 'revision', e.revision, 'deleted', e.deleted) ||
    case when e.deleted then '{}'::jsonb else jsonb_build_object(
      'amountCents', e.amount_cents, 'category', e.category, 'spentOn', to_char(e.spent_on, 'YYYY-MM-DD'), 'note', e.note
    ) || case when e.measure is null then '{}'::jsonb else jsonb_build_object('measure', e.measure) end
      || case when e.receipt_ref is null then '{}'::jsonb else jsonb_build_object('receiptRef', e.receipt_ref) end
      || case when e.purchase is null then '{}'::jsonb else jsonb_build_object('purchase',e.purchase) end
      || case when e.import_batch is null then '{}'::jsonb else jsonb_build_object('legacyGroup',e.import_batch) end
    end order by e.revision
  ), '[]'::jsonb) into changed
  from tracker_private.expenses e where e.family_id = p_family and e.revision > p_after and e.revision <= page_end;

  return jsonb_build_object('cursor', page_end, 'changes', changed)
    || case when has_more then jsonb_build_object('hasMore', true) else '{}'::jsonb end
    || case when jsonb_array_length(conflicts) = 0 then '{}'::jsonb else jsonb_build_object('conflicts',conflicts) end
    || case when jsonb_array_length(rejected) = 0 then '{}'::jsonb else jsonb_build_object('rejected',rejected) end;
end;
$$;

create or replace function public.sync_family_journal_v2(
  p_family uuid, p_after bigint, p_operations jsonb, p_budget_after bigint, p_budget_operations jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  expenses jsonb;
  next_budget_revision bigint;
  revision_before bigint;
  operation jsonb;
  operation_id uuid;
  month_start date;
  amount integer;
  changed jsonb;
  rejected jsonb := '[]'::jsonb;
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
    revision_before := next_budget_revision;
    begin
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
    exception when data_exception or integrity_constraint_violation then
      next_budget_revision := revision_before;
      rejected := rejected || jsonb_build_array(coalesce(operation->'id', 'null'::jsonb));
    end;
  end loop;

  update tracker_private.families f set budget_revision = next_budget_revision
  where f.id = p_family and f.budget_revision <> next_budget_revision;

  select coalesce(jsonb_agg(
    jsonb_build_object('effectiveMonth', to_char(r.effective_month, 'YYYY-MM-DD'), 'amountCents', r.amount_cents)
    order by r.revision
  ), '[]'::jsonb) into changed
  from tracker_private.budget_rules r where r.family_id = p_family and r.revision > p_budget_after;

  if jsonb_array_length(rejected) > 0 then
    expenses := expenses || jsonb_build_object('rejected', coalesce(expenses->'rejected', '[]'::jsonb) || rejected);
  end if;
  return expenses || jsonb_build_object('budgetCursor', next_budget_revision, 'budgetChanges', changed);
end;
$$;

create or replace function public.join_family(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  current_journal uuid;
  invited_journal uuid;
  normalized_code text := upper(regexp_replace(coalesce(p_code, ''), '[-[:space:]]', '', 'g'));
begin
  perform pg_advisory_xact_lock(hashtextextended(member_id::text, 0));
  select family_id into current_journal from tracker_private.members where user_id = member_id;

  select id into invited_journal from tracker_private.families
  where invite_code = normalized_code and invite_expires_at > clock_timestamp()
  for share;
  if invited_journal is null then
    raise exception 'invalid_invite' using errcode = '22023';
  end if;
  if current_journal = invited_journal then
    return tracker_private.family_details(current_journal);
  end if;

  if current_journal is not null then
    -- Only a journal created by mistake can be left: one member and nothing recorded in it.
    perform 1 from tracker_private.families f where f.id = current_journal for update;
    if exists (select 1 from tracker_private.members m where m.family_id = current_journal and m.user_id <> member_id)
       or exists (select 1 from tracker_private.expenses e where e.family_id = current_journal)
       or exists (select 1 from tracker_private.budget_rules r where r.family_id = current_journal) then
      raise exception 'already_member' using errcode = '22023';
    end if;
    delete from tracker_private.families where id = current_journal;
  end if;

  insert into tracker_private.members (user_id, family_id) values (member_id, invited_journal);
  return tracker_private.family_details(invited_journal);
end;
$$;

commit;
