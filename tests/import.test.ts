import test from 'node:test';
import assert from 'node:assert/strict';
import { URL } from 'node:url';

import { allocate, parseMinor, paymentCandidates, pricedPurchase, searchPurchases } from '../src/purchase.ts';
import { exchangeRate } from '../src/exchange.ts';
import { validateReceipt } from '../supabase/functions/_shared/receipt-v2.ts';
import type { Expense } from '../src/domain.ts';

const today = '2026-12-05';
const raw = {
  documentType: 'receipt',
  merchant: 'Тестовий магазин',
  date: today,
  currency: 'UAH',
  total: '120.00',
  flags: [],
  items: [
    { name: 'Яблука', amount: '40.00', quantity: '0.720', unit: 'kg', category: 'groceries', subcategory: 'produce' },
    { name: 'Сік', amount: '40', quantity: '250', unit: 'ml', category: 'groceries', subcategory: 'drinks' },
    { name: 'Проїзд', amount: '40', quantity: null, unit: null, category: 'transport', subcategory: null },
  ],
};
test('receipt contract rejects invented prices for unrelated photos and invalid field pairs', () => {
  assert.deepEqual(validateReceipt(raw), raw);
  assert.deepEqual(validateReceipt({ ...raw, documentType: 'payment' }).items, []);
  assert.deepEqual(validateReceipt({ ...raw, flags: ['multiple_receipts'] }).items, []);
  assert.equal(validateReceipt({ ...raw, documentType: 'products' }).items[0].amount, null);
  assert.throws(() => validateReceipt({ ...raw, total: '-120' }), /schema/);
  assert.throws(() => validateReceipt({ ...raw, extra: 'unknown' }), /schema/);
  assert.throws(() => validateReceipt({ ...raw, date: '2026-02-31' }), /schema/);
  assert.throws(() => validateReceipt({ ...raw, items: [{ ...raw.items[0], unit: null }] }), /schema/);
  // Subcategories: unknown ids are rejected, a subcategory outside groceries is dropped.
  assert.throws(() => validateReceipt({ ...raw, items: [{ ...raw.items[0], subcategory: 'coffee' }] }), /schema/);
  assert.equal(validateReceipt({ ...raw, items: [{ ...raw.items[2], subcategory: 'drinks' }] }).items[0].subcategory, null);
  assert.equal(validateReceipt({ ...raw, items: [{ ...raw.items[0], category: 'cafe', subcategory: null }] }).items[0].category, 'cafe');
});
test('allocation preserves the booked sum and handles different currency scales', () => {
  assert.deepEqual(allocate([4000, 4000, 4000], 301), [101, 100, 100]);
  assert.deepEqual(allocate([4000, 4000, 4000], 11000), [3667, 3667, 3666]);
  assert.equal(parseMinor('200', 'JPY'), 200);
  assert.equal(parseMinor('1.234', 'KWD'), 1234);
  assert.equal(parseMinor('12.10', 'JPY'), null);
  const order = {
    currency: 'UAH',
    merchant: 'Маркет',
    originalMinor: 12000,
    lines: [
      {
        name: 'Яблука',
        originalMinor: 6000,
        category: 'groceries' as const,
        measure: { unit: 'kg' as const, value: 0.72 },
      },
      { name: 'Серветки', originalMinor: 6000, category: 'home' as const, measure: null },
    ],
  };
  const rate = {
    source: 'monobank' as const,
    eurPerUnit: '0.025',
    quotedAt: '2026-12-05',
    convertedAt: '2026-12-05T04:30:00Z',
  };
  const priced = pricedPurchase(order, rate, 301);
  assert.equal(priced.amountCents, 301);
  assert.deepEqual(
    priced.purchase.lines.map((line) => line.euroCents),
    [151, 150],
  );
  const bank: Expense = {
    ...priced,
    id: '1',
    revision: 1,
    pending: false,
    spentOn: today,
    note: 'Сімейна покупка',
    category: 'other',
    purchase: { ...priced.purchase, monoKey: 'bank' },
  };
  assert.equal(paymentCandidates([bank], '2026-12-02', 'UAH', 12000).length, 1);
  assert.equal(paymentCandidates([bank], '2026-12-01', 'UAH', 12000).length, 0);
  assert.equal(searchPurchases([bank], 'маркет яблука', 'groceries', null)[0].lines[0].measure?.value, 0.72);
  assert.equal(searchPurchases([bank], 'яблука', 'home', null).length, 0);
});
test('live monobank conversion uses the EUR sell rate and cross rates in the correct direction', async (t) => {
  const now = Math.floor(Date.now() / 1000);
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([
      { currencyCodeA: 978, currencyCodeB: 980, rateBuy: 47, rateSell: 50, date: now },
      { currencyCodeA: 840, currencyCodeB: 980, rateBuy: 40, rateSell: 42, date: now },
    ]),
  );
  assert.equal((await exchangeRate('UAH'))?.eurPerUnit, '0.020000000000');
  assert.equal((await exchangeRate('USD'))?.eurPerUnit, '0.800000000000');
  send.mock.mockImplementation(async () =>
    Response.json([
      { cc: 'EUR', rate_per_unit: 50 },
      { cc: 'JPY', rate_per_unit: 0.25 },
    ]),
  );
  assert.equal((await exchangeRate('JPY'))?.eurPerUnit, '0.005000000000');
  assert.equal((await exchangeRate('JPY'))?.source, 'NBU');
});
test('when monobank is down the NBU rate is used, and monobank is not asked again for a minute', async (t) => {
  // A fresh module instance: the one above remembers monobank's answer for a minute.
  const { exchangeRate: fresh } = (await import('../src/exchange.ts?monobank-down' as string)) as typeof import('../src/exchange.ts');
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    if (url.startsWith('https://api.monobank.ua')) return new Response('Too many requests', { status: 429 });
    return Response.json([
      { cc: 'EUR', rate_per_unit: 50 },
      { cc: 'USD', rate_per_unit: 40 },
    ]);
  });
  const rate = await fresh('USD');
  assert.deepEqual([rate?.source, rate?.eurPerUnit], ['NBU', '0.800000000000']);
  await fresh('USD');
  assert.equal(calls.filter((url) => url.startsWith('https://api.monobank.ua')).length, 1);
});
test('monobank adapter returns completed debits and sends the token only to monobank', async (t) => {
  const { monoEntries } = await import('../src/importServices.ts');
  const debit = { id: 'abc', time: 1, amount: -100, hold: false, description: 'Покупка' };
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([debit, { ...debit, hold: true }, { ...debit, amount: 50 }]),
  );
  const page = await monoEntries('test-bank', 'card/x');
  assert.deepEqual(page.entries, [debit]);
  assert.equal(page.olderTo, undefined);
  const [url, options] = send.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.ok(url.startsWith('https://api.monobank.ua/personal/statement/card%2Fx/'));
  assert.deepEqual(options.headers, { 'X-Token': 'test-bank' });
});

