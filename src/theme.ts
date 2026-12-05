// Design tokens of «Сімейні витрати». Mirror of design/tokens.json (the design system artifact).
// Components read semantic roles only; a theme swaps the semantic layer.
import { useColorScheme } from 'react-native';
import type { TextStyle } from 'react-native';
import type { Category } from './domain';

const primitive = {
  green700: '#226254', green200: '#B4E5CF', green100: '#DCEEE2', green900: '#264237', green950: '#152720',
  stone50: '#F4F3EF', stone0: '#FFFFFF', stone100: '#EAEEEB', stone200: '#DCE4DF', stone500: '#7A8984',
  stone600: '#586763', stone950: '#17201F',
  night950: '#141B19', night900: '#202927', night800: '#2A3532', night700: '#33443D', night500: '#7D9188',
  night300: '#B0C2BA', night50: '#F0F7F3',
  red700: '#A6312D', red900: '#7A2420', red100: '#FBE3E0', red200: '#FFACAA', red50: '#FFDAD7', red950: '#4F2422',
  sand100: '#F3E9D1', sand900: '#453B24',
} as const;
const p = primitive;

export type Palette = {
  dark: boolean;
  background: string; surface: string; surfaceDim: string;
  onSurface: string; onSurfaceMuted: string;
  outline: string; outlineVariant: string;
  primary: string; onPrimary: string; primaryContainer: string; onPrimaryContainer: string;
  warningContainer: string; onWarningContainer: string;
  error: string; errorContainer: string; onErrorContainer: string;
  inverseSurface: string; onInverseSurface: string; inversePrimary: string;
  scrim: string;
  category: Record<Category, string>;
};

export const light: Palette = {
  dark: false,
  background: p.stone50, surface: p.stone0, surfaceDim: p.stone100,
  onSurface: p.stone950, onSurfaceMuted: p.stone600,
  outline: p.stone500, outlineVariant: p.stone200,
  primary: p.green700, onPrimary: p.stone0, primaryContainer: p.green100, onPrimaryContainer: p.stone950,
  warningContainer: p.sand100, onWarningContainer: p.stone950,
  error: p.red700, errorContainer: p.red100, onErrorContainer: p.red900,
  inverseSurface: '#2C3432', onInverseSurface: p.stone0, inversePrimary: p.green200,
  scrim: 'rgba(23,32,31,0.4)',
  category: { groceries: '#E8EFD8', home: '#F4E9D6', transport: '#E2ECEB', leisure: '#EEE8F4', other: '#EDECE3' },
};

export const dark: Palette = {
  dark: true,
  background: p.night950, surface: p.night900, surfaceDim: p.night800,
  onSurface: p.night50, onSurfaceMuted: p.night300,
  outline: p.night500, outlineVariant: p.night700,
  primary: p.green200, onPrimary: p.green950, primaryContainer: p.green900, onPrimaryContainer: p.night50,
  warningContainer: p.sand900, onWarningContainer: p.night50,
  error: p.red200, errorContainer: p.red950, onErrorContainer: p.red50,
  inverseSurface: '#E3ECE7', onInverseSurface: p.stone950, inversePrimary: p.green700,
  scrim: 'rgba(0,0,0,0.6)',
  category: { groceries: '#2E3A2C', home: '#3D3424', transport: '#253A3A', leisure: '#363044', other: '#34332B' },
};

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

/** Styles built from the palette, created once per theme. */
export function makeStyles<T>(factory: (c: Palette) => T): () => T {
  const cache = new Map<Palette, T>();
  return function useStyles() {
    const c = usePalette();
    let styles = cache.get(c);
    if (!styles) {
      styles = factory(c);
      cache.set(c, styles);
    }
    return styles;
  };
}

/** A hex colour at the given opacity: state layers and disabled fills. */
export function alpha(hex: string, opacity: number) {
  const value = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${opacity})`;
}

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 } as const;
export const radius = { sm: 12, md: 16, lg: 24, full: 999 } as const;
export const size = {
  targetMin: 48, control: 52, amountField: 76, categoryTile: 40, icon: 24, iconSmall: 20,
  fab: 56, nav: 80, progress: 8,
} as const;
export const opacity = { pressed: 0.12, disabledContent: 0.38, disabledContainer: 0.12 } as const;

const tabular: TextStyle['fontVariant'] = ['tabular-nums'];
export const type = {
  amountHero: { fontSize: 44, lineHeight: 48, fontWeight: '700', letterSpacing: -1.5, fontVariant: tabular },
  amountInput: { fontSize: 36, lineHeight: 44, fontWeight: '700', letterSpacing: -1, fontVariant: tabular },
  amountRow: { fontSize: 16, lineHeight: 24, fontWeight: '700', fontVariant: tabular },
  display: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -1 },
  headline: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5 },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2 },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
} satisfies Record<string, TextStyle>;
