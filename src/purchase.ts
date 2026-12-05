import { formatEuros, todayIn, units } from './domain.ts';
import type { Category, Expense, Measure, Subcategory } from './domain.ts';

export type Rate = {
  source: 'monobank' | 'NBU' | 'historical';
  eurPerUnit: string;
  quotedAt: string;
  convertedAt: string;
};
export type PurchaseLine = {
  name: string;
  category: Category;
  /** Only for groceries. */
  subcategory?: Subcategory;
  originalMinor: number;
  euroCents: number;
  measure: Measure | null;
};
export type Purchase = {
  merchant: string;
  currency: string;
  originalMinor: number;
  rate: Rate | null;
  lines: PurchaseLine[];
  /** A grocery subcategory for a purchase without lines. */
  subcategory?: Subcategory;
  photoKey?: string;
  monoKey?: string;
  payment?: { currency: string; originalMinor: number; accountCurrency: string; accountMinor: number };
};
export type Order = Omit<Purchase, 'rate' | 'lines'> & { lines: Omit<PurchaseLine, 'euroCents'>[] };
export type PurchaseDraft = {
  id: string;
  operationId: string;
  date: string;
  note: string;
  category: Category;
  order: Order;
  problem?: string;
};

export function fractionDigits(currency: string) {
  return (
    new Intl.NumberFormat('uk-UA', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  );
}
export function parseMinor(value: string, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const [whole, fraction = ''] = value.trim().replace(',', '.').split('.');
  const digits = fractionDigits(currency);
  if (!/^\d{1,9}(?:[.,]\d{1,3})?$/.test(value.trim()) || fraction.length > digits) return null;
  const amount = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(amount) && amount <= 999_999_999 ? amount : null;
}
export function moneyText(minor: number, currency: string) {
  const scale = fractionDigits(currency);
  return (minor / 10 ** scale).toFixed(scale);
}
export function formatMoney(minor: number, currency: string) {
  if (currency === 'EUR') return formatEuros(minor);
  return new Intl.NumberFormat('uk-UA', { style: 'currency', currency }).format(
    minor / 10 ** fractionDigits(currency),
  );
}

export function allocate(amounts: number[], target: number) {
  if (!amounts.length) return [];
  const sum = amounts.reduce((a, b) => a + b, 0);
  if (!sum) throw new Error('Вкажіть суму позицій.');
  const numerators = amounts.map((value) => BigInt(value) * BigInt(target));
  const result = numerators.map((value) => Number(value / BigInt(sum)));
  const left = target - result.reduce((a, b) => a + b, 0);
  const ranked = numerators
    .map((value, i) => ({ i, remainder: Number(value % BigInt(sum)) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of ranked.slice(0, left)) result[i]++;
  return result;
}

export function pricedPurchase(order: Order, rate: Rate | null, retainedCents?: number) {
  if (order.currency !== 'EUR' && !rate) throw new Error('Курс поки недоступний.');
  const rateUnits = rate ? BigInt(rate.eurPerUnit.replace('.', '')) : 1n;
  const denominator = 10n ** BigInt(fractionDigits(order.currency) + (rate?.eurPerUnit.split('.')[1]?.length ?? 0));
  const numerator = BigInt(order.originalMinor) * rateUnits * 100n;
  const amountCents = retainedCents ?? Number((numerator + denominator / 2n) / denominator);
  if (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 99_999_999) {
    throw new Error('Сума після конвертації має бути від 0,01 € до 999 999,99 €.');
  }
  const split = allocate(
    order.lines.map((line) => line.originalMinor),
    amountCents,
  );
  return {
    amountCents,
    purchase: {
      ...order,
      rate,
      lines: order.lines.map((line, i) => ({ ...line, euroCents: split[i] })),
    } satisfies Purchase,
  };
}

export function validPurchaseDate(date: string, today: string) {
  const number = Date.parse(date);
  return (
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(number) &&
    new Date(number).toISOString().slice(0, 10) === date &&
    date <= today
  );
}
export function paymentCandidates(expenses: Expense[], date: string, currency: string, amount: number) {
  const target = Date.parse(date);
  return expenses.filter(
    (row) =>
      row.purchase?.monoKey &&
      !row.purchase?.photoKey &&
      row.purchase.currency === currency &&
      row.purchase.originalMinor === amount &&
      Math.abs(Date.parse(row.spentOn) - target) <= 3 * 86_400_000,
  );
}
export function searchPurchases(
  expenses: Expense[],
  term: string,
  category: Category | null,
  since: string | null,
) {
  const words = term.trim().toLocaleLowerCase('uk-UA').split(/\s+/).filter(Boolean);
  return expenses.flatMap((row) => {
    if (since && row.spentOn < since) return [];
    const purchase = row.purchase;
    const label = [row.note, purchase?.merchant].filter(Boolean).join(' ').toLocaleLowerCase('uk-UA');
    const lines =
      purchase?.lines.filter(
        (line) =>
          (!category || line.category === category) &&
          words.every((word) => (label + ' ' + line.name.toLocaleLowerCase('uk-UA')).includes(word)),
      ) ?? [];
    if (purchase?.lines.length) return lines.length ? [{ row, lines }] : [];
    return (!category || row.category === category) && words.every((word) => label.includes(word))
      ? [{ row, lines: [] }]
      : [];
  });
}
export function measureText(measure: Measure) {
  return (
    new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 6 }).format(measure.value) + ' ' + units[measure.unit]
  );
}
export function dateAt(time: number, zone: string) {
  return todayIn(zone, new Date(time * 1000));
}
