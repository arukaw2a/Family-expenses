import type { Category, Measure, Subcategory, Unit } from './domain.ts';

export type DraftLine = {
  name: string;
  amount: string;
  category: Category;
  subcategory: Subcategory | '';
  quantity: string;
  unit: Unit | '';
};
export const blankLine = (): DraftLine => ({ name: '', amount: '', category: 'other', subcategory: '', quantity: '', unit: '' });

export function readMeasure(quantity: string, unit: Unit | ''): Measure | null {
  if (!quantity.trim() && !unit) return null;
  const n = Number(quantity.trim().replace(',', '.'));
  if (!unit || !/^\d{1,6}([.,]\d{1,6})?$/.test(quantity.trim()) || n <= 0 || n > 999999) {
    throw new Error('Перевірте кількість та одиницю виміру або очистьте обидва поля.');
  }
  return { value: n, unit };
}

export type MonoAccount = { id: string; currencyCode: number; maskedPan?: string[]; type?: string };
export type MonoEntry = {
  id: string;
  time: number;
  amount: number;
  currencyCode: number;
  operationAmount: number;
  description: string;
  mcc: number;
  hold: boolean;
  receiptId?: string;
};
const mccCategories: [Category, number[]][] = [
  ['groceries', [5411, 5422, 5441, 5451, 5462, 5499]],
  ['cafe', [5812, 5813, 5814]],
  ['transport', [4111, 4112, 4121, 4131, 4784, 4789, 5541, 5542, 7523]],
  ['home', [5200, 5211, 5251, 5261, 5712, 5713, 5714, 5719, 5722, 7342]],
  ['bills', [4814, 4816, 4899, 4900]],
  ['health', [5122, 5912, 8011, 8021, 8031, 8042, 8043, 8049, 8050, 8062, 8071, 8099]],
  ['kids', [5641, 5945, 8211, 8351]],
  ['clothes', [5611, 5621, 5631, 5651, 5655, 5661, 5691, 5699]],
  ['leisure', [5815, 5816, 5817, 5818, 5942, 7832, 7841, 7922, 7929, 7932, 7933, 7941, 7991, 7996, 7997, 7999]],
  ['pets', [742, 5995]],
  ['beauty', [5977, 7230, 7297, 7298]],
  ['travel', [3000, 4411, 4511, 4722, 7011, 7012, 7512]],
  ['gifts', [5947, 5992]],
];
export function fromMcc(code: number): Category {
  // 3000–3299 are airlines, 3351–3441 car rental, 3501–3999 hotels.
  if (code >= 3000 && code <= 3999) return 'travel';
  return mccCategories.find(([, codes]) => codes.includes(code))?.[0] ?? 'other';
}
export function monoSource(account: MonoAccount, entry: MonoEntry) {
  return {
    sourceKey: 'mono:' + account.id + ':' + entry.id,
    category: fromMcc(entry.mcc),
    receiptRef: typeof entry.receiptId === 'string' ? entry.receiptId.slice(0, 120) : undefined,
  };
}
