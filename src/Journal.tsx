import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { BackHandler, FlatList, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { ReactNode } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenStack, ScreenStackItem, ScreenStackHeaderSearchBarView, SearchBar } from 'react-native-screens';
import { Tabs } from 'react-native-screens/src/components/tabs';
import {
  adjacentOffsets,
  availableOffsets,
  categories,
  dateRange,
  focusMonth,
  displayDate,
  displayPeriod,
  formatEuros,
  monthlyBudget,
  offsetForDate,
  summarizePeriod,
  todayIn,
} from './domain';
import type { Category, Expense, Family, Operation, Period } from './domain';
import { ImportSheet } from './ImportSheet';
import type { ImportMode } from './ImportSheet';
import { BudgetForm } from './BudgetForm';
import { ExpenseForm } from './ExpenseForm';
import type { LocalStore } from './localStore';
import type { QuickExpense } from './quickExpense';
import { measureText, searchPurchases, formatMoney } from './purchase';
import type { PurchaseDraft } from './purchase';
import { Action, CategoryIcon, Icon, IconAction, Loading, Sheet, usePalette } from './ui';
import { useJournal } from './useJournal';
import { QuotaStatus, useReceiptScan } from './receiptScan';
import { Options } from './ImportFields';

const periods: Record<Period, string> = { day: 'День', week: 'Тиждень', month: 'Місяць' };
const tabLabels = { journal: 'Журнал', search: 'Пошук', budget: 'Бюджет', family: 'Сім’я' } as const;
type Tab = keyof typeof tabLabels;
const tabs: Tab[] = ['journal', 'search', 'budget', 'family'];
const nativeIcons = {
  journal: 'list.bullet.rectangle',
  search: 'magnifyingglass',
  budget: 'chart.pie',
  family: 'person.2',
};
const icons = {
  journal: 'list-outline',
  search: 'search-outline',
  budget: 'pie-chart-outline',
  family: 'people-outline',
} as const;

