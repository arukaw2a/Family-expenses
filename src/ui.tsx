import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View,
  useWindowDimensions,
} from 'react-native';
import type { AccessibilityRole, ImageSourcePropType, PressableProps, StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Category, Subcategory } from './domain';
import { categories } from './domain';
import { categoryArt, subcategoryArt } from './icons';
import { alpha, font, makeStyles, opacity, radius, size, space, type, usePalette, wide } from './theme';
import type { Palette } from './theme';

export { alpha, font, makeStyles, radius, size, space, type, usePalette, wide } from './theme';
export type { Palette } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export function Icon({ name, size: iconSize = size.icon, tint }: { name: IconName; size?: number; tint?: string }) {
  const c = usePalette();
  return <Ionicons name={name} size={iconSize} color={tint ?? c.onSurface} />;
}

/** Window width classes: two columns from 560 dp, like a canvas that scales with its screen. */
export function useLayout() {
  const { width, fontScale } = useWindowDimensions();
  return { width, wide: width >= wide, fontScale, gutter: width < 380 ? space[4] : space[5] };
}

/** A clay illustration. Decorative: the label next to it carries the meaning. */
export function Art({ source, size: artSize }: { source: ImageSourcePropType; size: number }) {
  return <Image source={source} style={{ width: artSize, height: artSize }} resizeMode="contain"
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

export function CategoryIcon({ category, size: artSize = 32 }: { category: Category; size?: number }) {
  return <Art source={categoryArt[category]} size={artSize} />;
}

export function SubcategoryIcon({ subcategory, size: artSize = 32 }: { subcategory: Subcategory; size?: number }) {
  return <Art source={subcategoryArt[subcategory]} size={artSize} />;
}

/** The icon of a journal row. */
export function RowIcon({ category, subcategory, size: artSize = size.rowIcon }: {
  category: Category; subcategory?: Subcategory; size?: number;
}) {
  return subcategory ? <SubcategoryIcon subcategory={subcategory} size={artSize} /> : <CategoryIcon category={category} size={artSize} />;
}

/** A category in the journal strip: a white circle with a ring in the category colour, its name and amount. */
export function CategoryBubble({ category, amount, selected = false, onPress }: {
  category: Category; amount: string; selected?: boolean; onPress: () => void;
}) {
  const c = usePalette();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }}
    accessibilityLabel={categories[category] + ', ' + amount} onPress={onPress} style={shared.bubbleItem}>
    {({ pressed }) => <>
      <View style={[shared.bubble, {
        backgroundColor: selected ? c.primaryContainer : c.surface,
        borderColor: selected ? c.primary : c.category[category],
        transform: [{ scale: pressed ? 0.96 : 1 }],
      }]}>
        <CategoryIcon category={category} size={46} />
      </View>
      <Text style={[type.caption, { color: c.onSurfaceMuted, textAlign: 'center' }]} numberOfLines={1}>{categories[category]}</Text>
      <Text style={[type.label, { color: c.onSurface, fontVariant: ['tabular-nums'], marginTop: -2 }]} numberOfLines={1}>{amount}</Text>
    </>}
  </Pressable>;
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
export function StatePressable({ tint, children, style, ...props }: Omit<PressableProps, 'children' | 'style'> & {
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

export type ActionVariant = 'primary' | 'secondary' | 'danger' | 'quiet';
export function Action({
  text, onPress, icon, variant = 'primary', busy = false, disabled = false, style,
}: {
  text: string; onPress: () => void; icon?: IconName; variant?: ActionVariant;
  busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const off = disabled && !busy;
  const tint = off ? alpha(c.onSurface, opacity.disabledContent)
    : variant === 'primary' ? c.onPrimary : variant === 'danger' ? c.error : variant === 'quiet' ? c.primary : c.onSurface;
  const look: ViewStyle = off
    ? { backgroundColor: alpha(c.onSurface, opacity.disabledContainer) }
    : variant === 'primary'
      ? { backgroundColor: c.primary }
      : variant === 'quiet'
        ? { backgroundColor: c.primaryContainer }
        : { backgroundColor: c.surface, borderWidth: 1.5, borderColor: variant === 'danger' ? alpha(c.error, 0.4) : c.outlineVariant };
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

export function IconAction({ name, label, onPress, disabled = false, plain = false, tint: color }: {
  name: IconName; label: string; onPress: () => void; disabled?: boolean; plain?: boolean; tint?: string;
}) {
  const c = usePalette();
  const tint = disabled ? alpha(color ?? c.onSurface, opacity.disabledContent) : color ?? c.onSurface;
  return <StatePressable
    accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress} tint={color ?? c.onSurface}
    style={[shared.iconAction, !plain && { backgroundColor: c.surface }]}
  >
    <Icon name={name} tint={tint} />
  </StatePressable>;
}

/** One choice of a group (category, unit, person) or a filter toggle. Selected is never colour alone. */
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
    style={[shared.chip, leading ? { paddingLeft: space[2] } : null,
      selected
        ? { backgroundColor: c.primaryContainer, borderWidth: 2, borderColor: c.primary }
        : { backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.outlineVariant }]}
  >
    {selected && !leading && !trailing && <Icon name="checkmark" size={size.iconSmall} tint={c.primary} />}
    {leading}
    <Text style={[type.label, { color: selected ? c.onPrimaryContainer : c.onSurface }]}>{label}</Text>
    {selected && leading && !trailing && <Icon name="checkmark" size={18} tint={c.primary} />}
    {trailing && <Icon name={trailing} size={size.iconSmall} tint={c.onSurface} />}
  </StatePressable>;
}

/** A segmented control: periods on the hero card, month or year on the budget. */
export function Segmented<K extends string>({ options, value, onChange, inverse = false, label }: {
  options: Record<K, string>; value: K; onChange: (key: K) => void; inverse?: boolean; label: string;
}) {
  const c = usePalette();
  return <View accessibilityRole="radiogroup" accessibilityLabel={label}
    style={[shared.segmented, { backgroundColor: inverse ? c.inverseSurfaceRaised : c.surfaceDim }]}>
    {(Object.keys(options) as K[]).map((key) => {
      const selected = key === value;
      return <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: selected }}
        onPress={() => onChange(key)} style={[shared.segment, selected && {
          backgroundColor: inverse ? c.inversePrimary : c.surface,
        }]}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[type.label, {
          fontFamily: selected ? font.heavy : font.semibold,
          color: inverse ? (selected ? c.onInversePrimary : c.onInverseSurfaceMuted) : (selected ? c.onSurface : c.onSurfaceMuted),
        }]}>{options[key]}</Text>
      </Pressable>;
    })}
  </View>;
}

