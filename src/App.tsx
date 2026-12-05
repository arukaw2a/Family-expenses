import * as Clipboard from 'expo-clipboard';
import { openDatabaseAsync } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFonts } from 'expo-font';
import { Alert, AppState, Linking, Share, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { activeAccount, api, auth, errorMessage } from './api';
import type { Family } from './domain';
import { Journal } from './Journal';
import { LocalStore } from './localStore';
import { parseQuickExpense } from './quickExpense';
import type { QuickExpense } from './quickExpense';
import { Action, Art, ErrorText, Icon, Loading, makeStyles, radius, Sheet, space, type, useShared, usePalette, Wordmark } from './ui';
import { fontFiles } from './theme';
import { categoryArt } from './icons';
import { useConnection } from './useJournal';

// Apple sign-in needs an Apple Developer Program membership; add it back here once the iOS build ships.
const providers = [
  { id: 'google', label: 'Google', icon: 'logo-google' },
] as const;

let storePromise: Promise<LocalStore> | undefined;
function openStore() {
  storePromise ??= openDatabaseAsync('family-expenses.db')
    .then((db) => new LocalStore(db).initialize())
    .catch((error: unknown) => { storePromise = undefined; throw error; });
  return storePromise;
}

function Intro({ title, children }: { title: string; children: React.ReactNode }) {
  const shared = useShared();
  const styles = useLocalStyles();

  return <SafeAreaView style={shared.page}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.intro}>
      <Wordmark />
      <View style={styles.introTitleBox}>
        <View style={styles.introArt}>
          <Art source={categoryArt.groceries} size={64} />
          <Art source={categoryArt.home} size={64} />
          <Art source={categoryArt.cafe} size={64} />
        </View>
        <Text style={styles.introTitle} accessibilityRole="header">{title}</Text>
        <Text style={styles.introText}>Спільний журнал покупок для всієї родини: вручну, з виписки monobank або з фото чека.</Text>
      </View>
      {children}
    </ScrollView>
  </SafeAreaView>;
}

function SignIn({ resume = false, callbackError = '' }: { resume?: boolean; callbackError?: string }) {
  const shared = useShared();

  const [busy, setBusy] = useState<typeof providers[number]['id']>();
  const [error, setError] = useState('');
  async function signIn(provider: typeof providers[number]['id']) {
    if (busy) return;
    setBusy(provider);
    setError('');
    try {
      await auth.signIn(provider);
    } catch (issue) {
      setError(errorMessage(issue, 'Не вдалося увійти. Перевірте з’єднання та спробуйте ще раз.'));
    } finally {
      setBusy(undefined);
    }
  }

  return <>
    <Text style={shared.body}>{resume ? 'Увійдіть знову, щоб надіслати зміни родині.' : 'Увійдіть, щоб створити сімейний журнал або приєднатися за запрошенням.'}</Text>
    {providers.map((provider) => <Action
      key={provider.id} text={provider.label} icon={provider.icon} variant="secondary"
      busy={busy === provider.id} disabled={Boolean(busy) || !auth.configured} onPress={() => void signIn(provider.id)}
    />)}
    {!auth.configured && <ErrorText text="Підключення до Supabase ще не налаштовано. Додайте URL проєкту й публічний ключ у .env." />}
    {error || callbackError ? <ErrorText text={error || callbackError} /> : null}
  </>;
}

