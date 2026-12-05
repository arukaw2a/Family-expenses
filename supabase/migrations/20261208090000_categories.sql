begin;

-- Fourteen categories instead of five, and an optional grocery subcategory on a purchase and on its lines.
-- Existing rows stay valid: the old five ids are all in the new list.

alter table tracker_private.expenses drop constraint if exists expenses_category_check;
alter table tracker_private.expenses add constraint expenses_category_check check (category in (
  'groceries','cafe','home','bills','transport','health','kids','clothes','leisure','pets','beauty','travel','gifts','other'
));

create or replace function tracker_private.valid_subcategory(category text, value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select value is null or jsonb_typeof(value) = 'null' or (
    category = 'groceries' and jsonb_typeof(value) = 'string'
    and value #>> '{}' in ('produce','meat','dairy','bakery','pantry','sweets','drinks','frozen','other')
  );
$$;

create or replace function tracker_private.valid_purchase(details jsonb, euro integer)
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
    -- A subcategory for the whole purchase is set by the client only when the purchase is groceries.
    or not tracker_private.valid_subcategory('groceries', details->'subcategory')
    or (details->>'currency' <> 'EUR' and (
      jsonb_typeof(details->'rate') is distinct from 'object'
      or coalesce(details->'rate'->>'source','') not in ('monobank','NBU','historical')
      or coalesce(details->'rate'->>'eurPerUnit','') !~ '^[0-9]+([.][0-9]{1,12})?$'
      or coalesce((details->'rate'->>'eurPerUnit')::numeric,0) <= 0
    )) then return false; end if;
  if jsonb_array_length(details->'lines') > 80 then return false; end if;
  for line in select value from jsonb_array_elements(details->'lines') loop
    if coalesce(line->>'category','') not in (
        'groceries','cafe','home','bills','transport','health','kids','clothes','leisure','pets','beauty','travel','gifts','other')
      or not tracker_private.valid_subcategory(line->>'category', line->'subcategory')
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

commit;
