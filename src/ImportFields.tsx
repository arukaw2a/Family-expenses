import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import type { ComponentRef, ReactNode, Ref } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';
import { displayDate } from './domain';
import { Chip, Icon, space, useShared, usePalette } from './ui';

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
      <Text style={s.label}>{label}</Text>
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
  const s = useShared();

  return (
    <View style={{ gap: space[2] }} accessibilityRole="radiogroup" accessibilityLabel={label || undefined}>
      {!!label && <Text style={s.label}>{label}</Text>}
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

/** The amount of a purchase: big tabular digits, the currency as a button when it can change. */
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
  const symbol = currency === 'EUR' ? '€ ' : '';
  const shown = currency ? symbol + currency : 'Валюта';
  return (
    <View style={{ gap: space[2] }}>
      <Text style={s.label}>{label}</Text>
      <View
        style={[
          {
            minHeight: 76,
            borderRadius: 16,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.outline,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: space[4],
            gap: space[2],
          },
          focused && { borderWidth: 2, borderColor: c.primary, paddingHorizontal: space[4] - 1 },
          !!error && { borderWidth: 2, borderColor: c.error, paddingHorizontal: space[4] - 1 },
        ]}
      >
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
          placeholderTextColor={c.onSurfaceMuted}
          style={{
            flex: 1,
            minHeight: 70,
            color: c.onSurface,
            fontSize: 36,
            fontWeight: '700',
            letterSpacing: -1,
            fontVariant: ['tabular-nums'],
          }}
        />
        {onCurrencyPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={currency ? 'Валюта: ' + currency : 'Вибрати валюту'}
            accessibilityState={{ expanded: currencyOpen }}
            onPress={onCurrencyPress}
            style={{
              minHeight: 48,
              borderRadius: 12,
              paddingLeft: space[3],
              paddingRight: space[2],
              backgroundColor: c.surfaceDim,
              flexDirection: 'row',
              alignItems: 'center',
              gap: space[1],
            }}
          >
            <Text style={[s.label, { fontWeight: '700' }]}>{shown}</Text>
            <Icon name={currencyOpen ? 'chevron-up' : 'chevron-down'} size={20} />
          </Pressable>
        ) : (
          <Text style={[s.label, { fontWeight: '700', color: c.onSurfaceMuted }]}>{shown}</Text>
        )}
      </View>
      {error ? <FieldError text={error} /> : help ? <Text style={[s.error, { color: c.onSurfaceMuted }]}>{help}</Text> : null}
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
  const s = useShared();
  const [open, setOpen] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return (
    <View style={{ gap: space[2] }}>
      <Text style={s.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + (valid ? displayDate(value) : 'не вибрано')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={[s.input, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
      >
        <Text style={s.text}>{valid ? displayDate(value) : 'Виберіть дату'}</Text>
        <Icon name="calendar-outline" />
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