function FamilySetup({ onEnter, online, onSignOut }: {
  onEnter: (family: Family, created: boolean) => Promise<void>; online: boolean; onSignOut: () => Promise<void>;
}) {
  const shared = useShared();
  const styles = useLocalStyles();
  const color = usePalette();

  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState<'create' | 'join'>();
  const [error, setError] = useState('');
  const code = invite.replace(/[-\s]/g, '');

  async function enter(kind: 'create' | 'join') {
    if (busy) return;
    if (kind === 'join' && !/^[0-9A-F]{12}$/i.test(code)) {
      setError('Введіть 12 символів коду запрошення.');
      return;
    }
    setBusy(kind);
    setError('');
    try {
      const family = kind === 'create'
        ? await api.createFamily(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
        : await api.joinFamily(code);
      await onEnter(family, kind === 'create');
    } catch (issue) {
      setError(errorMessage(issue, 'Не вдалося підключитися до журналу. Спробуйте ще раз.'));
    } finally {
      setBusy(undefined);
    }
  }

  return <Intro title="Сімейний журнал">
    <View style={styles.setupCard}>
      <Text style={shared.body}>Створіть спільний журнал і запросіть родину.</Text>
      <Action text="Створити журнал" icon="add" busy={busy === 'create'} disabled={!online || Boolean(busy)} onPress={() => void enter('create')} />
    </View>
    <View style={styles.setupCard}>
      <Text style={shared.label}>Код запрошення</Text>
      <TextInput
        accessibilityLabel="Код запрошення" value={invite} onChangeText={setInvite} autoCapitalize="characters"
        maxLength={24} autoCorrect={false} placeholder="XXXX-XXXX-XXXX" placeholderTextColor={color.onSurfaceMuted} style={shared.input}
      />
      <Action text="Приєднатися" variant="secondary" busy={busy === 'join'} disabled={!online || Boolean(busy)} onPress={() => void enter('join')} />
    </View>
    {!online && <Text style={shared.body}>Для підключення до журналу потрібен інтернет.</Text>}
    <Action text="Вийти з облікового запису" variant="secondary" disabled={Boolean(busy)}
      onPress={() => void onSignOut().catch(() => setError('Не вдалося вийти з облікового запису.'))} />
    {error ? <ErrorText text={error} /> : null}
  </Intro>;
}

function FamilySheet({ online, authenticated, onClose, onSignOut, onJoin }: {
  online: boolean; authenticated: boolean; onClose: () => void; onSignOut: () => Promise<void>;
  onJoin: (code: string) => Promise<void>;
}) {
  const shared = useShared();
  const styles = useLocalStyles();
  const color = usePalette();

  const [invitation, setInvitation] = useState<{ code: string; expiresAt: string }>();
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');

  async function join() {
    const code = joinCode.replace(/[-\s]/g, '');
    if (!/^[0-9A-F]{12}$/i.test(code)) {
      setJoinError('Введіть 12 символів коду запрошення.');
      return;
    }
    setJoining(true);
    setJoinError('');
    try {
      await onJoin(code);
    } catch (issue) {
      setJoinError(errorMessage(issue, 'Не вдалося приєднатися. Перевірте з’єднання та спробуйте ще раз.'));
    } finally {
      setJoining(false);
    }
  }

  const fetchInvitation = useCallback(async (rotate: boolean) => {
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      setInvitation(await api.invitation(rotate));
    } catch {
      setError('Не вдалося отримати запрошення. Перевірте з’єднання.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (online && authenticated) void fetchInvitation(false);
  }, [online, authenticated, fetchInvitation]);

  async function copyInvitation(code: string) {
    try {
      if (!(await Clipboard.setStringAsync(code))) throw new Error('Clipboard unavailable');
      setCopied(true);
    } catch {
      setError('Не вдалося скопіювати код.');
    }
  }

  async function shareInvitation(code: string) {
    try {
      await Share.share({ message: 'Увійдіть у застосунок «Сімейні витрати» й введіть код запрошення ' + code + '.' });
    } catch {
      setError('Не вдалося відкрити меню поширення.');
    }
  }

  function signOut() {
    Alert.alert('Вийти з облікового запису?', 'Ненадіслані зміни будуть доступні після входу в цей обліковий запис на тому самому телефоні.', [
      { text: 'Скасувати', style: 'cancel' },
      { text: 'Вийти', style: 'destructive', onPress: () => {
        setSigningOut(true);
        void onSignOut().catch(() => {
          setError('Не вдалося вийти. Перевірте з’єднання та спробуйте ще раз.');
          setSigningOut(false);
        });
      } },
    ]);
  }

  const expires = invitation && new Date(invitation.expiresAt);
  const valid = expires && expires.getTime() > Date.now();
  return <Sheet title="Сімейний журнал" onClose={onClose}>
    {!authenticated && <SignIn resume />}
    <View style={styles.setupCard}>
      <Text style={styles.cardTitle}>Запросити родину</Text>
      <Text style={shared.body}>Учасник входить у застосунок на своєму телефоні та вводить код.</Text>
      {invitation && valid ? <>
        <Text selectable style={styles.code}>{invitation.code}</Text>
        <Text style={shared.body}>Код дійсний до {expires.toLocaleString('uk-UA', { dateStyle: 'medium', timeStyle: 'short' })}.</Text>
        <Action text={copied ? 'Код скопійовано' : 'Скопіювати код'} icon="copy-outline" variant="secondary" onPress={() => void copyInvitation(invitation.code)} />
        <Action text="Поділитися" icon="share-outline" variant="secondary" onPress={() => void shareInvitation(invitation.code)} />
      </> : null}
      {!online && <Text style={shared.body}>Щоб отримати код, потрібен інтернет.</Text>}
      <Action text={invitation && valid ? 'Отримати новий код' : 'Отримати код'} variant="secondary"
        busy={busy} disabled={!online || !authenticated}
        onPress={() => {
          if (!invitation || !valid) {
            void fetchInvitation(false);
            return;
          }
          Alert.alert('Оновити код?', 'Попередній код перестане діяти.', [
            { text: 'Скасувати', style: 'cancel' },
            { text: 'Оновити', onPress: () => void fetchInvitation(true) },
          ]);
        }}
      />
    </View>
    {error ? <ErrorText text={error} /> : null}
    <View style={styles.setupCard}>
      <Text style={styles.cardTitle}>Приєднатися до іншого журналу</Text>
      <Text style={shared.body}>Якщо журнал створено помилково, введіть код запрошення родини. Перейти можна, доки в журналі немає записів та інших учасників.</Text>
      <TextInput
        accessibilityLabel="Код запрошення" value={joinCode} onChangeText={setJoinCode} autoCapitalize="characters"
        maxLength={24} autoCorrect={false} placeholder="XXXX-XXXX-XXXX" placeholderTextColor={color.onSurfaceMuted} style={shared.input}
      />
      <Action text="Приєднатися" variant="secondary" busy={joining} disabled={!online || !authenticated || joining}
        onPress={() => void join()} />
      {joinError ? <ErrorText text={joinError} /> : null}
    </View>
    <Action text="Вийти з облікового запису" icon="log-out-outline" variant="danger" busy={signingOut} onPress={signOut} />
  </Sheet>;
}

function Workspace({ store, account, authenticated, onSignOut, quickExpense, consumeQuickExpense }: {
  store: LocalStore; account: string; authenticated: boolean; onSignOut: () => Promise<void>;
  quickExpense: QuickExpense | null; consumeQuickExpense: (request: QuickExpense) => void;
}) {
  const shared = useShared();

  const { online, foreground } = useConnection();
  const [family, setFamily] = useState<Family | null | undefined>();
  const [familySheet, showFamilySheet] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  const enterFamily = useCallback(async (value: Family, created: boolean) => {
    await store.setFamily(account, value);
    setFamily(value);
    if (created && !quickExpense) showFamilySheet(true);
  }, [account, store, quickExpense]);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const cached = await store.getFamily(account);
        if (cancelled) return;
        if (cached) {
          setFamily(cached);
          setError('');
          // Refresh details such as the creation date; a failure here keeps the cached journal.
          if (online && authenticated) {
            const remote = await api.getFamily().catch(() => undefined);
            // The account joined another journal on a different phone: follow the server, or this phone
            // would keep syncing a journal it no longer belongs to.
            if (!cancelled && remote && remote.id !== cached.id) {
              await store.setFamily(account, remote);
              if (!cancelled) setFamily(remote);
              return;
            }
            if (!cancelled && remote?.id === cached.id && remote.createdOn !== cached.createdOn) {
              await store.setFamily(account, remote);
              if (!cancelled) setFamily(remote);
            }
          }
          return;
        }
        if (!online || !authenticated) return;
        const remote = await api.getFamily();
        if (cancelled) return;
        if (remote) await store.setFamily(account, remote);
        if (!cancelled) {
          setFamily(remote);
          setError('');
        }
      } catch {
        if (!cancelled) setError('Не вдалося відкрити сімейний журнал.');
      }
    }
    void restore();
    return () => { cancelled = true; };
  }, [store, account, online, authenticated, retry]);

  async function joinAnother(code: string) {
    if (!family) return;
    // The server only allows leaving an empty journal; also keep changes not yet sent from this phone.
    const local = await store.readJournal(account, family.id);
    if (local.expenses.length || local.pendingCount) {
      throw new Error('already_member');
    }
    const next = await api.joinFamily(code);
    showFamilySheet(false);
    await enterFamily(next, false);
  }

  if (family) return <>
    <Journal key={family.id} store={store} account={account} family={family}
      online={online} foreground={foreground} authenticated={authenticated} openFamily={() => showFamilySheet(true)}
      quickExpense={familySheet ? null : quickExpense} consumeQuickExpense={consumeQuickExpense} />
    {familySheet && <FamilySheet online={online} authenticated={authenticated} onClose={() => showFamilySheet(false)}
      onSignOut={onSignOut} onJoin={joinAnother} />}
  </>;

  if (error || !online || !authenticated) return <Intro title="Сімейний журнал">
    {error ? <ErrorText text={error} /> : null}
    {!online && <Text style={shared.body}>Підключіться до інтернету, щоб відкрити сімейний журнал на цьому телефоні.</Text>}
    {!authenticated && online && <SignIn resume />}
    {error && online && <Action text="Спробувати ще раз" onPress={() => setRetry(retry + 1)} />}
    <Action text="Вийти з облікового запису" variant="secondary" onPress={() => void onSignOut().catch(() => setError('Не вдалося вийти з облікового запису.'))} />
  </Intro>;
  if (family === undefined) return <Loading />;
  return <FamilySetup onEnter={enterFamily} online={online} onSignOut={onSignOut} />;
}

