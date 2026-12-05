import type { PurchaseDraft } from './purchase.ts';
import { mergeBudgetRules, mergeExpenses } from './domain.ts';
import type { BudgetOperation, BudgetRule, Family, JournalSyncResponse, Operation, RemoteExpense } from './domain.ts';

export type SqlValue = string | number | null;
export interface SqlExecutor {
  runAsync(sql: string, ...args: SqlValue[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...args: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...args: SqlValue[]): Promise<T[]>;
}
export interface SqlDatabase extends SqlExecutor {
  execAsync(sql: string): Promise<void>;
  withExclusiveTransactionAsync(task: (transaction: SqlExecutor) => Promise<void>): Promise<void>;
}

const schema = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS family_cache (
    account_id TEXT PRIMARY KEY,
    family_id TEXT NOT NULL,
    time_zone TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS expense_cursors (
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (account_id, family_id)
  );
  CREATE TABLE IF NOT EXISTS purchase_cursor_upgrade (
    account_id TEXT NOT NULL, family_id TEXT NOT NULL, PRIMARY KEY (account_id, family_id)
  );
  CREATE TABLE IF NOT EXISTS purchase_drafts (
    account_id TEXT NOT NULL, family_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (account_id,family_id,id)
  );
  CREATE TABLE IF NOT EXISTS expense_cache (
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    expense_id TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (account_id, family_id, expense_id)
  );
  CREATE TABLE IF NOT EXISTS expense_outbox (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    operation_id TEXT UNIQUE NOT NULL,
    body TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS outbox_by_family ON expense_outbox (account_id, family_id, sequence);
  CREATE TABLE IF NOT EXISTS budget_cursors (
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (account_id, family_id)
  );
  CREATE TABLE IF NOT EXISTS budget_cache (
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    effective_month TEXT NOT NULL,
    amount_cents INTEGER,
    PRIMARY KEY (account_id, family_id, effective_month)
  );
  CREATE TABLE IF NOT EXISTS budget_outbox (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    operation_id TEXT UNIQUE NOT NULL,
    body TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS budget_outbox_by_family ON budget_outbox (account_id, family_id, sequence);
`;

const BATCH_SIZE = 100;
type StoredBody = { body: string };
export type SyncBatch = { cursor: number; operations: Operation[]; budgetCursor: number; budgetOperations: BudgetOperation[] };
type Outbox = 'expense_outbox' | 'budget_outbox';

export class LocalStore {
  private tail: Promise<unknown> = Promise.resolve();

  private readonly db: SqlDatabase;

  constructor(db: SqlDatabase) {
    this.db = db;
  }

  async initialize() {
    await this.db.execAsync(schema);
    // Installs from before the family creation date keep their cache; the date arrives with the next refresh.
    const columns = await this.db.getAllAsync<{ name: string }>('PRAGMA table_info(family_cache)');
    if (!columns.some((column) => column.name === 'created_on')) {
      await this.db.execAsync('ALTER TABLE family_cache ADD COLUMN created_on TEXT');
    }
    return this;
  }

  private schedule<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next;
    return next;
  }

  getFamily(account: string) {
    return this.schedule(async () => {
      const row = await this.db.getFirstAsync<Family & { createdOn: string | null }>(
        'SELECT family_id AS id, time_zone AS timeZone, created_on AS createdOn FROM family_cache WHERE account_id = ?', account,
      );
      if (!row) return null;
      const { createdOn, ...family } = row;
      return createdOn ? { ...family, createdOn } : family as Family;
    });
  }

  setFamily(account: string, family: Family) {
    return this.schedule(() => this.db.runAsync(
      `INSERT INTO family_cache (account_id, family_id, time_zone, created_on) VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET family_id = excluded.family_id, time_zone = excluded.time_zone,
       created_on = COALESCE(excluded.created_on, CASE WHEN family_cache.family_id = excluded.family_id THEN family_cache.created_on END)`,
      account, family.id, family.timeZone, family.createdOn ?? null,
    ));
  }

  enqueue(account: string, family: string, operation: Operation) {
    return this.append('expense_outbox', account, family, operation);
  }

  enqueueImport(account: string, family: string, operations: Operation[]) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async (tx) => {
      for (const op of operations) {
        const exists = await tx.getFirstAsync(
          `SELECT 1 FROM expense_cache WHERE account_id = ? AND family_id = ? AND expense_id = ?
           UNION ALL SELECT 1 FROM expense_outbox WHERE account_id = ? AND family_id = ? AND operation_id = ? LIMIT 1`,
          account, family, op.expenseId, account, family, op.id,
        );
        if (exists) throw new Error('Цю покупку вже імпортовано.');
        await tx.runAsync('INSERT INTO expense_outbox (account_id, family_id, operation_id, body) VALUES (?, ?, ?, ?)',
          account, family, op.id, JSON.stringify(op));
      }
    }));
  }

  writeDraft(account: string, family: string, draft: PurchaseDraft) {
    return this.schedule(() => this.db.runAsync(
      'INSERT INTO purchase_drafts VALUES (?,?,?,?) ON CONFLICT(account_id,family_id,id) DO UPDATE SET body=excluded.body',
      account,family,draft.id,JSON.stringify(draft),
    ));
  }

  removeDraft(account: string, family: string, id: string) {
    return this.schedule(() => this.db.runAsync(
      'DELETE FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?',account,family,id,
    ));
  }

  completeDraft(account: string, family: string, draft: PurchaseDraft, operation?: Operation) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async tx => {
      const current = await tx.getFirstAsync<StoredBody>(
        'SELECT body FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?',account,family,draft.id,
      );
      if (!current || (JSON.parse(current.body) as PurchaseDraft).operationId !== draft.operationId) return;
      if (operation) await tx.runAsync(
        'INSERT OR IGNORE INTO expense_outbox(account_id,family_id,operation_id,body) VALUES (?,?,?,?)',
        account,family,operation.id,JSON.stringify(operation),
      );
      await tx.runAsync('DELETE FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?',account,family,draft.id);
    }));
  }

  /**
   * Replaces an open draft. Returns false when the draft is gone or was replaced meanwhile,
   * for example because the sync loop already queued it as a purchase.
   */
  replaceDraft(account: string, family: string, expectedOperationId: string, draft: PurchaseDraft) {
    return this.schedule(async () => {
      let replaced = false;
      await this.db.withExclusiveTransactionAsync(async tx => {
        if (!await this.currentDraft(tx, account, family, draft.id, expectedOperationId)) return;
        await tx.runAsync('UPDATE purchase_drafts SET body=? WHERE account_id=? AND family_id=? AND id=?',
          JSON.stringify(draft), account, family, draft.id);
        replaced = true;
      });
      return replaced;
    });
  }

  /**
   * Turns an open draft into a queued operation. If the sync loop already queued the draft as a
   * create, the edit is queued as an update of that purchase instead of a second, ignored create.
   */
  finishDraft(account: string, family: string, expectedOperationId: string, operation: Operation) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async tx => {
      const open = await this.currentDraft(tx, account, family, operation.expenseId, expectedOperationId);
      const queued = open || operation.kind === 'delete' ? operation : { ...operation, kind: 'update' as const };
      await tx.runAsync('INSERT INTO expense_outbox (account_id, family_id, operation_id, body) VALUES (?, ?, ?, ?)',
        account, family, queued.id, JSON.stringify(queued));
      await tx.runAsync('DELETE FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?', account, family, operation.expenseId);
    }));
  }

  /** Removes an open draft, or deletes the purchase the sync loop already made from it. */
  discardDraft(account: string, family: string, draft: PurchaseDraft, deleteOperationId: string) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async tx => {
      const open = await this.currentDraft(tx, account, family, draft.id, draft.operationId);
      if (!open) {
        const operation: Operation = { kind: 'delete', id: deleteOperationId, expenseId: draft.id };
        await tx.runAsync('INSERT INTO expense_outbox (account_id, family_id, operation_id, body) VALUES (?, ?, ?, ?)',
          account, family, operation.id, JSON.stringify(operation));
      }
      await tx.runAsync('DELETE FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?', account, family, draft.id);
    }));
  }

  private async currentDraft(tx: SqlExecutor, account: string, family: string, id: string, operationId: string) {
    const row = await tx.getFirstAsync<StoredBody>(
      'SELECT body FROM purchase_drafts WHERE account_id=? AND family_id=? AND id=?', account, family, id,
    );
    return Boolean(row && (JSON.parse(row.body) as PurchaseDraft).operationId === operationId);
  }

  /** Forgets the sync position, for example after the server was restored from a backup. */
  resetCursors(account: string, family: string) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async tx => {
      await tx.runAsync('DELETE FROM expense_cursors WHERE account_id=? AND family_id=?', account, family);
      await tx.runAsync('DELETE FROM budget_cursors WHERE account_id=? AND family_id=?', account, family);
    }));
  }

  readDrafts(account: string, family: string) {
    return this.schedule(async () => (await this.db.getAllAsync<StoredBody>(
      'SELECT body FROM purchase_drafts WHERE account_id=? AND family_id=?',account,family,
    )).map(row => JSON.parse(row.body) as PurchaseDraft));
  }

  upgradePurchaseCursor(account: string, family: string) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async tx => {
      if (await tx.getFirstAsync('SELECT 1 FROM purchase_cursor_upgrade WHERE account_id=? AND family_id=?',account,family)) return;
      await tx.runAsync('DELETE FROM expense_cursors WHERE account_id=? AND family_id=?',account,family);
      await tx.runAsync('INSERT INTO purchase_cursor_upgrade VALUES (?,?)',account,family);
    }));
  }

  enqueueBudget(account: string, family: string, operation: BudgetOperation) {
    return this.append('budget_outbox', account, family, operation);
  }

  private append(table: Outbox, account: string, family: string, operation: Operation | BudgetOperation) {
    return this.schedule(() => this.db.runAsync(
      `INSERT INTO ${table} (account_id, family_id, operation_id, body) VALUES (?, ?, ?, ?)`,
      account, family, operation.id, JSON.stringify(operation),
    ));
  }

  private async pending<T>(table: Outbox, account: string, family: string, limit = -1): Promise<T[]> {
    const rows = await this.db.getAllAsync<StoredBody>(
      `SELECT body FROM ${table} WHERE account_id = ? AND family_id = ? ORDER BY sequence LIMIT ?`,
      account, family, limit,
    );
    return rows.map(({ body }) => JSON.parse(body));
  }

  readJournal(account: string, family: string) {
    return this.schedule(async () => {
      const rows = await this.db.getAllAsync<StoredBody>(
        'SELECT body FROM expense_cache WHERE account_id = ? AND family_id = ?', account, family,
      );
      const rules = await this.db.getAllAsync<BudgetRule>(
        `SELECT effective_month AS effectiveMonth, amount_cents AS amountCents FROM budget_cache
         WHERE account_id = ? AND family_id = ?`, account, family,
      );
      const pending = await this.pending<Operation>('expense_outbox', account, family);
      const budgetPending = await this.pending<BudgetOperation>('budget_outbox', account, family);
      return {
        expenses: mergeExpenses(rows.map(({ body }) => JSON.parse(body) as RemoteExpense), pending),
        budgetRules: mergeBudgetRules(rules, budgetPending),
        pendingCount: pending.length + budgetPending.length,
      };
    });
  }

  readSyncBatch(account: string, family: string): Promise<SyncBatch> {
    return this.schedule(async () => {
      const row = await this.db.getFirstAsync<{ revision: number }>(
        'SELECT revision FROM expense_cursors WHERE account_id = ? AND family_id = ?', account, family,
      );
      const budget = await this.db.getFirstAsync<{ revision: number }>(
        'SELECT revision FROM budget_cursors WHERE account_id = ? AND family_id = ?', account, family,
      );
      let operations = await this.pending<Operation>('expense_outbox', account, family, BATCH_SIZE + 1);
      const overflow = operations[BATCH_SIZE];
      if (overflow) {
        operations = operations.slice(0, BATCH_SIZE);
        if (overflow.kind === 'create' && overflow.importBatch) {
          operations = operations.filter(op => op.kind !== 'create' || op.importBatch !== overflow.importBatch);
        }
      }
      return {
        cursor: row?.revision ?? 0,
        operations,
        budgetCursor: budget?.revision ?? 0,
        budgetOperations: await this.pending<BudgetOperation>('budget_outbox', account, family, BATCH_SIZE),
      };
    });
  }

  applySync(account: string, family: string, result: JournalSyncResponse, sent: SyncBatch) {
    return this.schedule(() => this.db.withExclusiveTransactionAsync(async (transaction) => {
      for (const change of result.changes) {
        await transaction.runAsync(
          `INSERT INTO expense_cache VALUES (?, ?, ?, ?)
           ON CONFLICT(account_id, family_id, expense_id) DO UPDATE SET body = excluded.body`,
          account, family, change.id, JSON.stringify(change),
        );
      }
      for (const rule of result.budgetChanges) {
        await transaction.runAsync(
          `INSERT INTO budget_cache VALUES (?, ?, ?, ?)
           ON CONFLICT(account_id, family_id, effective_month) DO UPDATE SET amount_cents = excluded.amount_cents`,
          account, family, rule.effectiveMonth, rule.amountCents,
        );
      }
      for (const [table, operations] of [
        ['expense_outbox', sent.operations], ['budget_outbox', sent.budgetOperations],
      ] as const) {
        if (!operations.length) continue;
        const ids = operations.map((operation) => operation.id);
        await transaction.runAsync(
          `DELETE FROM ${table} WHERE account_id = ? AND family_id = ?
           AND operation_id IN (${ids.map(() => '?').join(', ')})`, account, family, ...ids,
        );
      }
      for (const [table, revision] of [
        ['expense_cursors', result.cursor], ['budget_cursors', result.budgetCursor],
      ] as const) {
        await transaction.runAsync(
          `INSERT INTO ${table} VALUES (?, ?, ?)
           ON CONFLICT(account_id, family_id) DO UPDATE SET revision = excluded.revision`,
          account, family, revision,
        );
      }
    }));
  }
}
