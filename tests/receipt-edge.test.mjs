import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('receipt endpoint verifies family, sends strict Qwen request and returns cached results', async (t) => {
  const values = {
    SUPABASE_URL: 'https://test.invalid',
    SUPABASE_ANON_KEY: 'test-public',
    SUPABASE_SERVICE_ROLE_KEY: 'test-admin',
    RECEIPT_FAMILY_ID: 'allowed-family',
    GROQ_API_KEY: 'test-groq',
  };
  let handle;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'person' });
    if (url.endsWith('/rest/v1/rpc/get_family')) {
      assert.equal(options.headers.Authorization, 'Bearer user-jwt');
      return Response.json({ id: family });
    }
    const body = JSON.parse(options.body);
    if (url.endsWith('/rpc/receipt_scan_ledger')) {
      assert.equal(options.headers.apikey, 'test-admin');
      assert.equal(body.p_family, 'allowed-family');
      if (body.p_action === 'finish') {
        assert.equal(body.p_tokens, 3100);
        result = body.p_result;
      }
      return Response.json({
        state: result && body.p_action === 'claim' ? 'done' : 'claimed',
        result,
        requests: 90,
        tokens: 45000,
        samples: [],
        updatedAt: new Date().toISOString(),
      });
    }
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-groq');
    assert.equal(body.model, 'qwen/qwen3.8-27b');
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(body.response_format.json_schema.schema.required, [
      'documentType',
      'merchant',
      'date',
      'currency',
      'total',
      'items',
      'flags',
    ]);
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[1].content[1].image_url.url.startsWith('data:image/png;base64,'), true);
    providerCalls++;
    return Response.json(
      {
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(expected) } }],
        usage: { total_tokens: 3100 },
      },
      { headers: { 'x-ratelimit-remaining-requests': '99', 'x-ratelimit-reset-requests': '2m19.56s' } },
    );
  });
  const expected = {
    documentType: 'payment',
    merchant: 'Тест',
    date: '2026-12-05',
    currency: 'UAH',
    total: '40.00',
    items: [],
    flags: [],
  };
  let result,
    family = 'outsider',
    providerCalls = 0;
  Object.defineProperty(globalThis, 'Deno', {
    configurable: true,
    value: {
      env: { get: (name) => values[name] },
      serve: (fn) => {
        handle = fn;
      },
    },
  });
  try {
    await import('../supabase/functions/receipt-scan/index.ts');
    const blob = await readFile(new URL('../supabase/functions/_shared/fixtures/bank-1.png', import.meta.url));
    const request = () =>
      new Request('https://test.invalid/functions/v1/receipt-scan', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({
          requestId: '420721d1-82bb-4a05-8b60-b2b9bdf3530b',
          mime: 'image/png',
          image: blob.toString('base64'),
        }),
      });
    assert.equal((await handle(request())).status, 403);
    family = 'allowed-family';
    const fresh = await handle(request());
    assert.equal(fresh.status, 200);
    assert.deepEqual((await fresh.json()).receipt, expected);
    const repeated = await handle(request());
    assert.equal(repeated.status, 200);
    assert.deepEqual((await repeated.json()).receipt, expected);
    assert.equal(providerCalls, 1);
  } finally {
    delete globalThis.Deno;
  }
});

test('receipt endpoint tells an unreadable image apart from missing setup', async (t) => {
  const values = {
    SUPABASE_URL: 'https://test.invalid',
    SUPABASE_ANON_KEY: 'test-public',
    SUPABASE_SERVICE_ROLE_KEY: 'test-admin',
    RECEIPT_FAMILY_ID: 'allowed-family',
    GROQ_API_KEY: 'test-groq',
  };
  let handle, groqStatus, finished;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'person' });
    if (url.endsWith('/rest/v1/rpc/get_family')) return Response.json({ id: 'allowed-family' });
    if (url.endsWith('/rpc/receipt_scan_ledger')) {
      const body = JSON.parse(options.body);
      if (body.p_action === 'finish') finished = body;
      return Response.json({ state: 'claimed', requests: 90, tokens: 45000, samples: [], updatedAt: new Date().toISOString() });
    }
    return Response.json({ error: { message: 'test' } }, { status: groqStatus });
  });
  Object.defineProperty(globalThis, 'Deno', {
    configurable: true,
    value: { env: { get: (name) => values[name] }, serve: (fn) => { handle = fn; } },
  });
  try {
    await import('../supabase/functions/receipt-scan/index.ts?unreadable');
    const png = (await readFile(new URL('../supabase/functions/_shared/fixtures/bank-1.png', import.meta.url))).toString('base64');
    const request = (mime, image) =>
      new Request('https://test.invalid/functions/v1/receipt-scan', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ requestId: crypto.randomUUID(), mime, image }),
      });
    groqStatus = 400;
    const unreadable = await handle(request('image/png', png));
    assert.equal(unreadable.status, 422);
    assert.equal((await unreadable.json()).code, 'unreadable');
    assert.equal(finished.p_tokens, null, 'the reservation stays charged');
    groqStatus = 401;
    const setup = await handle(request('image/png', png));
    assert.equal(setup.status, 503);
    assert.equal((await setup.json()).code, 'setup');
    assert.equal(finished.p_tokens, 0);
    const wave = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1').toString('base64');
    const rejected = await handle(request('image/webp', wave));
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).code, 'image');
  } finally {
    delete globalThis.Deno;
  }
});

