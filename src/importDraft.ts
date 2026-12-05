import type { Category, Measure, Unit } from './domain.ts';

export type DraftLine = {
  name: string;
  amount: string;
  category: Category;
  quantity: string;
  unit: Unit | '';
};
export const blankLine = (): DraftLine => ({ name: '', amount: '', category: 'other', quantity: '', unit: '' });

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
function fromMcc(code: number): Category {
  if ([5411, 5422, 5441, 5451, 5462, 5499].includes(code)) return 'groceries';
  if ([4111, 4112, 4121, 4131, 4789, 5541, 5542].includes(code)) return 'transport';
  if ([5200, 5211, 5712, 5719].includes(code)) return 'home';
  if ([7832, 7922, 5812, 5814, 7997, 7999].includes(code)) return 'leisure';
  return 'other';
}
export function monoSource(account: MonoAccount, entry: MonoEntry) {
  return {
    sourceKey: 'mono:' + account.id + ':' + entry.id,
    category: fromMcc(entry.mcc),
    receiptRef: typeof entry.receiptId === 'string' ? entry.receiptId.slice(0, 120) : undefined,
  };
}
