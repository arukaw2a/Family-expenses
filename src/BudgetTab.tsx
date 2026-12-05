import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { categories, categoryIds, formatEuros, formatEurosShort, subcategories, subcategoryIds } from './domain';
import type { Category, Subcategory } from './domain';
import { Donut, MonthBars } from './charts';
import { sourceArt } from './icons';
import { BudgetMeter } from './JournalTab';
import {
  Action, Amount, Art, CategoryIcon, HeroCard, HeroNav, Icon, Segmented, SubcategoryIcon, font, radius, space, type,
  useLayout, usePalette,
} from './ui';

export type BudgetView = 'month' | 'year';
type Breakdown = { cents: number; byCategory: Record<Category, number>; bySubcategory: Record<Subcategory, number> };

/** Categories with their share of the period; groceries open into subcategories. */
function CategoryList({ data, unit, onCategory }: {
  data: Breakdown; unit: string; onCategory: (category: Category) => void;
}) {
  const c = usePalette();
  const [open, setOpen] = useState(true);
  const keys = categoryIds.filter((key) => data.byCategory[key] > 0).sort((a, b) => data.byCategory[b] - data.byCategory[a]);
  const top = keys.length ? data.byCategory[keys[0]] : 1;
  const subs = subcategoryIds.filter((key) => data.bySubcategory[key] > 0).sort((a, b) => data.bySubcategory[b] - data.bySubcategory[a]);
  if (!keys.length) return <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space[5], alignItems: 'center', gap: space[2] }}>
    <Art source={sourceArt.budget} size={72} />
    <Text style={[type.bodyStrong, { color: c.onSurface, textAlign: 'center' }]}>Покупок за цей період ще немає</Text>
  </View>;
  return <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, paddingVertical: space[1] + 2,
    borderBottomWidth: 1, borderColor: c.outlineVariant }}>
    {keys.map((key) => {
      const value = data.byCategory[key];
      const groceries = key === 'groceries' && subs.length > 0;
      return <View key={key} style={{ paddingHorizontal: space[3] + 2, paddingVertical: space[2] + 1 }}>
        <Pressable accessibilityRole="button" onPress={() => onCategory(key)}
          accessibilityLabel={`${categories[key]}, ${formatEuros(value)}, ${Math.round((value / data.cents) * 100)}% ${unit}. Показати покупки`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 44 }}>
          <CategoryIcon category={key} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={[type.bodyStrong, { color: c.onSurface, fontSize: 15 }]}>{categories[key]}</Text>
            <Text style={[type.micro, { color: c.onSurfaceMuted, fontFamily: font.semibold }]}>
              {Math.round((value / data.cents) * 100)}% {unit}
            </Text>
          </View>
          <Text style={[type.amountRow, { color: c.onSurface, fontSize: 15 }]}>{formatEuros(value)}</Text>
          {groceries && <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
            accessibilityLabel={open ? 'Сховати підкатегорії' : 'Показати підкатегорії'} onPress={() => setOpen(!open)}
            hitSlop={8} style={{ width: 32, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} tint={c.onSurfaceMuted} />
          </Pressable>}
        </Pressable>
        <View style={{ height: 8, borderRadius: 6, backgroundColor: c.surfaceDim, marginLeft: 52, marginTop: space[1] + 2 }}>
          <View style={{ width: `${(value / top) * 100}%`, height: '100%', borderRadius: 6, backgroundColor: c.category[key] }} />
        </View>
        {groceries && open && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginLeft: 52, marginTop: space[3] - 2 }}>
          {subs.map((sub) => <View key={sub} style={{ flexGrow: 1, flexBasis: 132, flexDirection: 'row', alignItems: 'center',
            gap: 6, backgroundColor: c.surfaceDim, borderRadius: radius.md, paddingVertical: 6, paddingHorizontal: space[2] }}>
            <SubcategoryIcon subcategory={sub} size={30} />
            <View style={{ flex: 1 }}>
              <Text style={[type.micro, { color: c.onSurface }]} numberOfLines={2}>{subcategories[sub]}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
                style={[type.micro, { color: c.onSurface, fontFamily: font.heavy, fontSize: 13, fontVariant: ['tabular-nums'] }]}>
                {formatEuros(data.bySubcategory[sub])}
              </Text>
            </View>
          </View>)}
        </View>}
      </View>;
    })}
  </View>;
}

