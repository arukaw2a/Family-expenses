import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, Text, View } from 'react-native';
import type { Category, Expense, Operation, Unit } from './domain';
import { categories, formatEuros, units } from './domain';
import { Field, Options } from './ImportFields';
import { blankLine, readMeasure } from './importDraft';
import type { DraftLine } from './importDraft';
import { allocate, formatMoney, moneyText, parseMinor, pricedPurchase, validPurchaseDate } from './purchase';
import type { Order, PurchaseDraft, Rate } from './purchase';
import { exchangeRate, RateUnavailable } from './exchange';
import { Action, ErrorText, styles, usePalette } from './ui';

export type EditorData = {
  id: string;
  date: string;
  merchant: string;
  currency: string;
  total: string;
  note: string;
  category: Category;
  lines: DraftLine[];
  photoKey?: string;
  monoKey?: string;
  payment?: Order['payment'];
  receiptRef?: string;
};
export function editorFromDraft(row: PurchaseDraft): EditorData {
  const { order } = row;
  return {
    ...order,
    id: row.id,
    date: row.date,
    note: row.note,
    category: row.category,
    total: moneyText(order.originalMinor, order.currency),
    lines: order.lines.map((line) => ({
      name: line.name,
      amount: moneyText(line.originalMinor, order.currency),
      category: line.category,
      quantity: line.measure ? String(line.measure.value) : '',
      unit: line.measure?.unit ?? '',
    })),
  };
}
export function editorFromExpense(row: Expense): EditorData {
  if (!row.purchase) throw new Error('Відкрийте витрату старого формату.');
  return editorFromDraft({
    id: row.id,
    operationId: '',
    date: row.spentOn,
    note: row.note,
    category: row.category,
    order: row.purchase,
  });
}
export type EditorResult = {
  data: EditorData;
  order: Order;
  rate: Rate | null;
  retained?: number;
  deferred?: string;
};
export function PurchaseEditor({
  initial,
  today,
  online,
  existing,
  bank,
  expected,
  image,
  alert,
  orderDiscount,
  blocked,
  focusAmount,
  onSave,
  onDelete,
  busy,
}: {
  initial: EditorData;
  today: string;
  online: boolean;
  existing?: Expense;
  bank?: Expense;
  expected?: Order['payment'];
  image?: string;
  alert?: string;
  orderDiscount?: boolean;
  blocked?: boolean;
  focusAmount?: boolean;
  busy?: boolean;
  onSave: (result: EditorResult) => Promise<void>;
  onDelete?: () => void;
}) {
  const color = usePalette();
  const [data, setData] = useState(initial);
  const [quote, setQuote] = useState<{ currency: string; rate: Rate | null }>();
  const [quoteError, setQuoteError] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [discount, setDiscount] = useState(false);
  const [printedDiscount, setPrintedDiscount] = useState('');
  const savingRef = useRef(false);
  const target = bank ?? existing;
  const fixed =
    expected ?? bank?.purchase?.payment ?? (existing?.purchase?.monoKey ? existing.purchase.payment : undefined);
  const amount = parseMinor(data.total, data.currency);
  const previous = target?.purchase;
  const sameValue = previous && data.currency === previous.currency && amount === previous.originalMinor;
  const foreign = data.currency !== 'EUR';
  useEffect(() => {
    setQuote(undefined);
    setQuoteError('');
    if (!online || !foreign || sameValue || !/^[A-Z]{3}$/.test(data.currency)) return;
    let active = true;
    const timer = setTimeout(() => {
      exchangeRate(data.currency)
        .then((rate) => {
          if (active) setQuote({ currency: data.currency, rate });
        })
        .catch((error: Error) => {
          if (active) setQuoteError(error.message);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [online, foreign, sameValue, data.currency]);

  const lineAmounts = data.lines.map((line) => parseMinor(line.amount, data.currency));
  const sum = lineAmounts.reduce<number>((total, line) => total + (line ?? 0), 0);
  const difference =
    amount !== null && lineAmounts.every((value) => value !== null) && data.lines.length ? sum - amount : 0;
  const bankDifference =
    fixed && fixed.currency === data.currency && amount !== null ? amount - fixed.originalMinor : null;
  const mismatchedBank = Boolean(
    fixed && (fixed.currency !== data.currency || (bankDifference !== null && bankDifference !== 0)),
  );
  const rate = sameValue ? previous.rate : quote?.currency === data.currency ? quote.rate : null;
  let euroPreview: number | undefined;
  if (amount && (!foreign || rate) && !mismatchedBank) {
    try {
      euroPreview = pricedPurchase(
        { ...data, originalMinor: amount, lines: [] },
        rate,
        sameValue ? target?.amountCents : undefined,
      ).amountCents;
    } catch {
      /* Validation on save explains the out-of-range amount. */
    }
  }

  const change = (patch: Partial<EditorData>) => {
    setData((row) => ({ ...row, ...patch }));
    setProblem('');
  };
  const changeLine = (index: number, patch: Partial<DraftLine>) =>
    change({ lines: data.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  async function submit() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (!validPurchaseDate(data.date, today)) throw new Error('Вкажіть дату покупки (РРРР-ММ-ДД).');
      if (!amount) throw new Error('Вкажіть валюту та підсумок покупки.');
      if (mismatchedBank) throw new Error('Підсумок і валюта чека мають збігатися з платежем.');
      if (difference && !(discount && difference > 0 && parseMinor(printedDiscount, data.currency) === difference))
        throw new Error('Звірте підсумок із сумою всіх позицій.');
      if (data.lines.some((line, i) => !line.name.trim() || lineAmounts[i] === null))
        throw new Error('Заповніть назву й суму кожної позиції.');
      const allocated = difference ? allocate(lineAmounts as number[], amount) : (lineAmounts as number[]);
      const order: Order = {
        merchant: data.merchant.trim(),
        currency: data.currency,
        originalMinor: amount,
        photoKey: data.photoKey,
        monoKey: data.monoKey,
        payment: data.payment,
        lines: data.lines.map((line, i) => ({
          name: line.name.trim(),
          category: line.category,
          originalMinor: allocated[i],
          measure: readMeasure(line.quantity, line.unit),
        })),
      };
      let currentRate = rate;
      let deferred: string | undefined;
      if (
        foreign &&
        !sameValue &&
        online &&
        (!currentRate || Date.now() - Date.parse(currentRate.convertedAt) > 60_000)
      ) {
        try {
          const fresh = await exchangeRate(data.currency);
          if (!currentRate || currentRate.eurPerUnit !== fresh?.eurPerUnit) {
            setQuote({ currency: data.currency, rate: fresh });
            throw new Error('Курс оновлено. Перевірте суму в євро й підтвердьте покупку.');
          }
          currentRate = fresh;
        } catch (issue) {
          if (!(issue instanceof RateUnavailable)) throw issue;
          currentRate = null;
          if (issue.unsupported) deferred = issue.message;
        }
      }
      if (!foreign || currentRate) pricedPurchase(order, currentRate, sameValue ? target?.amountCents : undefined);
      await onSave({
        data,
        order,
        rate: currentRate,
        retained: sameValue ? target?.amountCents : undefined,
        deferred,
      });
    } catch (issue) {
      setProblem(issue instanceof Error ? issue.message : 'Не вдалося зберегти.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <View style={{ gap: 14 }}>
      {image && (
        <Image
          source={{ uri: image }}
          resizeMode="contain"
          accessibilityLabel="Зображення чека"
          style={{ height: 220, width: '100%' }}
        />
      )}
      {alert ? <Text style={{ color: color.muted, lineHeight: 21 }}>{alert}</Text> : null}
      <Field
        label="Магазин або отримувач"
        value={data.merchant}
        onChange={(merchant) => change({ merchant })}
        maxLength={120}
      />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 2 }}>
          <Field label="Дата (РРРР-ММ-ДД)" value={data.date} onChange={(date) => change({ date })} maxLength={10} />
        </View>
        <View style={{ flex: 1 }}>
          <Field
            label="Валюта"
            value={data.currency}
            onChange={(v) => change({ currency: v.toUpperCase().trim() })}
            maxLength={3}
          />
        </View>
      </View>
      <Field
        label="Підсумок покупки"
        value={data.total}
        onChange={(total) => change({ total })}
        decimal
        autoFocus={focusAmount}
      />
      {fixed && (
        <Text style={{ color: color.muted }}>У виписці · {formatMoney(fixed.originalMinor, fixed.currency)}</Text>
      )}
      {mismatchedBank && (
        <ErrorText
          text={
            bankDifference === null
              ? 'Валюта чека відрізняється від валюти платежу.'
              : 'Різниця з платежем · ' + formatMoney(Math.abs(bankDifference), data.currency)
          }
        />
      )}
      {euroPreview !== undefined && (
        <View style={{ padding: 14, gap: 4, backgroundColor: color.paper, borderRadius: 18 }}>
          <Text style={{ color: color.ink, fontSize: 23, fontWeight: '700' }}>{formatEuros(euroPreview)}</Text>
          {rate && (
            <Text style={{ color: color.muted }}>
              1 {data.currency} ≈ {Number(rate.eurPerUnit).toLocaleString('uk-UA', { maximumFractionDigits: 8 })} €
              · {rate.source === 'historical' ? 'за збереженою сумою' : rate.source} ·{' '}
              {rate.source === 'historical'
                ? 'історичний платіж'
                : rate.quotedAt.length === 10
                  ? rate.quotedAt
                  : new Date(rate.quotedAt).toLocaleString('uk-UA')}
            </Text>
          )}
        </View>
      )}
      {foreign && !sameValue && euroPreview === undefined && !mismatchedBank && (
        <Text style={{ color: color.muted }}>
          {quoteError || (!online ? 'Курс буде отримано після відновлення мережі.' : 'Підбираємо курс…')}
        </Text>
      )}
      {!data.lines.length && (
        <Options
          label="Категорія"
          choices={categories}
          value={data.category}
          select={(category) => change({ category })}
        />
      )}
      {data.lines.map((line, index) => (
        <View key={index} style={{ padding: 12, borderRadius: 18, gap: 9, backgroundColor: color.paper }}>
          <Field
            label={'Позиція ' + (index + 1)}
            value={line.name}
            maxLength={120}
            onChange={(name) => changeLine(index, { name })}
          />
          <Field
            label="Сума за позицію"
            value={line.amount}
            onChange={(amount) => changeLine(index, { amount })}
            decimal
          />
          <Options
            label="Категорія"
            choices={categories}
            value={line.category}
            select={(category) => changeLine(index, { category })}
          />
          <Field
            label="Кількість · необов’язково"
            value={line.quantity}
            onChange={(quantity) => changeLine(index, { quantity, unit: quantity ? line.unit : '' })}
            decimal
          />
          {Boolean(line.quantity) && (
            <Options
              label="Одиниця"
              value={line.unit}
              choices={units}
              select={(unit: Unit) => changeLine(index, { unit })}
            />
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => change({ lines: data.lines.filter((_, i) => i !== index) })}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={{ color: color.danger }}>Прибрати позицію</Text>
          </Pressable>
        </View>
      ))}
      {data.lines.length < 80 && (
        <Action
          text="Додати позицію"
          icon="add"
          variant="light"
          onPress={() => change({ lines: [...data.lines, blankLine()] })}
        />
      )}
      {Boolean(data.lines.length) && /^[A-Z]{3}$/.test(data.currency) && (
        <Text style={{ color: color.muted }}>Сума позицій · {formatMoney(sum, data.currency)}</Text>
      )}
      {!!difference && /^[A-Z]{3}$/.test(data.currency) && (
        <ErrorText text={'Різниця з підсумком · ' + formatMoney(Math.abs(difference), data.currency)} />
      )}
      {difference > 0 && (orderDiscount || discount) && (
        <Action
          text={discount ? 'Скасувати розподіл знижки' : 'Підтвердити розподіл знижки'}
          variant="light"
          onPress={() => setDiscount(!discount)}
        />
      )}
      {discount && difference > 0 && (
        <Field
          label="Знижка за весь чек, як надруковано"
          value={printedDiscount}
          decimal
          onChange={setPrintedDiscount}
        />
      )}
      <Field label="Нотатка" value={data.note} maxLength={120} onChange={(note) => change({ note })} />
      {!!problem && <ErrorText text={problem} />}
      {
        <Action
          text={foreign && !rate ? 'Зберегти й отримати курс' : 'Зберегти покупку'}
          icon="checkmark"
          disabled={blocked || mismatchedBank}
          busy={saving || busy}
          onPress={() => void submit()}
        />
      }
      {onDelete && (
        <Action
          text="Видалити покупку"
          variant="danger"
          disabled={saving}
          onPress={() =>
            Alert.alert('Видалити покупку?', undefined, [
              { text: 'Скасувати', style: 'cancel' },
              { text: 'Видалити', style: 'destructive', onPress: onDelete },
            ])
          }
        />
      )}
    </View>
  );
}

export function asOperation(
  result: EditorResult,
  id: string,
  existing?: Expense,
  mergeExpenseId?: string,
): Operation {
  const { data, order, rate, retained } = result;
  return {
    ...pricedPurchase(order, rate, retained),
    spentOn: data.date,
    category: data.category,
    note: data.note.trim(),
    receiptRef: data.receiptRef,
    id,
    expenseId: data.id,
    kind: existing ? 'update' : 'create',
    mergeExpenseId,
  };
}
