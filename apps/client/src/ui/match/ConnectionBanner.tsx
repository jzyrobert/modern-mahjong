import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { BACKOFF_MAX_RETRIES } from '../../net/reconnect-backoff';
import type { TransportStatus } from '../../net/transport';
import { MENU } from '../menu/palette';
import { useRefusal } from '../useRefusal';
import { GLASS_SHEET } from './sheetTheme';

export interface ConnectionBannerProps {
  status: 'idle' | TransportStatus;
  /** True for local solo matches (never shows network reconnect chrome). */
  isSolo: boolean;
  reconnectAttempt?: number | undefined;
  reconnectExhausted?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  onLeave: () => void;
}

const G = GLASS_SHEET;

/**
 * Non-blocking banner surfaced at the top of an active online / LAN match
 * whenever the WebSocket drops or is reconnecting. Keeps the board visible
 * underneath (`pointerEvents="box-none"`) and exposes a one-tap Reconnect
 * button that resets backoff immediately. When the server has turned the
 * player away, it says why and also offers the way back to the lobby.
 */
export function ConnectionBanner({
  status,
  isSolo,
  reconnectAttempt = 0,
  reconnectExhausted = false,
  onReconnect,
  onLeave,
}: ConnectionBannerProps) {
  const { t, m } = useI18n();
  const refusal = useRefusal();
  const insets = useSafeAreaInsets();
  // During a retry, an open socket proves nothing until the match arrives on it.
  const connected = status === 'open' && reconnectAttempt === 0;
  if (isSolo || status === 'idle' || (connected && !refusal)) return null;
  const lost = refusal !== null || reconnectExhausted;

  let label = refusal?.message ?? t.connectionLost;
  if (!lost && reconnectAttempt > 0) {
    label = t.reconnecting + m.note(`${reconnectAttempt}/${BACKOFF_MAX_RETRIES}`);
  } else if (!lost && status === 'connecting') {
    label = t.reconnecting;
  }
  const retry = refusal
    ? refusal.action
    : onReconnect && {
        label: reconnectExhausted ? t.reconnect : t.retryNow,
        onPress: onReconnect,
      };

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: 10 + insets.top,
        left: 12 + insets.left,
        right: 12 + insets.right,
        alignItems: 'center',
        zIndex: 40,
      }}
    >
      <View
        testID="connection-banner"
        accessibilityRole="alert"
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          columnGap: 10,
          rowGap: 8,
          maxWidth: 520,
          paddingVertical: 6,
          paddingHorizontal: 12,
          borderRadius: 20,
          backgroundColor: 'rgba(28, 16, 16, 0.92)',
          borderWidth: 1,
          borderColor: 'rgba(229, 154, 139, 0.55)',
          boxShadow: '0px 8px 24px rgba(0,0,0,0.4)',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: lost ? '#e05a47' : G.gold,
            }}
          />
          <Text
            style={{
              flexShrink: 1,
              fontSize: 12,
              fontWeight: '700',
              color: G.text,
            }}
          >
            {label}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {retry ? <BannerButton {...retry} /> : null}
          {refusal ? <BannerButton label={t.backToMainMenu} onPress={onLeave} quiet /> : null}
        </View>
      </View>
    </View>
  );
}

function BannerButton({
  label,
  onPress,
  quiet = false,
}: {
  label: string;
  onPress: () => void;
  quiet?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        paddingVertical: 4,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: quiet ? G.text : 'transparent',
        backgroundColor: quiet ? 'transparent' : pressed ? MENU.goldPressed : G.gold,
        opacity: quiet && pressed ? 0.6 : 1,
      })}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: '800',
          color: quiet ? G.text : G.goldInk,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
