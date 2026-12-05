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
import {
  Action,
  CategoryIcon,
  Chip,
  FAB,
  Icon,
  IconAction,
  ListItem,
  Loading,
  NavigationBar,
  Panel,
  ProgressBar,
  Sheet,
  Snackbar,
  size,
  space,
  type,
  usePalette,
} from './ui';
import type { IconName, NavItem } from './ui';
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
const icons: Record<Tab, [IconName, IconName]> = {
  journal: ['list-outline', 'list'],
  search: ['search-outline', 'search'],
  budget: ['pie-chart-outline', 'pie-chart'],
  family: ['people-outline', 'people'],
};
const navItems: NavItem<Tab>[] = tabs.map((key) => ({
  key,
  label: tabLabels[key],
  icon: icons[key][0],
  selectedIcon: icons[key][1],
}));

function ScreenTitle({ title }: { title: string }) {
  const palette = usePalette();
  return (
    <Text accessibilityRole="header" style={[type.display, { color: palette.onSurface, marginBottom: space[1] }]}>
      {title}
    </Text>
  );
}
function Note({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <Text style={[type.body, { color: palette.onSurfaceMuted, flexShrink: 1 }]}>{children}</Text>;
}
function SectionTitle({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <Text accessibilityRole="header" style={[type.title, { color: palette.onSurface }]}>
      {children}
    </Text>
  );
}
function Price({ cents }: { cents: number }) {
  const palette = usePalette();
  return (
    <Text
      style={[type.amountHero, { color: palette.onSurface }]}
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
  overlay,
}: {
  tab: Tab;
  select: (tab: Tab) => void;
  content: (tab: Tab) => ReactNode;
  query: (s: string) => void;
  detail?: ReactNode;
  detailTitle: string;
  detailTab: Tab;
  dismissDetail: () => void;
  overlay?: ReactNode;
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
          ios={{ tabBarTintColor: palette.primary, tabBarMinimizeBehavior: 'never' }}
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
                    color: palette.primary,
                    titleColor: palette.onSurface,
                    largeTitleColor: palette.onSurface,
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
                      color: palette.primary,
                      titleColor: palette.onSurface,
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
      <View style={{ flex: 1 }}>
        {content(tab)}
        {overlay}
      </View>
      <NavigationBar items={navItems} value={tab} onSelect={select} />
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
  const total = formatEuros(linked.reduce((sum, row) => sum + row.amountCents, 0));
  const meta = count ? `Позицій: ${count}` : categories[main.category];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, total, meta, main.pending ? 'поки лише у вас' : ''].filter(Boolean).join(', ')}
      onPress={open}
      android_ripple={{ color: palette.outlineVariant }}
      style={{
        flexDirection: 'row',
        gap: space[3],
        alignItems: 'center',
        minHeight: 64,
        borderBottomWidth: 1,
        borderColor: palette.outlineVariant,
        paddingVertical: space[3],
      }}
    >
      <CategoryIcon category={main.purchase?.lines[0]?.category ?? main.category} />
      <View style={{ flex: 1, gap: space[1] }}>
        <Text style={[type.bodyStrong, { color: palette.onSurface }]} numberOfLines={1}>
          {title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2], flexWrap: 'wrap' }}>
          <Text style={[type.caption, { color: palette.onSurfaceMuted }]}>{meta}</Text>
          {main.pending && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space[1],
                paddingHorizontal: space[2],
                paddingVertical: 1,
                borderRadius: 8,
                backgroundColor: palette.warningContainer,
              }}
            >
              <Icon name="cloud-offline-outline" size={16} tint={palette.onWarningContainer} />
              <Text style={[type.caption, { fontWeight: '600', color: palette.onWarningContainer }]}>
                Поки лише у вас
              </Text>
            </View>
          )}
        </View>
      </View>
      <Text style={[type.amountRow, { color: palette.onSurface, textAlign: 'right', maxWidth: '40%' }]}>{total}</Text>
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
  const [notice, setNotice] = useState<{ text: string; editId?: string; at: number }>();
  const [fabExtended, setFabExtended] = useState(true);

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
  const recentPurchase = notice?.editId ? journal.expenses.find((row) => row.id === notice.editId) : undefined;
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(
      () => setNotice(undefined),
      Math.max(0, notice.at + (notice.editId ? 8_000 : 4_000) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [notice]);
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
    const at = Date.now();
    if (op.kind === 'create') setNotice({ text: 'Покупку додано', editId: op.expenseId, at });
    else if (op.kind === 'update') setNotice({ text: 'Зміни збережено', at });
    else setNotice({ text: 'Покупку видалено', at });
  }
  const screenStyle = { flex: 1, backgroundColor: palette.background };
  const page = {
    paddingHorizontal: space[5],
    paddingTop: Platform.OS === 'ios' ? space[2] : space[6],
    paddingBottom: space[6],
    gap: space[4],
    width: '100%' as const,
    maxWidth: 650,
    alignSelf: 'center' as const,
  };
  const title = (name: Tab) => Platform.OS !== 'ios' && <ScreenTitle title={tabLabels[name]} />;
  function dateControl() {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3] }}>
        <IconAction
          name="chevron-back"
          label="Попередній період"
          disabled={previous === undefined}
          onPress={() => previous !== undefined && setOffset(previous)}
        />
        <Text style={[type.bodyStrong, { color: palette.onSurface, flex: 1, textAlign: 'center' }]}>
          {displayPeriod(range, period)}
        </Text>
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
        <View style={{ flex: 1 }}>
          <FlatList
            style={screenStyle}
            data={filtered}
            keyExtractor={(item) => item.main.id}
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={[page, Platform.OS !== 'ios' && { paddingBottom: space[8] + size.fab }]}
            scrollEventThrottle={100}
            onScroll={(event) => {
              const extended = event.nativeEvent.contentOffset.y < 120;
              if (extended !== fabExtended) setFabExtended(extended);
            }}
            ListHeaderComponent={
              <View style={{ gap: space[4] }}>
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
                <Panel tone="accent">
                  <Note>Витрачено за період</Note>
                  <Price cents={summary.cents} />
                  {!!journal.drafts.length && <Note>Очікує на курс або перевірку: {journal.drafts.length}</Note>}
                </Panel>
                {Platform.OS === 'ios' && <Action text="Додати покупку" icon="add" onPress={() => setEditor({})} />}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showCategories }}
                  onPress={() => {
                    setShowCategories(!showCategories);
                    if (showCategories) setCategory(null);
                  }}
                  style={{
                    minHeight: size.targetMin,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <SectionTitle>За категоріями</SectionTitle>
                  <Icon size={size.iconSmall} name={showCategories ? 'chevron-up' : 'chevron-down'} />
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
                          style={{ minHeight: 56, flexDirection: 'row', gap: space[3], alignItems: 'center' }}
                        >
                          <CategoryIcon category={key} />
                          <Text style={[type.bodyStrong, { color: palette.onSurface, flex: 1 }]}>{categories[key]}</Text>
                          <Text style={[type.amountRow, { color: palette.onSurface }]}>
                            {formatEuros(summary.byCategory[key])}
                          </Text>
                          {category === key && <Icon name="checkmark" size={size.iconSmall} tint={palette.primary} />}
                        </Pressable>
                      ))}
                  </Panel>
                )}
  
                {journal.conflict && (
                  <Panel>
                    <Note>{journal.conflict}</Note>
                    <Action text="Зрозуміло" variant="secondary" onPress={journal.clearConflict} />
                  </Panel>
                )}
                {category && (
                  <View style={{ flexDirection: 'row' }}>
                    <Chip
                      role="button"
                      selected
                      label={categories[category]}
                      trailing="close"
                      accessibilityLabel={'Прибрати фільтр: ' + categories[category]}
                      onPress={() => setCategory(null)}
                    />
                  </View>
                )}
                {journal.drafts.map((draft) => (
                  <ListItem
                    key={draft.id}
                    tone="warning"
                    leading={<Icon name="time-outline" tint={palette.onWarningContainer} />}
                    title={draft.order.merchant || 'Покупка без назви'}
                    meta={draft.problem ? 'Потрібна перевірка' : 'Очікує на курс'}
                    value={formatMoney(draft.order.originalMinor, draft.order.currency)}
                    onPress={() => setEditor({ mode: 'manual', draft })}
                  />
                ))}
                {!online && <Note>Без мережі. Показано збережені покупки.</Note>}
              </View>
            }
            renderItem={({ item, index }) => (
              <View>
                {(index === 0 || filtered[index - 1].main.spentOn !== item.main.spentOn) && (
                  <Text style={[type.label, { color: palette.onSurfaceMuted, marginTop: space[4] }]}>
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
          {Platform.OS !== 'ios' && (
            <FAB
              label="Додати покупку"
              icon="add"
              extended={fabExtended}
              onPress={() => setEditor({})}
              style={{ bottom: space[4] }}
            />
          )}
        </View>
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
            <View style={{ gap: space[4] }}>
              {title('search')}
              {Platform.OS !== 'ios' && (
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  accessibilityLabel="Пошук покупок"
                  placeholder="Товар, магазин або нотатка"
                  placeholderTextColor={palette.onSurfaceMuted}
                  style={[
                    type.body,
                    {
                      paddingHorizontal: space[4],
                      minHeight: size.control,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: palette.outline,
                      backgroundColor: palette.surface,
                      color: palette.onSurface,
                    },
                  ]}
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
              <Note>{displayDate(item.row.spentOn, false)}</Note>
              {item.lines.map((line, i) => (
                <View key={i} style={{ flexDirection: 'row', gap: space[3], alignItems: 'baseline' }}>
                  <Text style={[type.body, { flex: 1, color: palette.onSurface }]}>
                    {line.name}
                    {line.measure ? ', ' + measureText(line.measure) : ''}
                  </Text>
                  <Text style={[type.amountRow, { color: palette.onSurface }]}>{formatEuros(line.euroCents)}</Text>
                </View>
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
          <Panel tone="accent">
            <Note>{displayPeriod(month, 'month')}</Note>
            <Note>
              {remaining === null
                ? 'Витрачено за місяць'
                : remaining < 0
                  ? 'Понад орієнтир'
                  : 'Залишилося до орієнтира'}
            </Note>
            <Price cents={remaining === null ? monthSummary.cents : Math.abs(remaining)} />
            {budget !== null && remaining !== null && (
              <>
                <ProgressBar
                  value={used}
                  over={remaining < 0}
                  label={`Витрачено ${formatEuros(monthSummary.cents)} з ${formatEuros(budget)}`}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space[3], flexWrap: 'wrap' }}>
                  {remaining < 0 ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[1] }}>
                      <Icon name="alert-circle-outline" size={size.iconSmall} tint={palette.error} />
                      <Text style={[type.label, { color: palette.error }]}>
                        Понад орієнтир на {formatEuros(-remaining)}
                      </Text>
                    </View>
                  ) : (
                    <Text style={[type.label, { fontWeight: '400', color: palette.onSurface, fontVariant: ['tabular-nums'] }]}>
                      {formatEuros(monthSummary.cents)} з {formatEuros(budget)}
                    </Text>
                  )}
                  <Text style={[type.label, { fontWeight: '400', color: palette.onSurfaceMuted, fontVariant: ['tabular-nums'] }]}>
                    {remaining < 0 ? `${formatEuros(monthSummary.cents)} з ${formatEuros(budget)}` : `${Math.round(used * 100)}%`}
                  </Text>
                </View>
              </>
            )}
          </Panel>
          {month.start === dateRange(today, 'month').start && (
            <Action
              text={budget === null ? 'Задати орієнтир' : 'Змінити орієнтир'}
              variant="secondary"
              onPress={() => setBudgetForm(true)}
            />
          )}
          <SectionTitle>За категоріями</SectionTitle>
          <Panel style={{ gap: 0, paddingVertical: space[2] }}>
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
                  style={{ minHeight: 56, flexDirection: 'row', gap: space[3], alignItems: 'center' }}
                >
                  <CategoryIcon category={key} />
                  <Text style={[type.bodyStrong, { color: palette.onSurface, flex: 1 }]}>{categories[key]}</Text>
                  <Text style={[type.amountRow, { color: palette.onSurface }]}>
                    {formatEuros(monthSummary.byCategory[key])}
                  </Text>
                  <Icon name="chevron-forward" size={size.iconSmall} />
                </Pressable>
              ))}
          </Panel>
        </ScrollView>
      );
    }
    const synced = online && authenticated && !journal.syncError && !journal.pendingCount;
    return (
      <ScrollView style={screenStyle} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={page}>
        {title('family')}
        <Panel style={{ gap: space[3] }}>
          <SectionTitle>Спільний журнал</SectionTitle>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
            <Icon
              name={synced ? 'checkmark-circle-outline' : journal.syncError ? 'alert-circle-outline' : 'cloud-offline-outline'}
              size={size.iconSmall}
              tint={synced ? palette.primary : journal.syncError ? palette.error : palette.onSurfaceMuted}
            />
            <Note>
              {!online
                ? 'Без мережі'
                : !authenticated
                  ? 'Увійдіть для синхронізації'
                  : journal.syncError
                    ? 'Синхронізація тимчасово недоступна'
                    : journal.pendingCount
                      ? `Змін очікує: ${journal.pendingCount}`
                      : 'Дані синхронізовано'}
            </Note>
          </View>
          <Action text="Учасники й запрошення" icon="people-outline" variant="secondary" onPress={openFamily} />
        </Panel>
        <Panel style={{ gap: space[3] }}>
          <SectionTitle>monobank</SectionTitle>
          <Note>Імпорт проведених списань прямо з виписки.</Note>
          <Action
            text="Підключення monobank"
            icon="card-outline"
            variant="secondary"
            onPress={() => setEditor({ mode: 'mono' })}
          />
        </Panel>
        <Panel style={{ gap: space[3] }}>
          <SectionTitle>Сканування чеків</SectionTitle>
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
          Оригінал: {formatMoney(detail.main.purchase.originalMinor, detail.main.purchase.currency)}.{' '}
          {detail.main.purchase.rate?.source === 'historical'
            ? 'За збереженою сумою.'
            : detail.main.purchase.rate?.source
              ? 'Курс ' + detail.main.purchase.rate.source + '.'
              : ''}
        </Note>
      )}
      {detail.main.receiptRef && <Note>Квитанція monobank: {detail.main.receiptRef}</Note>}
      {!!detail.main.purchase?.lines.length && (
        <Panel style={{ gap: 0, paddingVertical: space[2] }}>
          {detail.main.purchase.lines.map((line, i) => (
            <View
              key={i}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space[3],
                minHeight: 64,
                paddingVertical: space[3],
                borderTopWidth: i ? 1 : 0,
                borderColor: palette.outlineVariant,
              }}
            >
              <CategoryIcon category={line.category} />
              <View style={{ flex: 1, gap: space[1] }}>
                <Text style={[type.bodyStrong, { color: palette.onSurface }]}>{line.name}</Text>
                <Text style={[type.caption, { color: palette.onSurfaceMuted }]}>
                  {categories[line.category]}
                  {line.measure ? ', ' + measureText(line.measure) : ''}
                </Text>
              </View>
              <Text style={[type.amountRow, { color: palette.onSurface }]}>{formatEuros(line.euroCents)}</Text>
            </View>
          ))}
        </Panel>
      )}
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
            text={(row.note || categories[row.category]) + ', ' + formatEuros(row.amountCents)}
            variant="secondary"
            onPress={() => {
              setLegacy(row);
              setDetail(undefined);
            }}
          />
        ))
      ) : (
        <Action
          text="Редагувати"
          variant="secondary"
          onPress={() => {
            if (detail.main.purchase) setEditor({ editing: detail.main });
            else setLegacy(detail.main);
            setDetail(undefined);
          }}
        />
      )}
    </>
  );
  const snackbar = notice && (
    <Snackbar
      message={notice.text}
      bottom={Platform.OS === 'ios' ? 96 : tab === 'journal' ? space[4] + size.fab + space[4] : space[4]}
      action={
        recentPurchase
          ? {
              label: 'Змінити',
              onPress: () => {
                setNotice(undefined);
                if (recentPurchase.purchase) setEditor({ editing: recentPurchase });
                else setLegacy(recentPurchase);
              },
            }
          : undefined
      }
    />
  );
  return (
    <View style={screenStyle}>
      <Navigation
        overlay={Platform.OS === 'ios' ? undefined : snackbar}
        tab={tab}
        select={setTab}
        content={content}
        query={setQuery}
        detail={detailContent}
        detailTitle={detailTitle}
        detailTab={detailTab}
        dismissDetail={() => setDetail(undefined)}
      />
      {Platform.OS === 'ios' && snackbar}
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
