import DateTimePicker from '@react-native-community/datetimepicker';
import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { categories, displayDate, MAX_NOTE_LENGTH, parseEuros, units } from './domain';
import type { Category, Expense, Operation, Unit } from './domain';
import { readMeasure } from './importDraft';
import { Field, Options } from './ImportFields';
import { Action, CategoryIcon, color, ErrorText, Icon, Sheet, styles as sharedStyles } from './ui';
import { useThemed, usePalette as useThemePalette } from './ui';

function pickerDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function pickedDay(date: Date) {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, '0')).join('-');
}

export function ExpenseForm({
  expense, today, initialCategory, focusAmount, onSave, onClose,
}: {
  expense?: Expense; today: string; initialCategory?: Category; focusAmount?: boolean;
  onSave: (operation: Operation) => Promise<void>; onClose: () => void;
}) {
  const shared = useThemed(sharedStyles);
  const styles = useThemed(localStyles);
  const color = useThemePalette();

  const [amount, setAmount] = useState(expense ? (expense.amountCents / 100).toFixed(2).replace('.', ',') : '');
  const [category, setCategory] = useState<Category | undefined>(expense?.category ?? initialCategory);
  const [spentOn, setSpentOn] = useState(expense?.spentOn ?? today);
  const [note, setNote] = useState(expense?.note ?? '');
  const [quantity, setQuantity] = useState(expense?.measure ? String(expense.measure.value) : '');
  const [unit,setUnit] = useState<Unit | ''>(expense?.measure?.unit ?? '');
  const [quantityOpen, setQuantityOpen] = useState(Boolean(expense?.measure));
  const [pickingDate, setPickingDate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expenseId] = useState(() => expense?.id ?? randomUUID());
  const amountInput = useRef<ComponentRef<typeof TextInput>>(null);
  const saving = useRef(false);

  async function submit(operation: Operation) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(operation);
      onClose();
    } catch {
      setError('Не вдалося зберегти зміну на телефоні. Спробуйте ще раз.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function record() {
    const amountCents = parseEuros(amount);
    if (!amountCents) return setError('Введіть суму від 0,01 € до 999 999,99 €.');
    if (!category) return setError('Виберіть категорію.');
    let measure;
    try { measure = readMeasure(quantity,unit); }
    catch (issue) { return setError((issue as Error).message); }
    void submit({ measure, id: randomUUID(), expenseId, kind: expense ? 'update' : 'create', amountCents, category, spentOn, note: note.trim() });
  }

  function confirmDelete() {
    Alert.alert('Видалити витрату?', 'Після синхронізації витрата зникне з журналу всієї родини.', [
      { text: 'Скасувати', style: 'cancel' },
      { text: 'Видалити', style: 'destructive', onPress: () => void submit({ id: randomUUID(), expenseId, kind: 'delete' }) },
    ]);
  }

  return <Sheet title={expense ? 'Витрата' : 'Нова витрата'} onClose={() => { if (!saving.current) onClose(); }}
    onShow={focusAmount ? () => amountInput.current?.focus() : undefined}>
    {expense && <View style={styles.status}>
      <Icon name={expense.pending ? 'time-outline' : 'checkmark-circle-outline'} size={18} />
      <Text style={shared.body}>{expense.pending ? 'Поки лише у вас' : 'У сімейному журналі'}</Text>
    </View>}
    <View style={styles.field}>
      <Text style={shared.label}>Сума</Text>
      <View style={styles.amountBox}>
        <TextInput
          ref={amountInput} accessibilityLabel="Сума в євро" keyboardType="decimal-pad" value={amount} onChangeText={setAmount}
          maxLength={9} placeholder="0,00" placeholderTextColor={color.muted} style={styles.amountInput}
        />
        <Text style={styles.amountCurrency}>€</Text>
      </View>
    </View>

    <View style={styles.field}>
      <Text style={shared.label}>Категорія</Text>
      <View style={styles.categories}>
        {(Object.keys(categories) as Category[]).map((id) => <Pressable
          key={id} accessibilityRole="button" accessibilityState={{ selected: category === id }}
          onPress={() => setCategory(id)}
          style={[styles.choice, category === id && styles.selected]}
        >
          <CategoryIcon category={id} />
          <Text style={styles.choiceText}>{categories[id]}</Text>
        </Pressable>)}
      </View>
    </View>

    <View style={styles.field}>
      <Text style={shared.label}>Дата</Text>
      <Pressable
        accessibilityRole="button" accessibilityLabel={'Дата, ' + displayDate(spentOn)}
        accessibilityState={{ expanded: pickingDate }} onPress={() => setPickingDate(!pickingDate)}
        style={[shared.input, styles.date]}
      >
        <Text style={shared.body}>{displayDate(spentOn)}</Text><Icon name="calendar-outline" size={20} />
      </Pressable>
      {pickingDate && <DateTimePicker
        value={pickerDate(spentOn)} maximumDate={pickerDate(today)} mode="date"
        locale={Platform.OS === 'ios' ? 'uk-UA' : undefined}
        display={Platform.OS === 'ios' ? 'inline' : 'default'}
        onValueChange={(_, date) => {
          setSpentOn(pickedDay(date));
          if (Platform.OS === 'android') setPickingDate(false);
        }}
        onDismiss={() => setPickingDate(false)}
      />}
    </View>

    <View style={styles.field}>
      <Text style={shared.label}>Нотатка</Text>
      <TextInput
        accessibilityLabel="Необов’язкова нотатка" value={note} onChangeText={setNote}
        maxLength={MAX_NOTE_LENGTH} placeholder="Необов’язково" placeholderTextColor={color.muted}
        style={shared.input}
      />
    </View>

    {expense?.receiptRef && <Text selectable style={shared.body}>Квитанція monobank · {expense.receiptRef}</Text>}
    {quantityOpen ? <View style={styles.field}>
      <Field label="Кількість" value={quantity} decimal onChange={setQuantity}/>
      <Options label="Одиниця" choices={units} value={unit} select={setUnit}/>
      <Action variant="light" text="Без кількості" onPress={() => {setQuantityOpen(false); setQuantity(''); setUnit('');}}/>
    </View> : <Action variant="light" text="Додати кількість" onPress={() => setQuantityOpen(true)}/>}
    {error ? <ErrorText text={error} /> : null}
    <Action text={expense ? 'Зберегти зміни' : 'Записати витрату'} icon="checkmark" busy={busy} onPress={record} />
    {expense && <Action text="Видалити витрату" icon="trash-outline" variant="danger" disabled={busy} onPress={confirmDelete} />}
  </Sheet>;
}

const localStyles = StyleSheet.create({
  field: { gap: 8 },
  status: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  amountBox: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, backgroundColor: color.paper,
    borderRadius: 18, borderWidth: 1, borderColor: color.line, minHeight: 76,
  },
  amountInput: { flex: 1, fontSize: 36, fontWeight: '700', color: color.ink, minHeight: 70 },
  amountCurrency: { color: color.muted, fontSize: 28, paddingLeft: 8 },
  categories: { flexDirection: 'row', gap: 7, flexWrap: 'wrap' },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingRight: 9, paddingLeft: 3, minHeight: 49,
    borderRadius: 14, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line,
  },
  choiceText: { color: color.ink, fontSize: 13, fontWeight: '600' },
  selected: { borderColor: color.green, backgroundColor: color.mint },
  date: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
