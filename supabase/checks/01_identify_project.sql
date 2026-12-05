-- Read-only: is the family journal in this project, and how much is in it?
select
  to_regclass('tracker_private.families') as families,
  to_regclass('tracker_private.members') as members,
  to_regclass('tracker_private.expenses') as expenses;

-- Run the rest only if all three tables above exist.
select f.id as family_id, f.time_zone,
  (select count(*) from tracker_private.members m where m.family_id = f.id) as members,
  count(e.id) filter (where not e.deleted) as active_expenses,
  max(e.spent_on) filter (where not e.deleted) as latest_expense_date,
  f.revision as feed_revision
from tracker_private.families f
left join tracker_private.expenses e on e.family_id = f.id
group by f.id, f.time_zone, f.revision
order by latest_expense_date desc nulls last;
