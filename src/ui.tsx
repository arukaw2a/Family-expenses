import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Category } from './domain';

export const color = {
  background: '#F4F3EF', paper: '#FFFFFF', ink: '#17201F', muted: '#586763',
  green: '#226254', mint: '#DCEEE2', line: '#DCE4DF', danger: '#A6312D', warm: '#F3E9D1',
  primaryInk: '#FFFFFF',
};
const darkPalette: typeof color = {
  background: '#141B19', paper: '#202927', ink: '#F0F7F3', muted: '#B0C2BA',
  green: '#B4E5CF', mint: '#264237', line: '#33443D', danger: '#FFACAA', warm: '#453B24',
  primaryInk: '#152720',
};
export function usePalette() {
  return useColorScheme() === 'dark' ? darkPalette : color;
}
export function useThemed<T extends Record<string, object>>(source: T): T {
  const palette = usePalette();
  return useMemo(() => {
    if (palette === color) return source;
    const tokens = ['background','ink','muted','green','mint','line','danger','warm'] as const;
    const replacements = new Map<string,string>([...tokens.map(key => [color[key],palette[key]] as const),[color.paper,palette.paper]]);
    return Object.fromEntries(Object.entries(source).map(([name,value]) => [name,
      Object.fromEntries(Object.entries(value).map(([rule,val]) => [rule,typeof val === 'string' ? replacements.get(val) ?? val : val])),
    ])) as T;
  },[source,palette]);
}

type IconName = ComponentProps<typeof Ionicons>['name'];
export function Icon({ name, size = 22, tint }: { name: IconName; size?: number; tint?: string }) {
  const palette = usePalette();
  return <Ionicons name={name} size={size} color={tint ?? palette.ink} />;
}

export const categoryDesign: Record<Category, { icon: IconName; background: string }> = {
  groceries: { icon: 'basket-outline', background: '#E8EFD8' },
  home: { icon: 'home-outline', background: '#F4E9D6' },
  transport: { icon: 'bus-outline', background: '#E2ECEB' },
  leisure: { icon: 'sparkles-outline', background: '#EEE8F4' },
  other: { icon: 'grid-outline', background: '#EDECE3' },
};

export function CategoryIcon({ category }: { category: Category }) {
  const item = categoryDesign[category];
  return <View style={[styles.categoryIcon, { backgroundColor: item.background }]}>
    <Icon name={item.icon} size={20} tint={color.ink}/>
  </View>;
}

export function Wordmark() {
  const s = useThemed(styles);
  const palette = usePalette();
  return <View style={s.brand}>
    <View style={s.brandMark}><Icon name="wallet-outline" size={23} tint={palette.primaryInk} /></View>
    <Text style={s.brandName}>Сімейні витрати</Text>
  </View>;
}

export function Action({
  text, onPress, icon, variant = 'primary', busy = false, disabled = false, style,
}: {
  text: string; onPress: () => void; icon?: IconName; variant?: 'primary' | 'light' | 'danger';
  busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const s = useThemed(styles);
  const tint = variant === 'primary' ? palette.primaryInk : variant === 'danger' ? palette.danger : palette.ink;
  return <Pressable
    accessibilityRole="button"
    accessibilityState={{ disabled: disabled || busy, busy }}
    disabled={disabled || busy}
    onPress={onPress}
    style={({ pressed }) => [
      s.action, variant === 'primary' ? s.primary : s.light,
      (pressed || disabled) && styles.dimmed, style,
    ]}
  >
    {busy ? <ActivityIndicator color={tint} /> : icon && <Icon name={icon} tint={tint} />}
    <Text style={[s.actionText, { color: tint }]}>{text}</Text>
  </Pressable>;
}

export function IconAction({ name, label, onPress, disabled = false }: {
  name: IconName; label: string; onPress: () => void; disabled?: boolean;
}) {
  const s = useThemed(styles);
  return <Pressable
    accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.iconAction, (disabled || pressed) && styles.dimmed]}
  >
    <Icon name={name} size={20} />
  </Pressable>;
}

export function Sheet({ title, onClose, onShow, fullScreen, allowSwipe, children }: {
  title: string; onClose: () => void; onShow?: () => void; fullScreen?: boolean; allowSwipe?: boolean; children: ReactNode;
}) {
  const s = useThemed(styles);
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
      <View style={s.sheetHeader}>
        <Text style={s.sheetTitle} accessibilityRole="header">{title}</Text>
        <IconAction name="close" label="Закрити" onPress={onClose} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={s.sheetContent}>
        {children}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export function Loading() {
  const s = useThemed(styles);
  const palette = usePalette();
  return <SafeAreaView style={s.loading}>
    <ActivityIndicator size="large" color={palette.green} accessibilityLabel="Завантаження" />
  </SafeAreaView>;
}

export function ErrorText({ text }: { text: string }) {
  const s = useThemed(styles);
  return <Text accessibilityRole="alert" style={s.error}>{text}</Text>;
}

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.background },
  loading: { flex: 1, justifyContent: 'center', backgroundColor: color.background },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  brandMark: {
    width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: color.green,
  },
  brandName: { flexShrink: 1, color: color.ink, fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  categoryIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 55, borderRadius: 17, padding: 14, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 9 },
  actionText: { flexShrink: 1, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  primary: { backgroundColor: color.green },
  light: { backgroundColor: color.paper, borderColor: color.line, borderWidth: 1 },
  dimmed: { opacity: 0.48 },
  iconAction: {
    width: 44, height: 44, borderRadius: 15, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line,
    alignItems: 'center', justifyContent: 'center',
  },
  sheetHeader: { paddingHorizontal: 20, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetTitle: { flex: 1, color: color.ink, fontSize: 25, fontWeight: '700', letterSpacing: -0.6 },
  sheetContent: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20, paddingBottom: 36, gap: 16 },
  error: { color: color.danger, fontSize: 14, lineHeight: 20 },
  body: { color: color.muted, fontSize: 16, lineHeight: 23 },
  label: { color: color.ink, fontSize: 15, fontWeight: '600' },
  input: {
    color: color.ink, backgroundColor: color.paper, borderRadius: 15, borderWidth: 1, borderColor: color.line,
    minHeight: 53, paddingVertical: 12, paddingHorizontal: 15, fontSize: 16,
  },
});
