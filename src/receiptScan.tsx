import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Receipt } from '../supabase/functions/_shared/receipt-v2';
import type { Quota } from '../supabase/functions/_shared/quota';
import { scanRequest } from './api';
import { Icon, space, useShared } from './ui';

type Response = { quota?: Quota; receipt?: Receipt; code?: string };
export function useReceiptScan(available: boolean, familyId: string) {
  const [quota, setQuota] = useState<Quota>();
  const [offline, setOffline] = useState(false);
  const [problem, setProblem] = useState('');
  const cacheKey = 'receipt.quota.' + familyId;
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(cacheKey)
      .then((value) => {
        if (active && value) setQuota((current) => current ?? (JSON.parse(value) as Quota));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cacheKey]);
  const remember = useCallback(
    (value: Quota) => {
      setQuota((current) => (current && current.updatedAt > value.updatedAt ? current : value));
      void SecureStore.setItemAsync(cacheKey, JSON.stringify(value)).catch(() => {});
      setOffline(false);
      setProblem('');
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
  useEffect(() => {
    void refresh();
    if (!available) return;
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [available, refresh]);

  async function scan(requestId: string, image: string, mime: string) {
    const result = await scanRequest<Response>({ requestId, image, mime });
    if (result.quota) {
      remember(result.quota);
    }
    if (result.receipt) return result.receipt;
    if (result.code === 'failed')
      throw new Error('Попередня спроба не завершилася. Виберіть фото ще раз, щоб повторити.');
    if (result.code === 'exhausted') throw new Error('Сьогоднішній ліміт фото вичерпано.');
    if (result.code === 'waiting' || result.code === 'processing' || result.code === 'limited')
      throw new Error('Зачекайте й повторіть запит.');
    if (result.code === 'setup') throw new Error('Розпізнавання ще не підключено.');
    throw new Error('Не вдалося розпізнати фото. Спробуйте чіткіший знімок або введіть покупку вручну.');
  }
  return { quota, problem, offline: offline || !available, scan, refresh };
}
export type Scan = ReturnType<typeof useReceiptScan>;

export function QuotaStatus({ scanner, details = false }: { scanner: Scan; details?: boolean }) {
  const styles = useShared();

  const [open, setOpen] = useState(details);
  const [now, setNow] = useState(Date.now);
  const quota = scanner.quota;
  const retry = Math.max(0, Math.ceil(((quota?.retryUntil ? Date.parse(quota.retryUntil) : 0) - now) / 1000));
  useEffect(() => {
    if (!quota?.retryUntil) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [quota?.retryUntil]);
  const label = quota
    ? quota.photos
      ? `≈ ${quota.photos} фото доступно сьогодні для родини`
      : retry > 0
        ? 'Пауза між розпізнаваннями'
        : 'Сьогоднішній ліміт фото вичерпано'
    : scanner.problem || 'Перевіряємо ліміт фото…';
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
      {retry > 0 && !scanner.offline && <Text style={styles.body}>Спробуйте через {retry} с</Text>}
      {scanner.offline && (
        <Text style={styles.body}>
          {quota ? 'Без мережі. Показано останню оцінку.' : 'Підключіться до мережі, щоб перевірити ліміт.'}
        </Text>
      )}
      {open && quota && (
        <Text style={styles.body}>
          Оцінка на найближчі 24 години, оновлено{' '}
          {new Date(quota.updatedAt).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}. Після перших
          сканувань число уточнюється за фактичною вартістю фото. Довгі чеки витрачають більше.
        </Text>
      )}
    </View>
  );
}
