import { Pressable, Text, View } from 'react-native';
import { BACKOFF_MAX_RETRIES } from '../../net/reconnect-backoff';
import type { TransportStatus } from '../../net/transport';
import { COLORS } from '../colors';

export interface ConnectionBannerProps {
  status: 'idle' | TransportStatus;
  /** True for local solo matches (never shows network reconnect chrome). */
  isSolo: boolean;
  reconnectAttempt?: number | undefined;
  reconnectExhausted?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  theme?: 'glass' | 'paper' | undefined;
}

/**
 * Non-blocking banner surfaced at the top of an active online / LAN match
 * whenever the WebSocket drops or is reconnecting. Keeps the board visible
 * underneath (`pointerEvents="box-none"`) and exposes a one-tap Reconnect
 * button that resets backoff immediately.
 */
export function ConnectionBanner({
  status,
  isSolo,
  reconnectAttempt = 0,
  reconnectExhausted = false,
  onReconnect,
  theme = 'paper',
}: ConnectionBannerProps) {
  if (isSolo || status === 'open' || status === 'idle') return null;
  const glass = theme === 'glass';
  const label = reconnectExhausted
    ? 'Connection lost'
    : reconnectAttempt > 0
      ? `Reconnecting… (${reconnectAttempt}/${BACKOFF_MAX_RETRIES})`
      : status === 'connecting'
        ? 'Reconnecting…'
        : 'Connection lost';
  const ctaLabel = reconnectExhausted ? 'Reconnect' : 'Retry now';

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: 10,
        left: 12,
        right: 12,
        alignItems: 'center',
        zIndex: 40,
      }}
    >
      <View
        testID="connection-banner"
        accessibilityRole="alert"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 6,
          paddingHorizontal: 12,
          borderRadius: 999,
          backgroundColor: glass ? 'rgba(28, 16, 16, 0.92)' : '#fff4f0',
          borderWidth: 1,
          borderColor: glass ? 'rgba(229, 154, 139, 0.55)' : COLORS.accentSalmonEdge,
          boxShadow: glass ? '0px 8px 24px rgba(0,0,0,0.4)' : '0px 4px 12px rgba(0,0,0,0.12)',
        }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: reconnectExhausted ? '#e05a47' : '#d8a85a',
          }}
        />
        <Text
          style={{
            fontSize: 12,
            fontWeight: '700',
            color: glass ? 'rgba(255,255,255,0.92)' : COLORS.ink,
          }}
        >
          {label}
        </Text>
        {onReconnect ? (
          <Pressable
            onPress={onReconnect}
            accessibilityRole="button"
            accessibilityLabel={ctaLabel}
            style={({ pressed }) => ({
              paddingVertical: 4,
              paddingHorizontal: 10,
              borderRadius: 999,
              backgroundColor: glass
                ? pressed
                  ? '#c99a4c'
                  : '#d8a85a'
                : pressed
                  ? COLORS.creamPressed
                  : COLORS.red,
            })}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: '800',
                color: glass ? '#2a2418' : 'white',
              }}
            >
              {ctaLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
