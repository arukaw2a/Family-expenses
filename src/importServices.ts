import type { MonoAccount, MonoEntry } from './importDraft.ts';

async function request(url: string, init: RequestInit, service: 'monobank') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (response.status === 401 || response.status === 403)
      throw new Error('Перевірте ключ доступу до ' + service + '.');
    if (response.status === 429)
      throw new Error('Ліміт monobank. Зачекайте щонайменше хвилину перед повторним запитом.');
    if (!response.ok) throw new Error(service + ': запит не виконано (' + response.status + '). Спробуйте ще раз.');
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
export async function monoAccounts(token: string): Promise<MonoAccount[]> {
  const data = await request(
    'https://api.monobank.ua/personal/client-info',
    { headers: { 'X-Token': token } },
    'monobank',
  );
  if (!Array.isArray(data.accounts)) throw new Error('Не вдалося прочитати список рахунків.');
  return data.accounts.filter(
    (a: MonoAccount) => a && typeof a.id === 'string' && Number.isInteger(a.currencyCode),
  );
}
/** monobank returns at most this many statement rows per request. */
export const MONO_PAGE = 500;
const MONO_WINDOW = 30 * 86400;

/**
 * Completed debits for the last 30 days, newest first. When monobank cut the page short,
 * `olderTo` is the time to pass as `to` for the next, older page (monobank allows one request a minute).
 */
export async function monoEntries(
  token: string,
  accountId: string,
  to = Math.floor(Date.now() / 1000),
  from = to - MONO_WINDOW,
): Promise<{ entries: MonoEntry[]; olderTo?: number; from: number }> {
  const url =
    'https://api.monobank.ua/personal/statement/' + encodeURIComponent(accountId) + '/' + from + '/' + to;
  const data = await request(url, { headers: { 'X-Token': token } }, 'monobank');
  if (!Array.isArray(data)) throw new Error('Не вдалося прочитати виписку.');
  const times = data.map((e: MonoEntry) => e?.time).filter((time): time is number => Number.isSafeInteger(time));
  const oldest = times.length ? Math.min(...times) : undefined;
  const entries = data
    .filter(
      (e: MonoEntry) =>
        e &&
        e.hold === false &&
        Number.isSafeInteger(e.amount) &&
        e.amount < 0 &&
        Number.isSafeInteger(e.time) &&
        typeof e.description === 'string' &&
        typeof e.id === 'string',
    )
    .sort((a, b) => b.time - a.time);
  return {
    entries,
    from,
    olderTo: data.length >= MONO_PAGE && oldest !== undefined && oldest > from ? oldest : undefined,
  };
}

/** Adds an older page to the list, dropping rows repeated at the page boundary. */
export function mergeMonoEntries(current: MonoEntry[], older: MonoEntry[]) {
  const seen = new Set(current.map((entry) => entry.id));
  return [...current, ...older.filter((entry) => !seen.has(entry.id))].sort((a, b) => b.time - a.time);
}
