import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import type { AccessibilityRole, PressableProps, StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Category } from './domain';
import { alpha, makeStyles, opacity, radius, size, space, type, usePalette } from './theme';
import type { Palette } from './theme';

export { alpha, makeStyles, radius, size, space, type, usePalette } from './theme';
export type { Palette } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export function Icon({ name, size: iconSize = size.icon, tint }: { name: IconName; size?: number; tint?: string }) {
  const c = usePalette();
  return <Ionicons name={name} size={iconSize} color={tint ?? c.onSurface} />;
}

export const categoryIcons: Record<Category, IconName> = {
  groceries: 'basket-outline',
  home: 'home-outline',
  transport: 'bus-outline',
  leisure: 'sparkles-outline',
  other: 'grid-outline',
};

export function CategoryIcon({ category }: { category: Category }) {
  const c = usePalette();
  return <View style={[shared.tile, { backgroundColor: c.category[category] }]}>
    <Icon name={categoryIcons[category]} size={size.iconSmall} />
  </View>;
}

export function Wordmark() {
  const c = usePalette();
  return <View style={shared.brand}>
    <View style={[shared.brandMark, { backgroundColor: c.primary }]}>
      <Icon name="wallet-outline" size={size.icon} tint={c.onPrimary} />
    </View>
    <Text style={[type.title, { flexShrink: 1, color: c.onSurface }]}>Сімейні витрати</Text>
  </View>;
}

/**
 * Pressed feedback as a state layer in the content colour, never a dimmed control.
 * Android draws the ripple; elsewhere a 12% overlay sits under the content.
 */
function StatePressable({ tint, children, style, ...props }: Omit<PressableProps, 'children' | 'style'> & {
  tint: string; children: ReactNode; style: StyleProp<ViewStyle>;
}) {
  return <Pressable
    {...props}
    android_ripple={props.disabled ? undefined : { color: alpha(tint, opacity.pressed) }}
    style={[style, { overflow: 'hidden' }]}
  >
    {({ pressed }) => <>
      {pressed && Platform.OS !== 'android' &&
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: alpha(tint, opacity.pressed) }]} />}
      {children}
    </>}
  </Pressable>;
}

export type ActionVariant = 'primary' | 'secondary' | 'danger';
export function Action({
  text, onPress, icon, variant = 'primary', busy = false, disabled = false, style,
}: {
  text: string; onPress: () => void; icon?: IconName; variant?: ActionVariant;
  busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const off = disabled && !busy;
  const tint = off ? alpha(c.onSurface, opacity.disabledContent)
    : variant === 'primary' ? c.onPrimary : variant === 'danger' ? c.error : c.onSurface;
  const look: ViewStyle = off
    ? { backgroundColor: alpha(c.onSurface, opacity.disabledContainer) }
    : variant === 'primary'
      ? { backgroundColor: c.primary }
      : { backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline };
  return <StatePressable
    accessibilityRole="button"
    accessibilityState={{ disabled: disabled || busy, busy }}
    disabled={disabled || busy}
    onPress={onPress}
    tint={tint}
    style={[shared.action, look, style]}
  >
    {busy ? <ActivityIndicator color={tint} /> : icon && <Icon name={icon} tint={tint} />}
    <Text style={[type.bodyStrong, shared.actionText, { color: tint }]}>{text}</Text>
  </StatePressable>;
}

export function IconAction({ name, label, onPress, disabled = false, plain = false }: {
  name: IconName; label: string; onPress: () => void; disabled?: boolean; plain?: boolean;
}) {
  const c = usePalette();
  const tint = disabled ? alpha(c.onSurface, opacity.disabledContent) : c.onSurface;
  return <StatePressable
    accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress} tint={c.onSurface}
    style={[shared.iconAction, !plain && {
      backgroundColor: c.surface, borderWidth: 1,
      borderColor: disabled ? alpha(c.onSurface, opacity.disabledContainer) : c.outline,
    }]}
  >
    <Icon name={name} tint={tint} />
  </StatePressable>;
}

/** One choice of a group (period, category, unit) or a filter toggle. Selected is never colour alone. */
export function Chip({
  label, selected, onPress, leading, trailing, role = 'radio', accessibilityLabel,
}: {
  label: string; selected: boolean; onPress: () => void; leading?: ReactNode; trailing?: IconName;
  role?: 'radio' | 'button'; accessibilityLabel?: string;
}) {
  const c = usePalette();
  const state = role === 'radio' ? { checked: selected } : { selected };
  return <StatePressable
    accessibilityRole={role as AccessibilityRole} accessibilityState={state} accessibilityLabel={accessibilityLabel}
    onPress={onPress} tint={c.onSurface}
    style={[shared.chip, leading ? { paddingLeft: space[1] } : selected && !trailing ? { paddingLeft: space[3] } : null,
      selected
        ? { backgroundColor: c.primaryContainer, borderWidth: 2, borderColor: c.primary }
        : { backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline }]}
  >
    {selected && !leading && !trailing && <Icon name="checkmark" size={size.iconSmall} tint={c.primary} />}
    {leading}
    <Text style={[type.label, { color: selected ? c.onPrimaryContainer : c.onSurface }]}>{label}</Text>
    {selected && leading && !trailing && <Icon name="checkmark" size={size.iconSmall} tint={c.primary} />}
    {trailing && <Icon name={trailing} size={size.iconSmall} tint={c.onSurface} />}
  </StatePressable>;
}

