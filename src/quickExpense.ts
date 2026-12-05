import { categories } from './domain.ts';
import type { Category } from './domain.ts';

export type QuickExpense = { category?: Category };

export function parseQuickExpense(value: string): QuickExpense | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'familyexpenses:' || url.host !== 'expense' || url.pathname !== '/new'
        || url.username || url.password) return null;
    const category = url.searchParams.get('category');
    return category && Object.hasOwn(categories, category) ? { category: category as Category } : {};
  } catch {
    return null;
  }
}
