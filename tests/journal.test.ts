import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { URL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { adjacentOffsets, availableOffsets, dateRange, displayPeriod, focusMonth, monthlyBudget, monthlyTotals, offsetForDate, parseEuros, summarizePeriod, todayIn } from '../src/domain.ts';
import type { BudgetOperation, Family, JournalSyncResponse, Operation, SyncResponse } from '../src/domain.ts';
import { LocalStore } from '../src/localStore.ts';
import type { SqlDatabase, SqlValue, SyncBatch } from '../src/localStore.ts';
import { parseQuickExpense } from '../src/quickExpense.ts';

function sqlite(path = ':memory:') {
  const db = new DatabaseSync(path);
  const adapter: SqlDatabase = {
    async execAsync(sql) { db.exec(sql); },
    async runAsync(sql, ...params: SqlValue[]) { db.prepare(sql).run(...params); },
    async getFirstAsync<T>(sql: string, ...params: SqlValue[]) {
      const row = db.prepare(sql).get(...params);
      return row ? { ...row } as T : null;
    },
    async getAllAsync<T>(sql: string, ...params: SqlValue[]) {
      return db.prepare(sql).all(...params) as T[];
    },
    async withExclusiveTransactionAsync(task) {
      db.exec('BEGIN IMMEDIATE');
      try {
        await task(adapter);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, store: new LocalStore(adapter) };
}

test('amounts stay in cents and calendar periods follow the family time zone', () => {
  assert.equal(parseEuros('24,50'), 2450);
  assert.equal(parseEuros('3.2'), 320);
  assert.equal(parseEuros('0.009'), null);
  assert.equal(parseEuros('0'), null);
  assert.equal(parseEuros('1000000'), null);
  assert.equal(todayIn('Europe/Kyiv', new Date('2026-12-03T22:30:00Z')), '2026-12-04');
  assert.deepEqual(dateRange('2027-01-03', 'week'), { start: '2026-12-28', end: '2027-01-04' });
  assert.deepEqual(dateRange('2024-03-31', 'month', -1), { start: '2024-02-01', end: '2024-03-01' });
  assert.equal(offsetForDate('2026-12-04', 'week', '2026-11-29'), -1);
  assert.equal(offsetForDate('2026-12-04', 'month', '2025-11-29'), -13);
  assert.match(displayPeriod(dateRange('2026-12-04', 'month'), 'month'), /^Грудень 2026/);
});

test('widget links preselect a category without handling OAuth or accepting external URLs', () => {
  assert.deepEqual(parseQuickExpense('familyexpenses://expense/new?category=groceries'), { category: 'groceries' });
  assert.deepEqual(parseQuickExpense('familyexpenses://expense/new?category=transport'), { category: 'transport' });
  assert.deepEqual(parseQuickExpense('familyexpenses://expense/new'), {});
  assert.deepEqual(parseQuickExpense('familyexpenses://expense/new?category=__proto__'), {});
  assert.equal(parseQuickExpense('familyexpenses://auth/callback?code=example'), null);
  assert.equal(parseQuickExpense('https://expense/new?category=groceries'), null);
});

test('two family accounts share local edits, retries, period totals and deletions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'family-journal-test-'));
  const server = await PGlite.create();
  const file = join(directory, 'phone.sqlite');
  let first = sqlite(file);
  const second = sqlite();
  try {
    await server.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, created_at timestamptz not null default now());
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
    `);
    await server.exec(await readFile(new URL('../supabase/migrations/20261204163352_family_expenses.sql', import.meta.url), 'utf8'));
    await server.exec(await readFile(new URL('../supabase/migrations/20261204210000_monthly_budget.sql', import.meta.url), 'utf8'));

    await server.exec(await readFile(new URL('../supabase/migrations/20261205090000_receipt_items.sql', import.meta.url), 'utf8'));

    await server.exec(await readFile(new URL('../supabase/migrations/20261205100000_receipt_quota.sql', import.meta.url), 'utf8'));

    const alice = randomUUID();
    const bob = randomUUID();
    const stranger = randomUUID();
    const lateMember = randomUUID();
    await server.query('insert into auth.users values ($1), ($2), ($3), ($4)', [alice, bob, stranger, lateMember]);
    await assert.rejects(server.query('select public.get_family()'), /authentication_required/);
    await server.exec('set role anon');
    await assert.rejects(server.query('select public.get_family()'), /permission denied/);
    await assert.rejects(server.query("select public.sync_family_journal_v2(null, 0, '[]', 0, '[]')"), /permission denied/);
    await server.exec('set role authenticated');
    await assert.rejects(server.query('select * from tracker_private.expenses'), /permission denied/);

    async function query<T>(user: string, expression: string, params: unknown[] = []) {
      await server.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
      const { rows } = await server.query<{ result: T }>('select ' + expression + ' as result', params);
      return rows[0].result;
    }

    const family = await query<Family>(alice, 'public.create_family($1)', ['Europe/Kyiv']);
    assert.equal((await query<Family>(alice, 'public.create_family($1)', ['UTC'])).id, family.id);
    const invitation = await query<{ code: string }>(alice, 'public.get_family_invitation(false)');
    assert.match(invitation.code, /^[0-9A-F]{4}(-[0-9A-F]{4}){2}$/);
    assert.deepEqual(await query(bob, 'public.join_family($1)', [invitation.code.toLowerCase()]), family);
    assert.deepEqual(await query(bob, 'public.get_family()'), family);
    assert.equal(await query(stranger, 'public.get_family()'), null);
    await assert.rejects(query(stranger, 'public.sync_family_expenses($1, 0, $2)', [family.id, '[]']), /family_required/);
    const rotated = await query<{ code: string }>(alice, 'public.get_family_invitation(true)');
    await assert.rejects(query(lateMember, 'public.join_family($1)', [invitation.code]), /invalid_invite/);
    assert.deepEqual(await query(lateMember, 'public.join_family($1)', [rotated.code]), family);
    const anotherFamily = await query<Family>(stranger, 'public.create_family($1)', ['UTC']);
    assert.deepEqual(await query(stranger, 'public.join_family($1)', [rotated.code]), anotherFamily);
    await assert.rejects(query(stranger, 'public.sync_family_expenses($1, 0, $2)', [family.id, '[]']), /family_required/);

    function syncJournal(user: string, batch: SyncBatch) {
      return query<JournalSyncResponse>(user, 'public.sync_family_journal_v3($1, $2, $3, $4, $5)', [
        family.id, batch.cursor, JSON.stringify(batch.operations), batch.budgetCursor, JSON.stringify(batch.budgetOperations),
      ]);
    }

    async function exchange(store: LocalStore, user: string) {
      const batch = await store.readSyncBatch(user, family.id);
      const result = await syncJournal(user, batch);
      await store.applySync(user, family.id, result, batch);
      return result;
    }

    const groceries = {
      id: randomUUID(), expenseId: randomUUID(), kind: 'create', amountCents: 2450,
      category: 'groceries', spentOn: '2026-12-04', note: 'Продукти на вечерю',
    } satisfies Operation;
    const transport = {
      id: randomUUID(), expenseId: randomUUID(), kind: 'create', amountCents: 320,
      category: 'transport', spentOn: '2026-12-04', note: '',
    } satisfies Operation;
    const today = '2026-12-04';
    await first.store.initialize();
    await second.store.initialize();
    await first.store.setFamily(alice, family);
    await second.store.setFamily(bob, family);
    await first.store.enqueue(alice, family.id, groceries);
    await first.store.enqueue(alice, family.id, transport);
    // Simulate reopening a v1 phone with an existing expense queue and no budget tables.
    first.db.exec('DROP TABLE budget_cache; DROP TABLE budget_outbox; DROP TABLE budget_cursors');
    first.db.close();
    first = sqlite(file);
    await first.store.initialize();
    assert.deepEqual(await first.store.getFamily(alice), family);
    assert.deepEqual((await first.store.readJournal(stranger, family.id)).expenses, []);
    const offline = await first.store.readJournal(alice, family.id);
    assert.equal(offline.pendingCount, 2);
    assert.ok(offline.expenses.every((expense) => expense.pending));
    for (const period of ['day', 'week', 'month'] as const) {
      const summary = summarizePeriod(offline.expenses, dateRange(today, period));
      assert.equal(summary.cents, 2770);
      assert.equal(summary.byCategory.groceries, 2450);
      assert.equal(summary.byCategory.transport, 320);
      assert.equal(Object.values(summary.byCategory).reduce((sum, value) => sum + value, 0), 2770);
    }
    assert.deepEqual((await second.store.readJournal(bob, family.id)).expenses, []);

    const batch = await first.store.readSyncBatch(alice, family.id);
    const request = [family.id, batch.cursor, JSON.stringify(batch.operations)];
    const original = await query<SyncResponse>(alice, 'public.sync_family_expenses($1, $2, $3)', request);
    assert.equal(original.cursor, 2);
    // Simulate the response being lost after the server commits.
    assert.deepEqual(await exchange(first.store, alice), { ...original, budgetCursor: 0, budgetChanges: [] });
    await exchange(second.store, bob);
    assert.equal((await first.store.readJournal(alice, family.id)).pendingCount, 0);
    assert.equal((await second.store.readJournal(bob, family.id)).expenses.length, 2);
    assert.equal(summarizePeriod((await second.store.readJournal(bob, family.id)).expenses, dateRange(today, 'month')).cents, 2770);

    const earlierEdit = { ...groceries, id: randomUUID(), kind: 'update', amountCents: 2700 } satisfies Operation;
    const laterEdit = { ...earlierEdit, id: randomUUID(), amountCents: 2600, category: 'home', spentOn: '2026-11-29' } satisfies Operation;
    await first.store.enqueue(alice, family.id, earlierEdit);
    await second.store.enqueue(bob, family.id, laterEdit);
    await exchange(first.store, alice);
    await exchange(second.store, bob);
    await exchange(first.store, alice);
    for (const [store, user] of [[first.store, alice], [second.store, bob]] as const) {
      const { expenses } = await store.readJournal(user, family.id);
      assert.equal(summarizePeriod(expenses, dateRange(today, 'week')).cents, 320);
      assert.equal(summarizePeriod(expenses, dateRange(today, 'week', -1)).cents, 2600);
      assert.equal(summarizePeriod(expenses, dateRange(today, 'week', -1)).byCategory.home, 2600);
      assert.equal(summarizePeriod(expenses, dateRange(today, 'month')).cents, 320);
    }

    await first.store.enqueue(alice, family.id, { id: randomUUID(), expenseId: groceries.expenseId, kind: 'delete' });
    await second.store.enqueue(bob, family.id, { ...laterEdit, id: randomUUID(), amountCents: 900 });
    const removed = await exchange(first.store, alice);
    assert.equal((await exchange(second.store, bob)).cursor, removed.cursor);
    assert.equal((await second.store.readJournal(bob, family.id)).pendingCount, 0);
    assert.deepEqual((await second.store.readJournal(bob, family.id)).expenses.map((row) => row.id), [transport.expenseId]);

    const invalid = { ...transport, id: randomUUID(), expenseId: randomUUID(), amountCents: -1 };
    const valid = { ...transport, id: randomUUID(), expenseId: randomUUID() };
    await assert.rejects(query(alice, 'public.sync_family_expenses($1, $2, $3)', [
      family.id, removed.cursor, JSON.stringify([valid, invalid]),
    ]), /check constraint/);
    assert.deepEqual(await exchange(first.store, alice), { cursor: removed.cursor, changes: [], budgetCursor: 0, budgetChanges: [] });

    const december = '2026-12-01';
    const january = '2027-01-01';
    const february = '2027-02-01';
    const rule = (effectiveMonth: string, amountCents: number | null): BudgetOperation =>
      ({ id: randomUUID(), effectiveMonth, amountCents });
    const readBudget = async (store: LocalStore, user: string, month: string) =>
      monthlyBudget((await store.readJournal(user, family.id)).budgetRules, month);

    await first.store.enqueueBudget(alice, family.id, rule(december, 120_000));
    first.db.close();
    first = sqlite(file);
    await first.store.initialize();
    assert.equal(await readBudget(first.store, alice, january), 120_000);
    assert.equal(await readBudget(first.store, stranger, january), null);
    assert.equal((await first.store.readJournal(alice, family.id)).pendingCount, 1);
    const firstBudgetBatch = await first.store.readSyncBatch(alice, family.id);
    await assert.rejects(syncJournal(stranger, firstBudgetBatch), /family_required/);
    const lostResponse = await syncJournal(alice, firstBudgetBatch);
    assert.equal(lostResponse.budgetCursor, 1);
    assert.equal(lostResponse.cursor, removed.cursor);
    assert.deepEqual(await exchange(first.store, alice), lostResponse);
    await exchange(second.store, bob);
    assert.equal(await readBudget(second.store, bob, january), 120_000);
    assert.equal(await readBudget(second.store, bob, '2026-11-01'), null);

    await first.store.enqueueBudget(alice, family.id, rule(january, 140_000));
    await second.store.enqueueBudget(bob, family.id, rule(january, 300));
    await second.store.enqueueBudget(bob, family.id, rule(february, null));
    await exchange(first.store, alice);
    const bobResult = await exchange(second.store, bob);
    await exchange(first.store, alice);
    assert.equal(bobResult.budgetCursor, 4);
    assert.equal(await readBudget(first.store, alice, december), 120_000);
    assert.equal(await readBudget(first.store, alice, january), 300);
    assert.equal(await readBudget(first.store, alice, february), null);
    assert.equal(await readBudget(first.store, alice, '2027-03-01'), null);

    // A previous month's queued edit still belongs to that month after reconnecting.
    await first.store.enqueueBudget(alice, family.id, rule(december, 130_000));
    await exchange(first.store, alice);
    await exchange(second.store, bob);
    assert.equal(await readBudget(second.store, bob, december), 130_000);
    assert.equal(await readBudget(second.store, bob, january), 300);
    assert.equal(await readBudget(second.store, bob, february), null);
    const unchanged = await second.store.readSyncBatch(bob, family.id);
    await assert.rejects(syncJournal(bob, {
      ...unchanged, operations: [valid], budgetOperations: [rule(february, -1)],
    }), /check constraint/);
    assert.deepEqual(await exchange(second.store, bob), {
      cursor: removed.cursor, changes: [], budgetCursor: 5, budgetChanges: [],
    });

    const importRoot = randomUUID(), importBatch = randomUUID();
    const item = { ...groceries, id:importRoot, expenseId:importRoot, importRoot, importBatch, receiptRef:'TEST-1234', measure:{value:0.72, unit:'kg' as const} };
    const nextId = randomUUID();
    const item2 = { ...item, id:nextId, expenseId:nextId, measure:null };
    await first.store.enqueueImport(alice,family.id,[item,item2]);
    await exchange(first.store,alice);
    await exchange(second.store,bob);
    const received = (await second.store.readJournal(bob,family.id)).expenses.find(row => row.id === importRoot);
    assert.deepEqual(received?.measure,item.measure);
    assert.equal(received?.receiptRef,item.receiptRef);
    // An older phone edits the price without knowing about quantities.
    await second.store.enqueue(bob,family.id,{ ...groceries,expenseId:importRoot,id:randomUUID(),kind:'update' });
    await exchange(second.store,bob);
    assert.deepEqual((await second.store.readJournal(bob,family.id)).expenses.find(row => row.id === importRoot)?.measure,item.measure);
    const extra = randomUUID();
    const otherBatch = randomUUID();
    const concurrent = await syncJournal(alice,{...await first.store.readSyncBatch(alice,family.id),
      operations:[{...item,importBatch:otherBatch},{...item2,expenseId:extra,id:extra,importBatch:otherBatch}]});
    assert.ok(!concurrent.changes.some(change => change.id === extra));
    await assert.rejects(first.store.enqueueImport(alice,family.id,[item,item2]),/вже імпортовано/);

    // Install the purchase upgrade after both phones have existing history and a local outbox.
    const queued = { ...transport, id:randomUUID(),expenseId:randomUUID(), amountCents:135 };
    await first.store.enqueue(alice,family.id,queued);
    const before = (await first.store.readJournal(alice,family.id)).expenses.reduce((sum,row) => sum + row.amountCents,0);
    await server.exec('reset role');
    await server.exec(await readFile(new URL('../supabase/migrations/20261205110000_purchases.sql', import.meta.url), 'utf8'));
    await server.exec('set role authenticated');
    await first.store.upgradePurchaseCursor(alice,family.id);
    assert.equal((await first.store.readSyncBatch(alice,family.id)).cursor,0);
    const v4 = (user: string,batch: SyncBatch) => query<JournalSyncResponse>(user,'public.sync_family_journal_v4($1,$2,$3,$4,$5)',[
      family.id,batch.cursor,JSON.stringify(batch.operations),batch.budgetCursor,JSON.stringify(batch.budgetOperations),
    ]);
    async function syncV4(store: LocalStore,user: string) {
      const current = await store.readSyncBatch(user,family.id);
      const changes = await v4(user,current);
      await store.applySync(user,family.id,changes,current);
      return changes;
    }
    await syncV4(first.store,alice);
    assert.equal((await first.store.readJournal(alice,family.id)).expenses.reduce((sum,row) => sum + row.amountCents,0),before);
    const bankId = randomUUID(), photoId = randomUUID(), photoKey = '1'.repeat(64), monoKey = '2'.repeat(64);
    const bankPurchase = {merchant:'Ринок',currency:'EUR',originalMinor:320,rate:null,lines:[],monoKey};
    const receiptPurchase = {merchant:'Ринок',currency:'EUR',originalMinor:320,rate:null,photoKey,lines:[
      {name:'Яблука',originalMinor:220,euroCents:220,category:'groceries' as const,measure:{value:.72,unit:'kg' as const}},
      {name:'Пакети',originalMinor:100,euroCents:100,category:'home' as const,measure:null},
    ]};
    const bankCreate = {...transport,id:randomUUID(),expenseId:bankId,purchase:bankPurchase};
    const photoCreate = {...transport,id:randomUUID(),expenseId:photoId,purchase:receiptPurchase};
    await first.store.enqueue(alice,family.id,bankCreate);
    await second.store.enqueue(bob,family.id,photoCreate);
    await syncV4(first.store,alice);
    await syncV4(second.store,bob);
    const attach = {...bankCreate,id:randomUUID(),kind:'update' as const,mergeExpenseId:photoId,
      purchase:{...receiptPurchase,monoKey}};
    await second.store.enqueue(bob,family.id,attach);
    const linked = await syncV4(second.store,bob);
    assert.ok(linked.changes.some(change => change.id === photoId && change.deleted));
    await syncV4(first.store,alice);
    const state = (await first.store.readJournal(alice,family.id)).expenses.filter(row => (row.id === photoId || row.id === bankId));
    assert.equal(state.length,1);
    assert.equal(state[0].amountCents,320);
    assert.equal(summarizePeriod(state,dateRange(today,'month')).byCategory.groceries,220);
    const rejected = {...photoCreate,id:randomUUID(),expenseId:randomUUID()};
    await first.store.enqueue(alice,family.id,rejected);
    assert.deepEqual((await syncV4(first.store,alice)).conflicts,[rejected.id]);

    const ledgerExpr = 'public.receipt_scan_ledger($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)';
    const ticket = randomUUID();
    const params = [family.id,'claim',ticket,'fixture',null,null,null,null,null,2,16000,8000];
    await assert.rejects(query(alice,ledgerExpr,params),/permission denied/);
    await server.exec('set role service_role');
    const ledger = (parameters: unknown[]) => query<{state:string; requests:number; tokens:number; result:unknown}>(alice,ledgerExpr,parameters);
    assert.equal((await ledger(params)).state,'claimed');
    assert.equal((await ledger(params)).state,'processing');
    assert.equal((await ledger(params.map((value,i) => i===2 ? randomUUID() : value))).state,'waiting');
    const result = JSON.stringify({merchant:'Тест'});
    await ledger([family.id,'finish',ticket,null,result,4200,1,1000,null,2,16000,8000]);
    assert.deepEqual((await ledger(params)).result,{merchant:'Тест'});
    assert.equal((await ledger(params)).requests,1);
    assert.equal((await ledger([family.id,'status',null,null,null,null,null,null,null,2,16000,8000])).tokens,11800);

    // Reliability migration: restores, per-operation rejection, paged feed and leaving an empty journal.
    await server.exec('reset role');
    await server.exec(await readFile(new URL('../supabase/migrations/20261206090000_sync_reliability.sql', import.meta.url), 'utf8'));
    await server.exec('set role authenticated');

    // A purchase deleted earlier can be imported again from the same source.
    const reimportId = randomUUID(), reimportKey = '3'.repeat(64);
    const reimport = {...transport,id:randomUUID(),expenseId:reimportId,purchase:{...bankPurchase,monoKey:reimportKey}};
    await first.store.enqueue(alice,family.id,reimport);
    await syncV4(first.store,alice);
    await first.store.enqueue(alice,family.id,{id:randomUUID(),expenseId:reimportId,kind:'delete'});
    await syncV4(first.store,alice);
    assert.ok(!(await first.store.readJournal(alice,family.id)).expenses.some(row => row.id === reimportId));
    await first.store.enqueue(alice,family.id,{...reimport,id:randomUUID(),amountCents:330,purchase:{...reimport.purchase,originalMinor:330}});
    const restored = await syncV4(first.store,alice);
    assert.equal(restored.conflicts,undefined);
    assert.equal((await first.store.readJournal(alice,family.id)).expenses.find(row => row.id === reimportId)?.amountCents,330);
    await syncV4(second.store,bob);
    assert.ok((await second.store.readJournal(bob,family.id)).expenses.some(row => row.id === reimportId));
    // A live purchase still claims its source.
    const duplicate = {...reimport,id:randomUUID(),expenseId:randomUUID()};
    await first.store.enqueue(alice,family.id,duplicate);
    assert.deepEqual((await syncV4(first.store,alice)).conflicts,[duplicate.id]);

    // One invalid operation is rejected alone; the rest of the batch and the budget are kept.
    const good = {...transport,id:randomUUID(),expenseId:randomUUID(),note:'Ціла операція'};
    const bad = {...transport,id:randomUUID(),expenseId:randomUUID(),amountCents:-1};
    const badBudget = rule(february,-1);
    const goodBudget = rule('2027-03-01',5000);
    await second.store.enqueue(bob,family.id,bad);
    await second.store.enqueue(bob,family.id,good);
    await second.store.enqueueBudget(bob,family.id,badBudget);
    await second.store.enqueueBudget(bob,family.id,goodBudget);
    const partial = await syncV4(second.store,bob);
    assert.deepEqual(partial.rejected,[bad.id,badBudget.id]);
    const afterPartial = await second.store.readJournal(bob,family.id);
    assert.equal(afterPartial.pendingCount,0);
    assert.ok(afterPartial.expenses.some(row => row.id === good.expenseId));
    assert.ok(!afterPartial.expenses.some(row => row.id === bad.expenseId));
    assert.equal(monthlyBudget(afterPartial.budgetRules,'2027-03-01'),5000);

    // A large journal reaches a new phone in pages that end on whole revisions.
    for (let page = 0; page < 3; page++) {
      const operations = Array.from({length:100},(_,i) => ({...transport,id:randomUUID(),expenseId:randomUUID(),note:'Пакет ' + page + '-' + i}));
      await v4(alice,{...await first.store.readSyncBatch(alice,family.id),operations});
    }
    while ((await syncV4(first.store,alice)).hasMore);
    const third = sqlite();
    try {
      await third.store.initialize();
      let pages = 0, response: JournalSyncResponse;
      do {
        response = await syncV4(third.store,alice);
        pages++;
        assert.ok(response.changes.length <= 200);
      } while (response.hasMore);
      assert.ok(pages >= 2);
      const ids = (rows: { id: string }[]) => rows.map(row => row.id).sort();
      assert.deepEqual(ids((await third.store.readJournal(alice,family.id)).expenses),ids((await first.store.readJournal(alice,family.id)).expenses));
    } finally { third.db.close(); }

    // Someone who created a journal by mistake can move to the family journal while theirs is empty.
    const mistaken = randomUUID();
    await server.exec('reset role');
    await server.query('insert into auth.users values ($1)',[mistaken]);
    await server.exec('set role authenticated');
    const empty = await query<Family>(mistaken,'public.create_family($1)',['UTC']);
    await assert.rejects(query(mistaken,'public.join_family($1)',['0000-0000-0000']),/invalid_invite/);
    assert.deepEqual(await query(mistaken,'public.join_family($1)',[rotated.code]),family);
    assert.deepEqual(await query(mistaken,'public.join_family($1)',[rotated.code]),family);
    await assert.rejects(query(mistaken,'public.sync_family_expenses($1, 0, $2)',[empty.id,'[]']),/family_required/);
    // A journal with records, or with other members, cannot be left this way.
    await query(stranger,'public.sync_family_expenses($1, 0, $2)',[anotherFamily.id,JSON.stringify([{...transport,id:randomUUID(),expenseId:randomUUID()}])]);
    await assert.rejects(query(stranger,'public.join_family($1)',[rotated.code]),/already_member/);
    await assert.rejects(query(alice,'public.join_family($1)',[(await query<{ code: string }>(stranger,'public.get_family_invitation(false)')).code]),/already_member/);
    assert.deepEqual(await query(stranger,'public.get_family()'),anotherFamily);

    // Family creation date: existing families take their earliest member sign-up, in the family's time zone.
    await server.exec('reset role');
    await server.query("update auth.users set created_at = '2026-12-03 22:30:00+00' where id = $1",[alice]);
    await server.exec(await readFile(new URL('../supabase/migrations/20261207090000_family_created.sql', import.meta.url), 'utf8'));
    await server.exec('set role authenticated');
    const dated = await query<Family>(bob,'public.get_family()');
    assert.deepEqual(dated,{...family,createdOn:'2026-12-04'});
    await first.store.setFamily(alice,dated);
    assert.deepEqual(await first.store.getFamily(alice),dated);
    // A refresh from an older server without the date keeps the known one.
    await first.store.setFamily(alice,family);
    assert.deepEqual(await first.store.getFamily(alice),dated);
    const fresh = randomUUID();
    await server.exec('reset role');
    await server.query('insert into auth.users values ($1)',[fresh]);
    await server.exec('set role authenticated');
    assert.equal((await query<Family>(fresh,'public.create_family($1)',['UTC'])).createdOn,todayIn('UTC'));

    // Fourteen categories and grocery subcategories: the old server rejects a café, the new one accepts it.
    const cafePurchase = {merchant:'Кав’ярня',currency:'EUR',originalMinor:450,rate:null,lines:[
      {name:'Капучино',originalMinor:300,euroCents:300,category:'cafe' as const,measure:null},
      {name:'Круасан',originalMinor:150,euroCents:150,category:'groceries' as const,subcategory:'bakery' as const,measure:null},
    ]};
    const cafe = {...transport,id:randomUUID(),expenseId:randomUUID(),amountCents:450,category:'cafe' as const,purchase:cafePurchase};
    await first.store.enqueue(alice,family.id,cafe);
    assert.deepEqual((await syncV4(first.store,alice)).rejected,[cafe.id]);
    await server.exec('reset role');
    await server.exec(await readFile(new URL('../supabase/migrations/20261208090000_categories.sql', import.meta.url), 'utf8'));
    await server.exec('set role authenticated');
    const cafeAgain = {...cafe,id:randomUUID(),expenseId:randomUUID()};
    await first.store.enqueue(alice,family.id,cafeAgain);
    const accepted = await syncV4(first.store,alice);
    assert.equal(accepted.rejected,undefined);
    const synced = (await first.store.readJournal(alice,family.id)).expenses.find(row => row.id === cafeAgain.expenseId);
    assert.equal(synced?.pending,false);
    assert.equal(synced?.purchase?.lines[1].subcategory,'bakery');
    const totals = summarizePeriod(synced ? [synced] : [],dateRange(today,'month'));
    assert.equal(totals.byCategory.cafe,300);
    assert.equal(totals.bySubcategory.bakery,150);
    // A subcategory belongs only to groceries and only to the known list.
    for (const line of [
      {name:'Кава',originalMinor:450,euroCents:450,category:'cafe',subcategory:'drinks',measure:null},
      {name:'Кава',originalMinor:450,euroCents:450,category:'groceries',subcategory:'coffee',measure:null},
    ]) {
      const wrong = {...cafe,id:randomUUID(),expenseId:randomUUID(),purchase:{...cafePurchase,lines:[line]}} as unknown as Operation;
      await first.store.enqueue(alice,family.id,wrong);
      assert.deepEqual((await syncV4(first.store,alice)).rejected,[wrong.id]);
    }

    // Forecast migration: attempt history, growing reservation, release moments and Groq's daily block.
    await server.exec('reset role');
    await server.exec(await readFile(new URL('../supabase/migrations/20261209090000_receipt_forecast.sql', import.meta.url), 'utf8'));
    // The Edge Function of the previous release keeps working: 12 arguments, `samples` in the answer.
    await server.exec('set role service_role');
    const legacy = await query<{state:string; samples:number[]}>(alice,ledgerExpr,[family.id,'status',null,null,null,null,null,null,null,2,16000,8000]);
    assert.deepEqual([legacy.state,legacy.samples],['status',[4200]]);
    await server.exec('reset role');
    type Forecast = {state:string; requests:number; tokens:number; tokenHeadroom:number; reserve:number; blockedUntil:string|null;
      history:{tokens:number; at:string; outcome:string}[]; releases:{at:string; tokens:number; requests:number}[]};
    const forecastExpr = 'public.receipt_scan_ledger($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)';
    await server.exec('set role authenticated');
    await assert.rejects(query(alice,forecastExpr,[family.id,'status',null,null,null,null,null,null,null,10,100000,8000,null]),/permission denied/);
    await server.exec('set role service_role');
    const scans = (action:string, id:string|null, extra:{result?:unknown; tokens?:number|null; retry?:number|null; usage?:unknown} = {}) =>
      query<Forecast>(alice,forecastExpr,[family.id,action,id,'photo',extra.result===undefined?null:JSON.stringify(extra.result),
        extra.tokens??null,null,null,extra.retry??null,10,100000,8000,extra.usage===undefined?null:JSON.stringify(extra.usage)]);
    const initial = await scans('status',null);
    assert.equal(initial.reserve,8000);
    // The finished attempt of the old ledger test seeded the history; it has no measured split, so the
    // reservation stays at its base.
    assert.deepEqual(initial.history.map(row => [row.tokens,row.outcome]),[[4200,'done']]);
    const seeded = initial.history.length;
    const firstScan = randomUUID();
    const claimedState = await scans('claim',firstScan);
    assert.equal(claimedState.state,'claimed');
    assert.equal(claimedState.tokens,initial.tokens - 8000);
    assert.ok(claimedState.releases.some(row => row.tokens === 8000 && row.requests === 1));
    const doneState = await scans('finish',firstScan,{result:{merchant:'Тест'},tokens:9500,usage:{promptTokens:6000,completionTokens:3500,imageBytes:120000,items:4}});
    assert.equal(doneState.reserve,9500,'the reservation grows to the most expensive measured attempt');
    assert.deepEqual(doneState.history[0],{tokens:9500,at:doneState.history[0].at,outcome:'done'});
    await server.exec('reset role');
    assert.deepEqual((await server.query('select outcome, tokens, prompt_tokens, completion_tokens, image_bytes, items from tracker_private.receipt_history where id = $1',[firstScan])).rows,
      [{outcome:'done',tokens:9500,prompt_tokens:6000,completion_tokens:3500,image_bytes:120000,items:4}]);
    await server.exec('set role service_role');

    // An unreadable photo keeps the reservation charged and is remembered apart from a plain failure.
    const unreadableScan = randomUUID();
    assert.equal((await scans('claim',unreadableScan)).state,'claimed');
    const afterUnreadable = await scans('finish',unreadableScan,{usage:{unreadable:true,imageBytes:1000}});
    assert.deepEqual(afterUnreadable.history[0],{tokens:9500,at:afterUnreadable.history[0].at,outcome:'unreadable'});

    // An attempt that never finished becomes a failure with its reservation.
    const staleScan = randomUUID();
    assert.equal((await scans('claim',staleScan)).state,'claimed');
    await server.exec('reset role');
    await server.query("update tracker_private.receipt_requests set created_at = now() - interval '2 minutes' where id = $1",[staleScan]);
    await server.query("insert into tracker_private.receipt_history (family_id,id,created_at,outcome,tokens) values ($1,$2,now() - interval '121 days','done',4000)",[family.id,randomUUID()]);
    await server.exec('set role service_role');
    const afterStale = await scans('status',null);
    assert.equal(afterStale.history.find(row => row.outcome === 'failed')?.tokens,9500);
    assert.equal(afterStale.history.length,seeded + 3,'attempts older than 120 days are forgotten');

    // Groq refused before inference: nothing is spent, the attempt is not a cost sample.
    const limitedScan = randomUUID();
    assert.equal((await scans('claim',limitedScan)).state,'claimed');
    const refusedState = await scans('finish',limitedScan,{tokens:0,retry:30});
    assert.equal(refusedState.history.length,seeded + 3);
    assert.ok(refusedState.releases.some(row => row.tokens === 0 && row.requests === 0));
    assert.equal(refusedState.blockedUntil,null);

    // A daily refusal without a retry time is still a refusal before inference: no request is used.
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set retry_until = null where family_id = $1',[family.id]);
    await server.exec('set role service_role');
    const silentScan = randomUUID();
    assert.equal((await scans('claim',silentScan)).state,'claimed');
    const silent = await scans('finish',silentScan,{tokens:0,usage:{daily:true}});
    assert.ok(silent.releases.some(row => row.tokens === 0 && row.requests === 0) && Date.parse(silent.blockedUntil!) > Date.now() + 3500_000);
    assert.equal(silent.history.length,seeded + 3);
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set blocked_until = null where family_id = $1',[family.id]);
    await server.exec('set role service_role');

    // A daily limit from Groq blocks every claim until its retry time.
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set retry_until = null where family_id = $1',[family.id]);
    await server.exec('set role service_role');
    const dailyScan = randomUUID();
    assert.equal((await scans('claim',dailyScan)).state,'claimed');
    const blockedState = await scans('finish',dailyScan,{tokens:0,retry:3600,usage:{daily:true}});
    assert.ok(Date.parse(blockedState.blockedUntil!) > Date.now() + 3500_000);
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set retry_until = null where family_id = $1',[family.id]);
    await server.exec('set role service_role');
    assert.equal((await scans('claim',randomUUID())).state,'exhausted');

    // A scan that cost more than was left keeps its debt in the signed headroom.
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set blocked_until = null, retry_until = null where family_id = $1',[family.id]);
    await server.exec('set role service_role');
    const costlyScan = randomUUID();
    const beforeCostly = await scans('claim',costlyScan);
    assert.equal(beforeCostly.state,'claimed');
    const costly = await scans('finish',costlyScan,{result:{merchant:'Довгий чек'},tokens:beforeCostly.tokens + 9500 + 4000,usage:{promptTokens:4000,completionTokens:3000}});
    assert.equal(costly.tokens,0);
    assert.equal(costly.tokenHeadroom,-4000);

    // An attempt nobody looked at for more than a day still reaches the history before the window forgets it.
    await server.exec('reset role');
    await server.query('update tracker_private.receipt_limits set retry_until = null where family_id = $1',[family.id]);
    await server.query("delete from tracker_private.receipt_requests where family_id = $1",[family.id]);
    await server.exec('set role service_role');
    const forgotten = randomUUID();
    assert.equal((await scans('claim',forgotten)).state,'claimed');
    await server.exec('reset role');
    await server.query("update tracker_private.receipt_requests set created_at = now() - interval '25 hours' where id = $1",[forgotten]);
    await server.exec('set role service_role');
    await scans('status',null);
    await server.exec('reset role');
    assert.deepEqual((await server.query('select outcome from tracker_private.receipt_history where id = $1',[forgotten])).rows,[{outcome:'failed'}]);
  } finally {
    first.db.close();
    second.db.close();
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('imports stay atomic at the sync batch boundary and repeated saves roll back locally', async () => {
  const { db,store } = sqlite();
  try {
    await store.initialize();
    const create = (): Operation => {
      const id = randomUUID();
      return {id,expenseId:id,kind:'create',amountCents:100,category:'home',spentOn:'2026-12-01',note:'Покупка'};
    };
    for (let i=0;i<99;i++) await store.enqueue('a','f',create());
    const batch = randomUUID();
    const group = [create(),create()].map(row => ({...row, importBatch:batch}));
    await store.enqueueImport('a','f',group);
    assert.equal((await store.readSyncBatch('a','f')).operations.length,99);
    await assert.rejects(store.enqueueImport('a','f',[create(),group[0]]),/вже імпортовано/);
    assert.equal((await store.readJournal('a','f')).expenses.length,101);
  } finally {db.close();}
});

test('editing an open draft never turns into a second, ignored create', async () => {
  const { db,store } = sqlite();
  try {
    await store.initialize();
    const order = { merchant:'Ринок', currency:'USD', originalMinor:1000, lines:[] } as unknown as import('../src/purchase.ts').PurchaseDraft['order'];
    const draft = { id:randomUUID(), operationId:randomUUID(), date:'2026-12-05', note:'', category:'other' as const, order };
    const edit = (): Operation => ({ id:randomUUID(), expenseId:draft.id, kind:'create', amountCents:900, category:'home', spentOn:'2026-12-05', note:'Правка' });

    // The draft is still open: the edit becomes its create.
    await store.writeDraft('a','f',draft);
    const first = edit();
    await store.finishDraft('a','f',draft.operationId,first);
    let batch = await store.readSyncBatch('a','f');
    assert.deepEqual(batch.operations.map(op => op.kind),['create']);
    assert.deepEqual(await store.readDrafts('a','f'),[]);

    // The sync loop already queued the draft: the edit is an update, and a stale draft cannot be rewritten.
    const reopened = { ...draft, operationId:randomUUID() };
    await store.writeDraft('a','f',reopened);
    await store.completeDraft('a','f',reopened,{ ...edit(), id:reopened.operationId });
    assert.equal(await store.replaceDraft('a','f',reopened.operationId,{ ...reopened, operationId:randomUUID() }),false);
    await store.finishDraft('a','f',reopened.operationId,edit());
    batch = await store.readSyncBatch('a','f');
    assert.deepEqual(batch.operations.map(op => op.kind),['create','create','update']);

    // Deleting a draft that already became a purchase deletes the purchase.
    await store.discardDraft('a','f',reopened,randomUUID());
    batch = await store.readSyncBatch('a','f');
    assert.equal(batch.operations.at(-1)?.kind,'delete');
    assert.ok(!(await store.readJournal('a','f')).expenses.some(row => row.id === draft.id));
  } finally { db.close(); }
});

test('the journal moves only between the creation period, periods with records and the current one', () => {
  const today = '2026-12-17';
  const dates = ['2026-12-15','2026-12-03','2026-12-03','2026-11-28'];
  // Month: November holds a record from before the family was created, so it stays reachable.
  assert.deepEqual(availableOffsets(today,'month','2026-12-04',dates),[-1,0]);
  assert.deepEqual(availableOffsets(today,'month','2026-12-04',[]),[0]);
  assert.deepEqual(availableOffsets('2027-02-10','month','2026-12-04',[]),[-2,0]);
  // Days skip the empty ones.
  const days = availableOffsets(today,'day','2026-12-04',dates);
  assert.deepEqual(days,[-19,-14,-13,-2,0]);
  assert.deepEqual(adjacentOffsets(days,0),{previous:-2,next:undefined});
  assert.deepEqual(adjacentOffsets(days,-2),{previous:-13,next:0});
  assert.deepEqual(adjacentOffsets(days,-19),{previous:undefined,next:-14});
  // An offset that is not in the list (e.g. after deleting records) still finds its neighbours.
  assert.deepEqual(adjacentOffsets(days,-5),{previous:-13,next:-2});
  // Weeks start on Monday: 3 Dec and 4 Dec share the week of 30 Nov.
  assert.deepEqual(availableOffsets(today,'week','2026-12-04',dates),[-3,-2,0]);
  // Older caches without the creation date still reach every record.
  assert.deepEqual(availableOffsets(today,'month',undefined,dates),[-1,0]);
  // The budget follows the shown day or week, never a month after today.
  assert.equal(focusMonth(today,'week',-3).start,'2026-11-01');
  assert.equal(focusMonth(today,'week',-2).start,'2026-12-01');
  assert.equal(focusMonth('2026-11-30','week',0).start,'2026-11-01');
  assert.equal(focusMonth(today,'day',-20).start,'2026-11-01');
  assert.equal(focusMonth(today,'month',-1).start,'2026-11-01');
  // Years: the current one, the creation year and years with records.
  assert.deepEqual(availableOffsets(today,'year','2026-12-04',[...dates,'2024-05-01']),[-2,0]);
  assert.deepEqual(dateRange(today,'year',-1),{start:'2025-01-01',end:'2026-01-01'});
  assert.equal(displayPeriod(dateRange(today,'year'),'year'),'2026 рік');
  // The budget of a past year follows its December, of this year the current month.
  assert.equal(focusMonth(today,'year',-1).start,'2025-12-01');
  assert.equal(focusMonth(today,'year',0).start,'2026-12-01');
});

test('year totals per month and purchases without lines keep their grocery subcategory', () => {
  const row = (spentOn: string, amountCents: number, subcategory?: 'dairy') => ({
    id: randomUUID(), revision: 1, pending: false, amountCents, category: 'groceries' as const, spentOn, note: '',
    purchase: { merchant: '', currency: 'EUR', originalMinor: amountCents, rate: null, lines: [], subcategory },
  });
  const rows = [row('2026-01-31', 100), row('2026-12-01', 250, 'dairy'), row('2025-12-31', 999)];
  const months = monthlyTotals(rows, '2026-01-01');
  assert.equal(months[0], 100);
  assert.equal(months[11], 250);
  assert.equal(months.reduce((sum, value) => sum + value, 0), 350);
  const summary = summarizePeriod(rows, dateRange('2026-06-01', 'year'));
  assert.equal(summary.bySubcategory.dairy, 250);
  assert.equal(summary.bySubcategory.other, 100);
  // A category this version does not know is counted as «Інше», not lost.
  const future = { ...row('2026-03-01', 70), category: 'garden', purchase: undefined } as unknown as ReturnType<typeof row>;
  assert.equal(summarizePeriod([future], dateRange('2026-06-01', 'year')).byCategory.other, 70);
});

test('a phone cache from before the creation date gains the column without losing the journal', async () => {
  const { db,store } = sqlite();
  try {
    db.exec('CREATE TABLE family_cache (account_id TEXT PRIMARY KEY, family_id TEXT NOT NULL, time_zone TEXT NOT NULL)');
    db.exec("INSERT INTO family_cache VALUES ('a','f','Europe/Madrid')");
    await store.initialize();
    assert.deepEqual(await store.getFamily('a'),{id:'f',timeZone:'Europe/Madrid'});
    await store.setFamily('a',{id:'f',timeZone:'Europe/Madrid',createdOn:'2026-12-04'});
    assert.deepEqual(await store.getFamily('a'),{id:'f',timeZone:'Europe/Madrid',createdOn:'2026-12-04'});
    await store.initialize();
    // Moving to another family does not carry the old date over.
    await store.setFamily('a',{id:'g',timeZone:'UTC'});
    assert.deepEqual(await store.getFamily('a'),{id:'g',timeZone:'UTC'});
  } finally { db.close(); }
});
