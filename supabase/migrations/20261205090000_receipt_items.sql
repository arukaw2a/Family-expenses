begin;

alter table tracker_private.expenses add column receipt_ref text check (char_length(receipt_ref) <= 120), add column import_batch uuid, add column measure jsonb
  check (measure is null or (
    jsonb_typeof(measure) = 'object'
    and measure ?& array['value','unit']
    and jsonb_typeof(measure->'value') = 'number'
    and (measure->>'value')::numeric > 0 and (measure->>'value')::numeric <= 999999
    and jsonb_typeof(measure->'unit') = 'string'
    and measure->>'unit' in ('pcs','kg','g','l','ml','m','pack')
  ));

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
        insert into tracker_private.expenses (family_id, id, amount_cents, category, spent_on, note, measure, receipt_ref, import_batch, revision)
        values (p_family, expense_id, expense_amount, expense_category, expense_date, expense_note, nullif(operation->'measure','null'::jsonb), operation->>'receiptRef', (operation->>'importBatch')::uuid, current_revision + 1)
        on conflict do nothing;
      when 'update' then
        update tracker_private.expenses
        set amount_cents = expense_amount, category = expense_category, spent_on = expense_date,
            note = expense_note, measure = case when operation ? 'measure' then nullif(operation->'measure','null'::jsonb) else measure end, revision = current_revision + 1
        where family_id = p_family and id = expense_id and not deleted;
      when 'delete' then
        update tracker_private.expenses set deleted = true, revision = current_revision + 1
        where family_id = p_family and id = expense_id and not deleted;
    end case;
    if found then
      current_revision := current_revision + 1;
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
    end order by e.revision
  ), '[]'::jsonb) into changed
  from tracker_private.expenses e where e.family_id = p_family and e.revision > p_after;

  return jsonb_build_object('cursor', current_revision, 'changes', changed);
end;
$$;

-- A versioned entry point prevents older servers from silently discarding quantities.
create function public.sync_family_journal_v3(
  p_family uuid, p_after bigint, p_operations jsonb, p_budget_after bigint, p_budget_operations jsonb
) returns jsonb language sql set search_path = '' as $$
  select public.sync_family_journal_v2(p_family, p_after, p_operations, p_budget_after, p_budget_operations);
$$;
revoke all on function public.sync_family_journal_v3(uuid,bigint,jsonb,bigint,jsonb) from public, anon;
grant execute on function public.sync_family_journal_v3(uuid,bigint,jsonb,bigint,jsonb) to authenticated;
commit;
