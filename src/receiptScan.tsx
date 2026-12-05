import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import type { Receipt } from '../supabase/functions/_shared/receipt-v2';
import type { Quota } from '../supabase/functions/_shared/quota';
import { scanRequest } from './api';
import { capacityAt, formatCapacity, formatMoment, nextChange, nextIncrease } from './receiptQuota';
import { Icon, space, useShared } from './ui';

type Response = { quota?: Quota; receipt?: Receipt; code?: string };
/** The server's clock minus the phone's, measured when the answer arrived: schedule times are server times. */
type Shown = Quota & { clockOffset?: number };
export function useReceiptScan(available: boolean, familyId: string) {
  const [quota, setQuota] = useState<Shown>();
  const [offline, setOffline] = useState(false);
  const [problem, setProblem] = useState('');
  const cacheKey = 'receipt.quota.' + familyId;
  const latest = useRef('');
  const currentKey = useRef(cacheKey);
  useEffect(() => {
    let active = true;
    currentKey.current = cacheKey;
    latest.current = '';
    setQuota(undefined);
    void SecureStore.getItemAsync(cacheKey)
      .then((value) => {
        if (!active || !value) return;
        const cached = JSON.parse(value) as Shown;
        if (cached.updatedAt > latest.current) {
          latest.current = cached.updatedAt;
          setQuota(cached);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cacheKey]);
  const remember = useCallback(
    (value: Quota) => {
      // An answer started for another family (the key changed meanwhile) is dropped.
      if (cacheKey !== currentKey.current) return;
      setOffline(false);
      setProblem('');
      // Answers can arrive out of order: an older one neither replaces the shown forecast nor the cache.
      if (value.updatedAt <= latest.current) return;
      latest.current = value.updatedAt;
      const shown = { ...value, clockOffset: Date.parse(value.updatedAt) - Date.now() || 0 };
      setQuota(shown);
      // Keychain values stay small: the nearest schedule entries are enough for an offline estimate.
      const cached = { ...shown, schedule: value.schedule?.slice(0, 16) };
      void SecureStore.setItemAsync(cacheKey, JSON.stringify(cached)).catch(() => {});
    },
    [cacheKey],
  );
  const refresh = useCallback(async () => {
    if (!available) {
      setOffline(true);
      return;
    }
    try {
      const result = await scanRequest<Response>();
      if (result.quota) {
        remember(result.quota);
      } else {
        setOffline(true);
        setProblem(result.code === 'setup' ? 'Розпізнавання ще не підключено.' : 'Ліміт поки недоступний.');
      }
    } catch {
      setOffline(true);
    }
  }, [available, remember]);
  // The schedule moves the forecast on locally; the server is asked again when the app comes back to the
  // foreground and every few minutes, to see scans made on the other phone.
  useEffect(() => {
    void refresh();
    if (!available) return;
    const timer = setInterval(() => void refresh(), 300_000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [available, refresh]);

  async function scan(requestId: string, image: string, mime: string) {
    const result = await scanRequest<Response>({ requestId, image, mime });
    if (result.quota) {
      remember(result.quota);
    }
    if (result.receipt) return result.receipt;
    if (result.code === 'failed')
      throw new Error('Попередня спроба не завершилася. Виберіть фото ще раз, щоб повторити.');
    if (result.code === 'exhausted') throw new Error('Ліміт фото вичерпано. Перегляньте, коли він поновиться.');
    if (result.code === 'waiting' || result.code === 'processing' || result.code === 'limited')
      throw new Error('Зачекайте й повторіть запит.');
    if (result.code === 'setup') throw new Error('Розпізнавання ще не підключено.');
    if (result.code === 'image') throw new Error('Фото завелике або пошкоджене. Оберіть інше фото чи обріжте зайве.');
    if (result.code === 'auth') throw new Error('Увійдіть знову, щоб розпізнати чек.');
    if (result.code === 'family') throw new Error('Розпізнавання доступне лише для вашого сімейного журналу.');
    if (result.code === 'unavailable') throw new Error('Сервіс розпізнавання тимчасово недоступний. Спробуйте пізніше.');
    throw new Error('Не вдалося розпізнати фото. Спробуйте чіткіший знімок або введіть покупку вручну.');
  }
  return { quota, problem, offline: offline || !available, scan, refresh };
}
export type Scan = ReturnType<typeof useReceiptScan>;

export function QuotaStatus({ scanner, details = false }: { scanner: Scan; details?: boolean }) {
  const styles = useShared();

  const [open, setOpen] = useState(details);
  const [phoneNow, setNow] = useState(Date.now);
  const quota = scanner.quota;
  // Server time: a phone clock running ahead must not advance the schedule before the server does.
  const offset = quota?.clockOffset ?? 0;
  const now = phoneNow + offset;
  const retry = Math.max(0, Math.ceil(((quota?.retryUntil ? Date.parse(quota.retryUntil) : 0) - now) / 1000));
  // A short pause between scans counts down; a long one is a daily limit and is shown with its time.
  const pause = retry > 0 && retry <= 300;
  useEffect(() => {
    if (!pause) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [pause, quota?.retryUntil]);
  // A long pause becomes a countdown in its last five minutes.
  const countdownAt = quota?.retryUntil ? Date.parse(quota.retryUntil) - 300_000 : 0;
  useEffect(() => {
    const wait = countdownAt - (Date.now() + offset);
    if (!(wait > 0)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(wait + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [countdownAt, offset]);
  const change = quota && nextChange(quota, now);
  useEffect(() => {
    setNow(Date.now());
    if (!change) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, change - Date.now() - offset) + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [change, quota, offset]);
  const capacity = quota && capacityAt(quota, now);
  const increase = quota && nextIncrease(quota, now);
  const restored = quota?.blockedUntil ?? quota?.resetAt;
  const label = capacity
    ? capacity.low
      ? `Доступно ще ${formatCapacity(capacity)} фото`
      : pause
        ? 'Пауза між розпізнаваннями'
        : 'Ліміт фото вичерпано'
    : scanner.problem || 'Перевіряємо ліміт фото…';
  const recovery = !capacity
    ? ''
    : increase
      ? capacity.low
        ? `Наступне поповнення ${formatMoment(increase.at, now)}: +${increase.gain} фото.`
        : increase.gain === 1
          ? `Перше фото повернеться ${formatMoment(increase.at, now)}.`
          : `Перші фото повернуться ${formatMoment(increase.at, now)}.`
      : !capacity.low && !pause && restored && Date.parse(restored) > now
        ? `Ліміт поновиться ${formatMoment(Date.parse(restored), now)}.`
        : '';
  return (
    <View style={{ gap: space[2] }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={{ flexDirection: 'row', gap: space[2], alignItems: 'center', minHeight: 48 }}
      >
        <Icon name="scan-outline" size={20} />
        <Text style={[styles.label, { flex: 1 }]}>{label}</Text>
        <Icon name={open ? 'chevron-up' : 'information-circle-outline'} size={20} />
      </Pressable>
      {pause && !scanner.offline && <Text style={styles.body}>Спробуйте через {retry} с</Text>}
      {!!recovery && <Text style={styles.body}>{recovery}</Text>}
      {scanner.offline && (
        <Text style={styles.body}>
          {quota ? 'Без мережі. Показано останню оцінку.' : 'Підключіться до мережі, щоб перевірити ліміт.'}
        </Text>
      )}
      {open && quota && capacity && (
        <Text style={styles.body}>
          {capacity.low ? `У 9 випадках з 10 вийде не менше ${capacity.low} фото. ` : ''}
          Невдалі й довгі чеки витрачають більше. Ліміт спільний для родини й повертається частинами через
          24 години після кожного розпізнавання. Оновлено{' '}
          {new Date(quota.updatedAt).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}.
        </Text>
      )}
    </View>
  );
}
