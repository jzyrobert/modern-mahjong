import type { Tile as MTile, Seat } from '@mahjong/game-logic';
import { createContext, type ReactNode, useContext } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { type LogEntry, nameForSeat, useGame } from '../../state/game';
import { Modal } from '../Modal';
import { Tile } from '../Tile';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET, seatColorFrom } from './sheetTheme';
import { useSheetPlacement } from './useSheetPlacement';

const G = GLASS_SHEET;

interface GameLogProps {
  open: boolean;
  onClose: () => void;
  /** The local player's seat — colours the glass rows' seat dots
   *  relative to the table (you = coral, then jade / mauve / sky
   *  clockwise). Omit / `null` for spectators. */
  mySeat?: Seat | null;
}

const LogSeatContext = createContext<Seat | null>(null);

/**
 * Recent-actions sheet — renders the last `LOG_CAPACITY` engine events
 * with a one-line gloss each. Latest event first; lobby names
 * are looked up so seat labels read as e.g. "Bold Crane drew a tile."
 */
export function GameLog({ open, onClose, mySeat = null }: GameLogProps) {
  const { m } = useI18n();
  const log = useGame((s) => s.log);
  const lobby = useGame((s) => s.lobby);
  // Bottom sheet on phones, centred panel on desktop.
  const placement = useSheetPlacement();
  return (
    <Modal open={open} title={m.lastActions} onClose={onClose} maxWidth={520} placement={placement}>
      <LogSeatContext.Provider value={mySeat}>
        <SheetBody
          testID="game-log-body"
          contentContainerStyle={{
            padding: 14,
            paddingBottom: 24,
            gap: 6,
          }}
        >
          {log.length === 0 ? (
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: G.text2,
                fontWeight: '500',
              }}
            >
              {m.logEmpty}
            </Text>
          ) : (
            [...log].reverse().map((entry) => (
              <View
                key={entry.seq}
                style={{
                  flexDirection: 'row',
                  alignItems: 'baseline',
                  gap: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  backgroundColor: G.surface,
                  borderColor: G.hairline,
                  borderWidth: 1,
                  borderRadius: 12,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    lineHeight: 13,
                    fontWeight: '700',
                    letterSpacing: 1,
                    color: G.text3,
                    minWidth: 26,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {entry.seq}
                </Text>
                <View style={{ flex: 1 }}>
                  <DescribeEvent
                    entry={entry}
                    lobby={lobby}
                    discarded={log.findLast(
                      ({ seq, event }) => seq < entry.seq && event.t === 'discarded',
                    )}
                  />
                </View>
              </View>
            ))
          )}
        </SheetBody>
      </LogSeatContext.Provider>
    </Modal>
  );
}

type Lobby = ReturnType<typeof useGame.getState>['lobby'];

function DescribeEvent({
  entry,
  lobby,
  discarded,
}: {
  entry: LogEntry;
  lobby: Lobby;
  /** The last discard before this entry, which is the tile a call takes. */
  discarded: LogEntry | undefined;
}) {
  const { m, claims } = useI18n();
  const e = entry.event;
  switch (e.t) {
    case 'handStarted':
      return (
        <Line>
          {m.logHandStarted} · {m.logSeed} <Mono>{e.seed}</Mono>
        </Line>
      );
    case 'opened':
      return <Line>{m.logOpeningRolls(e.rolls.fullRoll)}</Line>;
    case 'rulesChanged':
      return <Line>{m.logRulesUpdated}</Line>;
    case 'drew':
      return (
        <Line>
          <SeatLabel seat={e.seat} lobby={lobby} /> {m.logDrew}
          {m.stop}
        </Line>
      );
    case 'discarded':
      return (
        <TileLine tile={e.tile}>
          <SeatLabel seat={e.seat} lobby={lobby} /> {m.logDiscarded}
        </TileLine>
      );
    case 'claimsOpened':
      return <Line>{m.logClaimsOpen}</Line>;
    case 'claimsResolved': {
      const r = e.result;
      if (r.kind === 'pass') return <Line>{m.logAllPassed}</Line>;
      if (r.claim.kind === 'hu') {
        return (
          <Line>
            <SeatLabel seat={r.seat} lobby={lobby} /> {m.logDeclared}
            <Strong color={G.gold}>{m.logClaim(claims.hu)}</Strong>
            {m.stop}
          </Line>
        );
      }
      return (
        <TileLine tile={discarded?.event.t === 'discarded' ? discarded.event.tile : null}>
          <SeatLabel seat={r.seat} lobby={lobby} /> {m.logCalled}
          <Strong>{m.logClaim(claims[r.claim.kind])}</Strong>{' '}
        </TileLine>
      );
    }
    case 'gangDeclared':
      return (
        <Line>
          <SeatLabel seat={e.seat} lobby={lobby} /> {m.logDeclared}
          <Strong>{m.logGang(e.kind, claims.gang)}</Strong>
          {m.stop}
        </Line>
      );
    case 'won':
      return (
        <Line>
          <SeatLabel seat={e.seat} lobby={lobby} /> {m.logWon(e.faan, e.selfDraw)}
          {!e.selfDraw && e.from !== undefined ? (
            <>
              {m.logFrom}
              <SeatLabel seat={e.from} lobby={lobby} />
              {m.logWinTail}
            </>
          ) : null}
          {m.stop}
        </Line>
      );
    case 'drawn-game':
      return <Line>{m.logDrawnGame}</Line>;
    default:
      return null;
  }
}

function Line({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{
        fontSize: 13,
        color: G.text2,
        lineHeight: 19,
      }}
    >
      {children}
    </Text>
  );
}

/** A line that ends in a tile, when it is known. */
function TileLine({ tile, children }: { tile: MTile | null; children: ReactNode }) {
  const { m } = useI18n();
  if (tile) {
    // The tile itself, not its code ("9p"): a face reads at a glance
    // and matches the breakdown's felt strips.
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
        <Line>{children}</Line>
        <TileFace tile={tile} />
      </View>
    );
  }
  return (
    <Line>
      {children}
      {m.stop}
    </Line>
  );
}

function SeatLabel({ seat, lobby }: { seat: Seat; lobby: Lobby }) {
  const mySeat = useContext(LogSeatContext);
  const { m } = useI18n();
  const name = nameForSeat(lobby, seat, m.seat);
  // 6 px seat-colour dot (relative to the user's seat) in front of the name.
  return (
    <>
      <Text
        style={{ fontSize: 9, lineHeight: 13, color: seatColorFrom(mySeat, seat) }}
        accessibilityElementsHidden
      >
        {'● '}
      </Text>
      <Text style={{ fontWeight: '800', color: G.text }}>{name}</Text>
    </>
  );
}

function Strong({ children, color }: { children: ReactNode; color?: string }) {
  return <Text style={{ fontWeight: '800', color: color ?? G.text }}>{children}</Text>;
}

/** A small face-up tile on a felt-dark chip. */
function TileFace({ tile }: { tile: MTile }) {
  const { locale } = useI18n();
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={tileName(tile, locale)}
      testID="game-log-tile"
      style={{
        padding: 2,
        borderRadius: 5,
        backgroundColor: G.feltCard,
        borderWidth: 1,
        borderColor: G.feltCardBorder,
      }}
    >
      <Tile tile={tile} width={17} height={24} />
    </View>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return <Text style={{ fontWeight: '700', color: G.text }}>{children}</Text>;
}
