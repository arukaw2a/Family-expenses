import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  adjacentOffsets, availableOffsets, dateRange, displayDate, displayPeriod, focusMonth, formatEuros, monthlyBudget,
  monthlyTotals, offsetForDate, summarizePeriod, todayIn,
} from './domain';
import type { Category, Expense, Family, Operation, Period } from './domain';
import { sourceName } from './exchange';
import { AddSheet, recentTemplates } from './AddSheet';
import type { Template } from './AddSheet';
import { BudgetTab } from './BudgetTab';
import type { BudgetView } from './BudgetTab';
import { BudgetForm } from './BudgetForm';
import { ExpenseForm } from './ExpenseForm';
import { ImportSheet } from './ImportSheet';
import type { ImportMode } from './ImportSheet';
import { JournalTab } from './JournalTab';
import type { HistoryRow } from './JournalTab';
import type { LocalStore } from './localStore';
import { FamilyTab, SearchTab } from './OtherTabs';
import { formatMoney, measureText, searchPurchases } from './purchase';
import type { PurchaseDraft } from './purchase';
import type { QuickExpense } from './quickExpense';
import { ReceiptPaper } from './Receipt';
import { useReceiptScan } from './receiptScan';
import { Action, Amount, Loading, Sheet, Snackbar, TabBar, space, type, usePalette } from './ui';
import type { NavItem } from './ui';
import { useJournal } from './useJournal';

type Tab = 'journal' | 'budget' | 'search' | 'family';
const navItems: NavItem<Tab>[] = [
  { key: 'journal', label: 'Журнал', icon: 'list-outline', selectedIcon: 'list' },
  { key: 'budget', label: 'Бюджет', icon: 'pie-chart-outline', selectedIcon: 'pie-chart' },
  { key: 'search', label: 'Пошук', icon: 'search-outline', selectedIcon: 'search' },
  { key: 'family', label: 'Родина', icon: 'people-outline', selectedIcon: 'people' },
];

type OpenEditor = {
  mode?: ImportMode;
  editing?: Expense;
  category?: Category;
  template?: Template;
  focusAmount?: boolean;
  draft?: PurchaseDraft;
  bank?: Expense;
};

