begin;

-- The journal's first month is the month the family was created, in the family's time zone.
alter table tracker_private.families add column created_at timestamptz not null default now();

-- Existing families: the earliest sign-up among their members is the closest known creation time.
update tracker_private.families f
set created_at = least(f.created_at, coalesce((
  select min(u.created_at) from tracker_private.members m
  join auth.users u on u.id = m.user_id
  where m.family_id = f.id
), f.created_at));

create or replace function tracker_private.family_details(p_family_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', f.id, 'timeZone', f.time_zone,
    'createdOn', to_char(f.created_at at time zone f.time_zone, 'YYYY-MM-DD')
  )
  from tracker_private.families f
  where f.id = p_family_id;
$$;

commit;
