import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Text, TextInput } from 'react-native';
import { dateRange, displayPeriod, parseEuros } from './domain';
import type { BudgetOperation } from './domain';
import { Action, color, ErrorText, Sheet, styles as sharedStyles } from './ui';
import { useThemed, usePalette as useThemePalette } from './ui';

export function BudgetForm({ month, amountCents, onSave, onClose }: {
  month: string; amountCents: number | null;
  onSave: (operation: BudgetOperation) => Promise<void>; onClose: () => void;
}) {
  const styles = useThemed(sharedStyles);
  const color = useThemePalette();

  const [amount, setAmount] = useState(amountCents === null ? '' : (amountCents / 100).toFixed(2).replace('.', ','));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  async function submit(cents: number | null) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave({ id: randomUUID(), effectiveMonth: month, amountCents: cents });
      onClose();
    } catch {
      setError('Не вдалося зберегти орієнтир на телефоні. Спробуйте ще раз.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function save() {
    const cents = parseEuros(amount);
    if (cents === null) return setError('Введіть суму від 0,01 € до 999 999,99 €.');
    void submit(cents);
  }

  return <Sheet title="Орієнтир на місяць" allowSwipe={!busy} onClose={() => { if (!saving.current) onClose(); }}>
    <Text style={styles.label}>{displayPeriod(dateRange(month, 'month'), 'month')}</Text>
    <Text style={styles.body}>Сума спільна для всієї родини й діятиме в наступних місяцях, доки її не змінять.</Text>
    <TextInput accessibilityLabel="Сума орієнтира в євро" keyboardType="decimal-pad"
      style={styles.input} placeholder="0,00 €" placeholderTextColor={color.muted}
      value={amount} onChangeText={setAmount} maxLength={9} editable={!busy} />
    {error ? <ErrorText text={error} /> : null}
    <Action text="Зберегти" icon="checkmark" busy={busy} onPress={save} />
    {amountCents !== null && <Action text="Вимкнути орієнтир" variant="danger" disabled={busy} onPress={() => void submit(null)} />}
  </Sheet>;
}
