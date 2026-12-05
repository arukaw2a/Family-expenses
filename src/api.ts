import { createClient } from '@supabase/supabase-js';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import type { Family, JournalSyncResponse } from './domain';
import type { SyncBatch } from './localStore';

const envUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const envKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const callback = 'familyexpenses://auth/callback';

type StorageHeader = { version: string; size: number };
async function header(key: string): Promise<StorageHeader | null> {
  const value = await SecureStore.getItemAsync(key);
  return value ? JSON.parse(value) : null;
}

function chunkKey(key: string, version: string, index: number) {
  return `${key}.${version}.${index}`;
}

async function clearChunks(key: string, previous: StorageHeader | null) {
  if (previous) {
    await Promise.allSettled(Array.from({ length: previous.size }, (_, index) =>
      SecureStore.deleteItemAsync(chunkKey(key, previous.version, index)),
    ));
  }
}

const authStorage = {
  async getItem(key: string) {
    const saved = await header(key);
    if (!saved) return null;
    const chunks = await Promise.all(Array.from({ length: saved.size }, (_, index) =>
      SecureStore.getItemAsync(chunkKey(key, saved.version, index)),
    ));
    return chunks.some((chunk) => chunk === null) ? null : chunks.join('');
  },
  async setItem(key: string, value: string) {
    const previous = await header(key);
    // Keep individual Keychain values below older iOS size limits.
    const chunks = value.match(/[\s\S]{1,400}/gu) ?? [''];
    const next = { version: randomUUID(), size: chunks.length };
    try {
      await Promise.all(chunks.map((chunk, index) =>
        SecureStore.setItemAsync(chunkKey(key, next.version, index), chunk),
      ));
      await SecureStore.setItemAsync(key, JSON.stringify(next));
    } catch (error) {
      await clearChunks(key, next);
      throw error;
    }
    await clearChunks(key, previous);
  },
  async removeItem(key: string) {
    const previous = await header(key);
    await SecureStore.deleteItemAsync(key);
    await clearChunks(key, previous);
  },
};

const activeAccountKey = 'family_expenses_active_account';
export const monoTokenKey = (account: string) => 'journal.' + account + '.mono';
let accountWrite = Promise.resolve();
function writeAccount(task: () => Promise<void>) {
  const operation = accountWrite.then(task, task);
  accountWrite = operation;
  return operation;
}

export const activeAccount = {
  read: () => accountWrite.catch(() => {}).then(() => SecureStore.getItemAsync(activeAccountKey)),
  save: (account: string) => writeAccount(() => SecureStore.setItemAsync(activeAccountKey, account)),
  clear: () => writeAccount(() => SecureStore.deleteItemAsync(activeAccountKey)),
};

const client = envUrl && envKey ? createClient(envUrl, envKey, {
  auth: {
    storage: authStorage, persistSession: true, autoRefreshToken: true,
    detectSessionInUrl: false, flowType: 'pkce',
  },
  global: {
    async fetch(input, init) {
      const controller = new AbortController();
      const forwardAbort = () => controller.abort();
      if (init?.signal?.aborted) forwardAbort();
      init?.signal?.addEventListener('abort', forwardAbort);
      // A first full sync on a slow mobile network needs more time than ordinary requests.
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const timeout = setTimeout(forwardAbort, url.includes('/rpc/sync_family_journal') ? 45_000 : 12_000);
      try {
        return await fetch(input, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timeout);
        init?.signal?.removeEventListener('abort', forwardAbort);
      }
    },
  },
}) : null;

function configuredClient() {
  if (!client) throw new Error('Спочатку налаштуйте підключення до Supabase.');
  return client;
}

let authExchange: { code: string; promise: Promise<void> } | undefined;
let browserFlowId: string | null | undefined;

