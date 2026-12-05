import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { categories, categoryIds, dayLabel, expenseParts, formatEuros, formatEurosShort } from './domain';
import type { Category, Expense, Period } from './domain';
import { formatMoney } from './purchase';
import type { PurchaseDraft } from './purchase';
import { sourceArt } from './icons';
import {
  Action, Amount, Art, CategoryBubble, Chip, HeroCard, HeroNav, Icon, ListItem, Panel, RowIcon, Segmented,
  SectionTitle, font, radius, space, type, useLayout, usePalette,
} from './ui';

export const periods: Record<Period, string> = { day: 'День', week: 'Тиждень', month: 'Місяць', year: 'Рік' };

export type HistoryRow = { main: Expense; linked: Expense[] };
export function history(expenses: Expense[]): HistoryRow[] {
  const grouped = new Map<string, HistoryRow>();
  for (const main of expenses) {
    const key = !main.purchase && main.legacyGroup ? main.legacyGroup + '/' + main.spentOn : main.id;
    const group = grouped.get(key);
    if (group) group.linked.push(main);
    else grouped.set(key, { main, linked: [main] });
  }
  return [...grouped.values()];
}
type Day = { date: string; rows: HistoryRow[]; cents: number };
function byDay(rows: HistoryRow[]): Day[] {
  const days: Day[] = [];
  for (const row of rows) {
    const cents = row.linked.reduce((sum, item) => sum + item.amountCents, 0);
    const last = days.at(-1);
    if (last?.date === row.main.spentOn) {
      last.rows.push(row);
      last.cents += cents;
    } else days.push({ date: row.main.spentOn, rows: [row], cents });
  }
  return days;
}

/** The category that took most of a purchase, for its icon. */
export function mainCategory(row: Expense): Category {
  const totals = new Map<Category, number>();
  for (const part of expenseParts(row)) totals.set(part.category, (totals.get(part.category) ?? 0) + part.cents);
  return [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] ?? row.category;
}

export function PendingBadge() {
  const c = usePalette();
  return <View style={{
    flexDirection: 'row', alignItems: 'center', gap: space[1], paddingHorizontal: space[2], paddingVertical: 1,
    borderRadius: radius.full, backgroundColor: c.warningContainer,
  }}>
    <Icon name="cloud-offline-outline" size={14} tint={c.onWarningContainer} />
    <Text style={[type.micro, { color: c.onWarningContainer }]}>Поки лише у вас</Text>
  </View>;
}

export function JournalRow({ group, open, showDate }: { group: HistoryRow; open: () => void; showDate?: string }) {
  const c = usePalette();
  const { main, linked } = group;
  const category = mainCategory(main);
  const title = main.purchase?.merchant || main.note || categories[category];
  const count = main.purchase?.lines.length || (linked.length > 1 ? linked.length : 0);
  const total = formatEuros(linked.reduce((sum, row) => sum + row.amountCents, 0));
  const meta = [categories[category], count ? `позицій: ${count}` : '', showDate ?? ''].filter(Boolean).join(', ');
  const subcategory = category === 'groceries' && !main.purchase?.lines.length ? main.purchase?.subcategory : undefined;
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={[title, total, meta, main.pending ? 'поки лише у вас' : ''].filter(Boolean).join(', ')}
    onPress={open}
    android_ripple={{ color: c.outlineVariant }}
    style={{ flexDirection: 'row', gap: space[3], alignItems: 'center', minHeight: 64, paddingVertical: space[2],
      paddingLeft: space[2] + 2, paddingRight: space[4] }}
  >
    <RowIcon category={category} subcategory={subcategory} />
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[type.bodyStrong, { color: c.onSurface }]} numberOfLines={1}>{title}</Text>
      <Text style={[type.caption, { color: c.onSurfaceMuted }]} numberOfLines={1}>{meta}</Text>
      {main.pending && <View style={{ flexDirection: 'row' }}><PendingBadge /></View>}
    </View>
    <Text style={[type.amountRow, { color: c.onSurface, textAlign: 'right', maxWidth: '42%' }]}>{total}</Text>
  </Pressable>;
}

