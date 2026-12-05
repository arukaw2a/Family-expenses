import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import type { ComponentRef, ReactNode, Ref } from 'react';
import { Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { categories, categoryIds, displayDate, subcategories, subcategoryIds } from './domain';
import type { Category, Subcategory } from './domain';
import { alpha, CategoryIcon, Chip, Icon, radius, space, SubcategoryIcon, type, useShared, usePalette } from './ui';

export function Field({
  label,
  value,
  onChange,
  decimal = false,
  autoFocus = false,
  maxLength,
  help,
  error,
  placeholder,
  editable = true,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  decimal?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  help?: string;
  error?: string;
  placeholder?: string;
  editable?: boolean;
}) {
  const s = useShared();
  const c = usePalette();
  const [focused, setFocused] = useState(false);

  return (
    <View style={{ gap: space[2] }}>
      <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15 }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error || help}
        autoFocus={autoFocus}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCorrect={false}
        keyboardType={decimal ? 'decimal-pad' : 'default'}
        placeholder={placeholder}
        placeholderTextColor={c.onSurfaceMuted}
        editable={editable}
        style={[s.input, focused && s.inputFocused, !!error && s.inputError]}
        maxLength={maxLength}
      />
      {error ? <FieldError text={error} /> : help ? <Text style={[s.error, { color: c.onSurfaceMuted }]}>{help}</Text> : null}
    </View>
  );
}

function FieldError({ text }: { text: string }) {
  const s = useShared();
  const c = usePalette();
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: space[1], alignItems: 'flex-start' }}>
      <Icon name="alert-circle-outline" size={20} tint={c.error} />
      <Text style={s.error}>{text}</Text>
    </View>
  );
}

/** One value from a short list. Selected chips carry a check and a 2px border, not just a fill. */
export function Options<K extends string>({
  choices,
  value,
  select,
  label,
  leading,
}: {
  choices: Record<K, string>;
  value: K | '';
  select: (key: K) => void;
  label: string;
  leading?: (key: K) => ReactNode;
}) {
  const c = usePalette();

  return (
    <View style={{ gap: space[2] }} accessibilityRole="radiogroup" accessibilityLabel={label || undefined}>
      {!!label && <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15 }]}>{label}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {(Object.keys(choices) as K[]).map((key) => (
          <Chip
            key={key}
            label={choices[key]}
            selected={value === key}
            leading={leading?.(key)}
            onPress={() => select(key)}
          />
        ))}
      </View>
    </View>
  );
}

