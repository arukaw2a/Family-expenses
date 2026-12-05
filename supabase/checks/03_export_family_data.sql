-- Read-only backup of the family journal as one JSON document. Keep the result private.
select jsonb_build_object(
  'exportedAt', now(),
  'families', (select coalesce(jsonb_agg(to_jsonb(f) - 'invite_code'), '[]') from tracker_private.families f),
  'members', (select coalesce(jsonb_agg(to_jsonb(m)), '[]') from tracker_private.members m),
  'expenses', (select coalesce(jsonb_agg(to_jsonb(e) order by e.family_id, e.revision), '[]') from tracker_private.expenses e),
  'budgetRules', (select coalesce(jsonb_agg(to_jsonb(r) order by r.family_id, r.revision), '[]')
    from tracker_private.budget_rules r)  -- needs migration 2; drop this line if 02_schema_status shows it missing
) as backup;
