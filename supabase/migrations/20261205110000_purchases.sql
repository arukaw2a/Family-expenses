begin;
alter table tracker_private.expenses add column purchase jsonb;
create index purchase_photo_lookup on tracker_private.expenses (family_id,(purchase->>'photoKey')) where not deleted;
create index purchase_mono_lookup on tracker_private.expenses (family_id,(purchase->>'monoKey')) where not deleted;

create function tracker_private.valid_purchase(details jsonb, euro integer)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  line jsonb;
  original_sum bigint := 0;
  euro_sum bigint := 0;
begin
  if jsonb_typeof(details) is distinct from 'object' or not (details ?& array['merchant','currency','originalMinor','rate','lines'])
    or jsonb_typeof(details->'merchant') is distinct from 'string' or char_length(details->>'merchant') > 120
    or coalesce(details->>'currency','') !~ '^[A-Z]{3}$'
    or coalesce(details->>'originalMinor','') !~ '^[1-9][0-9]{0,8}$'
    or jsonb_typeof(details->'lines') is distinct from 'array'
    or coalesce(details->>'photoKey','') !~ '^([0-9a-f]{64})?$'
    or coalesce(details->>'monoKey','') !~ '^([0-9a-f]{64})?$'
    or (details->>'currency' <> 'EUR' and (
      jsonb_typeof(details->'rate') is distinct from 'object'
      or coalesce(details->'rate'->>'source','') not in ('monobank','NBU','historical')
      or coalesce(details->'rate'->>'eurPerUnit','') !~ '^[0-9]+([.][0-9]{1,12})?$'
      or coalesce((details->'rate'->>'eurPerUnit')::numeric,0) <= 0
    )) then return false; end if;
  if jsonb_array_length(details->'lines') > 80 then return false; end if;
  for line in select value from jsonb_array_elements(details->'lines') loop
    if coalesce(line->>'category','') not in ('groceries','home','transport','leisure','other')
      or coalesce(char_length(line->>'name'),0) not between 1 and 120
      or coalesce(line->>'originalMinor','') !~ '^[0-9]{1,9}$'
      or coalesce(line->>'euroCents','') !~ '^[0-9]{1,8}$'
      then return false; end if;
    original_sum := original_sum + (line->>'originalMinor')::integer;
    euro_sum := euro_sum + (line->>'euroCents')::integer;
  end loop;
  return jsonb_array_length(details->'lines') = 0 or
    (original_sum = (details->>'originalMinor')::integer and euro_sum = euro);
end;
$$;

create or replace function public.sync_family_expenses(p_family uuid, p_after bigint, p_operations jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  current_revision bigint;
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
      -- A source can be claimed by only one purchase, including across devices.
      if exists (select 1 from tracker_private.expenses e where e.family_id = p_family
        and e.id <> expense_id and e.id is distinct from merging and not e.deleted
        and (e.purchase->>'photoKey' = details->>'photoKey' or e.purchase->>'monoKey' = details->>'monoKey'))
      or exists (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = expense_id
        and ((e.purchase ? 'photoKey' and e.purchase->>'photoKey' is distinct from details->>'photoKey')
          or (e.purchase ? 'monoKey' and (e.purchase->>'monoKey' is distinct from details->>'monoKey'
            or e.amount_cents is distinct from (operation->>'amountCents')::integer))))
      or (operation_kind = 'create' and exists
        (select 1 from tracker_private.expenses e where e.family_id = p_family and e.id = expense_id and e.deleted))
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
        insert into tracker_private.expenses (family_id, id, amount_cents, category, spent_on, note, measure, receipt_ref, import_batch, purchase, revision)
        values (p_family, expense_id, expense_amount, expense_category, expense_date, expense_note, nullif(operation->'measure','null'::jsonb), operation->>'receiptRef', (operation->>'importBatch')::uuid, details, current_revision + 1)
        on conflict do nothing;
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
  end loop;

  update tracker_private.families set revision = current_revision
  where id = p_family and revision <> current_revision;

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
  from tracker_private.expenses e where e.family_id = p_family and e.revision > p_after;

  return jsonb_build_object('cursor', current_revision, 'changes', changed) ||
    case when jsonb_array_length(conflicts) = 0 then '{}'::jsonb else jsonb_build_object('conflicts',conflicts) end;
end;
$$;

create function public.sync_family_journal_v4(
  p_family uuid, p_after bigint, p_operations jsonb, p_budget_after bigint, p_budget_operations jsonb
) returns jsonb language sql set search_path = '' as $$
  select public.sync_family_journal_v3(p_family, p_after, p_operations, p_budget_after, p_budget_operations);
$$;
revoke all on function public.sync_family_journal_v4(uuid,bigint,jsonb,bigint,jsonb) from public, anon;
grant execute on function public.sync_family_journal_v4(uuid,bigint,jsonb,bigint,jsonb) to authenticated;
commit;