/** The amount of a purchase on a butter card: big tabular digits, the currency as a pill when it can change. */
export function AmountInput({
  label = 'Сума',
  value,
  onChange,
  currency,
  onCurrencyPress,
  currencyOpen = false,
  error,
  help,
  autoFocus = false,
  inputRef,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  currency: string;
  onCurrencyPress?: () => void;
  currencyOpen?: boolean;
  error?: string;
  help?: string;
  autoFocus?: boolean;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
}) {
  const s = useShared();
  const c = usePalette();
  const [focused, setFocused] = useState(false);
  const shown = currency === 'EUR' ? '€ EUR' : currency || 'Валюта';
  return (
    <View style={{ gap: space[2] }}>
      <View
        style={[
          {
            borderRadius: radius.xl,
            backgroundColor: c.warningContainer,
            paddingVertical: space[4],
            paddingHorizontal: space[4],
            alignItems: 'center',
            gap: space[1],
            borderWidth: 2,
            borderColor: c.warningContainer,
          },
          focused && { borderColor: c.primary },
          !!error && { borderColor: c.error },
        ]}
      >
        <Text style={[type.label, { color: c.onSurfaceMuted }]}>{label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' }}>
          <TextInput
            ref={inputRef}
            accessibilityLabel={currency ? label + ', ' + currency : label}
            accessibilityHint={error || help}
            autoFocus={autoFocus}
            keyboardType="decimal-pad"
            value={value}
            onChangeText={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            maxLength={12}
            placeholder="0,00"
            placeholderTextColor={alpha(c.onSurface, 0.35)}
            cursorColor={c.primary}
            selectionColor={alpha(c.primary, 0.3)}
            style={[type.amountInput, { flex: 1, color: c.onSurface, textAlign: 'center', paddingVertical: 0 }]}
          />
        </View>
        {onCurrencyPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={currency ? 'Валюта: ' + currency : 'Вибрати валюту'}
            accessibilityState={{ expanded: currencyOpen }}
            onPress={onCurrencyPress}
            style={{
              minHeight: 40,
              borderRadius: radius.full,
              paddingLeft: space[3],
              paddingRight: space[2],
              backgroundColor: c.surface,
              flexDirection: 'row',
              alignItems: 'center',
              gap: space[1],
            }}
          >
            <Text style={[type.label, { color: c.onSurface }]}>{shown}</Text>
            <Icon name={currencyOpen ? 'chevron-up' : 'chevron-down'} size={18} />
          </Pressable>
        ) : (
          <Text style={[type.label, { color: c.onSurfaceMuted }]}>{shown}</Text>
        )}
      </View>
      {error ? <FieldError text={error} /> : help ? <Text style={[s.error, { color: c.onSurfaceMuted }]}>{help}</Text> : null}
    </View>
  );
}

/** Categories as a grid of illustrated tiles: as many columns as fit, never narrower than 76 dp. */
export function CategoryGrid({ value, select, label = 'Категорія' }: {
  value: Category | ''; select: (category: Category) => void; label?: string;
}) {
  const c = usePalette();
  const [width, setWidth] = useState(0);
  const gap = space[2];
  const columns = Math.max(3, Math.floor((width + gap) / (76 + gap)));
  const tile = width ? (width - gap * (columns - 1)) / columns : 76;
  return (
    <View style={{ gap: space[2] }}>
      <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15 }]}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
        {categoryIds.map((key) => {
          const selected = value === key;
          return (
            <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: selected }}
              accessibilityLabel={categories[key]} onPress={() => select(key)}
              style={({ pressed }) => [{
                width: tile, minHeight: 88, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 2,
                paddingTop: space[2] + 2, paddingBottom: space[2], paddingHorizontal: space[1],
                backgroundColor: selected ? c.primaryContainer : pressed ? c.surfaceDim : c.surface,
                borderWidth: 2, borderColor: selected ? c.primary : c.surface,
              }]}>
              <CategoryIcon category={key} size={42} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
                style={[type.micro, { color: selected ? c.onPrimaryContainer : c.onSurface, textAlign: 'center' }]}>
                {categories[key]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Optional grocery subcategory as a row of illustrated pills; pressing the chosen one clears it. */
export function SubcategoryPicker({ value, select, label = 'Підкатегорія, якщо хочете' }: {
  value: Subcategory | ''; select: (subcategory: Subcategory | '') => void; label?: string;
}) {
  const c = usePalette();
  return (
    <View style={{ gap: space[2] }}>
      <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15 }]}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[2] }}
        accessibilityRole="radiogroup" accessibilityLabel={label}>
        {subcategoryIds.map((key) => (
          <Chip key={key} label={subcategories[key]} selected={value === key}
            leading={<SubcategoryIcon subcategory={key} size={30} />}
            onPress={() => select(value === key ? '' : key)} />
        ))}
      </ScrollView>
    </View>
  );
}

function pickerDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function pickedDay(date: Date) {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, '0')).join('-');
}

/** A purchase date picked from the system calendar, never typed. */
export function DateField({
  label = 'Дата',
  value,
  max,
  onChange,
}: {
  label?: string;
  value: string;
  max: string;
  onChange: (date: string) => void;
}) {
  const c = usePalette();
  const [open, setOpen] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const shown = !valid ? 'Виберіть дату' : value === max ? 'Сьогодні' : displayDate(value, value.slice(0, 4) !== max.slice(0, 4));
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + (valid ? displayDate(value) : 'не вибрано')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [{
          minHeight: 48, borderRadius: radius.full, paddingHorizontal: space[4], flexDirection: 'row', alignItems: 'center',
          gap: space[2], backgroundColor: pressed ? c.surfaceDim : c.surface, borderWidth: 1.5, borderColor: c.outlineVariant,
        }]}
      >
        <Icon name="calendar-outline" size={20} tint={c.onSurfaceMuted} />
        <Text style={[type.label, { color: valid ? c.onSurface : c.onSurfaceMuted }]}>{shown}</Text>
      </Pressable>
      {open && (
        <DateTimePicker
          value={pickerDate(valid ? value : max)}
          maximumDate={pickerDate(max)}
          mode="date"
          locale={Platform.OS === 'ios' ? 'uk-UA' : undefined}
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          onValueChange={(_, date) => {
            onChange(pickedDay(date));
            if (Platform.OS === 'android') setOpen(false);
          }}
          onDismiss={() => setOpen(false)}
        />
      )}
    </View>
  );
}