async function completeSignIn(url: string, flowId?: string | null) {
  if (!url.startsWith(callback + '?')) return;
  const params = new URL(url).searchParams;
  const code = params.get('code');
  if (!code) throw new Error('Не вдалося завершити вхід. Спробуйте ще раз.');
  if (authExchange?.code === code) return authExchange.promise;
  const redirectFlowId = params.get('sb_flow_id') ?? flowId ?? browserFlowId;
  const promise = configuredClient().auth.exchangeCodeForSession(
    code, redirectFlowId ? { flowId: redirectFlowId } : undefined,
  ).then(({ error }) => { if (error) throw error; });
  authExchange = { code, promise };
  return promise;
}

export const auth = {
  configured: client !== null,
  listen: (listener: (event: AuthChangeEvent, session: Session | null) => void) =>
    configuredClient().auth.onAuthStateChange(listener).data.subscription,
  completeSignIn,
  start: () => configuredClient().auth.startAutoRefresh(),
  stop: () => configuredClient().auth.stopAutoRefresh(),
  async signIn(provider: 'google' | 'azure' | 'apple') {
    const authClient = configuredClient().auth;
    const { data, error } = await authClient.signInWithOAuth({
      provider,
      options: { redirectTo: callback, skipBrowserRedirect: true, scopes: provider === 'azure' ? 'email' : undefined },
    });
    if (error) throw error;
    browserFlowId = data.flowId;
    try {
      const result = await WebBrowser.openAuthSessionAsync(data.url, callback);
      if (result.type !== 'success') return;
      if (!result.url.startsWith(callback + '?')) throw new Error('Не вдалося завершити вхід.');
      await completeSignIn(result.url, data.flowId);
    } finally {
      browserFlowId = undefined;
    }
  },
  async signOut() {
    const account = await activeAccount.read();
    const { error } = await configuredClient().auth.signOut({ scope: 'local' });
    if (error) throw error;
    // The saved monobank token belongs to this person: do not leave it on a shared phone.
    if (account) await SecureStore.deleteItemAsync(monoTokenKey(account)).catch(() => {});
    await activeAccount.clear();
  },
};

async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await configuredClient().rpc(name, args);
  if (error) throw error;
  return data as T;
}

export async function scanRequest<T>(payload?: { requestId: string; mime: string; image: string }) {
  const { data: { session } } = await configuredClient().auth.getSession();
  if (!session) throw new Error('Увійдіть для розпізнавання чека.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),65_000);
  try {
    const result = await fetch(envUrl + '/functions/v1/receipt-scan', {
      method: payload ? 'POST' : 'GET',
      headers: { apikey: envKey!, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined, signal:controller.signal,
    });
    // A gateway error page is not JSON: report it as an unavailable service, not as a parser message.
    return await result.json().catch(() => ({ code: 'unavailable' })) as T;
  } finally { clearTimeout(timer); }
}

export const api = {
  getFamily: () => rpc<Family | null>('get_family'),
  createFamily: (timeZone: string) => rpc<Family>('create_family', { p_time_zone: timeZone }),
  joinFamily: (code: string) => rpc<Family>('join_family', { p_code: code }),
  invitation: (rotate: boolean) => rpc<{ code: string; expiresAt: string }>(
    'get_family_invitation', { p_rotate: rotate },
  ),
  sync: (familyId: string, batch: SyncBatch) => rpc<JournalSyncResponse>(
    'sync_family_journal_v4', {
      p_family: familyId, p_after: batch.cursor, p_operations: batch.operations,
      p_budget_after: batch.budgetCursor, p_budget_operations: batch.budgetOperations,
    },
  ),
};

export function errorMessage(error: unknown, fallback: string) {
  const message = (error as { message?: string } | null)?.message;
  if (message === 'invalid_invite') return 'Код запрошення неправильний або термін його дії минув.';
  if (message === 'already_member') {
    return 'Перейти можна лише з порожнього журналу, у якому немає записів та інших учасників.';
  }
  return fallback;
}
