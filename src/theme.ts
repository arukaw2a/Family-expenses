// Design tokens of «Сімейні витрати», concept «Вечір × Затишок» (design/merged/index.html).
// Light theme only: warm paper background, white cards, a dark «evening» hero card and terracotta accent.
// Components read semantic roles only.
import type { TextStyle } from 'react-native';
import type { Category } from './domain';

const primitive = {
  paper: '#FBF4EA', white: '#FFFFFF', sand: '#F5E9DA', line: '#E8D9C7', ink: '#2B2320', muted: '#74655C',
  outline: '#9A887C', terracotta: '#B9503B', blush: '#F7DDD4', blushInk: '#5A2216', sage: '#E1EAD5',
  sageInk: '#2F4626', butter: '#F9E6B8', evening: '#2E2420', eveningRaised: '#45372F', eveningMuted: '#CDBBAB',
  honey: '#F6C978', honeyInk: '#2B1A08', peach: '#F08A6E', cocoa: '#7A4A3A', red: '#A3271F',
  redSoft: '#FBE0DC', redInk: '#6B1A14',
} as const;
const p = primitive;

export type Palette = {
  dark: boolean;
  background: string; surface: string; surfaceDim: string;
  onSurface: string; onSurfaceMuted: string;
  outline: string; outlineVariant: string;
  primary: string; onPrimary: string; primaryContainer: string; onPrimaryContainer: string;
  secondaryContainer: string; onSecondaryContainer: string;
  warningContainer: string; onWarningContainer: string;
  error: string; errorContainer: string; onErrorContainer: string;
  /** The dark hero card and the snackbar. */
  inverseSurface: string; inverseSurfaceRaised: string; onInverseSurface: string; onInverseSurfaceMuted: string;
  inversePrimary: string; onInversePrimary: string;
  /** Spending progress on the hero card and the current month in charts. */
  progress: string;
  /** A month over its budget in charts. */
  over: string;
  scrim: string;
  /** Ring and bar colour of each category. */
  category: Record<Category, string>;
};

export const light: Palette = {
  dark: false,
  background: p.paper, surface: p.white, surfaceDim: p.sand,
  onSurface: p.ink, onSurfaceMuted: p.muted,
  outline: p.outline, outlineVariant: p.line,
  primary: p.terracotta, onPrimary: p.white, primaryContainer: p.blush, onPrimaryContainer: p.blushInk,
  secondaryContainer: p.sage, onSecondaryContainer: p.sageInk,
  warningContainer: p.butter, onWarningContainer: p.ink,
  error: p.red, errorContainer: p.redSoft, onErrorContainer: p.redInk,
  inverseSurface: p.evening, inverseSurfaceRaised: p.eveningRaised, onInverseSurface: p.paper,
  onInverseSurfaceMuted: p.eveningMuted, inversePrimary: p.honey, onInversePrimary: p.honeyInk,
  progress: p.peach, over: p.cocoa,
  scrim: 'rgba(43,35,32,0.45)',
  category: {
    groceries: '#E8913F', cafe: '#A9774A', home: '#D46A5A', bills: '#5B74A8', transport: '#7FA7D6',
    health: '#E46B5E', kids: '#B98457', clothes: '#6F95C2', leisure: '#E5B54A', pets: '#7FA061',
    beauty: '#E9A3A8', travel: '#5F86B8', gifts: '#E8B04B', other: '#C49A68',
  },
};

/** The app has one, light theme; the hook keeps components independent of where colours come from. */
export function usePalette(): Palette {
  return light;
}

/** Styles built from the palette, created once. */
export function makeStyles<T>(factory: (c: Palette) => T): () => T {
  let styles: T | undefined;
  return function useStyles() {
    styles ??= factory(light);
    return styles;
  };
}

/** A hex colour at the given opacity: state layers and disabled fills. */
export function alpha(hex: string, opacity: number) {
  const value = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${opacity})`;
}

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 7: 28, 8: 32 } as const;
export const radius = { sm: 12, md: 16, lg: 22, xl: 26, hero: 28, sheet: 30, full: 999 } as const;
export const size = {
  targetMin: 48, control: 52, amountField: 76, categoryTile: 40, icon: 24, iconSmall: 20,
  bubble: 66, rowIcon: 48, sourceIcon: 72, tabAdd: 58, nav: 72, progress: 8,
} as const;
export const opacity = { pressed: 0.12, disabledContent: 0.38, disabledContainer: 0.12 } as const;
/** From this window width (dp) screens lay out in two columns. */
export const wide = 560;

/** Nunito, loaded in App.tsx. Android picks a face by family name, so styles never set fontWeight. */
export const font = {
  regular: 'Nunito_400Regular',
  semibold: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  heavy: 'Nunito_800ExtraBold',
} as const;
export const fontFiles = {
  [font.regular]: require('@expo-google-fonts/nunito/400Regular/Nunito_400Regular.ttf'),
  [font.semibold]: require('@expo-google-fonts/nunito/600SemiBold/Nunito_600SemiBold.ttf'),
  [font.bold]: require('@expo-google-fonts/nunito/700Bold/Nunito_700Bold.ttf'),
  [font.heavy]: require('@expo-google-fonts/nunito/800ExtraBold/Nunito_800ExtraBold.ttf'),
};

const tabular: TextStyle['fontVariant'] = ['tabular-nums'];
export const type = {
  amountHero: { fontFamily: font.heavy, fontSize: 44, lineHeight: 50, letterSpacing: -1.2, fontVariant: tabular },
  amountInput: { fontFamily: font.heavy, fontSize: 40, lineHeight: 48, letterSpacing: -1, fontVariant: tabular },
  amountRow: { fontFamily: font.heavy, fontSize: 16, lineHeight: 22, fontVariant: tabular },
  display: { fontFamily: font.heavy, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  headline: { fontFamily: font.heavy, fontSize: 24, lineHeight: 30, letterSpacing: -0.4 },
  title: { fontFamily: font.heavy, fontSize: 18, lineHeight: 24 },
  bodyStrong: { fontFamily: font.bold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 23 },
  label: { fontFamily: font.bold, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: font.semibold, fontSize: 13, lineHeight: 18 },
  micro: { fontFamily: font.bold, fontSize: 12, lineHeight: 16 },
} satisfies Record<string, TextStyle>;