/** Spending against the monthly budget: a peach bar and the piggy bank with what is left. */
export function BudgetMeter({ spent, budget }: { spent: number; budget: number }) {
  const c = usePalette();
  const left = budget - spent;
  return <View style={{ gap: space[3] }}>
    <View accessibilityRole="progressbar" accessibilityLabel={`Витрачено ${formatEuros(spent)} з ${formatEuros(budget)}`}
      accessibilityValue={{ min: 0, max: 100, now: Math.min(100, Math.round((spent / budget) * 100)) }}
      style={{ height: 12, borderRadius: 9, padding: 2, backgroundColor: c.inverseSurfaceRaised }}>
      <View style={{ width: `${Math.min(1, spent / budget) * 100}%`, height: '100%', borderRadius: 7,
        backgroundColor: left < 0 ? c.inversePrimary : c.progress }} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
      <Art source={sourceArt.budget} size={40} />
      <Text style={[type.caption, { flex: 1, color: c.onInverseSurfaceMuted, fontSize: 14, lineHeight: 19 }]}>
        {left >= 0 ? 'Ще можна ' : 'Понад орієнтир на '}
        <Text style={[type.bodyStrong, { color: c.onInverseSurface, fontFamily: font.heavy }]}>{formatEuros(Math.abs(left))}</Text>
        {'\n'}{left >= 0 ? 'з орієнтиру ' : 'орієнтир '}{formatEurosShort(budget)}
      </Text>
    </View>
  </View>;
}

function greeting(now = new Date()) {
  const hour = now.getHours();
  return hour < 5 ? 'Доброї ночі' : hour < 12 ? 'Доброго ранку' : hour < 18 ? 'Добрий день' : 'Добрий вечір';
}