export function Panel({ children, tone = 'default', style }: {
  children: ReactNode; tone?: 'default' | 'accent' | 'warning' | 'sage'; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const backgroundColor = tone === 'accent' ? c.primaryContainer : tone === 'warning' ? c.warningContainer
    : tone === 'sage' ? c.secondaryContainer : c.surface;
  return <View style={[shared.panel, { backgroundColor }, tone === 'default' && { borderBottomWidth: 1, borderColor: c.outlineVariant }, style]}>
    {children}
  </View>;
}

/** The dark «evening» card with the period total. */
export function HeroCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = usePalette();
  return <View style={[shared.hero, { backgroundColor: c.inverseSurface }, style]}>{children}</View>;
}

/** Arrows between periods on the hero card, with the period in the middle. Missing neighbours are disabled. */
export function HeroNav({ label, onPrevious, onNext, previousLabel = 'Попередній період', nextLabel = 'Наступний період' }: {
  label: string; onPrevious?: () => void; onNext?: () => void; previousLabel?: string; nextLabel?: string;
}) {
  const c = usePalette();
  return <View style={shared.heroNav}>
    <IconAction plain name="chevron-back" label={previousLabel} tint={c.onInverseSurfaceMuted}
      disabled={!onPrevious} onPress={() => onPrevious?.()} />
    <Text style={[type.bodyStrong, { flex: 1, textAlign: 'center', color: c.onInverseSurfaceMuted }]} numberOfLines={1}>{label}</Text>
    <IconAction plain name="chevron-forward" label={nextLabel} tint={c.onInverseSurfaceMuted}
      disabled={!onNext} onPress={() => onNext?.()} />
  </View>;
}

