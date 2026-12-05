import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { Category, Expense, Operation, Subcategory, Unit } from './domain';
import { categories, categoryIds, displayDate, formatEuros, units } from './domain';
import { AmountInput, CategoryGrid, DateField, Field, Options, SubcategoryPicker } from './ImportFields';
import { ReceiptPaper } from './Receipt';
import { blankLine, readMeasure } from './importDraft';
import type { DraftLine } from './importDraft';
import { allocate, formatMoney, moneyText, parseMinor, pricedPurchase, validPurchaseDate } from './purchase';
import type { Order, PurchaseDraft, Rate } from './purchase';
import { exchangeRate, isoNumber, RateUnavailable } from './exchange';
import { Action, Amount, CategoryIcon, Chip, ErrorText, HeroCard, Panel, radius, space, type, useShared, usePalette } from './ui';

const currencyChoices = Object.fromEntries(Object.keys(isoNumber).map((code) => [code, code])) as Record<
  string,
  string
>;

export type EditorData = {
  id: string;
  date: string;
  merchant: string;
  currency: string;
  total: string;
  note: string;
  category: Category;
  /** Grocery subcategory of a purchase without lines. */
  subcategory?: Subcategory | '';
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
    subcategory: order.subcategory ?? '',
    total: moneyText(order.originalMinor, order.currency),
    lines: order.lines.map((line) => ({
      name: line.name,
      amount: moneyText(line.originalMinor, order.currency),
      category: line.category,
      subcategory: line.subcategory ?? '',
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
  const c = usePalette();
  const s = useShared();
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [data, setData] = useState(initial);
  const [quote, setQuote] = useState<{ currency: string; rate: Rate | null }>();
  const [quoteError, setQuoteError] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [discount, setDiscount] = useState(false);
  const [printedDiscount, setPrintedDiscount] = useState('');
  const [openLine, setOpenLine] = useState<number>();
  const [photoOpen, setPhotoOpen] = useState(false);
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
        { ...data, subcategory: undefined, originalMinor: amount, lines: [] },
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
      if (!validPurchaseDate(data.date, today)) throw new Error('Виберіть дату покупки.');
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
        ...(!data.lines.length && data.category === 'groceries' && data.subcategory ? { subcategory: data.subcategory } : {}),
        lines: data.lines.map((line, i) => ({
          name: line.name.trim(),
          category: line.category,
          ...(line.category === 'groceries' && line.subcategory ? { subcategory: line.subcategory } : {}),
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

  const receipt = Boolean(image || data.lines.length);
  const lineTotal = /^[A-Z]{3}$/.test(data.currency);
  const lineEditor = (line: DraftLine, index: number) => (
    <View style={{ gap: space[3], paddingLeft: 44, paddingTop: space[2], paddingBottom: space[3] }}>
      <Field label="Назва" value={line.name} maxLength={120} onChange={(name) => changeLine(index, { name })} />
      <Field label="Сума за позицію" value={line.amount} onChange={(amount) => changeLine(index, { amount })} decimal />
      <View style={{ gap: space[2] }}>
        <Text style={[type.label, { color: c.onSurfaceMuted, fontSize: 15 }]}>Категорія</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[2] }}>
          {categoryIds.map((key) => <Chip key={key} label={categories[key]} selected={line.category === key}
            leading={<CategoryIcon category={key} size={30} />}
            onPress={() => changeLine(index, { category: key, subcategory: key === 'groceries' ? line.subcategory : '' })} />)}
        </ScrollView>
      </View>
      {line.category === 'groceries' && <SubcategoryPicker label="Підкатегорія" value={line.subcategory}
        select={(subcategory) => changeLine(index, { subcategory })} />}
      <View style={{ flexDirection: 'row', gap: space[2], alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Field label="Кількість" value={line.quantity} decimal
            onChange={(quantity) => changeLine(index, { quantity, unit: quantity ? line.unit : '' })} />
        </View>
      </View>
      {Boolean(line.quantity) && <Options label="Одиниця" value={line.unit} choices={units}
        select={(unit: Unit) => changeLine(index, { unit })} />}
      <Action text="Прибрати позицію" icon="trash-outline" variant="danger" onPress={() => {
        setOpenLine(undefined);
        change({ lines: data.lines.filter((_, i) => i !== index) });
      }} />
    </View>
  );

  return (
    <View style={{ gap: space[4] }}>
      {image && (
        <Pressable accessibilityRole="button" accessibilityLabel={photoOpen ? 'Згорнути фото чека' : 'Показати фото чека'}
          onPress={() => setPhotoOpen(!photoOpen)}
          style={{ borderRadius: radius.lg, overflow: 'hidden', backgroundColor: c.surfaceDim }}>
          <Image source={{ uri: image }} resizeMode={photoOpen ? 'contain' : 'cover'} accessibilityLabel="Зображення чека"
            style={{ height: photoOpen ? 360 : 96, width: '100%' }} />
        </Pressable>
      )}
      {alert ? (
        <Panel tone="warning">
          <Text style={[type.body, { color: c.onWarningContainer }]}>{alert}</Text>
        </Panel>
      ) : null}
      {receipt && euroPreview !== undefined && (
        <HeroCard style={{ gap: space[1], alignItems: 'center' }}>
          <Text style={[type.label, { color: c.onInverseSurfaceMuted }]}>Разом до журналу</Text>
          <Amount inverse text={formatEuros(euroPreview)} />
          {foreign && rate && <Text style={[type.caption, { color: c.onInverseSurfaceMuted, textAlign: 'center' }]}>
            {formatMoney(amount ?? 0, data.currency)} за курсом {rate.source === 'historical' ? 'збереженого платежу' : rate.source}
          </Text>}
        </HeroCard>
      )}
      <AmountInput
        label={receipt ? 'Підсумок чека' : 'Сума'}
        value={data.total}
        onChange={(total) => change({ total })}
        currency={data.currency}
        currencyOpen={currencyOpen}
        onCurrencyPress={() => setCurrencyOpen(!currencyOpen)}
        autoFocus={focusAmount}
      />
      {currencyOpen && (
        <Options
          label="Валюта"
          choices={currencyChoices}
          value={data.currency in currencyChoices ? data.currency : ''}
          select={(currency) => {
            change({ currency });
            setCurrencyOpen(false);
          }}
        />
      )}
      {!receipt && euroPreview !== undefined && foreign && (
        <Text style={[type.label, { color: c.onSurface, textAlign: 'center' }]}>≈ {formatEuros(euroPreview)}</Text>
      )}
      {rate && foreign && (
        <Text style={[s.body, { fontSize: 14, textAlign: 'center' }]}>
          1 {data.currency} ≈ {Number(rate.eurPerUnit).toLocaleString('uk-UA', { maximumFractionDigits: 8 })} €.{' '}
          {rate.source === 'historical'
            ? 'За збереженою сумою історичного платежу.'
            : 'Курс ' + rate.source + ' на ' +
              (rate.quotedAt.length === 10 ? rate.quotedAt : new Date(rate.quotedAt).toLocaleString('uk-UA')) + '.'}
        </Text>
      )}
      {foreign && !sameValue && euroPreview === undefined && !mismatchedBank && (
        <Text style={[s.body, { textAlign: 'center' }]}>
          {quoteError || (!online ? 'Курс буде отримано після відновлення мережі.' : 'Підбираємо курс…')}
        </Text>
      )}
      {fixed && <Text style={[s.body, { textAlign: 'center' }]}>У виписці: {formatMoney(fixed.originalMinor, fixed.currency)}</Text>}
      {mismatchedBank && (
        <ErrorText text={bankDifference === null
          ? 'Валюта чека відрізняється від валюти платежу.'
          : 'Різниця з платежем: ' + formatMoney(Math.abs(bankDifference), data.currency)} />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2], alignItems: 'flex-start' }}>
        <DateField value={data.date} max={today} onChange={(date) => change({ date })} />
        <View style={{ flexGrow: 1, flexBasis: 200 }}>
          <TextInput value={data.merchant} onChangeText={(merchant) => change({ merchant })} maxLength={120}
            accessibilityLabel="Магазин або отримувач" placeholder="Магазин або отримувач"
            placeholderTextColor={c.onSurfaceMuted}
            style={[type.label, { minHeight: 48, borderRadius: radius.full, paddingHorizontal: space[4], color: c.onSurface,
              backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.outlineVariant }]} />
        </View>
      </View>
      {!data.lines.length && <>
        <CategoryGrid value={data.category} select={(category) =>
          change({ category, subcategory: category === 'groceries' ? data.subcategory : '' })} />
        {data.category === 'groceries' && <SubcategoryPicker value={data.subcategory ?? ''}
          select={(subcategory) => change({ subcategory })} />}
      </>}
      {data.lines.length > 0 && <ReceiptPaper
        title={data.merchant || 'Чек'}
        meta={/^\d{4}-\d{2}-\d{2}$/.test(data.date) ? displayDate(data.date, false) : undefined}
        total={lineTotal ? formatMoney(sum, data.currency) : undefined}
        items={data.lines.map((line, index) => ({
          key: index,
          name: (line.name || 'Без назви') + (line.quantity && line.unit ? ', ' + line.quantity.replace('.', ',') + ' ' + units[line.unit] : ''),
          amount: lineTotal && lineAmounts[index] !== null ? formatMoney(lineAmounts[index]!, data.currency) : line.amount || '—',
          category: line.category,
          subcategory: line.subcategory || undefined,
          selected: openLine === index,
          onPress: () => setOpenLine(openLine === index ? undefined : index),
          children: openLine === index ? lineEditor(line, index) : undefined,
        }))}
      />}
      {data.lines.length < 80 && (
        <Action text={data.lines.length ? 'Додати позицію' : 'Розбити на позиції'} icon="add" variant="secondary"
          onPress={() => {
            setOpenLine(data.lines.length);
            change({ lines: [...data.lines, { ...blankLine(), category: data.category, subcategory: data.subcategory ?? '' }] });
          }} />
      )}
      {!!difference && lineTotal && (
        <ErrorText text={'Різниця з підсумком: ' + formatMoney(Math.abs(difference), data.currency)} />
      )}
      {difference > 0 && (orderDiscount || discount) && (
        <Action text={discount ? 'Скасувати розподіл знижки' : 'Підтвердити розподіл знижки'} variant="secondary"
          onPress={() => setDiscount(!discount)} />
      )}
      {discount && difference > 0 && (
        <Field label="Знижка за весь чек, як надруковано" value={printedDiscount} decimal onChange={setPrintedDiscount} />
      )}
      <Field label="Нотатка" value={data.note} maxLength={120} onChange={(note) => change({ note })} placeholder="Необовʼязково" />
      {!!problem && <ErrorText text={problem} />}
      <Action
        text={foreign && !rate ? 'Зберегти й отримати курс'
          : euroPreview !== undefined ? 'Зберегти ' + formatEuros(euroPreview) : 'Зберегти покупку'}
        icon="checkmark"
        disabled={blocked || mismatchedBank}
        busy={saving || busy}
        onPress={() => void submit()}
      />
      {onDelete && (
        <Action
          text="Видалити покупку"
          icon="trash-outline"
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
