import { type GameState, SEATS, type Seat, seatWindFor, type Wind } from '@mahjong/game-logic';
import type { BotKind } from '@mahjong/protocol';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { type LobbyState, nameForSeat, playerForSeat, useGame } from '../../state/game';
import { computeInitials } from '../../util';
import { Modal } from '../Modal';
import { WindMark } from '../tableMarks';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET, microLabel, seatColorFrom } from './sheetTheme';
import { useSheetPlacement } from './useSheetPlacement';

const G = GLASS_SHEET;

interface PlayersSheetProps {
  open: boolean;
  onClose: () => void;
  /** The local player's seat — gets a "you" badge and the avatar
   *  picks up the bottom-seat colour. Spectators / pre-seat callers
   *  pass `null`. */
  mySeat: Seat | null;
  /** A spectator may be inspecting an earlier turn. */
  frame?: GameState;
}

/**
 * Bottom-sheet roster of every seat in the current match. Opens from
 * the match or spectator status bar. Each row carries the seat's
 * coloured avatar, display name, seat-wind glyph + name, dealer
 * badge, cumulative points, and a soft "your turn" highlight
 * for the seat the engine's currently waiting on. Mirrors the
 * `Scoreboard` data + `PlayerBadge` styling, but laid out vertically
 * so on a portrait phone every player is visible at once without
 * the player needing to interpret the perimeter layout.
 */
export function PlayersSheet({ open, onClose, mySeat, frame }: PlayersSheetProps) {
  const { m } = useI18n();
  const state = useGame((s) => frame ?? s.state);
  const lobby = useGame((s) => s.lobby);
  // Bottom sheet on phones, centred panel on desktop.
  const placement = useSheetPlacement();

  return (
    <Modal open={open} title={m.players} onClose={onClose} placement={placement} maxWidth={520}>
      <SheetBody
        testID="players-body"
        contentContainerStyle={{ padding: 14, paddingBottom: 28, gap: 10 }}
      >
        {state ? (
          <View style={{ gap: 8 }}>
            {SEATS.map((seat) => (
              <PlayerRow
                key={seat}
                seat={seat}
                lobby={lobby}
                score={state.scoreboard[seat]}
                isDealer={state.dealer === seat}
                isActive={state.phase === 'turn' && state.turn === seat}
                isMe={mySeat === seat}
                seatWind={seatWindFor(state.dealer, seat)}
                seatColor={seatColorFrom(mySeat ?? state.dealer, seat)}
              />
            ))}
          </View>
        ) : (
          <Text
            style={{
              fontSize: 13,
              color: G.text2,
              fontWeight: '500',
            }}
          >
            {m.waitingToStart}
          </Text>
        )}
      </SheetBody>
    </Modal>
  );
}

interface PlayerRowProps {
  seat: Seat;
  lobby: LobbyState | null;
  score: number;
  isDealer: boolean;
  isActive: boolean;
  isMe: boolean;
  seatWind: Wind;
  seatColor: string;
}

function PlayerRow({
  seat,
  lobby,
  score,
  isDealer,
  isActive,
  isMe,
  seatWind,
  seatColor,
}: PlayerRowProps) {
  const { m } = useI18n();
  const name = nameForSeat(lobby, seat, m.seat);
  const initials = computeInitials(name);
  const player = playerForSeat(lobby, seat);
  const botKind = (player?.isBot ? (player.botKind ?? null) : null) as BotKind | null;
  const botStatus = player?.isBot ? m.botLabel(botKind) : null;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 12,
        borderRadius: 14,
        backgroundColor: isActive ? G.goldTint : G.surface,
        borderWidth: 1,
        borderColor: isActive ? G.goldBorder : G.border,
        // Room for the ON THE MOVE pill that overhangs the top edge.
        marginTop: isActive ? 6 : 0,
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: seatColor,
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
        }}
      >
        <Text style={{ color: G.goldInk, fontWeight: '800', fontSize: 13 }}>{initials}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
          <Text
            style={{
              fontSize: 14,
              fontWeight: '800',
              color: G.text,
              maxWidth: '100%',
              flexShrink: 1,
            }}
          >
            {name}
          </Text>
          {isMe ? (
            <Text style={{ ...microLabel(G.gold), fontSize: 9, lineHeight: 11 }}>
              {m.you.toUpperCase()}
            </Text>
          ) : null}
          {isDealer ? (
            <Text style={{ ...microLabel(G.red), fontSize: 9, lineHeight: 11 }}>
              {m.dealer.toUpperCase()}
            </Text>
          ) : null}
          {botStatus ? (
            <View
              style={{
                backgroundColor: G.surfaceHi,
                borderRadius: 4,
                paddingVertical: 1,
                paddingHorizontal: 5,
                borderWidth: 1,
                borderColor: G.border,
              }}
            >
              <Text
                style={{
                  fontSize: 9,
                  fontWeight: '800',
                  letterSpacing: 0.6,
                  color: G.text2,
                }}
              >
                {botStatus}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              borderWidth: 1.5,
              borderColor: seatColor,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(0,0,0,0.25)',
            }}
          >
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 13,
                lineHeight: 16,
                color: G.gold,
              }}
            >
              <WindMark wind={seatWind} />
            </Text>
          </View>
          <Text style={{ ...microLabel(G.text2), letterSpacing: 1, flexShrink: 1 }}>
            {m.windSeat(seatWind, seat)}
          </Text>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text
          style={{
            fontSize: 18,
            fontWeight: '800',
            color: G.text,
            fontVariant: ['tabular-nums'],
          }}
        >
          {m.points(score)}
        </Text>
      </View>
      {isActive ? (
        <View
          style={{
            position: 'absolute',
            top: -8,
            right: 16,
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 8,
            backgroundColor: G.gold,
            boxShadow: '0 4px 12px rgba(216,168,90,0.35)',
          }}
        >
          <Text
            style={{
              fontSize: 9,
              fontWeight: '800',
              color: G.goldInk,
              letterSpacing: 1.2,
            }}
          >
            {m.onTheMove.toUpperCase()}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
