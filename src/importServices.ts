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
export async function monoEntries(token: string, accountId: string): Promise<MonoEntry[]> {
  const to = Math.floor(Date.now() / 1000);
  const url =
    'https://api.monobank.ua/personal/statement/' +
    encodeURIComponent(accountId) +
    '/' +
    (to - 30 * 86400) +
    '/' +
    to;
  const data = await request(url, { headers: { 'X-Token': token } }, 'monobank');
  if (!Array.isArray(data)) throw new Error('Не вдалося прочитати виписку.');
  return data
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
}