/** A large amount that shrinks to fit narrow screens and large font settings. */
export function Amount({ text, inverse = false, size: fontSize, center = true }: {
  text: string; inverse?: boolean; size?: number; center?: boolean;
}) {
  const c = usePalette();
  return <Text adjustsFontSizeToFit minimumFontScale={0.5} numberOfLines={1}
    style={[type.amountHero, fontSize ? { fontSize, lineHeight: Math.round(fontSize * 1.15) } : null,
      { color: inverse ? c.onInverseSurface : c.onSurface, textAlign: center ? 'center' : 'left' }]}>{text}</Text>;
}

/** A small heading above a group: «Сьогодні, субота» with the total on the right. */
export function SectionTitle({ text, value, action }: { text: string; value?: string; action?: ReactNode }) {
  const c = usePalette();
  return <View style={shared.sectionTitle}>
    <Text accessibilityRole="header" style={[type.label, { flex: 1, color: c.onSurfaceMuted }]}>{text}</Text>
    {!!value && <Text style={[type.label, { color: c.onSurfaceMuted, fontVariant: ['tabular-nums'] }]}>{value}</Text>}
    {action}
  </View>;
}

/** Budget scale: a share from 0 to 1; overspending also says so in words next to it. */
export function ProgressBar({ value, over = false, label, onSurface = false, inverse = false, color }: {
  value: number; over?: boolean; label: string; onSurface?: boolean; inverse?: boolean; color?: string;
}) {
  const c = usePalette();
  const share = Math.max(0, Math.min(1, value));
  return <View
    accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}
    style={[shared.track, { backgroundColor: inverse ? c.inverseSurfaceRaised : onSurface ? c.surfaceDim : c.surface }]}
  >
    <View style={[shared.fill, { width: `${share * 100}%`, backgroundColor: over ? c.error : color ?? c.progress }]} />
  </View>;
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
    style={[shared.snackbar, { bottom, backgroundColor: c.inverseSurface }]}
  >
    <Text style={[type.label, { flex: 1, fontFamily: font.semibold, color: c.onInverseSurface, paddingVertical: space[2] }]}>
      {message}
    </Text>
    {action && <Pressable
      accessibilityRole="button" onPress={action.onPress}
      android_ripple={{ color: alpha(c.inversePrimary, opacity.pressed) }}
      style={shared.snackbarAction}
    >
      <Text style={[type.label, { fontFamily: font.heavy, color: c.inversePrimary }]}>{action.label}</Text>
    </Pressable>}
  </View>;
}

export type NavItem<K extends string> = { key: K; label: string; icon: IconName; selectedIcon: IconName };
/**
 * The bottom tab bar: two tabs, the add button inside the bar, two tabs.
 * The add button stays within the bar's height and never sticks out above it.
 */
