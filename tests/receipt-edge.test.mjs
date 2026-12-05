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
