import { validateReceipt } from '../_shared/receipt-v2.ts';
import { receiptCompletion } from '../_shared/groq.ts';
import { forecast, reservation } from '../_shared/quota.ts';
import type { Ledger as Forecast } from '../_shared/quota.ts';
import type { Receipt } from '../_shared/receipt-v2.ts';

const url = Deno.env.get('SUPABASE_URL');
const anon =
  Deno.env.get('SUPABASE_ANON_KEY') ??
  (JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default as string);
const server =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
  (JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default as string);
const serverHeaders = {
  apikey: server,
  'Content-Type': 'application/json',
  ...(server?.startsWith('ey') ? { Authorization: 'Bearer ' + server } : {}),
};
const allowed = Deno.env.get('RECEIPT_FAMILY_ID');
const key = Deno.env.get('GROQ_API_KEY');
const dailyRequests = Number(Deno.env.get('GROQ_DAILY_REQUESTS') ?? 1000);
const dailyTokens = Number(Deno.env.get('GROQ_DAILY_TOKENS') ?? 200000);
const response = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
type Ledger = Forecast & { state: string; result: Receipt | null };
async function ledger(action: string, extra: Record<string, unknown> = {}): Promise<Ledger> {
  const request = await fetch(url + '/rest/v1/rpc/receipt_scan_ledger', {
    method: 'POST',
    headers: serverHeaders,
    body: JSON.stringify({
      p_family: allowed,
      p_action: action,
      p_id: null,
      p_fingerprint: null,
      p_result: null,
      p_tokens: null,
      p_remaining: null,
      p_reset_seconds: null,
      p_retry_seconds: null,
      p_daily_requests: dailyRequests,
      p_daily_tokens: dailyTokens,
      p_reserve: reservation,
      p_usage: null,
      ...extra,
    }),
  });
  if (!request.ok) throw new Error('ledger');
  return request.json();
}
const quota = (data: Ledger) => forecast(data);
const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);
function seconds(value: string | null) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Math.min(Number(value), 86400);
  if (!/^((\d+(\.\d+)?)(h|m|s|ms))+$/.test(value)) return null;
  let result = 0;
  for (const match of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    result += Number(match[1]) * { ms: 0.001, s: 1, m: 60, h: 3600 }[match[2]]!;
  }
  return Math.min(86400, Math.ceil(result));
}