export function BudgetTab({ view, onView, month, year, onCategory, bottomInset }: {
  view: BudgetView; onView: (view: BudgetView) => void;
  month: Breakdown & {
    label: string; name: string; budget: number | null; editable: boolean;
    onPrevious?: () => void; onNext?: () => void; onEditBudget: () => void;
  };
  year: Breakdown & {
    label: string; months: number[]; budget: number | null; budgets: (number | null)[]; current: number | null;
    onPrevious?: () => void; onNext?: () => void; onMonth: (month: number) => void;
  };
  onCategory: (category: Category, view: BudgetView) => void;
  bottomInset: number;
}) {
  const c = usePalette();
  const { wide, gutter } = useLayout();
  const left = month.budget === null ? null : month.budget - month.cents;
  const parts = categoryIds.map((key) => ({ value: month.byCategory[key], color: c.category[key] }));
  const active = year.months.filter((value) => value > 0);
  const average = active.length ? year.cents / active.length : 0;
  const over = year.months.filter((value, index) => year.budgets[index] != null && value > year.budgets[index]!);

  const donut = <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space[4], flexDirection: 'row',
    alignItems: 'center', gap: space[4], borderBottomWidth: 1, borderColor: c.outlineVariant }}>
    <Donut parts={parts} size={124} stroke={18}><Art source={sourceArt.budget} size={60} /></Donut>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[type.label, { color: c.onSurfaceMuted }]}>{month.name}, витрачено</Text>
      <Text style={[type.headline, { color: c.onSurface, fontVariant: ['tabular-nums'] }]} adjustsFontSizeToFit numberOfLines={1}>
        {formatEuros(month.cents)}
      </Text>
      {month.budget !== null && left !== null && <Text style={[type.caption, { color: c.onSurfaceMuted, fontSize: 14 }]}>
        {left >= 0 ? 'Ще можна ' : 'Понад орієнтир на '}
        <Text style={{ fontFamily: font.heavy, color: c.onSurface }}>{formatEuros(Math.abs(left))}</Text>
        {left >= 0 ? ' з ' + formatEurosShort(month.budget) : ''}
      </Text>}
    </View>
  </View>;

  const monthHero = <HeroCard>
    <HeroNav label={month.label} onPrevious={month.onPrevious} onNext={month.onNext}
      previousLabel="Попередній місяць" nextLabel="Наступний місяць" />
    <Amount inverse text={formatEuros(month.cents)} />
    {month.budget !== null ? <BudgetMeter spent={month.cents} budget={month.budget} />
      : <Text style={[type.caption, { color: c.onInverseSurfaceMuted, textAlign: 'center' }]}>Орієнтир на місяць ще не задано</Text>}
    {month.editable && <Action variant="quiet" text={month.budget === null ? 'Задати орієнтир' : 'Змінити орієнтир'}
      onPress={month.onEditBudget} />}
  </HeroCard>;

  const yearHero = <HeroCard style={{ gap: space[3] }}>
    <HeroNav label={year.label} onPrevious={year.onPrevious} onNext={year.onNext}
      previousLabel="Попередній рік" nextLabel="Наступний рік" />
    <Amount inverse text={formatEurosShort(year.cents)} />
    {average > 0 && <Text style={[type.caption, { color: c.onInverseSurfaceMuted, textAlign: 'center' }]}>
      У середньому {formatEurosShort(average)} на місяць
    </Text>}
    <MonthBars months={year.months} budget={year.budget} budgets={year.budgets} current={year.current} onSelect={year.onMonth} />
    {year.budget !== null && <Text style={[type.caption, { color: c.onInverseSurfaceMuted }]}>
      Пунктир — орієнтир {formatEurosShort(year.budget)}.{' '}
      {over.length ? `Понад свій орієнтир: ${over.length} ${over.length === 1 ? 'місяць' : over.length < 5 ? 'місяці' : 'місяців'}.` : 'Жоден місяць не вийшов за свій орієнтир.'}
    </Text>}
    <Text style={[type.micro, { color: c.onInverseSurfaceMuted, fontFamily: font.semibold }]}>Торкніться стовпця, щоб відкрити місяць.</Text>
  </HeroCard>;

  const title = <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], flexWrap: 'wrap' }}>
    <Text accessibilityRole="header" style={[type.display, { color: c.onSurface, flex: 1 }]}>Бюджет</Text>
    <View style={{ width: 200 }}>
      <Segmented label="Показати" options={{ month: 'Місяць', year: 'Рік' }} value={view} onChange={onView} />
    </View>
  </View>;

  const first = view === 'month' ? <>{monthHero}{donut}</> : yearHero;
  const list = <CategoryList data={view === 'month' ? month : year} unit={view === 'month' ? 'місяця' : 'року'}
    onCategory={(key) => onCategory(key, view)} />;
  const content = { gap: space[4], paddingTop: space[4], paddingBottom: bottomInset + space[6] };
  if (wide) return <View style={{ flex: 1, paddingHorizontal: gutter, maxWidth: 1200, width: '100%', alignSelf: 'center' }}>
    <View style={{ paddingTop: space[4] }}>{title}</View>
    <View style={{ flex: 1, flexDirection: 'row', gap: space[5] }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={content} showsVerticalScrollIndicator={false}>{first}</ScrollView>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={content} showsVerticalScrollIndicator={false}>{list}</ScrollView>
    </View>
  </View>;
  return <ScrollView contentContainerStyle={[content, { paddingHorizontal: gutter, width: '100%', maxWidth: 640, alignSelf: 'center' }]}>
    {title}{first}{list}
  </ScrollView>;
}