test('receipt endpoint reports usage to the ledger, answers with the forecast and spots daily limits', async (t) => {
  const values = {
    SUPABASE_URL: 'https://test.invalid',
    SUPABASE_ANON_KEY: 'test-public',
    SUPABASE_SERVICE_ROLE_KEY: 'test-admin',
    RECEIPT_FAMILY_ID: 'allowed-family',
    GROQ_API_KEY: 'test-groq',
  };
  const receipt = {
    documentType: 'receipt',
    merchant: 'Магазин',
    date: '2026-12-05',
    currency: 'UAH',
    total: '40.00',
    items: [
      { name: 'Хліб', amount: '20.00', category: 'groceries', subcategory: null, quantity: null, unit: null },
      { name: 'Молоко', amount: '20.00', category: 'groceries', subcategory: null, quantity: null, unit: null },
    ],
    flags: [],
  };
  let handle, groq, finished, ledgerFails = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'person' });
    if (url.endsWith('/rest/v1/rpc/get_family')) return Response.json({ id: 'allowed-family' });
    if (url.endsWith('/rpc/receipt_scan_ledger')) {
      const body = JSON.parse(options.body);
      assert.ok('p_usage' in body);
      if (body.p_action === 'finish') {
        if (ledgerFails > 0) {
          ledgerFails--;
          return new Response('database down', { status: 500 });
        }
        finished = body;
      }
      const now = new Date().toISOString();
      return Response.json({
        state: body.p_action === 'claim' ? 'claimed' : 'status',
        requests: 90,
        tokens: 30000,
        reserve: 8000,
        history: [{ tokens: 3000, at: now, outcome: 'done' }],
        releases: [{ at: new Date(Date.now() + 3_600_000).toISOString(), tokens: 9000, requests: 1 }],
        updatedAt: now,
      });
    }
    return groq();
  });
  Object.defineProperty(globalThis, 'Deno', {
    configurable: true,
    value: { env: { get: (name) => values[name] }, serve: (fn) => { handle = fn; } },
  });
  try {
    await import('../supabase/functions/receipt-scan/index.ts?forecast');
    const png = (await readFile(new URL('../supabase/functions/_shared/fixtures/bank-1.png', import.meta.url))).toString('base64');
    const request = () =>
      new Request('https://test.invalid/functions/v1/receipt-scan', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ requestId: crypto.randomUUID(), mime: 'image/png', image: png }),
      });
    groq = () =>
      Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(receipt) } }],
        usage: { total_tokens: 3600, prompt_tokens: 2100, completion_tokens: 1500 },
      });
    const ok = await (await handle(request())).json();
    assert.equal(finished.p_tokens, 3600);
    assert.deepEqual(finished.p_usage, {
      imageBytes: Buffer.from(png, 'base64').length,
      promptTokens: 2100,
      completionTokens: 1500,
      items: 2,
    });
    assert.equal(ok.quota.photos, ok.quota.low);
    assert.ok(ok.quota.low > 0 && ok.quota.low <= ok.quota.high);
    assert.equal(ok.quota.schedule.length, 2, 'the hour-later release adds photos');

    const status = await handle(new Request('https://test.invalid/functions/v1/receipt-scan', { headers: { Authorization: 'Bearer user-jwt' } }));
    assert.equal((await status.json()).quota.photos, ok.quota.photos);

    groq = () =>
      Response.json(
        { error: { message: 'Rate limit reached for model on tokens per day (TPD): Limit 500000, Used 499000, Requested 4000.' } },
        { status: 429, headers: { 'retry-after': '3600', 'x-ratelimit-remaining-requests': '50' } },
      );
    const daily = await handle(request());
    assert.equal(daily.status, 429);
    assert.equal((await daily.json()).code, 'exhausted');
    assert.equal(finished.p_usage.daily, true);
    assert.equal(finished.p_retry_seconds, 3600);
    assert.equal(finished.p_tokens, 0);
    groq = () => Response.json({ error: { message: 'Rate limit reached on requests per day (RPD)' } }, { status: 429 });
    assert.equal((await (await handle(request())).json()).code, 'exhausted');
    assert.equal(finished.p_retry_seconds, 3600, 'a daily refusal without retry-after blocks for an hour');

    groq = () => Response.json({ error: { message: 'Service Unavailable' } }, { status: 503 });
    const down = await handle(request());
    assert.equal(down.status, 503);
    assert.equal((await down.json()).code, 'waiting');
    assert.deepEqual([finished.p_tokens, finished.p_retry_seconds], [0, 30], 'an outage is neither charged nor a cost sample');
    groq = () => Response.json({ error: { message: 'Request Entity Too Large' } }, { status: 413 });
    const large = await handle(request());
    assert.deepEqual([large.status, (await large.json()).code, finished.p_tokens], [413, 'image', 0]);

    groq = () =>
      Response.json(
        { error: { message: 'Rate limit reached for model on tokens per minute (TPM): Limit 6000.' } },
        { status: 429, headers: { 'retry-after': '7', 'x-ratelimit-remaining-requests': '50' } },
      );
    const minute = await handle(request());
    assert.equal((await minute.json()).code, 'waiting');
    assert.equal(finished.p_usage.daily, undefined);

    // The ledger fails three times while recording a recognised receipt: the paid result still reaches the app.
    groq = () =>
      Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(receipt) } }], usage: { total_tokens: 3000 } });
    ledgerFails = 3;
    const kept = await handle(request());
    assert.equal(kept.status, 200);
    assert.equal((await kept.json()).receipt.merchant, 'Магазин');
    assert.equal(ledgerFails, 0);
  } finally {
    delete globalThis.Deno;
  }
});