export function Journal({
  store, account, family, online, foreground, authenticated, openFamily, quickExpense, consumeQuickExpense,
}: {
  store: LocalStore;
  account: string;
  family: Family;
  online: boolean;
  foreground: boolean;
  authenticated: boolean;
  openFamily: () => void;
  quickExpense: QuickExpense | null;
  consumeQuickExpense: (request: QuickExpense) => void;
}) {
  const palette = usePalette();
  const [tab, setTab] = useState<Tab>('journal');
  const [period, setPeriod] = useState<Period>('month');
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState<Category | null>(null);
  const [notice, setNotice] = useState<{ text: string; editId?: string; at: number }>();
  const [today, setToday] = useState(() => todayIn(family.timeZone));
  const [adding, setAdding] = useState(false);
  const [editor, setEditor] = useState<OpenEditor>();
  const [legacy, setLegacy] = useState<Expense>();
  const [detail, setDetail] = useState<HistoryRow>();
  const [budgetForm, setBudgetForm] = useState(false);
  const [budgetView, setBudgetView] = useState<BudgetView>('month');
  const [yearOffset, setYearOffset] = useState(0);
  const [query, setQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<Category | null>(null);
  const [searchRange, setSearchRange] = useState<'all' | 'month'>('all');
  const needle = useDeferredValue(query);
  const syncOnline = online && authenticated && foreground;
  const scanner = useReceiptScan(syncOnline, family.id);
  const journal = useJournal(store, account, family.id, syncOnline);
  const recentPurchase = notice?.editId ? journal.expenses.find((row) => row.id === notice.editId) : undefined;
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(
      () => setNotice(undefined),
      Math.max(0, notice.at + (notice.editId ? 8_000 : 4_000) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [notice]);

  const dates = useMemo(() => journal.expenses.map((row) => row.spentOn), [journal.expenses]);
  const range = dateRange(today, period, offset);
  const summary = summarizePeriod(journal.expenses, range);
  const available = useMemo(
    () => availableOffsets(today, period, family.createdOn, dates), [today, period, family.createdOn, dates],
  );
  const { previous, next } = adjacentOffsets(available, offset);

  // The budget month follows the journal: the shown month, or the month of the shown day or week.
  const month = focusMonth(today, period, offset);
  const monthSummary = summarizePeriod(journal.expenses, month);
  const budget = monthlyBudget(journal.budgetRules, month.start);
  const monthOffsets = useMemo(
    () => availableOffsets(today, 'month', family.createdOn, dates), [today, family.createdOn, dates],
  );
  const monthNeighbours = adjacentOffsets(monthOffsets, offsetForDate(today, 'month', month.start));
  const yearOffsets = useMemo(
    () => availableOffsets(today, 'year', family.createdOn, dates), [today, family.createdOn, dates],
  );
  const yearNeighbours = adjacentOffsets(yearOffsets, yearOffset);
  const yearRange = dateRange(today, 'year', yearOffset);
  const yearSummary = summarizePeriod(journal.expenses, yearRange);
  const yearMonths = useMemo(() => monthlyTotals(journal.expenses, yearRange.start), [journal.expenses, yearRange.start]);
  const thisYear = yearRange.start.slice(0, 4) === today.slice(0, 4);
  const yearBudget = monthlyBudget(journal.budgetRules, thisYear ? dateRange(today, 'month').start : yearRange.start.slice(0, 4) + '-12-01');
  // Each month is judged against the budget that applied to it.
  const yearBudgets = useMemo(
    () => Array.from({ length: 12 }, (_, index) =>
      monthlyBudget(journal.budgetRules, yearRange.start.slice(0, 4) + '-' + String(index + 1).padStart(2, '0') + '-01')),
    [journal.budgetRules, yearRange.start],
  );
  const shownMonths = period === 'year' ? monthlyTotals(summary.items, range.start).filter((value) => value > 0).length : 0;

  const results = useMemo(
    () => searchPurchases(journal.expenses, needle, searchCategory,
      searchRange === 'month' ? dateRange(today, 'month').start : null),
    [journal.expenses, needle, searchCategory, searchRange, today],
  );
  const templates = useMemo(() => recentTemplates(journal.expenses), [journal.expenses]);

  useEffect(() => {
    if (!foreground) return;
    const update = () => setToday(todayIn(family.timeZone));
    update();
    const timer = setInterval(update, 15_000);
    return () => clearInterval(timer);
  }, [foreground, family.timeZone]);
  useEffect(() => {
    if (quickExpense && foreground && journal.ready && !journal.localError && !editor && !legacy && !detail && !budgetForm) {
      consumeQuickExpense(quickExpense);
      setTab('journal');
      setAdding(false);
      setEditor({ mode: 'manual', category: quickExpense.category, focusAmount: true });
    }
  }, [quickExpense, foreground, journal.ready, journal.localError, editor, legacy, detail, budgetForm, consumeQuickExpense]);
  useEffect(() => {
    if (Platform.OS !== 'android' || tab === 'journal') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setTab('journal');
      return true;
    });
    return () => subscription.remove();
  }, [tab]);

  function toDate(date: string) {
    setTab('journal');
    setCategory(null);
    setOffset(offsetForDate(today, period, date));
  }
  async function save(op: Operation) {
    await journal.save(op);
    if (op.kind !== 'delete') toDate(op.spentOn);
    const at = Date.now();
    if (op.kind === 'create') setNotice({ text: 'Покупку додано', editId: op.expenseId, at });
    else if (op.kind === 'update') setNotice({ text: 'Зміни збережено', at });
    else setNotice({ text: 'Покупку видалено', at });
  }
  function showMonth(start: string, filter: Category | null = null) {
    setPeriod('month');
    setOffset(offsetForDate(today, 'month', start));
    setCategory(filter);
    setTab('journal');
  }

  const synced = online && authenticated && !journal.syncError && !journal.pendingCount;
  const statusText = !online ? 'Без мережі' : !authenticated ? 'Увійдіть для синхронізації'
    : journal.syncError ? 'Синхронізація тимчасово недоступна'
      : journal.pendingCount ? `Змін очікує: ${journal.pendingCount}` : 'Дані синхронізовано';
  const bottomInset = space[2];

  function content() {
    if (journal.localError) return <View style={{ padding: space[5], gap: space[4] }}>
      <Text style={[type.body, { color: palette.onSurfaceMuted }]}>Не вдалося відкрити журнал на цьому телефоні.</Text>
      <Action text="Спробувати ще раз" onPress={() => void journal.reload()} />
    </View>;
    if (!journal.ready) return <Loading />;
    if (tab === 'journal') return <JournalTab
      today={today} period={period} rangeLabel={displayPeriod(range, period)} cents={summary.cents}
      byCategory={summary.byCategory}
      budget={period === 'month' && budget !== null ? { spent: summary.cents, amount: budget } : null}
      monthAverage={period === 'year' && shownMonths ? summary.cents / shownMonths : null}
      items={summary.items} category={category} drafts={journal.drafts} conflict={journal.conflict} online={online}
      status={{
        icon: synced ? 'cloud-done-outline' : journal.syncError ? 'alert-circle-outline'
          : journal.pendingCount && online ? 'cloud-upload-outline' : 'cloud-offline-outline',
        label: statusText,
      }}
      onPeriod={(value) => { setPeriod(value); setOffset(0); setCategory(null); }}
      onPrevious={previous === undefined ? undefined : () => setOffset(previous)}
      onNext={next === undefined ? undefined : () => setOffset(next)}
      onCategory={setCategory} onOpen={setDetail}
      onOpenDraft={(draft) => setEditor({ mode: 'manual', draft })}
      onClearConflict={journal.clearConflict} onStatus={() => setTab('family')} bottomInset={bottomInset}
    />;
    if (tab === 'budget') return <BudgetTab
      view={budgetView} onView={setBudgetView} bottomInset={bottomInset}
      month={{
        ...monthSummary, label: displayPeriod(month, 'month'),
        name: displayPeriod(month, 'month').split(' ')[0], budget,
        editable: month.start === dateRange(today, 'month').start,
        onPrevious: monthNeighbours.previous === undefined ? undefined
          : () => { setPeriod('month'); setOffset(monthNeighbours.previous!); },
        onNext: monthNeighbours.next === undefined ? undefined
          : () => { setPeriod('month'); setOffset(monthNeighbours.next!); },
        onEditBudget: () => setBudgetForm(true),
      }}
      year={{
        ...yearSummary, label: displayPeriod(yearRange, 'year'), months: yearMonths, budget: yearBudget, budgets: yearBudgets,
        current: thisYear ? Number(today.slice(5, 7)) - 1 : null,
        onPrevious: yearNeighbours.previous === undefined ? undefined : () => setYearOffset(yearNeighbours.previous!),
        onNext: yearNeighbours.next === undefined ? undefined : () => setYearOffset(yearNeighbours.next!),
        onMonth: (index) => {
          const start = yearRange.start.slice(0, 4) + '-' + String(index + 1).padStart(2, '0') + '-01';
          if (start <= today) showMonth(start);
        },
      }}
      onCategory={(key, view) => {
        if (view === 'month') showMonth(month.start, key);
        else {
          setPeriod('year');
          setOffset(yearOffset);
          setCategory(key);
          setTab('journal');
        }
      }}
    />;
    if (tab === 'search') return <SearchTab
      query={query} onQuery={setQuery} range={searchRange} onRange={setSearchRange} category={searchCategory}
      onCategory={setSearchCategory} results={results} onOpen={setDetail} bottomInset={bottomInset}
    />;
    return <FamilyTab status={statusText} synced={synced} failed={Boolean(journal.syncError)} openFamily={openFamily}
      openMono={() => setEditor({ mode: 'mono' })} scanner={scanner} bottomInset={bottomInset} />;
  }

  const detailPurchase = detail?.main.purchase;
  const detailTitle = detailPurchase?.merchant || detail?.main.note || 'Покупка';
  const detailContent = detail && <>
    <View style={{ alignItems: 'center', gap: space[1], paddingVertical: space[2] }}>
      <Amount text={formatEuros(detail.linked.reduce((sum, row) => sum + row.amountCents, 0))} />
      <Text style={[type.body, { color: palette.onSurfaceMuted, textAlign: 'center' }]}>
        {displayDate(detail.main.spentOn)}
        {detailPurchase && detailPurchase.currency !== 'EUR'
          ? '\n' + formatMoney(detailPurchase.originalMinor, detailPurchase.currency) + (
            detailPurchase.rate?.source === 'historical' ? ', за збереженою сумою'
              : detailPurchase.rate?.source ? ', курс ' + sourceName(detailPurchase.rate.source) : '')
          : ''}
      </Text>
      {detail.main.pending && <Text style={[type.caption, { color: palette.onSurfaceMuted }]}>Поки збережено лише на цьому телефоні</Text>}
    </View>
    {detailPurchase?.lines.length ? <ReceiptPaper
      title={detailTitle}
      meta={detail.main.receiptRef ? 'Квитанція ' + detail.main.receiptRef : undefined}
      total={formatEuros(detail.main.amountCents)}
      items={detailPurchase.lines.map((line, index) => ({
        key: index, category: line.category, subcategory: line.subcategory, amount: formatEuros(line.euroCents),
        name: line.name + (line.measure ? ', ' + measureText(line.measure) : ''),
      }))}
    /> : <ReceiptPaper title={detailTitle} items={detail.linked.map((row) => ({
      key: row.id, category: row.category, subcategory: row.purchase?.subcategory, amount: formatEuros(row.amountCents),
      name: row.note || row.purchase?.merchant || 'Покупка',
    }))} meta={detail.main.receiptRef ? 'Квитанція ' + detail.main.receiptRef : undefined} />}
    {detailPurchase?.monoKey && !detailPurchase.photoKey && <Action text="Додати фото чека" icon="camera-outline"
      onPress={() => { setEditor({ mode: 'photo', bank: detail.main }); setDetail(undefined); }} />}
    {detail.linked.length > 1 ? detail.linked.map((row) => <Action key={row.id} variant="secondary"
      text={'Змінити: ' + (row.note || formatEuros(row.amountCents))}
      onPress={() => { setLegacy(row); setDetail(undefined); }} />)
      : <Action text="Редагувати" icon="create-outline" variant="secondary" onPress={() => {
        if (detail.main.purchase) setEditor({ editing: detail.main });
        else setLegacy(detail.main);
        setDetail(undefined);
      }} />}
  </>;

  return <View style={{ flex: 1, backgroundColor: palette.background }}>
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1 }}>
      {content()}
      {notice && <Snackbar message={notice.text} bottom={space[4]} action={recentPurchase ? {
        label: 'Змінити',
        onPress: () => {
          setNotice(undefined);
          if (recentPurchase.purchase) setEditor({ editing: recentPurchase });
          else setLegacy(recentPurchase);
        },
      } : undefined} />}
    </SafeAreaView>
    <TabBar items={navItems} value={tab} onSelect={setTab} onAdd={() => setAdding(true)} addLabel="Додати покупку" />
    {adding && <AddSheet templates={templates} onClose={() => setAdding(false)}
      onSelect={(mode) => { setAdding(false); setEditor({ mode, focusAmount: mode === 'manual' }); }}
      onRepeat={(template) => { setAdding(false); setEditor({ mode: 'manual', template, focusAmount: true }); }} />}
    {editor && <ImportSheet
      account={account} family={family} online={online} scanner={scanner} expenses={journal.expenses}
      initialMode={editor.mode} initialCategory={editor.category} template={editor.template}
      focusAmount={editor.focusAmount} editing={editor.editing} pendingDraft={editor.draft} targetBank={editor.bank}
      onClose={() => setEditor(undefined)} save={save}
      saveDraft={async (draft) => { await journal.saveDraft(draft); toDate(draft.date); }}
      replaceDraft={async (draft, value) => { await journal.replaceDraft(draft, value); toDate(value.date); }}
      finishDraft={async (draft, op) => { await journal.finishDraft(draft, op); if (op.kind !== 'delete') toDate(op.spentOn); }}
      discardDraft={journal.discardDraft}
    />}
    {legacy && <ExpenseForm expense={legacy} today={today} onSave={save} onClose={() => setLegacy(undefined)} />}
    {detail && <Sheet title={detailTitle} onClose={() => setDetail(undefined)}>{detailContent}</Sheet>}
    {budgetForm && <BudgetForm month={month.start} amountCents={budget} onSave={journal.saveBudget}
      onClose={() => setBudgetForm(false)} />}
  </View>;
}