test('a full monobank page offers the older part of the 30-day window without repeating rows', async (t) => {
  const { MONO_PAGE, mergeMonoEntries, monoEntries } = await import('../src/importServices.ts');
  const to = 2_000_000_000;
  const from = to - 30 * 86400;
  const row = (i: number) => ({ id: 'n' + i, time: to - i * 60, amount: -100 - i, hold: false, description: 'Покупка' });
  const full = Array.from({ length: MONO_PAGE }, (_, i) => row(i));
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(full));
  const first = await monoEntries('test-bank', 'card', to);
  assert.equal(first.entries.length, MONO_PAGE);
  assert.equal(first.olderTo, to - (MONO_PAGE - 1) * 60);
  send.mock.mockImplementation(async () => Response.json([row(MONO_PAGE - 1), row(MONO_PAGE)]));
  const second = await monoEntries('test-bank', 'card', first.olderTo, first.from);
  const [url] = send.mock.calls[1].arguments as unknown as [string];
  assert.ok(url.endsWith('/' + from + '/' + first.olderTo));
  assert.equal(second.olderTo, undefined);
  const merged = mergeMonoEntries(first.entries, second.entries);
  assert.equal(merged.length, MONO_PAGE + 1);
  assert.equal(merged.at(-1)?.id, 'n' + MONO_PAGE);
});

test('all 30 annotated PNGs exist and their expected responses satisfy receipt-v2', async () => {
  const { readFile } = await import('node:fs/promises');
  const folder = new URL('../supabase/functions/_shared/fixtures/', import.meta.url);
  const items = JSON.parse(await readFile(new URL('expected.json', folder), 'utf8'));
  assert.equal(items.length, 30);
  for (const item of items) {
    assert.doesNotThrow(() => validateReceipt(item.expected), item.name);
    const png = await readFile(new URL(item.name + '.png', folder));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  }
});
