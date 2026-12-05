import { FlatList, ScrollView, Text, TextInput, View } from 'react-native';
import type { ReactNode } from 'react';
import { categories, categoryIds, displayDate, formatEuros } from './domain';
import type { Category, Expense } from './domain';
import { sourceArt } from './icons';
import { JournalRow } from './JournalTab';
import type { HistoryRow } from './JournalTab';
import { measureText } from './purchase';
import type { PurchaseLine } from './purchase';
import { QuotaStatus } from './receiptScan';
import type { Scan } from './receiptScan';
import {
  Action, Art, CategoryIcon, Chip, Icon, IconAction, Panel, RowIcon, Segmented, radius, size, space, type, useLayout, usePalette,
} from './ui';

function Title({ text }: { text: string }) {
  const c = usePalette();
  return <Text accessibilityRole="header" style={[type.display, { color: c.onSurface }]}>{text}</Text>;
}

export function SearchTab({ query, onQuery, range, onRange, category, onCategory, results, onOpen, bottomInset }: {
  query: string; onQuery: (text: string) => void; range: 'all' | 'month'; onRange: (range: 'all' | 'month') => void;
  category: Category | null; onCategory: (category: Category | null) => void;
  results: { row: Expense; lines: PurchaseLine[] }[]; onOpen: (row: HistoryRow) => void; bottomInset: number;
}) {
  const c = usePalette();
  const { gutter, wide } = useLayout();
  const header = <View style={{ gap: space[4], marginBottom: space[4] }}>
    <Title text="Пошук" />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2], backgroundColor: c.surface, borderRadius: radius.full,
      paddingLeft: space[4], paddingRight: space[1], minHeight: size.control, borderWidth: 1.5, borderColor: c.outlineVariant }}>
      <Icon name="search" size={20} tint={c.onSurfaceMuted} />
      <TextInput value={query} onChangeText={onQuery} accessibilityLabel="Пошук покупок"
        placeholder="Товар, магазин або нотатка" placeholderTextColor={c.onSurfaceMuted} returnKeyType="search"
        style={[type.body, { flex: 1, color: c.onSurface, minHeight: size.control }]} />
      {!!query && <IconAction plain name="close-circle" label="Очистити пошук" tint={c.onSurfaceMuted} onPress={() => onQuery('')} />}
    </View>
    <Segmented label="Період" options={{ all: 'Увесь час', month: 'Цей місяць' }} value={range} onChange={onRange} />
    <ScrollView horizontal={!wide} showsHorizontalScrollIndicator={false} style={wide ? undefined : { marginHorizontal: -gutter }}
      contentContainerStyle={[{ gap: space[2] }, wide ? { flexDirection: 'row', flexWrap: 'wrap' } : { paddingHorizontal: gutter }]}>
      <Chip label="Усі" selected={!category} onPress={() => onCategory(null)} />
      {categoryIds.map((key) => <Chip key={key} label={categories[key]} selected={category === key}
        leading={<CategoryIcon category={key} size={30} />} onPress={() => onCategory(category === key ? null : key)} />)}
    </ScrollView>
  </View>;
  return <FlatList data={results} keyExtractor={(item) => item.row.id} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space[4], paddingBottom: bottomInset + space[6],
      width: '100%', maxWidth: 720, alignSelf: 'center' }}
    ListHeaderComponent={header}
    renderItem={({ item }) => <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, marginBottom: space[3],
      paddingVertical: space[1], borderBottomWidth: 1, borderColor: c.outlineVariant }}>
      <JournalRow group={{ main: item.row, linked: [item.row] }} showDate={displayDate(item.row.spentOn, false)}
        open={() => onOpen({ main: item.row, linked: [item.row] })} />
      {item.lines.map((line, i) => <View key={i} style={{ flexDirection: 'row', gap: space[3], alignItems: 'center',
        paddingLeft: space[4], paddingRight: space[4], paddingBottom: space[2] }}>
        <RowIcon category={line.category} subcategory={line.subcategory} size={28} />
        <Text style={[type.body, { flex: 1, color: c.onSurface, fontSize: 15 }]}>
          {line.name}{line.measure ? ', ' + measureText(line.measure) : ''}
        </Text>
        <Text style={[type.amountRow, { color: c.onSurface, fontSize: 15 }]}>{formatEuros(line.euroCents)}</Text>
      </View>)}
    </View>}
    ListEmptyComponent={<Panel style={{ alignItems: 'center', paddingVertical: space[6] }}>
      <Icon name="search" size={36} tint={c.onSurfaceMuted} />
      <Text style={[type.bodyStrong, { color: c.onSurface }]}>Нічого не знайдено</Text>
    </Panel>} />;
}

function Card({ art, title, children }: { art?: ReactNode; title: string; children: ReactNode }) {
  const c = usePalette();
  return <View style={{ flexGrow: 1, flexBasis: 300, backgroundColor: c.surface, borderRadius: radius.xl, padding: space[4],
    gap: space[3], borderBottomWidth: 1, borderColor: c.outlineVariant }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
      {art}
      <Text accessibilityRole="header" style={[type.title, { color: c.onSurface, flex: 1 }]}>{title}</Text>
    </View>
    {children}
  </View>;
}

export function FamilyTab({ status, synced, failed, openFamily, openMono, scanner, bottomInset }: {
  status: string; synced: boolean; failed: boolean; openFamily: () => void; openMono: () => void; scanner: Scan;
  bottomInset: number;
}) {
  const c = usePalette();
  const { gutter } = useLayout();
  return <ScrollView contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space[4], paddingBottom: bottomInset + space[6],
    gap: space[4], width: '100%', maxWidth: 1000, alignSelf: 'center' }}>
    <Title text="Родина" />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[4] }}>
      <Card title="Спільний журнал" art={<View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.primaryContainer,
        alignItems: 'center', justifyContent: 'center' }}><Icon name="people" size={28} tint={c.primary} /></View>}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2], backgroundColor: synced ? c.secondaryContainer
          : failed ? c.errorContainer : c.surfaceDim, borderRadius: radius.md, padding: space[3] }}>
          <Icon name={synced ? 'checkmark-circle' : failed ? 'alert-circle-outline' : 'cloud-offline-outline'} size={20}
            tint={synced ? c.onSecondaryContainer : failed ? c.error : c.onSurfaceMuted} />
          <Text style={[type.label, { flex: 1, color: synced ? c.onSecondaryContainer : failed ? c.onErrorContainer : c.onSurface }]}>{status}</Text>
        </View>
        <Action text="Учасники й запрошення" icon="person-add-outline" variant="secondary" onPress={openFamily} />
      </Card>
      <Card title="monobank" art={<Art source={sourceArt.statement} size={56} />}>
        <Text style={[type.body, { color: c.onSurfaceMuted }]}>Імпорт проведених списань прямо з виписки. Токен зберігається лише на цьому телефоні.</Text>
        <Action text="Підключення monobank" icon="card-outline" variant="secondary" onPress={openMono} />
      </Card>
      <Card title="Сканування чеків" art={<Art source={sourceArt.receipt} size={56} />}>
        <QuotaStatus scanner={scanner} details />
      </Card>
    </View>
  </ScrollView>;
}
