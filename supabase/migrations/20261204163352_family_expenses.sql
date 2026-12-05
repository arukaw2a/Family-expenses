begin;

create schema tracker_private;
revoke all on schema tracker_private from public, anon, authenticated;

create table tracker_private.families (
  id uuid primary key default gen_random_uuid(),
  time_zone text not null,
  invite_code text unique,
  invite_expires_at timestamptz,
  revision bigint not null default 0
);

create table tracker_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  family_id uuid not null references tracker_private.families(id) on delete cascade
);

create table tracker_private.expenses (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  id uuid not null,
  amount_cents integer not null check (amount_cents between 1 and 99999999),
  category text not null check (category in ('groceries', 'home', 'transport', 'leisure', 'other')),
  spent_on date not null check (spent_on between date '1000-01-01' and date '9999-12-31'),
  note text not null check (char_length(note) <= 120),
  revision bigint not null,
  deleted boolean not null default false,
  primary key (family_id, id)
);

create index expenses_by_revision on tracker_private.expenses (family_id, revision);

create table tracker_private.applied_operations (
  family_id uuid not null references tracker_private.families(id) on delete cascade,
  id uuid not null,
  primary key (family_id, id)
);

alter table tracker_private.families enable row level security;
alter table tracker_private.members enable row level security;
alter table tracker_private.expenses enable row level security;
alter table tracker_private.applied_operations enable row level security;
revoke all on all tables in schema tracker_private from public, anon, authenticated;

create function tracker_private.require_user()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  user_id uuid := auth.uid();
begin
  if user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  return user_id;
end;
$$;

create function tracker_private.family_details(p_family_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'timeZone', f.time_zone)
  from tracker_private.families f
  where f.id = p_family_id;
$$;

create function public.get_family()
returns jsonb language sql security definer set search_path = '' as $$
  select tracker_private.family_details(m.family_id)
  from tracker_private.members m where m.user_id = tracker_private.require_user();
$$;

create function public.create_family(p_time_zone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  journal_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(member_id::text, 0));
  select family_id into journal_id from tracker_private.members where user_id = member_id;
  if journal_id is null then
    if not exists (select 1 from pg_timezone_names where name = p_time_zone) then
      raise exception 'invalid_time_zone' using errcode = '22023';
    end if;
    insert into tracker_private.families (time_zone) values (p_time_zone)
    returning id into journal_id;
    insert into tracker_private.members (user_id, family_id) values (member_id, journal_id);
  end if;
  return tracker_private.family_details(journal_id);
end;
$$;

create function public.join_family(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  current_journal uuid;
  invited_journal uuid;
  normalized_code text := upper(regexp_replace(coalesce(p_code, ''), '[-[:space:]]', '', 'g'));
begin
  perform pg_advisory_xact_lock(hashtextextended(member_id::text, 0));
  select family_id into current_journal from tracker_private.members where user_id = member_id;
  if current_journal is not null then
    return tracker_private.family_details(current_journal);
  end if;

  select id into invited_journal from tracker_private.families
  where invite_code = normalized_code and invite_expires_at > clock_timestamp()
  for share;
  if invited_journal is null then
    raise exception 'invalid_invite' using errcode = '22023';
  end if;

  insert into tracker_private.members (user_id, family_id) values (member_id, invited_journal);
  return tracker_private.family_details(invited_journal);
end;
$$;

create function public.get_family_invitation(p_rotate boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := tracker_private.require_user();
  journal tracker_private.families%rowtype;
begin
  select f.* into journal from tracker_private.families f
  join tracker_private.members m on m.family_id = f.id
  where m.user_id = member_id for update of f;
  if journal.id is null then
    raise exception 'family_required' using errcode = '42501';
  end if;

  if coalesce(p_rotate, false) or journal.invite_code is null or journal.invite_expires_at <= clock_timestamp() then
    update tracker_private.families
    set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
        invite_expires_at = clock_timestamp() + interval '72 hours'
    where id = journal.id returning * into journal;
  end if;

  return jsonb_build_object(
    'code', substr(journal.invite_code, 1, 4) || '-' || substr(journal.invite_code, 5, 4) || '-' || substr(journal.invite_code, 9, 4),
    'expiresAt', journal.invite_expires_at
  );
end;
$$;

create function public.sync_family_expenses(p_family uuid, p_after bigint, p_operations jsonb)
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
        insert into tracker_private.expenses (family_id, id, amount_cents, category, spent_on, note, revision)
        values (p_family, expense_id, expense_amount, expense_category, expense_date, expense_note, current_revision + 1)
        on conflict do nothing;
      when 'update' then
        update tracker_private.expenses
        set amount_cents = expense_amount, category = expense_category, spent_on = expense_date,
            note = expense_note, revision = current_revision + 1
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
    ) end order by e.revision
  ), '[]'::jsonb) into changed
  from tracker_private.expenses e where e.family_id = p_family and e.revision > p_after;

  return jsonb_build_object('cursor', current_revision, 'changes', changed);
end;
$$;

revoke all on function public.get_family(), public.create_family(text), public.join_family(text),
  public.get_family_invitation(boolean), public.sync_family_expenses(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.get_family(), public.create_family(text), public.join_family(text),
  public.get_family_invitation(boolean), public.sync_family_expenses(uuid, bigint, jsonb) to authenticated;

commit;
