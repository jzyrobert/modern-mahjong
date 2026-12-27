import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Main } from '../Main';
import { GlassCard } from './GlassCard';
import { LobbyBackdrop } from './LobbyBackdrop';
import { BrandMark } from './LobbyHeader';
import { GlassButton, GoldButton } from './MenuButtons';
import { heading, MENU, TYPE } from './theme';

type Action = { testID?: string; label: string; onPress: () => void };

/** A loading or recovery page. Even the secondary action must scroll into
 * reach on a short landscape phone or with very large text. */
export function PageStatus({
  testID,
  section,
  title,
  body,
  back,
  retry,
}: {
  testID: string;
  section: string;
  title: string;
  body: string;
  back: Action;
  retry?: Action | undefined;
}) {
  const primary = retry ?? back;
  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }} testID={testID}>
      <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.45 }} />
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <Main style={{ width: '100%', maxWidth: 440 }}>
            <GlassCard hover={false} style={{ padding: 20, gap: 12, alignItems: 'center' }}>
              <View aria-hidden>
                <BrandMark size={26} />
              </View>
              <Text style={[TYPE.label, { color: MENU.goldHi }]}>{section}</Text>
              <Text
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                style={[heading(26), { textAlign: 'center' }]}
              >
                {title}
              </Text>
              <Text style={[TYPE.body, { textAlign: 'center' }]}>{body}</Text>
              <View style={{ marginTop: 6, gap: 8, width: '100%', maxWidth: 300 }}>
                <GoldButton testID={primary.testID} onPress={primary.onPress}>
                  {primary.label}
                </GoldButton>
                {retry && <GlassButton onPress={back.onPress}>{back.label}</GlassButton>}
              </View>
            </GlassCard>
          </Main>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}
