import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { ReactNode } from 'react';
import { formatEurosShort, monthLetters } from './domain';
import { font, space, type, usePalette } from './ui';

/** A donut of shares with something in the middle (the piggy bank). Decorative: the list below has the numbers. */
export function Donut({ parts, size = 168, stroke = 22, children }: {
  parts: { value: number; color: string }[]; size?: number; stroke?: number; children?: ReactNode;
}) {
  const c = usePalette();
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const gap = parts.filter((part) => part.value > 0).length > 1 ? 3 : 0;
  let start = 0;
  return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.surfaceDim} strokeWidth={stroke} fill="none" />
      {total > 0 && parts.map((part, index) => {
        const share = (part.value / total) * length;
        const dash = Math.max(0, share - gap);
        const offset = -start;
        start += share;
        return part.value > 0 ? <Circle key={index} cx={size / 2} cy={size / 2} r={r} stroke={part.color}
          strokeWidth={stroke} fill="none" strokeDasharray={[dash, length - dash]} strokeDashoffset={offset} /> : null;
      })}
    </Svg>
    {children}
  </View>;
}

/**
 * Twelve monthly bars on the dark hero card. The current month is peach, months over budget are cocoa,
 * a dotted line marks the monthly budget. Each bar opens its month.
 */
/** `budget` draws the dashed line; `budgets` holds the budget that applied to each month, for the colouring. */
export function MonthBars({ months, budget, budgets, current, onSelect, height = 120 }: {
  months: number[]; budget: number | null; budgets?: (number | null)[]; current: number | null;
  onSelect: (month: number) => void; height?: number;
}) {
  const c = usePalette();
  // Three-letter names need about 30 dp per month; narrower charts show one letter.
  const [width, setWidth] = useState(0);
  const labels = monthLetters(width / 12 < 30);
  const top = Math.max(...months, budget ?? 0, 1);
  const line = budget ? height - (budget / top) * height : null;
  return <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
      {line !== null && <View pointerEvents="none" style={{
        position: 'absolute', left: 0, right: 0, top: line, borderTopWidth: 2, borderStyle: 'dotted',
        borderColor: c.inversePrimary, opacity: 0.6,
      }} />}
      {months.map((value, month) => {
        const limit = budgets ? budgets[month] ?? null : budget;
        const over = limit !== null && value > limit;
        const color = month === current ? c.progress : over ? c.over : c.inverseSurfaceRaised;
        return <Pressable key={month} onPress={() => onSelect(month)} accessibilityRole="button"
          accessibilityLabel={labels[month] + ': ' + formatEurosShort(value) + (over ? ', понад орієнтир' : '')}
          style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}>
          <View style={{
            height: Math.max(value ? 6 : 3, (value / top) * height),
            borderTopLeftRadius: 10, borderTopRightRadius: 10, borderBottomLeftRadius: 5, borderBottomRightRadius: 5,
            backgroundColor: color,
          }} />
        </Pressable>;
      })}
    </View>
    <View style={{ flexDirection: 'row', gap: 4, marginTop: space[2] }}>
      {labels.map((label, month) => <Text key={month} numberOfLines={1} style={[type.micro, {
        flex: 1, textAlign: 'center', color: month === current ? c.inversePrimary : c.onInverseSurfaceMuted,
        fontFamily: month === current ? font.heavy : font.semibold,
      }]}>{label}</Text>)}
    </View>
  </View>;
}