function Root() {


  const [store, setStore] = useState<LocalStore>();
  const [cachedAccount, setCachedAccount] = useState<string | null | undefined>();
  const [liveAccount, setLiveAccount] = useState<string | null | undefined>();
  const [problem, setProblem] = useState('');
  const [callbackError, setCallbackError] = useState('');
  const [retry, setRetry] = useState(0);
  const [quickExpense, setQuickExpense] = useState<QuickExpense | null>(null);
  const sawSession = useRef(false);

  const consumeQuickExpense = useCallback((request: QuickExpense) => {
    setQuickExpense((current) => current === request ? null : current);
  }, []);

  useEffect(() => {
    if (!auth.configured) return;
    const subscription = auth.listen((_, session) => {
      const account = session?.user.id ?? null;
      setLiveAccount(account);
      if (account) {
        sawSession.current = true;
        setCachedAccount(account);
        void activeAccount.save(account).catch(() => {
          setCallbackError('Не вдалося зберегти сеанс для роботи без інтернету.');
        });
      }
    });
    let active = true;
    let receivedQuickEvent = false;
    let lastQuick: { url: string; time: number } | undefined;
    async function route(url: string, initial: boolean) {
      if (!active) return;
      const request = parseQuickExpense(url);
      if (request) {
        if (initial && receivedQuickEvent) return;
        if (!initial) receivedQuickEvent = true;
        const now = Date.now();
        if (lastQuick?.url === url && now - lastQuick.time < 750) return;
        lastQuick = { url, time: now };
        setQuickExpense(request);
        return;
      }
      await auth.completeSignIn(url);
    }
    function handleCallbackError() {
      if (active) setCallbackError('Не вдалося завершити вхід. Спробуйте ще раз.');
    }
    const links = Linking.addEventListener('url', ({ url }) => void route(url, false).catch(handleCallbackError));
    void Linking.getInitialURL().then((url) => {
      if (url) return route(url, true);
    }).catch(handleCallbackError);
    if (AppState.currentState === 'active') void auth.start();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void auth.start();
      else void auth.stop();
    });
    return () => {
      active = false;
      links.remove();
      subscription.unsubscribe();
      listener.remove();
      void auth.stop();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initialize = async () => {
      setProblem('');
      try {
        const [db, account] = await Promise.all([openStore(), activeAccount.read()]);
        if (cancelled) return;
        setStore(db);
        if (!sawSession.current) setCachedAccount(account);
      } catch {
        if (!cancelled) setProblem('Не вдалося відкрити дані на цьому телефоні.');
      }
    };
    void initialize();
    return () => { cancelled = true; };
  }, [retry]);

  async function signOut() {
    await auth.signOut();
    sawSession.current = true;
    setCachedAccount(null);
    setLiveAccount(null);
    setQuickExpense(null);
  }

  if (!auth.configured) return <Intro title="Сімейні витрати"><SignIn /></Intro>;
  if (problem) return <Intro title="Сімейні витрати">
    <ErrorText text={problem} />
    <Action text="Спробувати ще раз" onPress={() => setRetry(retry + 1)} />
  </Intro>;
  if (!store || (cachedAccount === undefined && !liveAccount)) return <Loading />;

  const account = liveAccount ?? cachedAccount;
  if (!account && liveAccount === undefined) return <Loading />;
  if (!account) return <Intro title="Сімейні витрати"><SignIn callbackError={callbackError} /></Intro>;
  return <Workspace key={account} store={store} account={account} authenticated={Boolean(liveAccount)} onSignOut={signOut}
    quickExpense={quickExpense} consumeQuickExpense={consumeQuickExpense} />;
}