export function Panel({ children, tone = 'default', style }: {
  children: ReactNode; tone?: 'default' | 'accent' | 'warning'; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const backgroundColor = tone === 'accent' ? c.primaryContainer : tone === 'warning' ? c.warningContainer : c.surface;
  return <View style={[shared.panel, { backgroundColor }, style]}>{children}</View>;
}

/** Budget scale: a share from 0 to 1; overspending also says so in words next to it. */
export function ProgressBar({ value, over = false, label, onSurface = false }: {
  value: number; over?: boolean; label: string; onSurface?: boolean;
}) {
  const c = usePalette();
  const share = Math.max(0, Math.min(1, value));
  return <View
    accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}
    style={[shared.track, { backgroundColor: onSurface ? c.surfaceDim : c.surface }]}
  >
    <View style={[shared.fill, { width: `${share * 100}%`, backgroundColor: over ? c.error : c.primary }]} />
  </View>;
}

export function FAB({ label, icon, onPress, extended = true, style }: {
  label: string; icon: IconName; onPress: () => void; extended?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  return <StatePressable
    accessibilityRole="button" accessibilityLabel={label} onPress={onPress} tint={c.onPrimary}
    style={[shared.fab, { backgroundColor: c.primary, shadowColor: c.dark ? '#000000' : '#17201F' },
      extended ? { paddingLeft: space[4], paddingRight: space[5] } : { width: size.fab }, style]}
  >
    <Icon name={icon} tint={c.onPrimary} />
    {extended && <Text style={[type.bodyStrong, { fontWeight: '700', color: c.onPrimary }]}>{label}</Text>}
  </StatePressable>;
}

/** A short confirmation over the content, with one optional action. The caller decides when it goes. */
export function Snackbar({ message, action, bottom = space[4] }: {
  message: string; action?: { label: string; onPress: () => void }; bottom?: number;
}) {
  const c = usePalette();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
  return <View
    accessibilityLiveRegion="polite"
    style={[shared.snackbar, { bottom, backgroundColor: c.inverseSurface, shadowColor: c.dark ? '#000000' : '#17201F' }]}
  >
    <Text style={[type.label, { flex: 1, fontWeight: '400', color: c.onInverseSurface, paddingVertical: space[2] }]}>
      {message}
    </Text>
    {action && <Pressable
      accessibilityRole="button" onPress={action.onPress}
      android_ripple={{ color: alpha(c.inversePrimary, opacity.pressed) }}
      style={shared.snackbarAction}
    >
      <Text style={[type.label, { fontWeight: '700', color: c.inversePrimary }]}>{action.label}</Text>
    </Pressable>}
  </View>;
}

export type NavItem<K extends string> = { key: K; label: string; icon: IconName; selectedIcon: IconName };
export function NavigationBar<K extends string>({ items, value, onSelect }: {
  items: NavItem<K>[]; value: K; onSelect: (key: K) => void;
}) {
  const c = usePalette();
  return <View accessibilityRole="tablist" style={[shared.nav, { backgroundColor: c.surface, borderColor: c.outlineVariant }]}>
    {items.map((item) => {
      const selected = item.key === value;
      return <Pressable
        key={item.key} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={item.label}
        onPress={() => onSelect(item.key)} style={shared.navItem}
      >
        <View style={[shared.navPill, selected && { backgroundColor: c.primaryContainer }]}>
          <Icon name={selected ? item.selectedIcon : item.icon} tint={selected ? c.onPrimaryContainer : c.onSurfaceMuted} />
        </View>
        <Text style={[type.caption, selected
          ? { color: c.onSurface, fontWeight: '700' }
          : { color: c.onSurfaceMuted }]}>{item.label}</Text>
      </Pressable>;
    })}
  </View>;
}

/** A row that opens or picks something: a payment, an account, a draft. Title, a quiet second line, a value. */
export function ListItem({ title, meta, value, leading, onPress, disabled = false, tone = 'default' }: {
  title: string; meta?: string; value?: string; leading?: ReactNode; onPress: () => void; disabled?: boolean;
  tone?: 'default' | 'warning';
}) {
  const c = usePalette();
  return <StatePressable
    accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} tint={c.onSurface}
    style={[shared.listItem, {
      backgroundColor: tone === 'warning' ? c.warningContainer : c.surface,
      borderColor: tone === 'warning' ? c.warningContainer : c.outline,
      opacity: disabled ? opacity.disabledContent : 1,
    }]}
  >
    {leading}
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[type.bodyStrong, { color: c.onSurface }]} numberOfLines={2}>{title}</Text>
      {!!meta && <Text style={[type.caption, { color: tone === 'warning' ? c.onWarningContainer : c.onSurfaceMuted }]}>{meta}</Text>}
    </View>
    {!!value && <Text style={[type.amountRow, { color: c.onSurface }]}>{value}</Text>}
  </StatePressable>;
}