export function JournalTab({
  today, period, rangeLabel, cents, byCategory, budget, monthAverage, items, category, drafts, conflict, online, status,
  onPeriod, onPrevious, onNext, onCategory, onOpen, onOpenDraft, onClearConflict, onStatus, bottomInset,
}: {
  today: string; period: Period; rangeLabel: string; cents: number; byCategory: Record<Category, number>;
  /** Spending and budget of the shown month, when a month is shown and a budget is set. */
  budget: { spent: number; amount: number } | null;
  monthAverage: number | null;
  items: Expense[]; category: Category | null; drafts: PurchaseDraft[]; conflict: string; online: boolean;
  status: { icon: 'cloud-done-outline' | 'cloud-offline-outline' | 'cloud-upload-outline' | 'alert-circle-outline'; label: string };
  onPeriod: (period: Period) => void; onPrevious?: () => void; onNext?: () => void;
  onCategory: (category: Category | null) => void; onOpen: (row: HistoryRow) => void;
  onOpenDraft: (draft: PurchaseDraft) => void; onClearConflict: () => void; onStatus: () => void; bottomInset: number;
}) {
  const c = usePalette();
  const { wide, gutter } = useLayout();
  const rows = history(items).filter((group) => !category || group.linked.some((row) =>
    expenseParts(row).some((part) => part.category === category)));
  const days = byDay(rows);
  const spent = categoryIds.filter((key) => byCategory[key] > 0).sort((a, b) => byCategory[b] - byCategory[a]);

  const header = <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
    <View style={{ flex: 1 }}>
      <Text style={[type.caption, { color: c.onSurfaceMuted }]}>Сімейний журнал</Text>
      <Text accessibilityRole="header" style={[type.headline, { color: c.onSurface }]}>{greeting()}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={status.label} onPress={onStatus}
      style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={status.icon} size={22} tint={status.icon === 'alert-circle-outline' ? c.error : c.onSurfaceMuted} />
    </Pressable>
  </View>;

  const hero = <HeroCard>
    <Segmented inverse label="Період" options={periods} value={period} onChange={onPeriod} />
    <HeroNav label={rangeLabel} onPrevious={onPrevious} onNext={onNext} />
    <Amount inverse text={formatEuros(cents)} />
    {budget ? <BudgetMeter spent={budget.spent} budget={budget.amount} />
      : monthAverage !== null ? <Text style={[type.caption, { color: c.onInverseSurfaceMuted, textAlign: 'center' }]}>
        У середньому {formatEurosShort(monthAverage)} на місяць
      </Text> : null}
    {!!drafts.length && <Text style={[type.caption, { color: c.onInverseSurfaceMuted, textAlign: 'center' }]}>
      Очікує на курс або перевірку: {drafts.length}
    </Text>}
  </HeroCard>;

  const bubbles = spent.length > 0 && (wide
    ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2], justifyContent: 'flex-start' }}>
      {spent.map((key) => <CategoryBubble key={key} category={key} amount={formatEurosShort(byCategory[key])}
        selected={category === key} onPress={() => onCategory(category === key ? null : key)} />)}
    </View>
    : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter }}
      contentContainerStyle={{ gap: space[2], paddingHorizontal: gutter }}>
      {spent.map((key) => <CategoryBubble key={key} category={key} amount={formatEurosShort(byCategory[key])}
        selected={category === key} onPress={() => onCategory(category === key ? null : key)} />)}
    </ScrollView>);

  const notes = <>
    {!!conflict && <Panel tone="warning">
      <Text style={[type.body, { color: c.onWarningContainer }]}>{conflict}</Text>
      <Action text="Зрозуміло" variant="secondary" onPress={onClearConflict} />
    </Panel>}
    {category && <View style={{ flexDirection: 'row' }}>
      <Chip role="button" selected label={categories[category]} trailing="close"
        accessibilityLabel={'Прибрати фільтр: ' + categories[category]} onPress={() => onCategory(null)} />
    </View>}
    {drafts.map((draft) => <ListItem key={draft.id} tone="warning"
      leading={<Icon name="time-outline" tint={c.onWarningContainer} />}
      title={draft.order.merchant || 'Покупка без назви'}
      meta={draft.problem ? 'Потрібна перевірка' : 'Очікує на курс'}
      value={formatMoney(draft.order.originalMinor, draft.order.currency)}
      onPress={() => onOpenDraft(draft)} />)}
    {!online && <Text style={[type.caption, { color: c.onSurfaceMuted }]}>Без мережі. Показано збережені покупки.</Text>}
  </>;

  const empty = <Panel style={{ alignItems: 'center', paddingVertical: space[6] }}>
    <Art source={sourceArt.manual} size={72} />
    <Text style={[type.bodyStrong, { color: c.onSurface, textAlign: 'center' }]}>
      {category ? 'У цій категорії за період покупок немає' : 'За цей період покупок немає'}
    </Text>
    <Text style={[type.caption, { color: c.onSurfaceMuted, textAlign: 'center' }]}>Натисніть «+» унизу, щоб додати першу.</Text>
  </Panel>;

  const renderDay = ({ item }: { item: Day }) => <View style={{ gap: space[1] + 2, marginBottom: space[4] }}>
    <SectionTitle text={dayLabel(item.date, today)} value={formatEuros(item.cents)} />
    <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, paddingVertical: space[1], overflow: 'hidden',
      borderBottomWidth: 1, borderColor: c.outlineVariant }}>
      {item.rows.map((row, index) => <View key={row.main.id} style={index ? { borderTopWidth: 1, borderColor: c.background } : null}>
        <JournalRow group={row} open={() => onOpen(row)} />
      </View>)}
    </View>
  </View>;

  const page = { paddingHorizontal: gutter, paddingTop: space[4], paddingBottom: bottomInset + space[6] };
  if (wide) {
    return <View style={{ flex: 1, flexDirection: 'row', gap: space[5], paddingHorizontal: gutter, maxWidth: 1200,
      width: '100%', alignSelf: 'center' }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: space[4], paddingTop: space[4], paddingBottom: bottomInset + space[6] }}
        showsVerticalScrollIndicator={false}>
        {header}{hero}{bubbles}{notes}
      </ScrollView>
      <FlatList style={{ flex: 1 }} data={days} keyExtractor={(day) => day.date} renderItem={renderDay}
        contentContainerStyle={{ paddingTop: space[4], paddingBottom: bottomInset + space[6] }}
        ListEmptyComponent={empty} showsVerticalScrollIndicator={false} />
    </View>;
  }
  return <FlatList data={days} keyExtractor={(day) => day.date} renderItem={renderDay}
    contentContainerStyle={[page, { width: '100%', maxWidth: 640, alignSelf: 'center' }]}
    ListHeaderComponent={<View style={{ gap: space[4], marginBottom: space[4] }}>{header}{hero}{bubbles}{notes}</View>}
    ListEmptyComponent={empty} initialNumToRender={6} windowSize={7} />;
}
