import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { categories, MAX_NOTE_LENGTH, parseEuros, units } from './domain';
import type { Category, Expense, Operation, Unit } from './domain';
import { readMeasure } from './importDraft';
import { AmountInput, DateField, Field, Options } from './ImportFields';
import { Action, CategoryIcon, ErrorText, Icon, Sheet, space, useShared, usePalette } from './ui';

export function ExpenseForm({
  expense, today, initialCategory, focusAmount, onSave, onClose,
}: {
  expense?: Expense; today: string; initialCategory?: Category; focusAmount?: boolean;
  onSave: (operation: Operation) => Promise<void>; onClose: () => void;
}) {
  const shared = useShared();
  const c = usePalette();

  const [amount, setAmount] = useState(expense ? (expense.amountCents / 100).toFixed(2).replace('.', ',') : '');
  const [category, setCategory] = useState<Category | undefined>(expense?.category ?? initialCategory);
  const [spentOn, setSpentOn] = useState(expense?.spentOn ?? today);
  const [note, setNote] = useState(expense?.note ?? '');
  const [quantity, setQuantity] = useState(expense?.measure ? String(expense.measure.value) : '');
  const [unit,setUnit] = useState<Unit | ''>(expense?.measure?.unit ?? '');
  const [quantityOpen, setQuantityOpen] = useState(Boolean(expense?.measure));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [amountError, setAmountError] = useState('');
  const [expenseId] = useState(() => expense?.id ?? randomUUID());
  const amountInput = useRef<ComponentRef<typeof TextInput>>(null);
  const saving = useRef(false);

  async function submit(operation: Operation) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setAmountError('');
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
    if (!amountCents) return setAmountError('Введіть суму від 0,01 € до 999 999,99 €.');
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
    {expense && <View style={{ flexDirection: 'row', gap: space[2], alignItems: 'center' }}>
      <Icon name={expense.pending ? 'cloud-offline-outline' : 'checkmark-circle-outline'} size={20}
        tint={expense.pending ? c.onSurface : c.primary} />
      <Text style={shared.body}>{expense.pending ? 'Поки лише у вас' : 'У сімейному журналі'}</Text>
    </View>}
    <AmountInput
      inputRef={amountInput} value={amount} currency="EUR" error={amountError}
      onChange={(next) => { setAmount(next); setAmountError(''); }}
    />
    <Options
      label="Категорія" choices={categories} value={category ?? ''} select={setCategory}
      leading={(id) => <CategoryIcon category={id} />}
    />
    <DateField value={spentOn} max={today} onChange={setSpentOn} />
    <Field label="Нотатка" value={note} onChange={setNote} maxLength={MAX_NOTE_LENGTH} placeholder="Необов’язково" />

    {expense?.receiptRef && <Text selectable style={shared.body}>Квитанція monobank: {expense.receiptRef}</Text>}
    {quantityOpen ? <View style={{ gap: space[4] }}>
      <Field label="Кількість" value={quantity} decimal onChange={setQuantity}/>
      <Options label="Одиниця" choices={units} value={unit} select={setUnit}/>
      <Action variant="secondary" text="Без кількості" onPress={() => {setQuantityOpen(false); setQuantity(''); setUnit('');}}/>
    </View> : <Action variant="secondary" text="Додати кількість" onPress={() => setQuantityOpen(true)}/>}
    {error ? <ErrorText text={error} /> : null}
    <Action text={expense ? 'Зберегти зміни' : 'Записати витрату'} icon="checkmark" busy={busy} onPress={record} />
    {expense && <Action text="Видалити витрату" icon="trash-outline" variant="danger" disabled={busy} onPress={confirmDelete} />}
  </Sheet>;
}
