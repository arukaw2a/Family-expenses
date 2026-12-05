import type { Purchase } from './purchase.ts';

export const categories = {
  groceries: 'Продукти',
  home: 'Дім',
  transport: 'Транспорт',
  leisure: 'Дозвілля',
  other: 'Інше',
} as const;

export type Category = keyof typeof categories;
export type Period = 'day' | 'week' | 'month';
// createdOn (YYYY-MM-DD in the family's time zone) is missing from servers before the family_created migration.
export type Family = { id: string; timeZone: string; createdOn?: string };
export const units = { pcs: "шт", kg: "кг", g: "г", l: "л", ml: "мл", m: "м", pack: "уп" } as const;
export type Unit = keyof typeof units;
export type Measure = { value: number; unit: Unit };
export type ExpenseFields = { purchase?: Purchase; legacyGroup?: string; receiptRef?: string; measure?: Measure | null; amountCents: number; category: Category; spentOn: string; note: string };
export type Expense = ExpenseFields & { id: string; revision: number; pending: boolean };
export type Operation =
  | (ExpenseFields & { id: string; expenseId: string; kind: 'create' | 'update'; importRoot?: string; importBatch?: string; mergeExpenseId?: string })
  | { id: string; expenseId: string; kind: 'delete' };
export type RemoteExpense =
  | (ExpenseFields & { id: string; revision: number; deleted: false })
  | { id: string; revision: number; deleted: true };
export type SyncResponse = {
  conflicts?: string[]; rejected?: unknown[]; hasMore?: boolean; cursor: number; changes: RemoteExpense[];
};
export type BudgetRule = { effectiveMonth: string; amountCents: number | null };
export type BudgetOperation = BudgetRule & { id: string };
export type JournalSyncResponse = SyncResponse & {
  budgetCursor: number;
  budgetChanges: BudgetRule[];
};

export const MAX_AMOUNT_CENTS = 99_999_999;
export const MAX_NOTE_LENGTH = 120;

export function parseEuros(input: string): number | null {
  const match = input.trim().match(/^(\d{1,6})(?:[,.](\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : null;
}

const euros = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'EUR' });
export function formatEuros(cents: number) {
  return euros.format(cents / 100);
}

export function todayIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone,
  }).formatToParts(now);
  return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)?.value).join('-');
}

function utcDate(value: string) {
  return new Date(value + 'T12:00:00Z');
}

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

function shiftDays(date: Date, amount: number) {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + amount);
  return shifted;
}

function monthStart(date: Date, shift = 0) {
  const shifted = new Date(date);
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + shift);
  return shifted;
}

export function dateRange(anchor: string, period: Period, offset = 0) {
  const date = utcDate(anchor);
  if (period === 'month') {
    return { start: isoDay(monthStart(date, offset)), end: isoDay(monthStart(date, offset + 1)) };
  }
  if (period === 'week') {
    const monday = shiftDays(date, -((date.getUTCDay() + 6) % 7) + offset * 7);
    return { start: isoDay(monday), end: isoDay(shiftDays(monday, 7)) };
  }
  return { start: isoDay(shiftDays(date, offset)), end: isoDay(shiftDays(date, offset + 1)) };
}

export function offsetForDate(anchor: string, period: Period, target: string) {
  const current = utcDate(dateRange(anchor, period).start);
  const desired = utcDate(dateRange(target, period).start);
  if (period === 'month') {
    return (desired.getUTCFullYear() - current.getUTCFullYear()) * 12 + desired.getUTCMonth() - current.getUTCMonth();
  }
  const elapsedDays = (desired.getTime() - current.getTime()) / 86_400_000;
  return period === 'week' ? elapsedDays / 7 : elapsedDays;
}

/**
 * Periods the journal can show, as offsets from the current one (0), oldest first: the current period,
 * the period the family was created in, and every period with a record. Empty periods in between are skipped.
 */
export function availableOffsets(today: string, period: Period, createdOn: string | undefined, spentOn: Iterable<string>) {
  const offsets = new Set([0]);
  for (const date of createdOn ? [createdOn, ...spentOn] : spentOn) {
    if (date > today) continue;
    offsets.add(offsetForDate(today, period, date));
  }
  return [...offsets].sort((first, second) => first - second);
}