export function Sheet({ title, onClose, onShow, fullScreen, allowSwipe, children }: {
  title: string; onClose: () => void; onShow?: () => void; fullScreen?: boolean; allowSwipe?: boolean; children: ReactNode;
}) {
  const s = useShared();
  const [reduce,setReduce] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {if (active) setReduce(value);});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged',setReduce);
    return () => {active=false; subscription.remove();};
  },[]);
  return <Modal animationType={reduce ? 'none' : 'slide'} presentationStyle={Platform.OS === 'ios' && !fullScreen ? 'pageSheet' : 'fullScreen'}
    allowSwipeDismissal={allowSwipe ?? false} onRequestClose={onClose} onShow={onShow}>
    <SafeAreaView style={s.page}>
      <View style={shared.sheetHeader}>
        <Text style={s.sheetTitle} accessibilityRole="header">{title}</Text>
        <IconAction name="close" label="Закрити" onPress={onClose} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={shared.sheetContent}>
        {children}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export function Loading() {
  const s = useShared();
  const c = usePalette();
  return <SafeAreaView style={s.loading}>
    <ActivityIndicator size="large" color={c.primary} accessibilityLabel="Завантаження" />
  </SafeAreaView>;
}

export function ErrorText({ text }: { text: string }) {
  const s = useShared();
  const c = usePalette();
  return <View accessibilityRole="alert" style={shared.errorRow}>
    <Icon name="alert-circle-outline" size={size.iconSmall} tint={c.error} />
    <Text style={s.error}>{text}</Text>
  </View>;
}

/** Theme-independent geometry. */
const shared = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: space[3], flexShrink: 1 },
  brandMark: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  tile: { width: size.categoryTile, height: size.categoryTile, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  action: {
    minHeight: size.control, borderRadius: radius.md, paddingVertical: space[3], paddingHorizontal: space[5],
    alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space[2],
  },
  actionText: { flexShrink: 1, fontWeight: '700', textAlign: 'center' },
  iconAction: {
    width: size.targetMin, height: size.targetMin, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center',
  },
  chip: {
    minHeight: size.targetMin, borderRadius: radius.sm, paddingHorizontal: space[4],
    flexDirection: 'row', alignItems: 'center', gap: space[2],
  },
  panel: { borderRadius: radius.lg, padding: space[4], gap: space[2] },
  track: { height: size.progress, borderRadius: radius.full, overflow: 'hidden' },
  fill: { height: size.progress, borderRadius: radius.full },
  fab: {
    position: 'absolute', right: space[4], height: size.fab, borderRadius: radius.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[2],
    elevation: 6, shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
  },
  snackbar: {
    position: 'absolute', left: space[4], right: space[4], minHeight: size.targetMin, borderRadius: radius.sm,
    flexDirection: 'row', alignItems: 'center', gap: space[2], paddingLeft: space[4], paddingRight: space[1],
    paddingVertical: space[1], elevation: 6, shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
  },
  snackbarAction: { minHeight: size.targetMin, paddingHorizontal: space[3], justifyContent: 'center', borderRadius: radius.sm },
  nav: { flexDirection: 'row', minHeight: size.nav, borderTopWidth: 1, paddingTop: space[3], paddingBottom: space[4] },
  navItem: { flex: 1, minHeight: size.targetMin, alignItems: 'center', gap: space[1] },
  navPill: { width: 64, height: 32, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  listItem: {
    minHeight: 64, borderRadius: radius.md, borderWidth: 1, paddingVertical: space[3], paddingHorizontal: space[4],
    flexDirection: 'row', alignItems: 'center', gap: space[3],
  },
  sheetHeader: { paddingHorizontal: space[5], paddingVertical: space[3], flexDirection: 'row', alignItems: 'center', gap: space[3] },
  sheetContent: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: space[5], paddingBottom: 36, gap: space[4] },
  errorRow: { flexDirection: 'row', gap: space[2], alignItems: 'flex-start' },
});

/** Shared text and surface styles, per theme. */
export const useShared = makeStyles((c: Palette) => StyleSheet.create({
  page: { flex: 1, backgroundColor: c.background },
  loading: { flex: 1, justifyContent: 'center', backgroundColor: c.background },
  sheetTitle: { ...type.headline, flex: 1, color: c.onSurface },
  error: { ...type.label, flex: 1, fontWeight: '400', color: c.error },
  body: { ...type.body, color: c.onSurfaceMuted },
  text: { ...type.body, color: c.onSurface },
  label: { ...type.bodyStrong, color: c.onSurface },
  title: { ...type.title, color: c.onSurface },
  input: {
    ...type.body, color: c.onSurface, backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1,
    borderColor: c.outline, minHeight: size.control, paddingVertical: space[3], paddingHorizontal: space[4],
  },
  inputFocused: { borderWidth: 2, borderColor: c.primary, paddingHorizontal: space[4] - 1 },
  inputError: { borderWidth: 2, borderColor: c.error, paddingHorizontal: space[4] - 1 },
}));
