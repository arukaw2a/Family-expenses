import { Pressable, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import Svg, { Path } from 'react-native-svg';
import { categories, subcategories } from './domain';
import type { Category, Subcategory } from './domain';
import { Icon, RowIcon, font, radius, space, type, usePalette } from './ui';

export type PaperItem = {
  key: string | number; name: string; amount: string; category: Category; subcategory?: Subcategory;
  onPress?: () => void; selected?: boolean; children?: ReactNode;
};

const teeth = 24;
const zigzag = 'M0 0 ' + Array.from({ length: teeth }, (_, i) => `L${i * 10 + 5} 10 L${i * 10 + 10} 0`).join(' ') + ' Z';

/**
 * A paper receipt: items grouped by grocery subcategory or by category, a zigzag bottom edge and the total.
 * Items outside groceries in a grocery receipt say so: «Дім, не продукти».
 */
export function ReceiptPaper({ title, meta, items, total, footer }: {
  title: string; meta?: string; items: PaperItem[]; total?: string; footer?: ReactNode;
}) {
  const c = usePalette();
  const groups: { key: string; label: string; category: Category; subcategory?: Subcategory; items: PaperItem[] }[] = [];
  const hasGroceries = items.some((item) => item.category === 'groceries');
  for (const item of items) {
    const subcategory = item.category === 'groceries' ? item.subcategory ?? 'other' : undefined;
    const key = subcategory ? 'g:' + subcategory : item.category;
    let group = groups.find((entry) => entry.key === key);
    if (!group) {
      const label = subcategory ? subcategories[subcategory]
        : categories[item.category] + (hasGroceries ? ', не продукти' : '');
      group = { key, label, category: item.category, subcategory, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return <View>
    <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg,
      paddingHorizontal: space[4], paddingTop: space[4], paddingBottom: space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space[2], marginBottom: space[2] }}>
        <Text style={[type.title, { color: c.onSurface, flex: 1 }]} numberOfLines={2}>{title}</Text>
        {!!meta && <Text style={[type.caption, { color: c.onSurfaceMuted }]}>{meta}</Text>}
      </View>
      {groups.map((group) => <View key={group.key} style={{ paddingVertical: space[2], borderTopWidth: 1,
        borderStyle: 'dashed', borderColor: c.outlineVariant }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
          <RowIcon category={group.category} subcategory={group.subcategory} size={36} />
          <Text style={[type.label, { flex: 1, color: group.category !== 'groceries' && hasGroceries ? c.primary : c.onSurface }]}>
            {group.label}
          </Text>
        </View>
        {group.items.map((item) => <View key={item.key}>
          <Pressable disabled={!item.onPress} onPress={item.onPress} accessibilityRole={item.onPress ? 'button' : undefined}
            accessibilityState={item.onPress ? { expanded: Boolean(item.selected) } : undefined}
            accessibilityLabel={item.name + ', ' + item.amount + (item.onPress ? '. Змінити' : '')}
            style={({ pressed }) => [{ flexDirection: 'row', gap: space[2], paddingLeft: 44, paddingVertical: item.onPress ? space[2] : 3,
              minHeight: item.onPress ? 44 : undefined, alignItems: 'center', borderRadius: radius.sm },
              (pressed || item.selected) && { backgroundColor: c.surfaceDim }]}>
            <Text style={[type.body, { flex: 1, color: c.onSurface, fontSize: 15, lineHeight: 20 }]}>{item.name}</Text>
            <Text style={[type.body, { color: c.onSurface, fontSize: 15, fontVariant: ['tabular-nums'] }]}>{item.amount}</Text>
            {item.onPress && <Icon name={item.selected ? 'chevron-up' : 'create-outline'} size={18} tint={c.primary} />}
          </Pressable>
          {item.children}
        </View>)}
      </View>)}
      {total && <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 2, borderStyle: 'dashed',
        borderColor: c.outlineVariant, paddingTop: space[3] - 2 }}>
        <Text style={[type.bodyStrong, { color: c.onSurface, fontFamily: font.heavy }]}>Разом</Text>
        <Text style={[type.bodyStrong, { color: c.onSurface, fontFamily: font.heavy, fontVariant: ['tabular-nums'] }]}>{total}</Text>
      </View>}
      {footer}
    </View>
    <Svg width="100%" height={10} viewBox={`0 0 ${teeth * 10} 10`} preserveAspectRatio="none">
      <Path d={zigzag} fill={c.surface} />
    </Svg>
  </View>;
}