Deno.serve(async (req) => {
  if (!['GET', 'POST'].includes(req.method)) return response(405, { code: 'method' });
  if (
    !url ||
    !anon ||
    !server ||
    !allowed ||
    !key ||
    !Number.isSafeInteger(dailyRequests) ||
    !Number.isSafeInteger(dailyTokens) ||
    dailyRequests <= 0 ||
    dailyTokens < reservation
  )
    return response(503, { code: 'setup' });
  const authorization = req.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return response(401, { code: 'auth' });
  try {
    const headers = { apikey: anon, Authorization: authorization, 'Content-Type': 'application/json' };
    const user = await fetch(url + '/auth/v1/user', { headers });
    if (!user.ok) return response(401, { code: 'auth' });
    const membership = await fetch(url + '/rest/v1/rpc/get_family', { method: 'POST', headers, body: '{}' });
    if (!membership.ok || (await membership.json())?.id !== allowed) return response(403, { code: 'family' });
    if (req.method === 'GET') return response(200, { quota: quota(await ledger('status')) });

    const reader = req.body?.getReader();
    if (!reader) return response(400, { code: 'image' });
    const decoder = new TextDecoder();
    let raw = '',
      size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > 4_000_256) {
        await reader.cancel();
        return response(413, { code: 'image' });
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    let body;
    try {
      body = JSON.parse(raw + decoder.decode());
    } catch {
      return response(400, { code: 'image' });
    }
    const { requestId, mime, image } = body ?? {};
    const prefixes: Record<string, RegExp> = {
      'image/jpeg': /^\/9j\//,
      'image/png': /^iVBOR/,
      'image/webp': /^UklGR/,
    };
    if (
      typeof requestId !== 'string' ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId) ||
      typeof image !== 'string' ||
      image.length > 4_000_000 ||
      typeof mime !== 'string' ||
      !Object.hasOwn(prefixes, mime) ||
      !prefixes[mime].test(image) ||
      !/^[a-z0-9+/]+={0,2}$/i.test(image) ||
      // RIFF is shared by WAV, AVI and others: only accept the WebP form.
      (mime === 'image/webp' && atob(image.slice(0, 16)).slice(8, 12) !== 'WEBP')
    )
      return response(400, { code: 'image' });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(image));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const claim = await ledger('claim', { p_id: requestId, p_fingerprint: hash });
    if (claim.state === 'done') return response(200, { receipt: claim.result, quota: quota(claim) });
    if (claim.state !== 'claimed') {
      const status =
        claim.state === 'exhausted' ||
        claim.state === 'waiting' ||
        claim.state === 'processing' ||
        claim.state === 'limited'
          ? 429
          : 409;
      return response(status, { code: claim.state, quota: quota(claim) });
    }

    let result: Receipt | null = null;
    let used: number | null = null;
    let remaining: number | null = null;
    let reset: number | null = null;
    let retry: number | null = null;
    let status = 502;
    let code = 'unreadable';
    const usage: Record<string, unknown> = {
      // Decoded size of the photo: the model's image tokens grow with it.
      imageBytes: Math.floor((image.length * 3) / 4) - (image.endsWith('==') ? 2 : image.endsWith('=') ? 1 : 0),
    };
    try {
      const answer = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(55_000),
        body: JSON.stringify(receiptCompletion(mime, image)),
      });
      const limit = answer.headers.get('x-ratelimit-remaining-requests');
      remaining = limit && /^\d+$/.test(limit) ? Number(limit) : null;
      reset = seconds(answer.headers.get('x-ratelimit-reset-requests'));
      if (answer.status === 429) {
        used = 0;
        status = 429;
        // Groq names the limit it hit: a daily one (tokens or requests per day) blocks scans until the retry time,
        // an hour when Groq gives none.
        const message = String((await answer.json().catch(() => null))?.error?.message ?? '');
        const daily = remaining === 0 || /per day|\((TPD|RPD)\)/i.test(message);
        retry = seconds(answer.headers.get('retry-after')) ?? (daily ? 3600 : 30);
        if (daily) usage.daily = true;
        code = daily ? 'exhausted' : 'waiting';
      } else if (answer.ok) {
        const payload = await answer.json();
        if (count(payload.usage?.total_tokens) !== null) used = payload.usage.total_tokens;
        usage.promptTokens = count(payload.usage?.prompt_tokens);
        usage.completionTokens = count(payload.usage?.completion_tokens);
        // The model answered: until the answer validates, the attempt counts as an unreadable photo.
        usage.unreadable = true;
        const choice = payload.choices?.[0];
        if (choice?.finish_reason === 'stop' && !choice.message?.refusal) {
          result = validateReceipt(JSON.parse(choice.message.content));
          delete usage.unreadable;
          usage.items = result.items.length;
          status = 200;
        }
      } else if (answer.status === 400) {
        // An image the model cannot read or an answer outside the schema. Tokens may already be spent,
        // so the reservation stays charged and the person is asked for another photo.
        usage.unreadable = true;
        status = 422;
      } else if ([401, 403, 404].includes(answer.status)) {
        used = 0;
        code = 'setup';
        status = 503;
      } else if (answer.status === 413) {
        // Groq refused the request as too large before reading it.
        used = 0;
        code = 'image';
        status = 413;
      } else if (answer.status >= 500 || answer.status === 498) {
        // Groq is down or over capacity: nothing was read, nothing is charged, and the same photo can be sent
        // again after a short pause. Charging the reservation would also teach the forecast a false cost.
        used = 0;
        retry = seconds(answer.headers.get('retry-after')) ?? 30;
        code = 'waiting';
        status = 503;
      }
    } catch {
      /* Leave the reservation charged if the upstream result is unknown. */
    }
    const finish = () =>
      ledger('finish', {
        p_id: requestId,
        p_result: result,
        p_tokens: used,
        p_remaining: remaining,
        p_reset_seconds: reset,
        p_retry_seconds: retry,
        p_usage: usage,
      });
    let updated: Ledger | undefined;
    for (let attempt = 0; attempt < 3 && !updated; attempt++) updated = await finish().catch(() => undefined);
    // A recognised receipt is already paid for: return it even if the ledger could not record it. The attempt
    // then turns failed after 90 seconds and keeps its reservation charged, the cautious side.
    if (!updated) return result ? response(200, { receipt: result }) : response(503, { code: 'unavailable' });
    return response(status, result ? { receipt: result, quota: quota(updated) } : { code, quota: quota(updated) });
  } catch {
    return response(503, { code: 'unavailable' });
  }
});