export function TabBar<K extends string>({ items, value, onSelect, onAdd, addLabel }: {
  items: NavItem<K>[]; value: K; onSelect: (key: K) => void; onAdd: () => void; addLabel: string;
}) {
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const half = Math.ceil(items.length / 2);
  const tab = (item: NavItem<K>) => {
    const selected = item.key === value;
    return <Pressable
      key={item.key} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={item.label}
      onPress={() => onSelect(item.key)} style={shared.navItem}
    >
      <View style={[shared.navPill, selected && { backgroundColor: c.primaryContainer }]}>
        <Icon name={selected ? item.selectedIcon : item.icon} size={22} tint={selected ? c.primary : c.onSurfaceMuted} />
      </View>
      <Text numberOfLines={1} style={[type.micro, { color: selected ? c.onSurface : c.onSurfaceMuted },
        !selected && { fontFamily: font.semibold }]}>{item.label}</Text>
    </Pressable>;
  };
  return <View accessibilityRole="tablist" style={[shared.nav, {
    backgroundColor: c.surface, paddingBottom: Math.max(insets.bottom, space[2]), shadowColor: c.onSurface,
  }]}>
    {items.slice(0, half).map(tab)}
    <View style={shared.navItem}>
      <StatePressable accessibilityRole="button" accessibilityLabel={addLabel} onPress={onAdd} tint={c.onPrimary}
        style={[shared.navAdd, { backgroundColor: c.primary }]}>
        <Icon name="add" size={30} tint={c.onPrimary} />
      </StatePressable>
    </View>
    {items.slice(half).map(tab)}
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
      borderColor: tone === 'warning' ? c.warningContainer : c.outlineVariant,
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

function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduce(value); });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { active = false; subscription.remove(); };
  }, []);
  return reduce;
}

