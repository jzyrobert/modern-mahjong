import { type Href, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useI18n } from '../../i18n';
import { patternName } from '../../i18n/patterns';
import { buildCalculatorPathForRule } from './calculatorHelpers';

/** Opens a scoring rule's example hand in the calculator, set up to earn that rule. */
export function TryRuleLink({
  ruleName,
  color,
  onNavigate,
}: {
  ruleName: string;
  color: string;
  /** Close the sheet this link is in, which would otherwise cover the calculator. */
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const { t, m, locale } = useI18n();
  const path = buildCalculatorPathForRule(ruleName);
  if (path === null) return null;
  return (
    <Pressable
      testID={`try-rule-${ruleName}`}
      accessibilityRole="link"
      accessibilityLabel={m.labelled(t.tryInCalculator, patternName(ruleName, locale))}
      hitSlop={8}
      onPress={() => {
        onNavigate?.();
        router.push(path as Href);
      }}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        paddingVertical: 4,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontSize: 12, fontWeight: '800', color }}>{`${t.tryInCalculator} →`}</Text>
    </Pressable>
  );
}
