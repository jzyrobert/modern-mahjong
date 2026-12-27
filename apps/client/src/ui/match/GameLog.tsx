import type { Tile as MTile, Seat } from '@mahjong/game-logic';
import { type ReactNode, createContext, useContext } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode, tileName } from '../../i18n/tiles';
import { type LogEntry, nameForSeat, useGame } from '../../state/game';
import { Modal } from '../Modal';
import { Tile } from '../Tile';
import { COLORS } from '../colors';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET, type SheetTheme, seatColorFrom, sheetPalette } from './sheetTheme';
import { useSheetPlacement } from './useSheetPlacement';

interface GameLogProps {
  open: boolean;
  onClose: () => void;
  /** The local player's seat — colours the glass rows' seat dots
   *  relative to the table (you = coral, then jade / mauve / sky
   *  clockwise). Omit / `null` for spectators. */
  mySeat?: Seat | null;
  /** `paper` (default) is the classic cream sheet; `glass` is the 3D
   *  HUD's dark panel — glass rows, no monospace, seat colour dots. */
  theme?: SheetTheme;
}

interface LogTheme {
  glass: boolean;
  mySeat: Seat | null;
}
const LogThemeContext = createContext<LogTheme>({ glass: false, mySeat: null });

/**
 * Recent-actions sheet — renders the last `LOG_CAPACITY` engine events
 * with a one-line gloss each. Latest event first; lobby names
 * are looked up so seat labels read as e.g. "Bold Crane drew a tile."
 */
export function GameLog({ open, onClose, mySeat = null, theme = 'paper' }: GameLogProps) {
  const { m } = useI18n();
  const log = useGame((s) => s.log);
  const lobby = useGame((s) => s.lobby);
  const glass = theme === 'glass';
  const P = sheetPalette(theme);
  // Glass: a bottom sheet on phones, a centred panel on desktop (a
  // phone sheet pasted onto a 1440 px canvas read as the wrong UI).
  const placement = useSheetPlacement();
  return (
    <Modal
      open={open}
      title={m.lastActions}
      onClose={onClose}
      maxWidth={520}
      variant={theme}
      placement={glass ? placement : 'center'}
    >
      <LogThemeContext.Provider value={{ glass, mySeat }}>
        <SheetBody
          theme={theme}
          testID="game-log-body"
          contentContainerStyle={{
            padding: glass ? 14 : 18,
            paddingBottom: glass ? 24 : 18,
            gap: 6,
          }}
        >
          {log.length === 0 ? (
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: glass ? P.text2 : COLORS.ink3,
                fontWeight: glass ? '500' : '600',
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
                  gap: glass ? 10 : 8,
                  paddingHorizontal: glass ? 12 : 10,
                  paddingVertical: glass ? 9 : 8,
                  backgroundColor: glass ? P.surface : COLORS.cream,
                  borderColor: glass ? P.hairline : COLORS.hairline,
                  borderWidth: 1,
                  borderRadius: glass ? 12 : 8,
                }}
              >
                <Text
                  style={
                    glass
                      ? {
                          fontSize: 11,
                          lineHeight: 13,
                          fontWeight: '700',
                          letterSpacing: 1,
                          color: P.text3,
                          minWidth: 26,
                          fontVariant: ['tabular-nums'],
                        }
                      : {
                          fontFamily: 'Courier',
                          fontSize: 10,
                          color: COLORS.ink3,
                          fontWeight: '700',
                          minWidth: 32,
                        }
                  }
                >
                  {glass ? entry.seq : `#${entry.seq.toString().padStart(2, '0')}`}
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
      </LogThemeContext.Provider>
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
  const { glass } = useContext(LogThemeContext);
  const { m, locale, claims } = useI18n();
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
            <Strong color={glass ? GLASS_SHEET.gold : COLORS.red}>{m.logClaim(claims.hu)}</Strong>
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
  const { glass } = useContext(LogThemeContext);
  return (
    <Text
      style={{
        fontSize: glass ? 13 : 12,
        color: glass ? GLASS_SHEET.text2 : COLORS.ink,
        lineHeight: glass ? 19 : 18,
      }}
    >
      {children}
    </Text>
  );
}

/** A line that ends in a tile, when it is known. */
function TileLine({ tile, children }: { tile: MTile | null; children: ReactNode }) {
  const { glass } = useContext(LogThemeContext);
  const { m, locale } = useI18n();
  if (glass && tile) {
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
      {tile ? <TileChip label={tileCode(tile, locale)} /> : null}
      {m.stop}
    </Line>
  );
}

function SeatLabel({ seat, lobby }: { seat: Seat; lobby: Lobby }) {
  const { glass, mySeat } = useContext(LogThemeContext);
  const { m } = useI18n();
  const name = nameForSeat(lobby, seat, m.seat);
  if (glass) {
    // 6 px seat-colour dot (relative to the user's seat) in front of the name.
    return (
      <>
        <Text
          style={{ fontSize: 9, lineHeight: 13, color: seatColorFrom(mySeat, seat) }}
          accessibilityElementsHidden
        >
          {'● '}
        </Text>
        <Text style={{ fontWeight: '800', color: GLASS_SHEET.text }}>{name}</Text>
      </>
    );
  }
  return <Text style={{ fontWeight: '800', color: COLORS.ink }}>{name}</Text>;
}

function Strong({ children, color }: { children: ReactNode; color?: string }) {
  const { glass } = useContext(LogThemeContext);
  return (
    <Text style={{ fontWeight: '800', color: color ?? (glass ? GLASS_SHEET.text : COLORS.ink) }}>
      {children}
    </Text>
  );
}

/** Glass rows: a small face-up tile on a felt-dark chip. */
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
        backgroundColor: GLASS_SHEET.feltCard,
        borderWidth: 1,
        borderColor: GLASS_SHEET.feltCardBorder,
      }}
    >
      <Tile tile={tile} width={17} height={24} />
    </View>
  );
}

function TileChip({ label }: { label: string }) {
  const { glass } = useContext(LogThemeContext);
  return (
    <Text
      style={
        glass
          ? {
              backgroundColor: GLASS_SHEET.goldTint,
              borderColor: GLASS_SHEET.goldBorder,
              borderWidth: 1,
              borderRadius: 5,
              paddingHorizontal: 5,
              fontSize: 12,
              fontWeight: '800',
              color: GLASS_SHEET.gold,
            }
          : {
              backgroundColor: COLORS.paperHi,
              borderColor: COLORS.hairline,
              borderWidth: 1,
              borderRadius: 4,
              paddingHorizontal: 4,
              fontFamily: 'Courier',
              fontSize: 11,
              color: COLORS.ink,
            }
      }
    >
      {label}
    </Text>
  );
}

function Mono({ children }: { children: ReactNode }) {
  const { glass } = useContext(LogThemeContext);
  return (
    <Text
      style={
        glass
          ? { fontWeight: '700', color: GLASS_SHEET.text }
          : { fontFamily: 'Courier', color: COLORS.ink3 }
      }
    >
      {children}
    </Text>
  );
}
