import { randomUUID } from 'expo-crypto';
import * as Picker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Text, TextInput, View } from 'react-native';
import type { Category, Expense, Family, Operation } from './domain';
import { displayDate, knownCategory, knownSubcategory, todayIn } from './domain';
import { monoSource } from './importDraft';
import type { MonoAccount, MonoEntry } from './importDraft';
import { importId, sourceHash } from './importIds';
import { mergeMonoEntries, monoAccounts, monoEntries } from './importServices';
import { monoTokenKey } from './api';
import { QuotaStatus } from './receiptScan';
import type { Scan } from './receiptScan';
import type { Template } from './AddSheet';
import { asOperation, editorFromDraft, editorFromExpense, PurchaseEditor } from './PurchaseEditor';
import type { EditorData, EditorResult } from './PurchaseEditor';
import { dateAt, fractionDigits, formatMoney, moneyText, parseMinor, paymentCandidates } from './purchase';
import type { PurchaseDraft } from './purchase';
import { isoCode } from './exchange';
import { Action, Art, ErrorText, ListItem, Panel, Sheet, space, type, useShared, usePalette } from './ui';
import { sourceArt } from './icons';

export type ImportMode = 'photo' | 'mono' | 'manual';
function Credential({
  account,
  value,
  onChange,
  busy,
}: {
  account: string;
  value: string;
  onChange: (v: string) => void;
  busy: boolean;
}) {
  const styles = useShared();
  const [message, setMessage] = useState('');
  const keyName = monoTokenKey(account);
  const edited = useRef(false);
  const label = 'Особистий токен monobank';
  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(keyName)
      .then((saved) => {
        if (active && saved && !edited.current) onChange(saved);
      })
      .catch(() => {
        if (active) setMessage('Введіть ключ повторно.');
      });
    return () => {
      active = false;
    };
  }, [keyName, onChange]);
  async function remember(remove: boolean) {
    try {
      if (remove) {
        edited.current = true;
        await SecureStore.deleteItemAsync(keyName);
        onChange('');
      } else await SecureStore.setItemAsync(keyName, value.trim());
      setMessage(remove ? 'Ключ видалено з телефона.' : 'Ключ збережено на цьому телефоні.');
    } catch {
      setMessage('Не вдалося змінити збережений ключ.');
    }
  }
  return (
    <View style={{ gap: space[2] }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        secureTextEntry
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        editable={!busy}
        value={value}
        onChangeText={(v) => {
          edited.current = true;
          setMessage('');
          onChange(v);
        }}
      />
      <Action
        text="Отримати токен у monobank"
        variant="secondary"
        disabled={busy}
        onPress={() => {
          void Linking.openURL('https://api.monobank.ua/').catch(() => setMessage('Не вдалося відкрити браузер.'));
        }}
      />
      {!!value && (
        <View style={{ flexDirection: 'row', gap: space[2] }}>
          <Action
            text="Запам’ятати"
            variant="secondary"
            disabled={busy}
            onPress={() => void remember(false)}
            style={{ flex: 1 }}
          />
          <Action
            text="Забути ключ"
            variant="secondary"
            disabled={busy}
            onPress={() => void remember(true)}
            style={{ flex: 1 }}
          />
        </View>
      )}
      {!!message && <Text style={styles.body}>{message}</Text>}
    </View>
  );
}

