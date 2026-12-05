import test from 'node:test';
import assert from 'node:assert/strict';
import { costModel, forecast, planner, reservation } from '../supabase/functions/_shared/quota.ts';
import type { Attempt, Ledger } from '../supabase/functions/_shared/quota.ts';
import { capacityAt, formatCapacity, nextChange, nextIncrease } from '../src/receiptQuota.ts';

const now = Date.parse('2026-12-05T10:00:00Z');
const at = (offset: number) => new Date(now + offset).toISOString();
const hour = 3_600_000;
const day = 24 * hour;
const attempts = (count: number, tokens: number, offset = 0, outcome = 'done'): Attempt[] =>
  Array.from({ length: count }, () => ({ tokens, at: at(-offset), outcome }));
const ledger = (extra: Partial<Ledger> = {}): Ledger => ({ requests: 1000, tokens: 200_000, updatedAt: at(0), ...extra });

test('a family without history gets a cautious forecast from the pessimistic prior', () => {
  const quota = forecast(ledger());
  assert.ok(quota.low! > 25 && quota.low! < 40, String(quota.low));
  assert.ok(quota.low! <= quota.high!);
  assert.equal(quota.photos, quota.low, 'older app versions read the worst case');
  assert.equal(quota.schedule?.[0].at, at(0));
});

test('the last scan only needs the reservation: 15 000 tokens and 3000-token scans give 3 photos, not 5', () => {
  const quota = forecast(ledger({ tokens: 15_000, history: attempts(200, 3_000) }));
  assert.deepEqual([quota.low, quota.high], [3, 3]);
  assert.deepEqual([forecast(ledger({ tokens: reservation - 1, history: attempts(200, 3_000) })).low], [0]);
  assert.equal(forecast(ledger({ tokens: reservation, history: attempts(200, 3_000) })).low, 1);
});

test('the worst case sums photo costs instead of multiplying a pessimistic single cost', () => {
  // Half the scans cost 3000, half 4000. Forty photos at the 90th percentile of one photo (4000) would cost
  // 160 000; the sum of forty photos rarely gets near that, so more than 48 fit into 192 000.
  const history = [...attempts(100, 3_000), ...attempts(100, 4_000)];
  const quota = forecast(ledger({ history }));
  assert.ok(quota.low! > 48 && quota.low! <= quota.high!, `${quota.low}–${quota.high}`);
});

test('requests, failures and old history shape the forecast', () => {
  assert.equal(forecast(ledger({ requests: 2, history: attempts(50, 3_000) })).low, 2);
  assert.equal(forecast(ledger({ requests: 0 })).low, 0);
  const cheap = forecast(ledger({ history: attempts(100, 3_000) })).low!;
  const failing = forecast(ledger({ history: [...attempts(70, 3_000), ...attempts(30, 8_000, 0, 'unreadable')] })).low!;
  assert.ok(failing < cheap, `${failing} < ${cheap}`);
  const recentExpensive = forecast(ledger({ history: [...attempts(30, 3_000), ...attempts(30, 7_000, 0)] })).low!;
  const oldExpensive = forecast(ledger({ history: [...attempts(30, 3_000), ...attempts(30, 7_000, 100 * day)] })).low!;
  assert.ok(oldExpensive > recentExpensive, `${oldExpensive} > ${recentExpensive}`);
  // Requests Groq refused before inference cost nothing and say nothing about the price of a photo.
  assert.deepEqual(costModel(attempts(20, 0, 0, 'limited'), now), costModel([], now));
});

test('more budget never means fewer photos', () => {
  const count = planner(costModel(attempts(40, 3_500), now), reservation, 200_000);
  let previous = { low: 0, high: 0 };
  for (let budget = 0; budget <= 200_000; budget += 1_750) {
    const next = count(budget, 1000);
    assert.ok(next.low >= previous.low && next.high >= previous.high && next.low <= next.high, String(budget));
    previous = next;
  }
});

test('the schedule shows when the 24-hour window returns photos and respects a daily block', () => {
  const history = attempts(200, 3_000);
  const releases = [
    { at: at(0), tokens: 50_000, requests: 1 },
    { at: at(hour), tokens: 10_000, requests: 1 },
    { at: at(3 * hour), tokens: 20_000, requests: 1 },
  ];
  const quota = forecast(ledger({ tokens: 7_000, history, releases }));
  assert.deepEqual(
    quota.schedule?.map((row) => [row.at, row.low]),
    [
      [at(0), 0],
      [at(hour), 4],
      [at(3 * hour), 10],
    ],
    'a release at the current moment is still counted as used',
  );
  assert.equal(nextChange(quota, now), now + hour);
  assert.deepEqual(capacityAt(quota, now + 2 * hour), { low: 4, high: 4 });
  assert.deepEqual(nextIncrease(quota, now), { at: now + hour, gain: 4 });
  assert.deepEqual(nextIncrease(quota, now + hour), { at: now + 3 * hour, gain: 6 });

  const blocked = forecast(ledger({ tokens: 50_000, history, releases, blockedUntil: at(2 * hour) }));
  assert.deepEqual(
    blocked.schedule?.map((row) => [row.at, row.low]),
    [
      [at(0), 0],
      [at(2 * hour), 17],
      [at(3 * hour), 23],
    ],
    'Groq said the daily limit is spent: nothing until the block ends, whatever the ledger counts',
  );
});