export default function App() {
  // Without the fonts the app still works in the system font, so a failed load does not block it.
  const [loaded, failed] = useFonts(fontFiles);
  return <SafeAreaProvider>
    <StatusBar barStyle="dark-content" />
    {loaded || failed ? <Root /> : null}
  </SafeAreaProvider>;
}

const useLocalStyles = makeStyles((c) => StyleSheet.create({
  intro: { width: '100%', maxWidth: 500, alignSelf: 'center', padding: space[6], paddingTop: space[5], gap: space[4], flexGrow: 1 },
  introTitleBox: {
    marginTop: space[4], paddingVertical: space[6], paddingHorizontal: space[5], borderRadius: radius.hero,
    backgroundColor: c.inverseSurface, gap: space[2],
  },
  introArt: { flexDirection: 'row', gap: space[2], marginBottom: space[2] },
  introTitle: { ...type.display, color: c.onInverseSurface },
  introText: { ...type.body, color: c.onInverseSurfaceMuted },
  setupCard: { backgroundColor: c.surface, borderRadius: radius.xl, padding: space[4], gap: space[3], borderBottomWidth: 1, borderColor: c.outlineVariant },
  cardTitle: { ...type.title, color: c.onSurface },
  code: {
    ...type.headline, letterSpacing: 1.5, textAlign: 'center', color: c.onPrimaryContainer, padding: space[4],
    backgroundColor: c.primaryContainer, borderRadius: radius.md, fontVariant: ['tabular-nums'],
  },
}));
