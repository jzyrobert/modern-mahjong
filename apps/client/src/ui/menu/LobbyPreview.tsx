import { SEATS } from '@mahjong/game-logic';
import type { BotKind } from '@mahjong/protocol';
import { Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import type { LobbyState } from '../../state/game';
import { SEAT_WIND_GLYPH } from '../winds';
import { glass, MENU, TYPE } from './theme';

interface LobbyPreviewProps {
  lobby: LobbyState;
  /** Retained for caller compatibility; callers currently pass `null`. */
  matchCode: string | null;
}

const WIDE_GRID_BREAKPOINT = 620;

const STATUS_COLORS = {
  bot: { color: MENU.goldHi, bg: MENU.goldTint, border: MENU.goldEdge },
  online: { color: MENU.successHi, bg: MENU.successTint, border: 'rgba(136,229,181,0.35)' },
  offline: { color: MENU.text3, bg: MENU.fill, border: MENU.hairline },
} as const;

/**
 * Live preview of the four-seat lobby — wind glyphs, seat cards,
 * connection-status pills. Uses a `useWindowDimensions`-driven
 * flex-wrap so on narrow phones the four seats reflow to 2×2 instead
 * of overflowing.
 */
export function LobbyPreview({ lobby, matchCode }: LobbyPreviewProps) {
  const { m } = useI18n();
  const { width } = useWindowDimensions();
  const players = SEATS.map((seat) => lobby.players.find((p) => p.seat === seat) ?? null);
  const cardBasis = width >= WIDE_GRID_BREAKPOINT ? '23%' : '47%';
  const full = players.every((p) => p && (p.isBot || p.connected));

  return (
    <View
      style={{
        ...glass({ radius: 14 }),
        marginTop: 20,
        padding: 18,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
          flexWrap: 'wrap',
        }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: MENU.successHi,
          }}
        />
        <Text style={{ fontSize: 14, fontWeight: '900', color: MENU.text }}>{m.inLobby}</Text>
        {full ? null : (
          <Text style={{ fontSize: 11, color: MENU.text3, fontWeight: '700' }}>
            · {m.waitingForPlayers}
          </Text>
        )}
        {matchCode ? (
          <Text
            style={[
              TYPE.mono,
              {
                marginLeft: 'auto',
                fontSize: 12,
                fontWeight: '700',
                letterSpacing: 2,
                color: MENU.goldHi,
              },
            ]}
          >
            {matchCode}
          </Text>
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {SEATS.map((seat) => {
          const p = players[seat];
          const filled = !!p && (p.isBot || p.connected);
          return (
            <View
              key={seat}
              style={{
                flexBasis: cardBasis,
                flexGrow: 1,
                backgroundColor: filled ? MENU.fillHi : 'transparent',
                borderColor: MENU.hairline,
                borderWidth: 1,
                borderStyle: filled ? 'solid' : 'dashed',
                borderRadius: 10,
                padding: 10,
                gap: 6,
                minHeight: 76,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text
                  style={[
                    TYPE.serif,
                    {
                      fontSize: 16,
                      color: MENU.goldHi,
                    },
                  ]}
                >
                  {SEAT_WIND_GLYPH[seat]}
                </Text>
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: MENU.text3,
                    letterSpacing: 0.6,
                  }}
                >
                  {m.seat(seat).toUpperCase()}
                </Text>
              </View>
              {filled && p ? (
                <>
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: MENU.text,
                      lineHeight: 16,
                    }}
                  >
                    {p.displayName}
                  </Text>
                  <StatusPill
                    kind={p.isBot ? 'bot' : p.connected ? 'online' : 'offline'}
                    botKind={p.isBot ? ((p.botKind ?? null) as BotKind | null) : null}
                  />
                </>
              ) : (
                <Text
                  style={{
                    fontSize: 12,
                    color: MENU.text3,
                    fontStyle: 'italic',
                    fontWeight: '600',
                  }}
                >
                  {m.openSeat}…
                </Text>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

interface StatusPillProps {
  kind: 'bot' | 'online' | 'offline';
  botKind?: BotKind | null;
}

function StatusPill({ kind, botKind = null }: StatusPillProps) {
  const { m } = useI18n();
  const palette = STATUS_COLORS[kind];
  const label =
    kind !== 'bot'
      ? (kind === 'online' ? m.online : m.disconnected).toUpperCase()
      : botKind === null
        ? m.bot.toUpperCase()
        : m.botLabel(botKind);
  return (
    <View
      style={{
        backgroundColor: palette.bg,
        borderRadius: 4,
        paddingVertical: 2,
        paddingHorizontal: 6,
        alignSelf: 'flex-start',
        borderWidth: 1,
        borderColor: palette.border,
      }}
    >
      <Text
        style={{
          fontSize: 9,
          fontWeight: '800',
          letterSpacing: 0.5,
          color: palette.color,
        }}
      >
        {label}
      </Text>
    </View>
  );
}