export function ImportSheet({
  account,
  family,
  online,
  scanner,
  expenses,
  initialMode,
  initialCategory,
  template,
  focusAmount,
  editing,
  pendingDraft,
  targetBank,
  onClose,
  save,
  saveDraft,
  replaceDraft,
  finishDraft,
  discardDraft,
}: {
  account: string;
  family: Family;
  online: boolean;
  scanner: Scan;
  expenses: Expense[];
  initialMode?: ImportMode;
  initialCategory?: Category;
  template?: Template;
  focusAmount?: boolean;
  editing?: Expense;
  pendingDraft?: PurchaseDraft;
  targetBank?: Expense;
  onClose: () => void;
  save: (op: Operation) => Promise<void>;
  saveDraft: (draft: PurchaseDraft) => Promise<void>;
  replaceDraft: (draft: PurchaseDraft, next: PurchaseDraft) => Promise<void>;
  finishDraft: (draft: PurchaseDraft, op: Operation) => Promise<void>;
  discardDraft: (draft: PurchaseDraft) => Promise<void>;
}) {
  const shared = useShared();
  const c = usePalette();
  const today = todayIn(family.timeZone);
  const [mode, setMode] = useState(initialMode);
  const [token, setToken] = useState('');
  const [accounts, setAccounts] = useState<MonoAccount[]>();
  const [bankAccount, setBankAccount] = useState<MonoAccount>();
  const [entries, setEntries] = useState<MonoEntry[]>();
  // Set when monobank returned a full page: older debits of the 30-day window are still to load.
  const [older, setOlder] = useState<{ to: number; from: number }>();
  const [count, setCount] = useState(20);
  const [photo, setPhoto] = useState<Picker.ImagePickerAsset>();
  const [requestId, setRequestId] = useState('');
  const [bankForm, setBankForm] = useState<EditorData | undefined>(
    targetBank ? { ...editorFromExpense(targetBank), receiptRef: targetBank.receiptRef } : undefined,
  );
  const [existingBank, setExistingBank] = useState<Expense | undefined>(targetBank);
  const [merge, setMerge] = useState<Expense>();
  const [allPayments, setAllPayments] = useState(false);
  const [candidates, setCandidates] = useState<Expense[]>([]);
  const [review, setReview] = useState<EditorData>();
  const [receiptData, setReceiptData] = useState<EditorData>();
  const [alert, setAlert] = useState('');
  const [discount, setDiscount] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const running = useRef(false);
  const [manual] = useState<EditorData>(() =>
    pendingDraft
      ? editorFromDraft(pendingDraft)
      : editing
        ? editorFromExpense(editing)
        : {
            id: randomUUID(),
            date: today,
            merchant: template?.merchant ?? '',
            currency: 'EUR',
            total: '',
            category: template?.category ?? initialCategory ?? 'other',
            subcategory: template?.subcategory ?? '',
            note: '',
            lines: [],
          },
  );

  useEffect(() => {
    void SecureStore.deleteItemAsync('journal.' + account + '.photo').catch(() => {});
  }, [account]);
  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem('');
    try {
      await task();
    } catch (issue) {
      setProblem(
        issue instanceof Error && !['AbortError', 'TypeError'].includes(issue.name)
          ? issue.message
          : 'Перевірте з’єднання й повторіть спробу.',
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function pick(camera: boolean) {
    if (camera && !(await Picker.requestCameraPermissionsAsync()).granted)
      throw new Error('Дозвольте камеру або виберіть фото з галереї.');
    const options: Picker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.75, exif: false };
    const result = camera ? await Picker.launchCameraAsync(options) : await Picker.launchImageLibraryAsync(options);
    if (result.canceled) return;
    if (!result.assets[0]?.base64 || result.assets[0].base64.length > 4_000_000)
      throw new Error('Виберіть менше фото (до 3 МБ) або обріжте зайві поля.');
    setPhoto(result.assets[0]);
    setRequestId(randomUUID());
  }
  function linkReceipt(data: EditorData, form: EditorData) {
    setReview({
      ...data,
      id: form.id,
      monoKey: form.monoKey,
      payment: form.payment,
      receiptRef: form.receiptRef,
      merchant: data.merchant || form.merchant,
      category: data.lines.length ? data.category : form.category,
    });
    setVersion((value) => value + 1);
  }
  async function analyze() {
    const encoded = photo?.base64;
    if (!encoded) return;
    const mime = encoded.startsWith('/9j/')
      ? 'image/jpeg'
      : encoded.startsWith('iVBOR')
        ? 'image/png'
        : encoded.startsWith('UklGR')
          ? 'image/webp'
          : undefined;
    if (!mime) throw new Error('Оберіть фото JPEG, PNG або WebP.');
    const receipt = await scanner.scan(requestId, encoded, mime);
    if (receipt.flags.includes('multiple_receipts')) throw new Error('Зробіть окреме фото кожного чека.');
    if (receipt.documentType === 'unreadable' || receipt.documentType === 'unrelated')
      throw new Error('Чек не вдалося прочитати. Спробуйте інше фото.');
    if (bankForm && receipt.documentType === 'payment') {
      throw new Error('Це підтвердження оплати. Для деталізації виберіть товарний чек.');
    }
    const key = await sourceHash(encoded);
    const id = await importId(family.id + '/photo:' + key, 0);
    const imported = expenses.find((row) => row.purchase?.photoKey === key || row.id === id);
    if (imported && (!bankForm || imported.id === bankForm.id || !imported.purchase || imported.purchase.monoKey)) {
      throw new Error('Цей чек уже є в журналі.');
    }
    if (imported && bankForm && !existingBank) setExistingBank(imported);
    setMerge(existingBank ? imported : undefined);
    const data: EditorData = {
      id,
      photoKey: key,
      date: receipt.date ?? '',
      currency: receipt.currency ?? '',
      total: receipt.total ?? '',
      note: '',
      merchant: receipt.merchant ?? '',
      category: 'other',
      lines: receipt.items.map((item) => ({
        name: item.name ?? '',
        amount: item.amount ?? '',
        category: knownCategory(item.category),
        subcategory: item.category === 'groceries' ? (knownSubcategory(item.subcategory) ?? '') : '',
        quantity: item.quantity ?? '',
        unit: item.unit ?? '',
      })),
    };
    const amount = parseMinor(data.total, data.currency);
    const matches =
      data.date && amount
        ? paymentCandidates(expenses, data.date, data.currency, amount).sort(
            (a, b) =>
              Number(b.purchase?.merchant.toLocaleLowerCase() === data.merchant.toLocaleLowerCase()) -
              Number(a.purchase?.merchant.toLocaleLowerCase() === data.merchant.toLocaleLowerCase()),
          )
        : [];
    if (receipt.documentType === 'payment' && matches.length) {
      throw new Error('Цей платіж уже є в журналі. Додайте до нього товарний чек.');
    }
    setCandidates(bankForm ? [] : matches);
    setDiscount(receipt.flags.includes('order_discount'));
    setBlocked(receipt.flags.includes('refund'));
    setAlert(
      receipt.flags.includes('refund')
        ? 'Розпізнано повернення. Перевірте документ окремо.'
        : receipt.documentType === 'payment'
          ? 'Це підтвердження платежу без переліку товарів.'
          : receipt.documentType === 'products'
            ? 'На фото видно товари. Вкажіть фактично сплачені суми.'
            : receipt.flags.includes('cropped') || receipt.flags.includes('ambiguous')
              ? 'Перевірте пропущені та нечіткі поля.'
              : '',
    );
    setReceiptData(data);
    if (bankForm) linkReceipt(data, imported && !existingBank ? { ...bankForm, id: imported.id } : bankForm);
    else {
      setReview(data);
      setVersion((value) => value + 1);
    }
  }

  async function selectPayment(entry: MonoEntry, account: MonoAccount) {
    const date = dateAt(entry.time, family.timeZone);
    const legacy = monoSource(account, entry);
    const key = await sourceHash(legacy.sourceKey);
    const id = await importId(family.id + '/' + legacy.sourceKey, 0);
    const accountCurrency = isoCode(account.currencyCode);
    const operationCurrency = isoCode(entry.currencyCode);
    const native = operationCurrency && Number.isSafeInteger(entry.operationAmount) && entry.operationAmount < 0;
    const currency = native ? operationCurrency : accountCurrency;
    if (!currency || !accountCurrency) throw new Error('Валюта рахунку не підтримується.');
    const amount = native ? -entry.operationAmount : -entry.amount;
    const row: EditorData = {
      id,
      date,
      currency,
      total: moneyText(amount, currency),
      merchant: entry.description.slice(0, 120),
      note: '',
      category: legacy.category,
      lines: [],
      monoKey: key,
      receiptRef: legacy.receiptRef,
      payment: { currency, originalMinor: amount, accountCurrency, accountMinor: -entry.amount },
    };
    let existing = expenses.find((item) => item.id === id || item.purchase?.monoKey === key);
    if (existing && !existing.purchase) {
      // Only upgrade an exact legacy import id. Preserve its already-booked EUR amount.
      const unitAmount = amount / 10 ** fractionDigits(currency);
      const old = existing;
      const eur = old.amountCents / 100;
      existing = {
        ...old,
        purchase: {
          merchant: row.merchant,
          currency,
          originalMinor: amount,
          monoKey: key,
          payment: row.payment,
          lines: [],
          rate:
            currency === 'EUR'
              ? null
              : { source: 'historical', eurPerUnit: (eur / unitAmount).toFixed(12), quotedAt: '', convertedAt: '' },
        },
      };
    }
    if (existing?.purchase?.photoKey) throw new Error('До цього платежу вже додано чек.');
    setExistingBank(existing);
    setBankForm(existing ? { ...editorFromExpense(existing), receiptRef: existing.receiptRef } : row);
    setReview(undefined);
    setReceiptData(undefined);
    setMerge(undefined);
    setCandidates([]);
    setAlert('');
    setDiscount(false);
    setBlocked(false);
    setVersion((value) => value + 1);
  }
  async function commit(result: EditorResult) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const current = editing ?? existingBank;
      const operationId = randomUUID();
      if (result.order.currency !== 'EUR' && !result.rate) {
        if (current) throw new Error('Підключіться до мережі, щоб змінити валютну покупку.');
        const draft: PurchaseDraft = {
          id: result.data.id,
          operationId,
          order: result.order,
          date: result.data.date,
          note: result.data.note,
          category: result.data.category,
          problem: result.deferred,
        };
        if (pendingDraft) await replaceDraft(pendingDraft, draft);
        else await saveDraft(draft);
      } else {
        const op = asOperation(result, operationId, current, merge && current ? merge.id : undefined);
        if (pendingDraft && !current) await finishDraft(pendingDraft, op);
        else await save(op);
      }
      onClose();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const visible =
    review ??
    (mode === 'mono' ? bankForm : undefined) ??
    (mode === 'manual' || editing || pendingDraft ? manual : undefined);
  const title = review
    ? 'Перевіримо чек'
    : visible
      ? editing || pendingDraft || existingBank ? 'Покупка' : 'Нова покупка'
      : mode === 'photo'
        ? 'Сканувати чек'
        : mode === 'mono'
          ? 'monobank'
          : 'Додати покупку';
  const fixed = bankForm?.payment;
  const suggested = allPayments
    ? expenses.filter((row) => row.purchase?.monoKey && !row.purchase?.photoKey)
    : candidates;
  return (
    <Sheet
      title={title}
      fullScreen={mode === 'photo' || Boolean(review)}
      allowSwipe={!busy && !visible}
      onClose={() => {
        if (!running.current) onClose();
      }}
    >
      {visible ? (
        <>
          {review &&
            !targetBank &&
            !bankForm?.payment &&
            (candidates.length > 0 || expenses.some((row) => row.purchase?.monoKey && !row.purchase?.photoKey)) && (
              <Panel tone="sage" style={{ gap: space[2] }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
                  <Art source={sourceArt.statement} size={56} />
                  <View style={{ flex: 1 }}>
                    <Text style={[type.bodyStrong, { color: c.onSecondaryContainer }]}>
                      {candidates.length ? 'Знайшли схоже списання в monobank' : 'Привʼязати до списання monobank?'}
                    </Text>
                    <Text style={[type.caption, { color: c.onSecondaryContainer }]}>Тоді покупка не задвоїться в журналі.</Text>
                  </View>
                </View>
                {suggested.slice(0, 30).map((row) => (
                  <ListItem
                    key={row.id}
                    title={row.purchase?.merchant || 'Платіж'}
                    meta={displayDate(row.spentOn, false)}
                    value={row.purchase ? formatMoney(row.purchase.originalMinor, row.purchase.currency) : undefined}
                    onPress={() => {
                      if (!receiptData) return;
                      setExistingBank(row);
                      const form = editorFromExpense(row);
                      setBankForm(form);
                      linkReceipt(receiptData, { ...form, receiptRef: row.receiptRef });
                    }}
                  />
                ))}
                <Action
                  variant="secondary"
                  text={allPayments ? 'Лише рекомендовані платежі' : 'Обрати інший платіж'}
                  onPress={() => setAllPayments(!allPayments)}
                />
              </Panel>
            )}
          {review && bankForm && receiptData && !targetBank && initialMode !== 'mono' && !entries && (
            <Action
              variant="secondary"
              text="Зберегти як окрему покупку"
              onPress={() => {
                setExistingBank(undefined);
                setBankForm(undefined);
                setReview(receiptData);
                setVersion((value) => value + 1);
              }}
            />
          )}
          {mode === 'mono' && bankForm && (
            <Action text="Додати фото чека" icon="camera-outline" onPress={() => setMode('photo')} />
          )}
          {mode === 'mono' && bankForm && !existingBank && (
            <View style={{ gap: space[2] }}>
              {expenses
                .filter(
                  (row) =>
                    row.purchase?.photoKey &&
                    !row.purchase.monoKey &&
                    row.purchase.currency === bankForm.currency &&
                    row.purchase.originalMinor === parseMinor(bankForm.total, bankForm.currency) &&
                    Math.abs(Date.parse(row.spentOn) - Date.parse(bankForm.date)) <= 3 * 86_400_000,
                )
                .map((row) => (
                  <ListItem
                    key={row.id}
                    title={'Приєднати чек: ' + (row.purchase?.merchant || 'без назви')}
                    meta={displayDate(row.spentOn, false)}
                    onPress={() => {
                      const form = editorFromExpense(row);
                      setExistingBank(row);
                      linkReceipt(form, { ...bankForm, id: row.id });
                    }}
                  />
                ))}
            </View>
          )}
          <PurchaseEditor
            key={version}
            initial={visible}
            today={today}
            online={online}
            existing={editing}
            bank={existingBank}
            expected={review ? fixed : undefined}
            image={review ? photo?.uri : undefined}
            alert={alert || pendingDraft?.problem}
            orderDiscount={discount}
            blocked={blocked}
            busy={busy}
            onSave={commit}
            focusAmount={focusAmount}
            onDelete={
              editing || pendingDraft
                ? () =>
                    void run(async () => {
                      if (editing) await save({ kind: 'delete', id: randomUUID(), expenseId: editing.id });
                      else if (pendingDraft) await discardDraft(pendingDraft);
                      onClose();
                    })
                : undefined
            }
          />
        </>
      ) : mode === 'photo' ? (
        <>
          <View style={{ alignItems: 'center', gap: space[2], paddingVertical: space[2] }}>
            <Art source={sourceArt.receipt} size={120} />
            <Text style={[type.body, { color: c.onSurfaceMuted, textAlign: 'center' }]}>
              Сфотографуйте чек цілком. Розпізнаємо позиції, категорії й підкатегорії.
            </Text>
          </View>
          <QuotaStatus scanner={scanner} />
          {bankForm && (
            <Text style={shared.body}>
              Платіж: {bankForm.merchant}, {bankForm.total} {bankForm.currency}
            </Text>
          )}
          <Action
            text="Сфотографувати"
            icon="camera-outline"
            disabled={busy}
            onPress={() => void run(() => pick(true))}
          />
          <Action
            text="Вибрати з галереї"
            icon="images-outline"
            variant="secondary"
            disabled={busy}
            onPress={() => void run(() => pick(false))}
          />
          {photo && (
            <>
              <Image
                source={{ uri: photo.uri }}
                resizeMode="contain"
                accessibilityLabel="Вибраний чек"
                style={{ height: 210, width: '100%' }}
              />
              <Text style={shared.body}>Фото буде надіслано в Groq для розпізнавання.</Text>
              <Action text="Розпізнати фото" disabled={!online} busy={busy} onPress={() => void run(analyze)} />
            </>
          )}
          {!bankForm && <Action text="Записати вручну" variant="secondary" onPress={() => setMode('manual')} />}
          {bankForm && !targetBank && (
            <Action text="Назад до платежу" variant="secondary" onPress={() => setMode('mono')} />
          )}
        </>
      ) : mode === 'mono' ? (
        entries && bankAccount ? (
          <>
            <Text style={shared.body}>Проведені списання за 30 днів</Text>
            {!entries.length && <Text style={shared.body}>Списань за цей період немає.</Text>}
            {entries.slice(0, count).map((entry) => (
              <ListItem
                key={entry.id}
                disabled={busy}
                title={entry.description}
                meta={displayDate(dateAt(entry.time, family.timeZone), false)}
                value={formatMoney(-entry.amount, isoCode(bankAccount.currencyCode) ?? 'UAH')}
                onPress={() => void run(() => selectPayment(entry, bankAccount))}
              />
            ))}
            {count < entries.length && (
              <Action text="Показати ще" variant="secondary" onPress={() => setCount(count + 20)} />
            )}
            {count >= entries.length && older && (
              <>
                <Text style={shared.body}>
                  monobank передає до 500 операцій за раз. Старіші можна завантажити не частіше ніж раз на хвилину.
                </Text>
                <Action
                  text="Завантажити старіші"
                  variant="secondary"
                  disabled={busy || !online}
                  onPress={() =>
                    void run(async () => {
                      const page = await monoEntries(token.trim(), bankAccount.id, older.to, older.from);
                      setEntries(mergeMonoEntries(entries, page.entries));
                      setOlder(page.olderTo ? { to: page.olderTo, from: older.from } : undefined);
                      setCount(count + 20);
                    })
                  }
                />
              </>
            )}
            <Action text="Інший рахунок" variant="secondary" onPress={() => setEntries(undefined)} />
          </>
        ) : accounts ? (
          <>
            <Text style={shared.body}>
              {accounts.length ? 'Оберіть рахунок' : 'Доступних рахунків немає.'}
            </Text>
            {accounts.map((item) => (
              <ListItem
                key={item.id}
                disabled={busy}
                title={[item.type, isoCode(item.currencyCode)].filter(Boolean).join(', ')}
                meta={item.maskedPan?.[0] ? 'Картка ' + item.maskedPan[0].slice(-4) : undefined}
                onPress={() =>
                  void run(async () => {
                    const page = await monoEntries(token.trim(), item.id);
                    setBankAccount(item);
                    setEntries(page.entries);
                    setOlder(page.olderTo ? { to: page.olderTo, from: page.from } : undefined);
                    setCount(20);
                  })
                }
              />
            ))}
            <Action text="Змінити токен" variant="secondary" disabled={busy} onPress={() => setAccounts(undefined)} />
          </>
        ) : (
          <>
            <View style={{ alignItems: 'center', gap: space[2], paddingVertical: space[2] }}>
              <Art source={sourceArt.statement} size={120} />
              <Text style={[type.body, { color: c.onSurfaceMuted, textAlign: 'center' }]}>
                Телефон завантажує виписку безпосередньо з monobank.
              </Text>
            </View>
            <Credential account={account} value={token} onChange={setToken} busy={busy} />
            <Action
              text="Завантажити рахунки"
              disabled={!token.trim() || !online}
              busy={busy}
              onPress={() => void run(async () => setAccounts(await monoAccounts(token.trim())))}
            />
          </>
        )
      ) : (
        <>
          <Action text="Ввести вручну" icon="create-outline" onPress={() => setMode('manual')} />
          <Action
            text="Фото або скриншот чека"
            icon="camera-outline"
            variant="secondary"
            onPress={() => setMode('photo')}
          />
          <Action text="Виписка monobank" icon="card-outline" variant="secondary" onPress={() => setMode('mono')} />
        </>
      )}
      {problem ? <ErrorText text={problem} /> : null}
    </Sheet>
  );
}
