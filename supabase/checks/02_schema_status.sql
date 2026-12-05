-- Read-only: which migrations from supabase/migrations are already in this database.
select migration, applied from (values
  (1, '20261204163352_family_expenses', to_regclass('tracker_private.families') is not null),
  (2, '20261204210000_monthly_budget', to_regclass('tracker_private.budget_rules') is not null
      and to_regprocedure('public.sync_family_journal_v2(uuid,bigint,jsonb,bigint,jsonb)') is not null),
  (3, '20261205090000_receipt_items', exists (select 1 from information_schema.columns
      where table_schema = 'tracker_private' and table_name = 'expenses' and column_name = 'measure')
      and to_regprocedure('public.sync_family_journal_v3(uuid,bigint,jsonb,bigint,jsonb)') is not null),
  (4, '20261205100000_receipt_quota', to_regclass('tracker_private.receipt_requests') is not null
      and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'receipt_scan_ledger')),
  (5, '20261205110000_purchases', exists (select 1 from information_schema.columns
      where table_schema = 'tracker_private' and table_name = 'expenses' and column_name = 'purchase')
      and to_regprocedure('public.sync_family_journal_v4(uuid,bigint,jsonb,bigint,jsonb)') is not null),
  (6, '20261206090000_sync_reliability', coalesce(
      pg_get_functiondef(to_regprocedure('public.sync_family_expenses(uuid,bigint,jsonb)')) like '%has_more%', false)),
  (7, '20261207090000_family_created', exists (select 1 from information_schema.columns
      where table_schema = 'tracker_private' and table_name = 'families' and column_name = 'created_at')),
  (8, '20261208090000_categories', to_regprocedure('tracker_private.valid_subcategory(text,jsonb)') is not null),
  (9, '20261209090000_receipt_forecast', to_regclass('tracker_private.receipt_history') is not null
      and to_regprocedure('public.receipt_scan_ledger(uuid,text,uuid,text,jsonb,integer,integer,integer,integer,integer,integer,integer,jsonb)') is not null)
) as status(step, migration, applied)
order by step;

-- History recorded by the Supabase CLI, if migrations were ever pushed with it.
select case when to_regclass('supabase_migrations.schema_migrations') is null
  then 'no CLI history' else 'see the next query' end as cli_history;
-- If the line above says 'see the next query', run:
-- select version, name from supabase_migrations.schema_migrations order by version;