/** A full screen over the tabs: a form, a receipt, the details of a purchase. */
export function Sheet({ title, onClose, onShow, fullScreen, allowSwipe, footer, children }: {
  title: string; onClose: () => void; onShow?: () => void; fullScreen?: boolean; allowSwipe?: boolean;
  footer?: ReactNode; children: ReactNode;
}) {
  const s = useShared();
  const c = usePalette();
  const reduce = useReduceMotion();
  const { gutter } = useLayout();
  return <Modal animationType={reduce ? 'none' : 'slide'} presentationStyle={Platform.OS === 'ios' && !fullScreen ? 'pageSheet' : 'fullScreen'}
    allowSwipeDismissal={allowSwipe ?? false} onRequestClose={onClose} onShow={onShow} statusBarTranslucent navigationBarTranslucent>
    <SafeAreaView style={s.page} edges={['top', 'bottom', 'left', 'right']}>
      <View style={[shared.sheetHeader, { paddingHorizontal: gutter }]}>
        <IconAction name="chevron-back" label="Закрити" onPress={onClose} />
        <Text style={[s.sheetTitle]} accessibilityRole="header" numberOfLines={2}>{title}</Text>
      </View>
      {/* The modal window is edge-to-edge (decorFitsSystemWindows = false), so Android does not shrink it for
          the keyboard: without this padding the lower fields and the footer stay under the keyboard. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          contentContainerStyle={[shared.sheetContent, { paddingHorizontal: gutter }]}>
          {children}
        </ScrollView>
        {footer && <View style={[shared.sheetFooter, { paddingHorizontal: gutter, backgroundColor: c.background, borderColor: c.outlineVariant }]}>
          <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>{footer}</View>
        </View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

/** A bottom sheet over a dimmed screen: a short choice such as how to add a purchase. */
export function BottomSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const { gutter } = useLayout();
  return <Modal transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Закрити" onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} />
      <View style={[shared.bottomSheet, { backgroundColor: c.background, paddingBottom: insets.bottom + space[5], paddingHorizontal: gutter }]}>
        <View style={[shared.handle, { backgroundColor: c.outlineVariant }]} />
        <Text accessibilityRole="header" style={[type.headline, { color: c.onSurface, textAlign: 'center' }]}>{title}</Text>
        <ScrollView bounces={false} contentContainerStyle={{ gap: space[3], paddingTop: space[2] }}>{children}</ScrollView>
      </View>
    </View>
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
  bubbleItem: { width: 76, alignItems: 'center', gap: space[1] },
  bubble: {
    width: size.bubble, height: size.bubble, borderRadius: size.bubble / 2, borderWidth: 2.5,
    alignItems: 'center', justifyContent: 'center',
  },
  action: {
    minHeight: 54, borderRadius: 18, paddingVertical: space[3], paddingHorizontal: space[5],
    alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space[2],
  },
  actionText: { flexShrink: 1, fontFamily: font.heavy, textAlign: 'center' },
  iconAction: {
    width: size.targetMin, height: size.targetMin, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center',
  },
  chip: {
    minHeight: 44, borderRadius: radius.full, paddingHorizontal: space[4],
    flexDirection: 'row', alignItems: 'center', gap: space[2],
  },
  segmented: { flexDirection: 'row', borderRadius: radius.full, padding: space[1], gap: space[1] },
  segment: { flex: 1, minHeight: 36, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  panel: { borderRadius: radius.xl, padding: space[4], gap: space[2] },
  hero: { borderRadius: radius.hero, padding: space[4] + 2, gap: space[3] + 2 },
  heroNav: { flexDirection: 'row', alignItems: 'center', marginVertical: -space[2] },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[1], minHeight: 28 },
  track: { height: size.progress, borderRadius: radius.full, overflow: 'hidden' },
  fill: { height: size.progress, borderRadius: radius.full },
  snackbar: {
    position: 'absolute', left: space[4], right: space[4], minHeight: size.targetMin, borderRadius: radius.md,
    flexDirection: 'row', alignItems: 'center', gap: space[2], paddingLeft: space[4], paddingRight: space[1],
    paddingVertical: space[1], elevation: 6, shadowColor: '#2B2320', shadowOpacity: 0.2, shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  snackbarAction: { minHeight: size.targetMin, paddingHorizontal: space[3], justifyContent: 'center', borderRadius: radius.sm },
  nav: {
    flexDirection: 'row', alignItems: 'center', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingTop: space[2], paddingHorizontal: space[2], elevation: 12, shadowOpacity: 0.08, shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
  },
  navItem: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  navPill: { width: 56, height: 30, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  navAdd: { width: size.tabAdd, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  listItem: {
    minHeight: 64, borderRadius: radius.lg, borderWidth: 1.5, paddingVertical: space[3], paddingHorizontal: space[4],
    flexDirection: 'row', alignItems: 'center', gap: space[3],
  },
  sheetHeader: { paddingVertical: space[2], flexDirection: 'row', alignItems: 'center', gap: space[2] },
  sheetContent: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: space[2], paddingBottom: 40, gap: space[4] },
  sheetFooter: { paddingTop: space[3], paddingBottom: space[3], borderTopWidth: 1 },
  bottomSheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingTop: space[2], gap: space[3],
    maxHeight: '88%', width: '100%', maxWidth: 640, alignSelf: 'center',
  },
  handle: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: space[2] },
  errorRow: { flexDirection: 'row', gap: space[2], alignItems: 'flex-start' },
});

/** Shared text and surface styles. */
export const useShared = makeStyles((c: Palette) => StyleSheet.create({
  page: { flex: 1, backgroundColor: c.background },
  loading: { flex: 1, justifyContent: 'center', backgroundColor: c.background },
  sheetTitle: { ...type.headline, flex: 1, color: c.onSurface },
  error: { ...type.label, flex: 1, fontFamily: font.semibold, color: c.error },
  body: { ...type.body, color: c.onSurfaceMuted },
  text: { ...type.body, color: c.onSurface },
  label: { ...type.bodyStrong, color: c.onSurface },
  title: { ...type.title, color: c.onSurface },
  input: {
    ...type.body, color: c.onSurface, backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1.5,
    borderColor: c.outlineVariant, minHeight: size.control, paddingVertical: space[3], paddingHorizontal: space[4],
  },
  inputFocused: { borderWidth: 2, borderColor: c.primary, paddingHorizontal: space[4] - 0.5 },
  inputError: { borderWidth: 2, borderColor: c.error, paddingHorizontal: space[4] - 0.5 },
}));
