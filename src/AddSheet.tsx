import { Pressable, ScrollView, Text, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import { categories, formatEuros, knownSubcategory } from './domain';
import type { Category, Expense, Subcategory } from './domain';
import { sourceArt } from './icons';
import type { ImportMode } from './ImportSheet';
import { mainCategory } from './JournalTab';
import { Art, BottomSheet, RowIcon, StatePressable, font, radius, space, type, useLayout, usePalette } from './ui';

/** A purchase to repeat: the shop or note, the category and the last amount. */
export type Template = { merchant: string; category: Category; subcategory?: Subcategory; amountCents: number };

/** Up to six recent manual purchases with different names, newest first. */
export function recentTemplates(expenses: Expense[]): Template[] {
  const seen = new Set<string>();
  const result: Template[] = [];
  for (const row of expenses) {
    const merchant = (row.purchase?.merchant || row.note).trim();
    if (!merchant || row.purchase?.photoKey || row.purchase?.monoKey || (row.purchase?.lines.length ?? 0) > 1) continue;
    if (row.purchase && row.purchase.currency !== 'EUR') continue;
    const key = merchant.toLocaleLowerCase('uk-UA');
    if (seen.has(key)) continue;
    seen.add(key);
    const category = mainCategory(row);
    const subcategory = category === 'groceries'
      ? knownSubcategory(row.purchase?.subcategory ?? row.purchase?.lines[0]?.subcategory) : undefined;
    result.push({ merchant, category, subcategory, amountCents: row.amountCents });
    if (result.length === 6) break;
  }
  return result;
}

function Source({ art, title, text, onPress }: { art: ImageSourcePropType; title: string; text: string; onPress: () => void }) {
  const c = usePalette();
  return <StatePressable accessibilityRole="button" accessibilityLabel={title + '. ' + text} onPress={onPress} tint={c.onSurface}
    style={{ flexGrow: 1, flexBasis: 240, flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[3],
      borderRadius: radius.xl, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.outlineVariant }}>
    <Art source={art} size={72} />
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[type.title, { color: c.onSurface, fontSize: 17 }]}>{title}</Text>
      <Text style={[type.caption, { color: c.onSurfaceMuted, fontSize: 14, lineHeight: 19 }]}>{text}</Text>
    </View>
  </StatePressable>;
}

export function AddSheet({ templates, onClose, onSelect, onRepeat }: {
  templates: Template[]; onClose: () => void; onSelect: (mode: ImportMode) => void; onRepeat: (template: Template) => void;
}) {
  const c = usePalette();
  const { gutter } = useLayout();
  return <BottomSheet title="Як додамо покупку?" onClose={onClose}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] + 2 }}>
      <Source art={sourceArt.manual} title="Вручну" text="Сума й категорія за пʼять секунд" onPress={() => onSelect('manual')} />
      <Source art={sourceArt.statement} title="З виписки monobank" text="Оберіть списання за останні 30 днів" onPress={() => onSelect('mono')} />
      <Source art={sourceArt.receipt} title="Фото чека" text="Розпізнаємо позиції й підкатегорії" onPress={() => onSelect('photo')} />
    </View>
    {templates.length > 0 && <>
      <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15, marginTop: space[1] }]}>Повторити нещодавнє</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter }}
        contentContainerStyle={{ gap: space[2], paddingHorizontal: gutter }}>
        {templates.map((item) => <Pressable key={item.merchant} accessibilityRole="button"
          accessibilityLabel={`Повторити: ${item.merchant}, ${categories[item.category]}, ${formatEuros(item.amountCents)}`}
          onPress={() => onRepeat(item)}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 48,
            paddingLeft: space[1] + 2, paddingRight: space[4], borderRadius: radius.full, backgroundColor: c.surface,
            borderWidth: 1.5, borderColor: c.outlineVariant }, pressed && { backgroundColor: c.surfaceDim }]}>
          <RowIcon category={item.category} subcategory={item.subcategory} size={34} />
          <Text style={[type.label, { color: c.onSurface }]} numberOfLines={1}>{item.merchant}</Text>
          <Text style={[type.label, { color: c.onSurfaceMuted, fontFamily: font.bold, fontVariant: ['tabular-nums'] }]}>
            {formatEuros(item.amountCents)}
          </Text>
        </Pressable>)}
      </ScrollView>
    </>}
  </BottomSheet>;
}