/** The nearest available periods before and after the shown one, if any. */
export function adjacentOffsets(available: number[], offset: number) {
  return {
    previous: available.filter((value) => value < offset).at(-1),
    next: available.find((value) => value > offset),
  };
}

/** The month the budget tab follows: the shown month, or the month of the shown day or week (not past today). */
export function focusMonth(today: string, period: Period, offset: number) {
  const range = dateRange(today, period, offset);
  if (period === 'month') return range;
  const last = isoDay(shiftDays(utcDate(range.end), -1));
  return dateRange(last < today ? last : today, 'month');
}

export function displayDate(value: string, withYear = true) {
  return new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric', month: 'long', year: withYear ? 'numeric' : undefined, timeZone: 'UTC',
  }).format(utcDate(value));
}

export function displayPeriod(range: { start: string; end: string }, period: Period) {
  if (period === 'month') {
    const label = new Intl.DateTimeFormat('uk-UA', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(utcDate(range.start));
    return label[0].toLocaleUpperCase('uk-UA') + label.slice(1);
  }
  if (period === 'day') return displayDate(range.start);

  const last = isoDay(shiftDays(utcDate(range.end), -1));
  if (range.start.slice(0, 7) === last.slice(0, 7)) {
    return Number(range.start.slice(-2)) + '–' + displayDate(last);
  }
  return displayDate(range.start, range.start.slice(0, 4) !== last.slice(0, 4)) + ' — ' + displayDate(last);
}

export function mergeExpenses(remote: RemoteExpense[], pending: Operation[]): Expense[] {
  const expenses = new Map<string, Expense>();
  for (const row of remote) {
    if (!row.deleted) expenses.set(row.id, { ...row, pending: false });
  }
  for (const operation of pending) {
    if (operation.kind === 'delete') {
      expenses.delete(operation.expenseId);
    } else {
      if (operation.mergeExpenseId) expenses.delete(operation.mergeExpenseId);
      const current = expenses.get(operation.expenseId);
      if (operation.kind === 'create' || current) {
        const { amountCents, category, spentOn, note } = operation;
        expenses.set(operation.expenseId, {
          id: operation.expenseId, amountCents, category, spentOn, note,
          purchase: operation.purchase ?? current?.purchase,
          legacyGroup: current?.legacyGroup,
          receiptRef: operation.receiptRef ?? current?.receiptRef,
          measure: operation.measure === undefined ? current?.measure : operation.measure,
          revision: current?.revision ?? Number.MAX_SAFE_INTEGER, pending: true,
        });
      }
    }
  }
  return [...expenses.values()].reverse().sort((first, second) =>
    second.spentOn.localeCompare(first.spentOn) || second.revision - first.revision
  );
}

export function summarizePeriod(expenses: Expense[], range: { start: string; end: string }) {
  const items: Expense[] = [];
  const byCategory: Record<Category, number> = { groceries: 0, home: 0, transport: 0, leisure: 0, other: 0 };
  let cents = 0;
  for (const item of expenses) {
    if (item.spentOn < range.start || item.spentOn >= range.end) continue;
    items.push(item);
    cents += item.amountCents;
    if (item.purchase?.lines.length) {
      for (const line of item.purchase.lines) byCategory[line.category] += line.euroCents;
    } else byCategory[item.category] += item.amountCents;
  }
  return { items, cents, byCategory };
}

export function mergeBudgetRules(remote: BudgetRule[], pending: BudgetOperation[]): BudgetRule[] {
  const byMonth = new Map(remote.map((rule) => [rule.effectiveMonth, rule]));
  for (const { effectiveMonth, amountCents } of pending) {
    byMonth.set(effectiveMonth, { effectiveMonth, amountCents });
  }
  return [...byMonth.values()].sort((first, second) => second.effectiveMonth.localeCompare(first.effectiveMonth));
}

export function monthlyBudget(rules: BudgetRule[], month: string): number | null {
  return rules.find((rule) => rule.effectiveMonth <= month)?.amountCents ?? null;
}
