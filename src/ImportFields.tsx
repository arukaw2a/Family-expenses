import { Pressable, Text, TextInput, View } from 'react-native';
import { color, styles as sharedStyles } from './ui';
import { useThemed, usePalette as useThemePalette } from './ui';

export function Field({
  label,
  value,
  onChange,
  decimal = false,
  autoFocus = false,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  decimal?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
}) {
  const styles = useThemed(sharedStyles);

  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoFocus={autoFocus}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        keyboardType={decimal ? 'decimal-pad' : 'default'}
        style={styles.input}
        maxLength={maxLength}
      />
    </View>
  );
}

export function Options<K extends string>({
  choices,
  value,
  select,
  label,
}: {
  choices: Record<K, string>;
  value: K | '';
  select: (key: K) => void;
  label: string;
}) {
  const styles = useThemed(sharedStyles);
  const color = useThemePalette();

  return (
    <View style={{ gap: 4 }}>
      {!!label && <Text style={styles.label}>{label}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
        {(Object.keys(choices) as K[]).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: value === key }}
            onPress={() => select(key)}
            style={{
              padding: 10,
              minHeight: 44,
              justifyContent: 'center',
              borderRadius: 12,
              backgroundColor: value === key ? color.mint : color.paper,
            }}
          >
            <Text style={{ color: color.ink }}>{choices[key]}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
