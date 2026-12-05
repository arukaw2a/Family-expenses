import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { validateReceipt, version } from '../supabase/functions/_shared/receipt-v2.ts';
import { receiptCompletion } from '../supabase/functions/_shared/groq.ts';

const directory = new URL('../supabase/functions/_shared/fixtures/', import.meta.url);
const fixtures = JSON.parse(await readFile(new URL('expected.json', directory), 'utf8'));
const key = process.env.GROQ_EVAL_API_KEY;
const url = 'https://api.groq.com/openai/v1/chat/completions';
if (!key) throw new Error('Вкажіть GROQ_EVAL_API_KEY для тестової організації Groq.');
const metrics = Object.fromEntries(
  ['documentType', 'totals', 'lineAmounts', 'categories', 'subcategories', 'quantities', 'lineCount', 'flags'].map((metric) => [
    metric,
    [0, 0],
  ]),
);
function score(metric, pass) {
  metrics[metric][1]++;
  if (pass) metrics[metric][0]++;
}
function sameNumber(actual, expected) {
  return actual === null || expected === null ? actual === expected : Number(actual) === Number(expected);
}
for (const [index, fixture] of fixtures.entries()) {
  const blob = await readFile(new URL(fixture.name + '.png', directory));
  const options = {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(receiptCompletion('image/png', blob.toString('base64'))),
  };
  if (index) await wait(30_000);
  let result = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
  if (result.status === 429) {
    const seconds = Number(result.headers.get('retry-after') ?? 60);
    if (!Number.isFinite(seconds) || seconds > 90) throw new Error('Квоту Groq вичерпано.');
    await wait(Math.max(seconds, 30) * 1000);
    result = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
  }
  if (!result.ok) throw new Error('Groq HTTP ' + result.status + ' on ' + fixture.name);
  const payload = await result.json();
  const choice = payload.choices?.[0];
  const expected = validateReceipt(fixture.expected);
  let actual;
  try {
    actual = choice?.finish_reason === 'stop' ? validateReceipt(JSON.parse(choice.message.content)) : null;
  } catch {
    actual = null;
  }
  score('documentType', actual?.documentType === expected.documentType);
  score(
    'totals',
    Boolean(actual && sameNumber(actual.total, expected.total) && actual.currency === expected.currency),
  );
  score('lineCount', actual?.items.length === expected.items.length);
  score('flags', Boolean(actual && expected.flags.every((flag) => actual.flags.includes(flag))));
  for (const [i, item] of expected.items.entries()) {
    const found = actual?.items[i];
    score('lineAmounts', Boolean(found && sameNumber(found.amount, item.amount)));
    score('categories', found?.category === item.category);
    if (item.subcategory) score('subcategories', found?.subcategory === item.subcategory);
    score('quantities', Boolean(found && sameNumber(found.quantity, item.quantity) && found.unit === item.unit));
  }
  console.log(fixture.name, actual ? 'ok' : 'invalid model response');
}
console.log(
  JSON.stringify({ version, model: receiptCompletion('', '').model, fixtures: fixtures.length, metrics }, null, 2),
);
