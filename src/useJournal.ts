import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useNetworkState } from 'expo-network';
import { randomUUID } from 'expo-crypto';
import { exchangeRate, RateUnavailable } from './exchange';
import { pricedPurchase } from './purchase';
import type { PurchaseDraft } from './purchase';
import { api } from './api';
import type { BudgetOperation, Expense, Operation, BudgetRule } from './domain';
import type { LocalStore } from './localStore';

export function useConnection() {
  const network = useNetworkState();
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  return {
    foreground,
    online: network.isConnected !== false && network.isInternetReachable !== false,
  };
}

function isCursorRejection(issue: unknown) {
  const message = (issue as { message?: string } | null)?.message;
  return message === 'invalid_sync_request' || message === 'invalid_budget_sync_request';
}

export function useJournal(store: LocalStore, account: string, family: string, canSync: boolean) {
  const [snapshot, setSnapshot] = useState<{ expenses: Expense[]; budgetRules: BudgetRule[]; pendingCount: number; drafts: PurchaseDraft[] }>();
  const [localError, setLocalError] = useState(false);
  const [syncError, setSyncError] = useState(false);
  // A short message about changes the server did not accept; empty when there is nothing to report.
  const [conflict, setConflict] = useState('');
  const connected = useRef(canSync);
  connected.current = canSync;
  const mounted = useRef(false);
  const working = useRef(false);
  const requested = useRef(false);
  const caughtUp = useRef(false);

  const reload = useCallback(async () => {
    try {
      const [journal,drafts] = await Promise.all([store.readJournal(account, family),store.readDrafts(account,family)]);
      if (!mounted.current) return;
      setSnapshot({...journal,drafts});
      setLocalError(false);
    } catch {
      if (mounted.current) setLocalError(true);
    }
  }, [store, account, family]);

  const sync = useCallback(async () => {
    if (!connected.current || !mounted.current) return;
    if (working.current) {
      requested.current = true;
      return;
    }

    working.current = true;
    try {
      await store.upgradePurchaseCursor(account,family);
      const drafts = await store.readDrafts(account,family);
      const rated = new Map<string, ReturnType<typeof exchangeRate>>();
      for (const draft of drafts.filter(row => !row.problem).slice(0,20)) {
        if (!connected.current || !mounted.current) break;
        try {
          let rate = rated.get(draft.order.currency);
          if (!rate) {
            rate = exchangeRate(draft.order.currency);
            rated.set(draft.order.currency,rate);
          }
          const priced = pricedPurchase(draft.order,await rate);
          await store.completeDraft(account,family,draft,{...priced,kind:'create',id:draft.operationId,expenseId:draft.id,
            category:draft.category,note:draft.note,spentOn:draft.date});
        } catch (issue) {
          if (!(issue instanceof RateUnavailable) || issue.unsupported) {
            await store.writeDraft(account,family,{...draft,problem:'Перевірте валюту й суму.'});
          }
        }
      }
      if (drafts.length) await reload();
      let cursorsReset = false;
      do {
        requested.current = false;
        // Changes are sent only once this phone has caught up with the server. During a paged catch-up the rows
        // they produce arrive in a later page, while the outbox would already have dropped them: the entry
        // would vanish and the status would say everything is synced.
        const full = await store.readSyncBatch(account, family);
        const withheld = !caughtUp.current && Boolean(full.operations.length || full.budgetOperations.length);
        const batch = withheld ? { ...full, operations: [], budgetOperations: [] } : full;
        let result;
        try {
          result = await api.sync(family, batch);
        } catch (issue) {
          // The server is behind this phone, e.g. after a restore from backup: read the journal again.
          if (!isCursorRejection(issue) || cursorsReset) throw issue;
          cursorsReset = true;
          caughtUp.current = false;
          await store.resetCursors(account, family);
          requested.current = true;
          continue;
        }
        if (!mounted.current) break;
        const sent = Boolean(batch.operations.length || batch.budgetOperations.length);
        if (result.cursor !== batch.cursor || result.budgetCursor !== batch.budgetCursor || sent) {
          await store.applySync(account, family, result, batch);
          await reload();
        }
        if (mounted.current) {
          if (result.rejected?.length) setConflict('Частину змін не вдалося зберегти на сервері. Перевірте останні записи.');
          else if (result.conflicts?.length) setConflict('Цю покупку вже оновили на іншому пристрої.');
          setSyncError(false);
        }
        caughtUp.current = !result.hasMore;
        if (sent || withheld || result.hasMore) requested.current = true;
      } while (requested.current && connected.current && mounted.current);
    } catch {
      if (mounted.current) setSyncError(true);
    } finally {
      working.current = false;
    }
  }, [store, account, family, reload]);

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => { mounted.current = false; };
  }, [reload]);

  useEffect(() => {
    if (!canSync) return;
    void sync();
    const timer = setInterval(() => { void sync(); }, 8_000);
    return () => clearInterval(timer);
  }, [canSync, sync]);

  async function save(operation: Operation) {
    await store.enqueue(account, family, operation);
    await reload();
    void sync();
  }

  async function saveDraft(draft: PurchaseDraft) {
    await store.writeDraft(account,family,draft);
    await reload();
    void sync();
  }
  async function removeDraft(id: string) {
    await store.removeDraft(account,family,id);
    await reload();
  }
  /** Saves an edit of an open draft as a purchase, even if the sync loop has already queued the draft. */
  async function finishDraft(draft: PurchaseDraft, operation: Operation) {
    await store.finishDraft(account,family,draft.operationId,operation);
    await reload();
    void sync();
  }
  /** Replaces an open draft; fails if the draft has meanwhile become a purchase. */
  async function replaceDraft(draft: PurchaseDraft, next: PurchaseDraft) {
    const replaced = await store.replaceDraft(account,family,draft.operationId,next);
    await reload();
    if (!replaced) throw new Error('Покупку вже збережено. Відкрийте її в журналі, щоб змінити.');
  }
  async function discardDraft(draft: PurchaseDraft) {
    await store.discardDraft(account,family,draft,randomUUID());
    await reload();
    void sync();
  }

  async function saveBudget(operation: BudgetOperation) {
    await store.enqueueBudget(account, family, operation);
    await reload();
    void sync();
  }

  return {
    expenses: snapshot?.expenses ?? [], budgetRules: snapshot?.budgetRules ?? [],
    pendingCount: snapshot?.pendingCount ?? 0, ready: Boolean(snapshot),
    localError, syncError, conflict, clearConflict: () => setConflict(''), reload, save, saveDraft, removeDraft, saveBudget,
    finishDraft, replaceDraft, discardDraft,
    drafts: snapshot?.drafts ?? [],
  };
}