function ScreenTitle({ title }: { title: string }) {
  const palette = usePalette();
  return (
    <Text
      accessibilityRole="header"
      style={{ fontSize: 35, letterSpacing: -1.3, fontWeight: '700', color: palette.ink, marginBottom: 15 }}
    >
      {title}
    </Text>
  );
}
function Note({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <Text style={{ color: palette.muted, lineHeight: 21, flexShrink: 1 }}>{children}</Text>;
}
function Panel({ children, accent = false }: { children: ReactNode; accent?: boolean }) {
  const palette = usePalette();
  return (
    <View style={{ backgroundColor: accent ? palette.mint : palette.paper, borderRadius: 24, padding: 17, gap: 9 }}>
      {children}
    </View>
  );
}
function Price({ cents }: { cents: number }) {
  const palette = usePalette();
  return (
    <Text
      style={{
        color: palette.ink,
        fontSize: 47,
        fontWeight: '700',
        letterSpacing: -2.3,
        fontVariant: ['tabular-nums'],
      }}
      adjustsFontSizeToFit
      minimumFontScale={0.55}
      numberOfLines={1}
    >
      {formatEuros(cents)}
    </Text>
  );
}
function Navigation({
  tab,
  select,
  content,
  query,
  detail,
  detailTitle,
  detailTab,
  dismissDetail,
}: {
  tab: Tab;
  select: (tab: Tab) => void;
  content: (tab: Tab) => ReactNode;
  query: (s: string) => void;
  detail?: ReactNode;
  detailTitle: string;
  detailTab: Tab;
  dismissDetail: () => void;
}) {
  const palette = usePalette();
  const [provenance, setProvenance] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android' || tab === 'journal') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      select('journal');
      return true;
    });
    return () => subscription.remove();
  }, [tab, select]);
  if (Platform.OS === 'ios')
    return (
      <View style={{ flex: 1, backgroundColor: palette.background }}>
        <Tabs.Host
          navStateRequest={{ selectedScreenKey: tab, baseProvenance: provenance }}
          ios={{ tabBarTintColor: palette.green, tabBarMinimizeBehavior: 'never' }}
          onTabSelected={({ nativeEvent }) => {
            setProvenance(nativeEvent.provenance);
            select(nativeEvent.selectedScreenKey as Tab);
          }}
        >
          {tabs.map((name) => (
            <Tabs.Screen
              key={name}
              screenKey={name}
              title={tabLabels[name]}
              ios={{ icon: { type: 'sfSymbol', name: nativeIcons[name] } }}
            >
              <ScreenStack style={{ flex: 1 }}>
                <ScreenStackItem
                  screenId={name}
                  activityState={2}
                  style={{ flex: 1 }}
                  contentStyle={{ backgroundColor: palette.background }}
                  headerConfig={{
                    title: tabLabels[name],
                    largeTitle: true,
                    backgroundColor: palette.background,
                    color: palette.green,
                    titleColor: palette.ink,
                    largeTitleColor: palette.ink,
                    hideShadow: true,
                    children:
                      name === 'search' ? (
                        <ScreenStackHeaderSearchBarView>
                          <SearchBar
                            placeholder="Товар, магазин або нотатка"
                            hideWhenScrolling={false}
                            onCancelButtonPress={() => query('')}
                            onChangeText={(event) => query(event.nativeEvent.text)}
                          />
                        </ScreenStackHeaderSearchBarView>
                      ) : undefined,
                  }}
                >
                  {content(name)}
                </ScreenStackItem>
                {detail && detailTab === name && (
                  <ScreenStackItem
                    screenId={name + '-purchase'}
                    activityState={2}
                    style={{ flex: 1 }}
                    contentStyle={{ backgroundColor: palette.background }}
                    gestureEnabled
                    onDismissed={dismissDetail}
                    headerConfig={{
                      title: detailTitle,
                      backgroundColor: palette.background,
                      color: palette.green,
                      titleColor: palette.ink,
                      hideShadow: true,
                      backTitle: tabLabels[name],
                    }}
                  >
                    <ScrollView
                      contentInsetAdjustmentBehavior="automatic"
                      contentContainerStyle={{ padding: 20, gap: 14 }}
                    >
                      {detail}
                    </ScrollView>
                  </ScreenStackItem>
                )}
              </ScreenStack>
            </Tabs.Screen>
          ))}
        </Tabs.Host>
      </View>
    );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }}>
      <View style={{ flex: 1 }}>{content(tab)}</View>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: 'row',
          borderTopWidth: 1,
          borderColor: palette.line,
          backgroundColor: palette.paper,
        }}
      >
        {tabs.map((name) => (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === name }}
            onPress={() => select(name)}
            style={{ flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Icon name={icons[name]} size={23} tint={tab === name ? palette.green : palette.muted} />
            <Text
              style={{
                color: tab === name ? palette.green : palette.muted,
                fontWeight: tab === name ? '700' : '500',
                fontSize: 12,
              }}
            >
              {tabLabels[name]}
            </Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

type HistoryRow = { main: Expense; linked: Expense[] };
function history(expenses: Expense[]): HistoryRow[] {
  const grouped = new Map<string, HistoryRow>();
  for (const main of expenses) {
    const key = !main.purchase && main.legacyGroup ? main.legacyGroup + '/' + main.spentOn : main.id;
    const group = grouped.get(key);
    if (group) group.linked.push(main);
    else grouped.set(key, { main, linked: [main] });
  }
  return [...grouped.values()];
}
function JournalRow({ group, open }: { group: HistoryRow; open: () => void }) {
  const palette = usePalette();
  const { main, linked } = group;
  const title = main.purchase?.merchant || main.note || categories[main.category];
  const count = main.purchase?.lines.length || (linked.length > 1 ? linked.length : 0);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={open}
      style={{
        flexDirection: 'row',
        gap: 12,
        alignItems: 'center',
        borderBottomWidth: 1,
        borderColor: palette.line,
        paddingVertical: 12,
      }}
    >
      <CategoryIcon category={main.purchase?.lines[0]?.category ?? main.category} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: palette.ink, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        <Note>
          {count ? `Позицій · ${count}` : categories[main.category]}
          {main.pending ? ' · Поки лише у вас' : ''}
        </Note>
      </View>
      <Text
        style={{
          color: palette.ink,
          fontWeight: '700',
          fontVariant: ['tabular-nums'],
          textAlign: 'right',
          maxWidth: '40%',
        }}
      >
        {formatEuros(linked.reduce((sum, row) => sum + row.amountCents, 0))}
      </Text>
    </Pressable>
  );
}

type OpenEditor = {
  mode?: ImportMode;
  editing?: Expense;
  category?: Category;
  focusAmount?: boolean;
  draft?: PurchaseDraft;
  bank?: Expense;
};
export function Journal({
  store,
  account,
  family,
  online,
  foreground,
  authenticated,
  openFamily,
  quickExpense,
  consumeQuickExpense,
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
  const [showCategories, setShowCategories] = useState(false);
  const [recent, setRecent] = useState<{ id: string; at: number }>();

  const [today, setToday] = useState(() => todayIn(family.timeZone));
  const [editor, setEditor] = useState<OpenEditor>();
  const [legacy, setLegacy] = useState<Expense>();
  const [detail, setDetail] = useState<HistoryRow>();
  const [detailTab, setDetailTab] = useState<Tab>('journal');
  const [budgetForm, setBudgetForm] = useState(false);
  const [query, setQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<Category | null>(null);
  const [searchRange, setSearchRange] = useState<'all' | 'month'>('all');
  const needle = useDeferredValue(query);
  const syncOnline = online && authenticated && foreground;
  const scanner = useReceiptScan(syncOnline, family.id);
  const journal = useJournal(store, account, family.id, syncOnline);
  const recentPurchase = recent && journal.expenses.find((row) => row.id === recent.id);
  useEffect(() => {
    if (!recent) return;
    const timeout = setTimeout(() => setRecent(undefined), Math.max(0, recent.at + 8_000 - Date.now()));
    return () => clearTimeout(timeout);
  }, [recent]);
  const range = dateRange(today, period, offset);
  const summary = summarizePeriod(journal.expenses, range);
  const month = focusMonth(today, period, offset);
  const available = useMemo(
    () => availableOffsets(today, period, family.createdOn, journal.expenses.map((row) => row.spentOn)),
    [today, period, family.createdOn, journal.expenses],
  );
  const { previous, next } = adjacentOffsets(available, offset);
  const monthSummary = summarizePeriod(journal.expenses, month);
  const budget = monthlyBudget(journal.budgetRules, month.start);
  const filtered = history(summary.items).filter(
    (group) =>
      !category ||
      group.linked.some((row) =>
        row.purchase?.lines.length
          ? row.purchase.lines.some((line) => line.category === category)
          : row.category === category,
      ),
  );
  const results = useMemo(
    () =>
      searchPurchases(
        journal.expenses,
        needle,
        searchCategory,
        searchRange === 'month' ? dateRange(today, 'month').start : null,
      ),
    [journal.expenses, needle, searchCategory, searchRange, today],
  );

  useEffect(() => {
    if (!foreground) return;
    const update = () => setToday(todayIn(family.timeZone));
    update();
    const timer = setInterval(update, 15_000);
    return () => clearInterval(timer);
  }, [foreground, family.timeZone]);
  useEffect(() => {
    if (
      quickExpense &&
      foreground &&
      journal.ready &&
      !journal.localError &&
      !editor &&
      !legacy &&
      !detail &&
      !budgetForm
    ) {
      consumeQuickExpense(quickExpense);
      setTab('journal');
      setEditor({ mode: 'manual', category: quickExpense.category, focusAmount: true });
    }
  }, [
    quickExpense,
    foreground,
    journal.ready,
    journal.localError,
    editor,
    legacy,
    detail,
    budgetForm,
    consumeQuickExpense,
  ]);

  function toDate(date: string) {
    setTab('journal');
    setCategory(null);
    setOffset(offsetForDate(today, period, date));
  }
  async function save(op: Operation) {
    await journal.save(op);
    if (op.kind !== 'delete') toDate(op.spentOn);
    if (op.kind === 'create') setRecent({ id: op.expenseId, at: Date.now() });
  }
  const screenStyle = { flex: 1, backgroundColor: palette.background };
  const page = {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 24,
    gap: 14,
    width: '100%' as const,
    maxWidth: 650,
    alignSelf: 'center' as const,
  };
  const title = (name: Tab) => Platform.OS !== 'ios' && <ScreenTitle title={tabLabels[name]} />;
  function dateControl() {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <IconAction
          name="chevron-back"
          label="Попередній період"
          disabled={previous === undefined}
          onPress={() => previous !== undefined && setOffset(previous)}
        />
        <Note>{displayPeriod(range, period)}</Note>
        <IconAction
          name="chevron-forward"
          label="Наступний період"
          disabled={next === undefined}
          onPress={() => next !== undefined && setOffset(next)}
        />
      </View>
    );
  }
  function content(name: Tab) {
    if (journal.localError)
      return (
        <View style={page}>
          <Note>Не вдалося відкрити журнал на цьому телефоні.</Note>
          <Action text="Спробувати ще раз" onPress={() => void journal.reload()} />
        </View>
      );
    if (!journal.ready) return <Loading />;
    if (name === 'journal')
      return (
        <FlatList
          style={screenStyle}
          data={filtered}
          keyExtractor={(item) => item.main.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={page}
          ListHeaderComponent={
            <View style={{ gap: 14 }}>
              {title('journal')}
              <Options
                label=""
                choices={periods}
                value={period}
                select={(next) => {
                  setPeriod(next);
                  setOffset(0);
                  setCategory(null);
                }}
              />
              {dateControl()}
              <Panel accent>
                <Note>Витрачено за період</Note>
                <Price cents={summary.cents} />
                {!!journal.drafts.length && <Note>Очікує на курс або перевірку · {journal.drafts.length}</Note>}
              </Panel>
              <Action text="Додати покупку" icon="add" onPress={() => setEditor({})} />
              {recentPurchase && (
                <Action
                  text="Змінити щойно додану покупку"
                  variant="light"
                  onPress={() => {
                    setRecent(undefined);
                    if (recentPurchase.purchase) setEditor({ editing: recentPurchase });
                    else setLegacy(recentPurchase);
                  }}
                />
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showCategories }}
                onPress={() => {
                  setShowCategories(!showCategories);
                  if (showCategories) setCategory(null);
                }}
                style={{
                  minHeight: 44,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontWeight: '700', color: palette.ink }}>За категоріями</Text>
                <Icon size={18} name={showCategories ? 'chevron-up' : 'chevron-down'} />
              </Pressable>
              {showCategories && (
                <Panel>
                  {(Object.keys(categories) as Category[])
                    .sort((a, b) => summary.byCategory[b] - summary.byCategory[a])
                    .map((key) => (
                      <Pressable
                        key={key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: category === key }}
                        onPress={() => setCategory(key)}
                        style={{ minHeight: 44, flexDirection: 'row', gap: 10, alignItems: 'center' }}
                      >
                        <CategoryIcon category={key} />
                        <Text style={{ color: palette.ink, flex: 1 }}>{categories[key]}</Text>
                        <Text style={{ color: palette.ink, fontWeight: '600' }}>
                          {formatEuros(summary.byCategory[key])}
                        </Text>
                      </Pressable>
                    ))}
                </Panel>
              )}

              {journal.conflict && (
                <Panel>
                  <Note>{journal.conflict}</Note>
                  <Action text="Зрозуміло" variant="light" onPress={journal.clearConflict} />
                </Panel>
              )}
              {category && (
                <Action
                  text={categories[category] + ' · Показати всі'}
                  variant="light"
                  onPress={() => setCategory(null)}
                />
              )}
              {journal.drafts.map((draft) => (
                <Action
                  key={draft.id}
                  variant="light"
                  icon="time-outline"
                  text={
                    (draft.order.merchant || formatMoney(draft.order.originalMinor, draft.order.currency)) +
                    (draft.problem ? ' · Потрібна перевірка' : ' · Очікує на курс')
                  }
                  onPress={() => setEditor({ mode: 'manual', draft })}
                />
              ))}
              {!online && <Note>Без мережі · показано збережені покупки</Note>}
            </View>
          }
          renderItem={({ item, index }) => (
            <View>
              {(index === 0 || filtered[index - 1].main.spentOn !== item.main.spentOn) && (
                <Text style={{ color: palette.muted, fontWeight: '700', marginTop: 8 }}>
                  {item.main.spentOn === today ? 'Сьогодні' : displayDate(item.main.spentOn, false)}
                </Text>
              )}
              <JournalRow
                group={item}
                open={() => {
                  setDetailTab('journal');
                  setDetail(item);
                }}
              />
            </View>
          )}
          ListEmptyComponent={
            <Panel>
              <Note>За цей період покупок немає.</Note>
            </Panel>
          }
        />
      );
    if (name === 'search')
      return (
        <FlatList
          style={screenStyle}
          data={results}
          keyExtractor={(item) => item.row.id}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={page}
          ListHeaderComponent={
            <View style={{ gap: 10 }}>
              {title('search')}
              {Platform.OS !== 'ios' && (
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  accessibilityLabel="Пошук покупок"
                  placeholder="Товар, магазин або нотатка"
                  placeholderTextColor={palette.muted}
                  style={{
                    padding: 14,
                    minHeight: 48,
                    borderRadius: 14,
                    backgroundColor: palette.paper,
                    color: palette.ink,
                  }}
                />
              )}
              <Options
                label="Період"
                choices={{ all: 'Увесь час', month: 'Цей місяць' }}
                value={searchRange}
                select={setSearchRange}
              />
              <Options
                label="Категорія"
                choices={{ all: 'Усі', ...categories }}
                value={searchCategory ?? 'all'}
                select={(value) => setSearchCategory(value === 'all' ? null : value)}
              />
            </View>
          }
          renderItem={({ item }) => (
            <Panel>
              <JournalRow
                group={{ main: item.row, linked: [item.row] }}
                open={() => {
                  setDetailTab('search');
                  setDetail({ main: item.row, linked: [item.row] });
                }}
              />
              <Note>
                {displayDate(item.row.spentOn, false)}
                {item.row.purchase?.merchant ? ' · ' + item.row.purchase.merchant : ''}
              </Note>
              {item.lines.map((line, i) => (
                <Note key={i}>
                  {line.name}
                  {line.measure ? ' · ' + measureText(line.measure) : ''} · {formatEuros(line.euroCents)}
                </Note>
              ))}
            </Panel>
          )}
          ListEmptyComponent={
            <Panel>
              <Note>Нічого не знайдено.</Note>
            </Panel>
          }
        />
      );
    if (name === 'budget') {
      const remaining = budget === null ? null : budget - monthSummary.cents;
      const used = budget ? Math.min(1, monthSummary.cents / budget) : 0;
      return (
        <ScrollView style={screenStyle} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={page}>
          {title('budget')}
          <Panel accent>
            <Note>{displayPeriod(month, 'month')}</Note>
            <Note>
              {remaining === null
                ? 'Витрачено за місяць'
                : remaining < 0
                  ? 'Понад орієнтир'
                  : 'Залишилося до орієнтира'}
            </Note>
            <Price cents={remaining === null ? monthSummary.cents : Math.abs(remaining)} />
            {budget !== null && (
              <>
                <Note>
                  {formatEuros(monthSummary.cents)} з {formatEuros(budget)}
                </Note>
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: 100, now: Math.round(used * 100) }}
                  style={{ height: 9, borderRadius: 9, backgroundColor: palette.paper }}
                >
                  <View
                    style={{
                      height: 9,
                      width: `${used * 100}%`,
                      borderRadius: 9,
                      backgroundColor: remaining !== null && remaining < 0 ? palette.danger : palette.green,
                    }}
                  />
                </View>
              </>
            )}
          </Panel>
          {month.start === dateRange(today, 'month').start && (
            <Action
              text={budget === null ? 'Задати орієнтир' : 'Змінити орієнтир'}
              variant="light"
              onPress={() => setBudgetForm(true)}
            />
          )}
          <Panel>
            {(Object.keys(categories) as Category[])
              .sort((a, b) => monthSummary.byCategory[b] - monthSummary.byCategory[a])
              .map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => {
                    setPeriod('month');
                    setOffset(offsetForDate(today, 'month', month.start));
                    setCategory(key);
                    setTab('journal');
                  }}
                  style={{ minHeight: 53, flexDirection: 'row', gap: 12, alignItems: 'center' }}
                >
                  <CategoryIcon category={key} />
                  <Text style={{ color: palette.ink, flex: 1, fontWeight: '600' }}>{categories[key]}</Text>
                  <Text style={{ color: palette.ink, fontWeight: '700' }}>
                    {formatEuros(monthSummary.byCategory[key])}
                  </Text>
                  <Icon name="chevron-forward" size={16} />
                </Pressable>
              ))}
          </Panel>
        </ScrollView>
      );
    }
    return (
      <ScrollView style={screenStyle} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={page}>
        {title('family')}
        <Panel>
          <Text style={{ color: palette.ink, fontWeight: '700', fontSize: 18 }}>Спільний журнал</Text>
          <Note>
            {!online
              ? 'Без мережі'
              : !authenticated
                ? 'Увійдіть для синхронізації'
                : journal.syncError
                  ? 'Синхронізація тимчасово недоступна'
                  : journal.pendingCount
                    ? `Змін очікує · ${journal.pendingCount}`
                    : 'Дані синхронізовано'}
          </Note>
          <Action text="Учасники й запрошення" icon="people-outline" variant="light" onPress={openFamily} />
        </Panel>
        <Panel>
          <Action
            text="Підключення monobank"
            icon="card-outline"
            variant="light"
            onPress={() => setEditor({ mode: 'mono' })}
          />
        </Panel>
        <Panel>
          <QuotaStatus scanner={scanner} details />
        </Panel>
      </ScrollView>
    );
  }
  const detailTitle = detail?.main.purchase?.merchant || detail?.main.note || 'Покупка';
  const detailContent = detail && (
    <>
      <Price cents={detail.linked.reduce((sum, row) => sum + row.amountCents, 0)} />
      <Note>{displayDate(detail.main.spentOn)}</Note>
      {detail.main.purchase && detail.main.purchase.currency !== 'EUR' && (
        <Note>
          {formatMoney(detail.main.purchase.originalMinor, detail.main.purchase.currency)} ·{' '}
          {detail.main.purchase.rate?.source === 'historical'
            ? 'за збереженою сумою'
            : detail.main.purchase.rate?.source}
        </Note>
      )}
      {detail.main.receiptRef && <Note>Квитанція monobank · {detail.main.receiptRef}</Note>}
      {detail.main.purchase?.lines.map((line, i) => (
        <Panel key={i}>
          <Text style={{ color: palette.ink, fontWeight: '700' }}>
            {line.name} · {formatEuros(line.euroCents)}
          </Text>
          <Note>
            {categories[line.category]}
            {line.measure ? ' · ' + measureText(line.measure) : ''}
          </Note>
        </Panel>
      ))}
      {detail.main.purchase?.monoKey && !detail.main.purchase.photoKey && (
        <Action
          text="Додати фото чека"
          icon="camera-outline"
          onPress={() => {
            setEditor({ mode: 'photo', bank: detail.main });
            setDetail(undefined);
          }}
        />
      )}
      {detail.linked.length > 1 ? (
        detail.linked.map((row) => (
          <Action
            key={row.id}
            text={(row.note || categories[row.category]) + ' · ' + formatEuros(row.amountCents)}
            variant="light"
            onPress={() => {
              setLegacy(row);
              setDetail(undefined);
            }}
          />
        ))
      ) : (
        <Action
          text="Редагувати"
          variant="light"
          onPress={() => {
            if (detail.main.purchase) setEditor({ editing: detail.main });
            else setLegacy(detail.main);
            setDetail(undefined);
          }}
        />
      )}
    </>
  );
  return (
    <View style={screenStyle}>
      <Navigation
        tab={tab}
        select={setTab}
        content={content}
        query={setQuery}
        detail={detailContent}
        detailTitle={detailTitle}
        detailTab={detailTab}
        dismissDetail={() => setDetail(undefined)}
      />
      {editor && (
        <ImportSheet
          account={account}
          family={family}
          online={online}
          scanner={scanner}
          expenses={journal.expenses}
          initialMode={editor.mode}
          initialCategory={editor.category}
          focusAmount={editor.focusAmount}
          editing={editor.editing}
          pendingDraft={editor.draft}
          targetBank={editor.bank}
          onClose={() => setEditor(undefined)}
          save={save}
          saveDraft={async (draft) => {
            await journal.saveDraft(draft);
            toDate(draft.date);
          }}
          replaceDraft={async (draft, next) => {
            await journal.replaceDraft(draft, next);
            toDate(next.date);
          }}
          finishDraft={async (draft, op) => {
            await journal.finishDraft(draft, op);
            if (op.kind !== 'delete') toDate(op.spentOn);
          }}
          discardDraft={journal.discardDraft}
        />
      )}
      {legacy && <ExpenseForm expense={legacy} today={today} onSave={save} onClose={() => setLegacy(undefined)} />}
      {detail && Platform.OS !== 'ios' && (
        <Sheet title={detailTitle} onClose={() => setDetail(undefined)}>
          {detailContent}
        </Sheet>
      )}
      {budgetForm && (
        <BudgetForm
          month={month.start}
          amountCents={budget}
          onSave={journal.saveBudget}
          onClose={() => setBudgetForm(false)}
        />
      )}
    </View>
  );
}
