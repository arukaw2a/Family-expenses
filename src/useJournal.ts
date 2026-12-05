import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useNetworkState } from 'expo-network';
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

export function useJournal(store: LocalStore, account: string, family: string, canSync: boolean) {
  const [snapshot, setSnapshot] = useState<{ expenses: Expense[]; budgetRules: BudgetRule[]; pendingCount: number; drafts: PurchaseDraft[] }>();
  const [localError, setLocalError] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [conflict, setConflict] = useState(false);
  const connected = useRef(canSync);
  connected.current = canSync;
  const mounted = useRef(false);
  const working = useRef(false);
  const requested = useRef(false);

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
      do {
        requested.current = false;
        const batch = await store.readSyncBatch(account, family);
        const result = await api.sync(family, batch);
        if (!mounted.current) break;
        const sent = Boolean(batch.operations.length || batch.budgetOperations.length);
        if (result.cursor !== batch.cursor || result.budgetCursor !== batch.budgetCursor || sent) {
          await store.applySync(account, family, result, batch);
          await reload();
        }
        if (mounted.current) {
          if (result.conflicts?.length) setConflict(true);
          setSyncError(false);
        }
        if (sent) requested.current = true;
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

  async function saveBudget(operation: BudgetOperation) {
    await store.enqueueBudget(account, family, operation);
    await reload();
    void sync();
  }

  return {
    expenses: snapshot?.expenses ?? [], budgetRules: snapshot?.budgetRules ?? [],
    pendingCount: snapshot?.pendingCount ?? 0, ready: Boolean(snapshot),
    localError, syncError, conflict, clearConflict: () => setConflict(false), reload, save, saveDraft, removeDraft, saveBudget,
    drafts: snapshot?.drafts ?? [],
  };
}