test('the app shows one cautious number unless the range is worth it, and reads older cached answers', () => {
  assert.equal(formatCapacity({ low: 40, high: 41 }), 'щонайменше 40');
  assert.equal(formatCapacity({ low: 30, high: 32 }), 'щонайменше 30');
  assert.equal(formatCapacity({ low: 20, high: 22 }), '20–22');
  assert.equal(formatCapacity({ low: 3, high: 5 }), '3–5');
  assert.equal(formatCapacity({ low: 0, high: 1 }), 'щонайменше 0');
  assert.deepEqual(capacityAt({ photos: 7, updatedAt: at(0) }, now), { low: 7, high: 7 });
  assert.equal(nextIncrease({ photos: 7, updatedAt: at(0) }, now), undefined);
});

test('a large daily budget with cheap photos stays fast', () => {
  const started = performance.now();
  const quota = forecast(ledger({ tokens: 1_000_000, history: attempts(200, 2_000) }));
  assert.ok(quota.low! > 400);
  assert.ok(performance.now() - started < 2_000);
});

test('real scans of about 1950 tokens raise the forecast step by step, without jumps', () => {
  // The server ledger of 05.12: 188 673 tokens and 996 requests left, scans of 1 791–1 947 tokens.
  const done = [1947, 1947, 1791, 1946, 1905];
  const steps = Array.from({ length: 31 }, (_, count) =>
    forecast(ledger({ requests: 996, tokens: 188_673, history: Array.from({ length: count }, (_, i) => ({ tokens: done[i % 5], at: at(0), outcome: 'done' })) })).low!,
  );
  assert.ok(steps.every((value, i) => !i || (value >= steps[i - 1] && value - steps[i - 1] <= 4)), steps.join(' '));
  assert.ok(steps[0] < 40 && steps[30] > 65, steps.join(' '));
  // Never more than the ledger would allow if every photo cost the cheapest seen price.
  assert.ok(steps[30] <= 1 + Math.floor((188_673 - reservation) / 1_791));
});

test('a debt from a scan that cost more than was left delays the releases', () => {
  const history = attempts(200, 3_000);
  // The ledger shows 0 left but is 4000 over the limit: a 9000-token release brings back only 5000.
  const quota = forecast(ledger({ tokens: 0, tokenHeadroom: -4_000, history, releases: [{ at: at(hour), tokens: 9_000, requests: 1 }] }));
  assert.deepEqual(quota.schedule?.map((row) => row.low), [0]);
  const later = forecast(ledger({ tokens: 0, tokenHeadroom: -4_000, history, releases: [{ at: at(hour), tokens: 13_000, requests: 1 }] }));
  assert.deepEqual(later.schedule?.map((row) => row.low), [0, 1]);
  // Requests behave the same: the signed headroom, not the clamped count, receives the releases.
  const requests = forecast(ledger({ requests: 0, requestHeadroom: -1, history, releases: [{ at: at(hour), tokens: 0, requests: 1 }] }));
  assert.deepEqual(requests.schedule?.map((row) => row.low), [0]);
});

test('counts stop at the requests left and large budgets switch to coarser, still pessimistic steps', () => {
  const tiny = forecast(ledger({ tokens: 5_000_000, requests: 1000, history: attempts(200, 1_000) }));
  // 5 000 000 tokens use 5000-token steps, so 1000-token photos count as 5000: cautious, and capped by requests.
  assert.ok(tiny.low! >= 900 && tiny.high! <= 1000, `${tiny.low}–${tiny.high}`);
  assert.equal(forecast(ledger({ tokens: 200_000, requests: 3, history: attempts(200, 1_000) })).high, 3);
  const spread = Array.from({ length: 200 }, (_, i) => ({ tokens: 1_500 + (i % 40) * 250, at: at(-i * hour), outcome: 'done' }));
  const started = performance.now();
  const big = forecast(ledger({ tokens: 1_000_000, requests: 1000, history: spread }));
  assert.ok(performance.now() - started < 1_000, 'a status call stays cheap');
  const cheapest = 1 + Math.floor((1_000_000 - reservation) / 1_500);
  assert.ok(big.low! > 120 && big.high! < cheapest, `${big.low}–${big.high}`);
});

test('times read naturally in Ukrainian', async () => {
  const { formatMoment } = await import('../src/receiptQuota.ts');
  const local = (h: number, m: number, plusDays = 0) => new Date(2026, 11, 5 + plusDays, h, m).getTime();
  assert.equal(formatMoment(local(14, 20), local(10, 0)), 'о 14:20');
  assert.equal(formatMoment(local(11, 5), local(10, 0)), 'об 11:05');
  assert.equal(formatMoment(local(9, 30, 1), local(22, 0)), 'завтра о 09:30');
});
