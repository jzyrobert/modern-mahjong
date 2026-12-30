import type { Seat } from '@mahjong/game-logic';
import { SEATS } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { canModerateGuestSeat } from '../../net/host-controls';
import { buildInviteUrl, buildLanInviteUrl } from '../../net/invite-url';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { randomSeed } from '../../util';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { isPortraitPhone } from '../menu/heroAnchor';
import { MENU } from '../menu/palette';
import { RulePanel } from '../RulePanel';
import { SeatMark } from '../tableMarks';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { useStableViewportHeight } from '../useStableViewportHeight';
import { BOT_KINDS } from './botOptions';
import { useLobbyCopy } from './LobbyCopy';
import type { LobbyGlassViewProps } from './lobbyViewProps';
import { GLASS, GlassButton, GlassPanel, glassStyle, labelStyle } from './tableGlass';
import { activeThumbSide } from './thumbHelpers';
import { useSecondsUntil } from './useClaimCue';

/** Deep jade void gradient built on `MENU.void0`. */
const VOID_BG =
  'radial-gradient(ellipse 72% 42% at 50% 42%, rgba(28,66,51,0.72) 0%, rgba(18,44,34,0.42) 48%, rgba(11,21,18,0) 100%), ' +
  'radial-gradient(ellipse 42% 24% at 50% 42%, rgba(216,168,90,0.08) 0%, rgba(216,168,90,0) 100%), ' +
  `linear-gradient(180deg, #0b120f 0%, ${MENU.void0} 36%, ${MENU.void0} 72%, #0b120f 100%)`;

/** Height of the scroll cue fade at the bottom of an overflowing panel. */
const PANEL_FADE_H = 22;
/** Keep the panel steady when a player accepts or dismisses fullscreen. */
const LANDSCAPE_HEADER_MIN_H = 47;
/** Phone panels (landscape three-column, portrait stack) use a tighter inset than desktop's 16. */
const PHONE_PANEL_PAD = 10;
/** Start and Leave together, in one-handed play. */
const THUMB_ROW_WIDTH = 236;

/**
 * Whether a scroll container has more content below its fold — drives the
 * bottom fade. Re-measured on scroll and on size changes.
 */
function useOverflowBelow(
  ref: { current: HTMLDivElement | null },
  layout: 'merged' | 'portrait' | null,
): boolean {
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !layout) {
      setMore(false);
      return;
    }
    const measure = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 2);
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    for (const child of Array.from(el.children)) ro?.observe(child);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [ref, layout]);
  return more;
}

/**
 * Phone portrait: whether the Rules card collapses to its summary row.
 * Measures expanded first before paint; re-evaluates when layout-affecting
 * lobby content changes (e.g., async `lobby` arrival with bots or quick-match
 * banner) until the user explicitly toggles the Rules disclosure.
 */
function usePortraitRulesCollapse(
  ref: { current: HTMLDivElement | null },
  enabled: boolean,
  sizeKey: string,
  layoutKey: string,
): { collapsed: boolean; markUserToggled: () => void } {
  const [fit, setFit] = useState<{
    sizeKey: string;
    layoutKey: string;
    collapsed: boolean;
    userToggled: boolean;
  } | null>(null);
  const sameSize = fit?.sizeKey === sizeKey;
  const userToggled = Boolean(enabled && sameSize && fit?.userToggled);
  const collapsed = enabled
    ? userToggled
      ? Boolean(fit?.collapsed)
      : fit?.layoutKey === layoutKey
        ? fit.collapsed
        : false
    : false;
  useLayoutEffect(() => {
    if (!enabled || userToggled || fit?.layoutKey === layoutKey) return;
    const el = ref.current;
    if (!el) return;
    setFit({
      sizeKey,
      layoutKey,
      collapsed: el.scrollHeight - el.clientHeight > 2,
      userToggled: false,
    });
  }, [ref, enabled, sizeKey, layoutKey, userToggled, fit]);
  const markUserToggled = useCallback(() => {
    setFit((prev) => ({
      sizeKey,
      layoutKey,
      collapsed: prev?.collapsed ?? true,
      userToggled: true,
    }));
  }, [sizeKey, layoutKey]);
  return { collapsed, markUserToggled };
}

/** Phone portrait: snap scroll region fold to a `[data-lobby-row]` boundary. */
const FOLD_ROW_GAP = 6;
function useFoldSnap(
  ref: { current: HTMLDivElement | null },
  enabled: boolean,
  key: string,
): number | undefined {
  const [snap, setSnap] = useState<{ key: string; maxHeight: number | undefined } | null>(null);
  const current = enabled && snap?.key === key ? snap.maxHeight : undefined;
  useLayoutEffect(() => {
    if (!enabled || snap?.key === key) return;
    const el = ref.current;
    if (!el) return;
    const fold = el.clientHeight;
    let maxHeight: number | undefined;
    if (el.scrollHeight - fold > 2 && el.scrollTop === 0) {
      const top = el.getBoundingClientRect().top;
      for (const row of Array.from(el.querySelectorAll<HTMLElement>('[data-lobby-row]'))) {
        const r = row.getBoundingClientRect();
        const rowTop = r.top - top;
        const rowBottom = r.bottom - top;
        if (rowTop + 1 < fold && rowBottom - 1 > fold) {
          maxHeight = Math.max(48, Math.floor(rowTop - FOLD_ROW_GAP));
          break;
        }
      }
    }
    setSnap({ key, maxHeight });
  }, [ref, enabled, key, snap]);
  return current;
}

/** Mirrors the server's `startHand` SEATS gate. */
function allSeatsFilled(lobby: { players: readonly PublicPlayer[] } | null): boolean {
  if (!lobby) return false;
  for (const seat of SEATS) {
    const p = lobby.players.find((x) => x.seat === seat);
    if (!p) return false;
    if (!p.connected && !p.isBot) return false;
  }
  return true;
}

type AccordionSection = 'bots' | 'rules';

function usePersistedOpenSections(): {
  isOpen: (k: AccordionSection) => boolean;
  toggleSection: (k: AccordionSection) => void;
} {
  const persisted = useGame((s) => s.settings.lobbyAccordionOpen);
  const setSettings = useGame((s) => s.setSettings);
  const openSet = useMemo(() => new Set<string>(persisted), [persisted]);
  const isOpen = useCallback((k: AccordionSection) => openSet.has(k), [openSet]);
  const toggleSection = useCallback(
    (k: AccordionSection) => {
      // Read live state so back-to-back toggles never overwrite each other.
      const live = useGame.getState().settings.lobbyAccordionOpen;
      const next = live.includes(k) ? live.filter((x) => x !== k) : [...live, k];
      setSettings({ lobbyAccordionOpen: next });
    },
    [setSettings],
  );
  return { isOpen, toggleSection };
}

function GlassDisclosure({
  title,
  summary,
  open,
  onToggle,
  compact,
  children,
}: {
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  compact: boolean;
  children: ReactNode;
}) {
  const { m } = useI18n();
  return (
    <div style={{ display: 'grid', gap: open ? (compact ? 6 : 8) : 0, minWidth: 0 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={open ? m.collapse(title) : m.expand(title)}
        aria-expanded={open}
        className="mj-glass-btn"
        style={{
          appearance: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          width: '100%',
          minHeight: compact ? 36 : 44,
          padding: compact ? '4px 6px' : '6px 8px',
          borderRadius: 10,
          border: GLASS.border,
          background: open ? 'rgba(216,168,90,0.08)' : 'rgba(255,255,255,0.03)',
          color: GLASS.text,
          fontFamily: GLASS.font,
          cursor: 'pointer',
          textAlign: 'left',
          boxSizing: 'border-box',
        }}
      >
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0,
            flex: 1,
            flexWrap: compact ? 'wrap' : 'nowrap',
            rowGap: 1,
          }}
        >
          <span style={{ ...labelStyle, color: GLASS.text, whiteSpace: 'nowrap' }}>{title}</span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 500,
              color: GLASS.text2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {summary}
          </span>
        </span>
        <span
          aria-hidden="true"
          style={{ fontSize: 14, fontWeight: 700, color: GLASS.gold, flexShrink: 0, lineHeight: 1 }}
        >
          {open ? '−' : '+'}
        </span>
      </button>
      {open ? (
        <div style={{ display: 'grid', gap: compact ? 4 : 8, minWidth: 0 }}>{children}</div>
      ) : null}
    </div>
  );
}

/** Ticks on its own, so the rest of the room doesn't render every second. */
function QuickMatchCountdown({ deadlineMs }: { deadlineMs: number }) {
  const { m } = useI18n();
  const seconds = useSecondsUntil(deadlineMs) ?? 0;
  return (
    // A timer is silent in screen readers unless the player goes to it.
    <span
      role="timer"
      data-testid="quick-match-countdown"
      style={{
        fontSize: 15,
        fontWeight: 700,
        lineHeight: 1.25,
        fontVariantNumeric: 'tabular-nums',
        color: GLASS.gold,
      }}
    >
      {m.quickMatchCountdown(seconds)}
    </span>
  );
}

/**
 * Shared web waiting room in the parlour's dark glass language.
 * Pure DOM with zero Three.js value dependencies: 2D renders centered on
 * `MENU.void0` with pinned header/footer; the lazy 3D wrapper injects
 * `backdrop` and `feltBands` and keeps `data-testid="lobby-3d"`.
 */
export function LobbyGlassView(props: LobbyGlassViewProps) {
  const { m } = useI18n();
  const reducedMotion = useReducedMotion();
  const {
    rules,
    lobby,
    seat,
    isHost,
    matchCode,
    joinInfo,
    onAction,
    onLeave,
    backdrop,
    feltBands,
  } = props;
  const { width, height: liveHeight } = useWindowDimensions();
  // Keep the same input and disclosure mounted when a soft keyboard or
  // browser toolbar changes only the height. The scrollports still flex
  // to fit the live viewport, and a rotation re-evaluates the layout.
  const height = useStableViewportHeight();
  const insets = useSafeAreaInsets();
  const is3D = backdrop !== undefined;
  const isSolo = matchCode === 'SOLO';
  const compact = width < 768 || height < 600;
  const twoCol = width > height && width >= 700;
  const shortWide = compact && twoCol;
  const landscapeHeader = (compact || liveHeight < 600) && width > liveHeight;
  const stacked = compact && !twoCol;
  const sideScene = is3D && !compact && width >= 1100;
  const merged = twoCol && !sideScene;
  const matchmaking = lobby?.matchmaking ?? null;
  // The seat arrives just before the lobby, so go by how the player joined till then.
  const isQuickMatch = lobby
    ? matchmaking !== null
    : joinInfo?.kind === 'online' && joinInfo.quickMatch === true;
  // The 3D tablet room scrolls as a page, unless it has a countdown to keep in view.
  const pinMerged = merged && (!is3D || shortWide || isQuickMatch);
  // On a laptop the space below the seats fits all three bot controls.
  // A separate full-width row would put the last choice behind the footer.
  const botsUnderSeats = merged && isSolo && !is3D && !compact && width >= 960;
  // Landscape phones below 700px can fit a row of seats, but reserving
  // space for the decorative table would leave only a sliver to scroll.
  const shortStack = stacked && width > height;
  const seatRow = stacked && width >= 520;
  const useAccordion = (!is3D && compact) || shortStack;
  const autoFold = is3D && stacked && !shortStack;
  const { isOpen, toggleSection } = usePersistedOpenSections();
  const pinFrame = !is3D || pinMerged || stacked || sideScene;
  const pad = compact ? (stacked ? 10 : 12) : sideScene ? 16 : 24;
  const bottomPad =
    is3D && !shortStack && liveHeight >= 320
      ? shortWide
        ? (feltBands?.landscape ?? 0) + insets.bottom
        : stacked
          ? (feltBands?.portrait ?? 0) + insets.bottom
          : pad + insets.bottom
      : pad + insets.bottom;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const moreBelow = useOverflowBelow(panelRef, stacked ? 'portrait' : pinMerged ? 'merged' : null);
  const isLanHost = !!(isHost && joinInfo?.kind === 'lan' && joinInfo.hostUrl && matchCode);
  const editable = (lobby?.players ?? []).filter(
    (p) => p.seat !== null && p.seat !== seat && (p.isBot || !p.connected),
  );
  const hasBots = isHost && seat !== null && editable.length > 0;
  const portraitSizeKey = `${width}x${height}+${insets.top}+${insets.bottom}`;
  const portraitLayoutKey = `${portraitSizeKey}|${matchmaking ? 'qm' : ''}|${
    isLanHost ? 'inv' : ''
  }|${hasBots ? editable.length : 0}`;
  const { collapsed: rulesCollapsed, markUserToggled: markRulesUserToggled } =
    usePortraitRulesCollapse(panelRef, autoFold, portraitSizeKey, portraitLayoutKey);
  const foldMaxHeight = useFoldSnap(
    panelRef,
    autoFold,
    `${width}x${liveHeight}+${insets.top}+${insets.bottom}|${rulesCollapsed ? 'c' : 'x'}|${
      lobby?.players.length ?? 0
    }|${matchCode ?? ''}|${lobby?.matchmaking ? 'mm' : ''}`,
  );
  const joinUrl =
    isLanHost && joinInfo?.kind === 'lan'
      ? buildLanInviteUrl(joinInfo.hostUrl, matchCode ?? '')
      : '';
  const inviteUrl = matchCode && !isSolo && !isLanHost ? buildInviteUrl(joinInfo, matchCode) : '';
  const { copiedText, copy } = useLobbyCopy();
  const codeCopied = copiedText === matchCode;
  const urlCopied = copiedText === joinUrl;
  const inviteCopied = copiedText === inviteUrl;
  const filled = allSeatsFilled(lobby);
  const humans = lobby?.players.filter((p) => !p.isBot && p.connected).length ?? 0;
  const botCount = lobby?.players.filter((p) => p.isBot).length ?? 0;
  const timerSecs = rules.turnTimeoutMs === 0 ? null : rules.turnTimeoutMs / 1000;

  const players = SEATS.map((s) => lobby?.players.find((p) => p.seat === s) ?? null);

  const seatsBody = (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span
            className="mj-pulse"
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              background: GLASS.success,
              boxShadow: '0 0 8px rgba(58,160,102,0.8)',
            }}
          />
          <span style={labelStyle}>{m.seats}</span>
        </span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.2,
            color: GLASS.text2,
          }}
        >
          {m.playerCount(humans)} · {filled ? m.ready : m.waiting}
        </span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: seatRow ? 'repeat(4, minmax(0, 1fr))' : '1fr 1fr',
          gap: compact || shortWide || seatRow ? 6 : 8,
        }}
      >
        {players.map((p, i) => {
          const s = i as Seat;
          const you = s === seat;
          // Server projects inert `bot-*` placeholders for empty online seats so
          // the lobby array stays length 4; treat them as open seats.
          const isOpen = !p || (!p.isBot && !p.connected && p.playerId.startsWith('bot-'));
          const status = isOpen
            ? m.empty
            : p.isBot
              ? m.botLabel(p.botKind ?? 'simple')
              : p.connected
                ? m.online
                : m.disconnected;
          const statusColor = isOpen
            ? GLASS.text2
            : p.isBot
              ? '#c9b3e6'
              : p.connected
                ? MENU.successHi
                : MENU.redHi;
          return (
            <div
              key={s}
              data-lobby-row=""
              data-testid={`lobby-seat-${s}`}
              style={{
                borderRadius: 10,
                padding: compact || shortWide || seatRow ? '5px 8px' : '7px 10px',
                background: you ? 'rgba(216,168,90,0.13)' : 'rgba(255,255,255,0.04)',
                border: you ? GLASS.borderGold : GLASS.border,
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr)',
                alignContent: 'start',
                gap: 2,
                minWidth: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span
                  style={{
                    fontFamily: GLASS.serif,
                    fontSize: compact || shortWide || seatRow ? 15 : 18,
                    fontWeight: 700,
                    color: GLASS.gold,
                    lineHeight: 1,
                  }}
                >
                  <SeatMark seat={s} />
                </span>
                <span style={{ ...labelStyle, whiteSpace: 'nowrap' }}>{m.seat(s)}</span>
              </div>
              <span
                title={isOpen ? undefined : p.displayName}
                style={{
                  fontWeight: 500,
                  fontSize: compact || shortWide || seatRow ? 13 : 14,
                  color: isOpen ? GLASS.text2 : GLASS.text,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {isOpen ? m.openSeat : p.displayName}
              </span>
              <span
                style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.2, color: statusColor }}
              >
                {you ? <span style={{ color: GLASS.gold }}>{m.you} · </span> : null}
                {status}
              </span>
              {canModerateGuestSeat({ isHost, isSolo, mySeat: seat, player: p }) ? (
                <div style={{ display: 'flex', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                  {props.onTransferHost ? (
                    <button
                      type="button"
                      data-testid={`make-host-seat-${s}`}
                      aria-label={m.makeNameHost(p!.displayName)}
                      onClick={() => props.onTransferHost?.(s)}
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        color: GLASS.gold,
                        background: 'rgba(216,168,90,0.14)',
                        border: GLASS.borderGold,
                        borderRadius: 6,
                        minHeight: 28,
                        padding: '3px 9px',
                        cursor: 'pointer',
                      }}
                    >
                      {m.makeHost}
                    </button>
                  ) : null}
                  {props.onKickSeat ? (
                    <button
                      type="button"
                      data-testid={`kick-seat-${s}`}
                      aria-label={m.kickName(p!.displayName)}
                      onClick={() => props.onKickSeat?.(s)}
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        color: '#f0a08e',
                        background: 'rgba(177,77,58,0.18)',
                        border: '1px solid rgba(240,160,142,0.45)',
                        borderRadius: 6,
                        minHeight: 28,
                        padding: '3px 9px',
                        cursor: 'pointer',
                      }}
                    >
                      {m.kick}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );

  const botsBodyFor = (stacked: boolean) =>
    hasBots ? (
      <>
        <div>
          <div style={labelStyle}>{m.botSkill}</div>
          {compact ? null : (
            <div style={{ fontSize: 12, fontWeight: 500, color: GLASS.text2, marginTop: 3 }}>
              {isSolo ? m.botSkillSolo : m.botSkillOnline}
            </div>
          )}
        </div>
        {editable.map((p) => {
          const s = p.seat as Seat;
          return (
            <div
              key={s}
              data-testid="lobby-bot-row"
              data-lobby-row=""
              style={
                stacked
                  ? { display: 'grid', gap: shortWide ? 2 : compact ? 4 : 5 }
                  : {
                      display: 'flex',
                      alignItems: 'center',
                      gap: compact ? 4 : 10,
                      flexWrap: 'wrap',
                    }
              }
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'baseline',
                  gap: 6,
                  minWidth: 64,
                  lineHeight: 1.1,
                }}
              >
                <span
                  style={{
                    fontFamily: GLASS.serif,
                    fontSize: shortWide ? 13 : compact ? 14 : 16,
                    color: GLASS.gold,
                    lineHeight: 1.1,
                  }}
                >
                  <SeatMark seat={s} />
                </span>
                <span style={{ ...labelStyle, lineHeight: 1.1 }}>{m.seat(s)}</span>
              </span>
              <div
                role="radiogroup"
                aria-label={m.seatBotSkill(s)}
                style={{
                  display: 'flex',
                  flex: 1,
                  minWidth: stacked ? 0 : 220,
                  background: 'rgba(0,0,0,0.28)',
                  borderRadius: 10,
                  padding: shortWide || compact ? 2 : 3,
                  margin: 0,
                  border: GLASS.border,
                  gap: 2,
                }}
              >
                {BOT_KINDS.map((kind) => {
                  const active = p.isBot && (p.botKind ?? 'simple') === kind;
                  return (
                    <label
                      key={kind}
                      title={m.botHint[kind]}
                      className="mj-glass-btn"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                        flex: 1,
                        padding: '0 4px',
                        cursor: 'pointer',
                        borderRadius: 8,
                        minHeight: shortWide ? 28 : compact ? 32 : 36,
                        fontFamily: GLASS.font,
                        fontSize: shortWide || compact ? 12 : 13,
                        fontWeight: 650,
                        letterSpacing: 0,
                        color: active ? GLASS.goldInk : GLASS.text2,
                        background: active ? GLASS.gold : 'transparent',
                        transition: 'background 160ms ease-out, color 160ms ease-out',
                      }}
                    >
                      <input
                        type="radio"
                        name={`bot-skill-${s}`}
                        value={kind}
                        aria-label={m.setSeatTo(s, m.botName[kind])}
                        checked={active}
                        onChange={() => props.onSeatBot(s, kind)}
                        style={{
                          appearance: 'none',
                          position: 'absolute',
                          inset: 0,
                          width: '100%',
                          height: '100%',
                          borderRadius: 'inherit',
                          margin: 0,
                          cursor: 'pointer',
                        }}
                      />
                      {m.botName[kind]}
                    </label>
                  );
                })}
              </div>
              {!isSolo && p.isBot ? (
                <GlassButton
                  kind="ghost"
                  minHeight={shortWide || compact ? 32 : 36}
                  ariaLabel={m.removeBot(s)}
                  onClick={() => props.onUnseatBot(s)}
                  style={{ fontSize: 13, fontWeight: 650, letterSpacing: 0 }}
                >
                  {m.remove}
                </GlassButton>
              ) : null}
            </div>
          );
        })}
      </>
    ) : null;
  const botsBody = botsBodyFor(false);

  const inviteBody = isLanHost ? (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={labelStyle}>{m.inviteSameWifi}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <code
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            color: GLASS.text,
            background: 'rgba(0,0,0,0.3)',
            border: GLASS.border,
            borderRadius: 10,
            padding: '7px 10px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {joinUrl}
        </code>
        <GlassButton
          kind={urlCopied ? 'primary' : 'secondary'}
          minHeight={36}
          ariaLabel={urlCopied ? m.joinUrlCopied : m.copyJoinUrl}
          onClick={() => copy(joinUrl)}
          style={{ fontSize: 13, fontWeight: 650, letterSpacing: 0 }}
        >
          {urlCopied ? m.copied : m.copyJoinUrl}
        </GlassButton>
      </div>
    </div>
  ) : null;

  const inviteCard = inviteBody ? (
    <GlassPanel style={{ padding: compact ? 12 : 14 }}>{inviteBody}</GlassPanel>
  ) : null;

  const rulesBody = (
    <RulePanel
      key={rulesCollapsed ? 'collapsed' : 'expanded'}
      rules={rules}
      isHost={isHost}
      onAction={onAction}
      collapsible={rulesCollapsed}
      flat
      compact={shortWide || sideScene}
      hideDisabledTimeout={compact}
    />
  );

  // One-handed play on an upright phone. Quick Match has Cancel nearest the
  // thumb. Any other room has Start there, with Leave next to it, in a row
  // narrow enough to reach across.
  const thumbSide = useGame((s) => s.settings.thumbSide);
  const inLesson = useTutorial((s) => s.active !== null);
  const thumb = activeThumbSide(thumbSide, {
    portraitPhone: isPortraitPhone(width, height),
    inLesson,
    handOver: false,
  });
  const quickMatchRow: CSSProperties | null = thumb && {
    flexDirection: thumb === 'left' ? 'row-reverse' : 'row',
    // A wrapped button stays on the chosen side too.
    justifyContent: 'flex-end',
  };
  const startLeaveRow: CSSProperties | null = thumb && {
    flexDirection: thumb === 'left' ? 'row' : 'row-reverse',
    justifySelf: thumb === 'left' ? 'start' : 'end',
    width: THUMB_ROW_WIDTH,
  };

  const startMatch = () => onAction({ t: 'startHand', seed: randomSeed() });
  const quickMatchBar = (
    <section
      aria-label={m.quickMatchQueue}
      data-testid="quick-match-banner"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        minWidth: 0,
        ...quickMatchRow,
        // The merged panel already frames its footer.
        ...(merged
          ? null
          : {
              padding: '8px 10px',
              borderRadius: 12,
              border: GLASS.borderGold,
              // Opaque, to stay readable over the 3D table.
              background: `linear-gradient(rgba(216,168,90,0.12), rgba(216,168,90,0.12)), ${MENU.voidMid}`,
            }),
      }}
    >
      <div
        style={{
          flex: '1 1 150px',
          minWidth: 0,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          gap: '2px 10px',
        }}
      >
        {matchmaking ? (
          <>
            <QuickMatchCountdown deadlineMs={matchmaking.deadlineMs} />
            <span
              data-testid="quick-match-humans"
              style={{ fontSize: 12, fontWeight: 600, color: GLASS.text }}
            >
              {m.playersOfFour(humans)}
            </span>
          </>
        ) : null}
        {filled ? null : (
          <span style={{ fontSize: 12, fontWeight: 500, lineHeight: 1.25, color: GLASS.text2 }}>
            {m.quickMatchBotFillNote}
          </span>
        )}
      </div>
      {isHost && filled ? (
        <GlassButton
          kind="primary"
          onClick={startMatch}
          style={{ fontSize: 14, letterSpacing: 0.2 }}
        >
          {m.startMatch}
        </GlassButton>
      ) : null}
      <GlassButton
        testID="quick-match-cancel"
        onClick={onLeave}
        style={{ border: GLASS.borderGold, fontSize: 14, letterSpacing: 0.2 }}
      >
        {m.cancel}
      </GlassButton>
    </section>
  );

  const actions = isQuickMatch ? (
    quickMatchBar
  ) : (
    <div
      style={{
        display: 'grid',
        gap: 6,
        // Back the disabled controls and instructions with opaque jade.
        // Paint into the gutter to preserve the full-height rules panel.
        ...(is3D && !merged && (!filled || !isHost)
          ? {
              background: MENU.voidMid,
              borderRadius: 12,
              boxShadow: `0 0 0 6px ${MENU.voidMid}`,
            }
          : null),
      }}
    >
      <div
        data-testid="lobby-start-leave"
        style={{
          display: 'flex',
          gap: 8,
          flexWrap: 'wrap',
          alignItems: 'center',
          ...startLeaveRow,
        }}
      >
        <GlassButton
          kind="primary"
          disabled={!isHost || !filled}
          onClick={startMatch}
          style={{
            flex: 1,
            minWidth: thumb ? 0 : 160,
            fontSize: 14,
            fontWeight: 650,
            letterSpacing: 0.2,
          }}
        >
          {m.startMatch}
        </GlassButton>
        <GlassButton
          kind="secondary"
          onClick={onLeave}
          style={{
            border: GLASS.borderGold,
            fontSize: 14,
            fontWeight: 650,
            letterSpacing: 0.2,
          }}
        >
          {m.leave}
        </GlassButton>
      </div>
      {isHost && !filled ? (
        <span style={{ fontSize: 12, fontWeight: 500, color: GLASS.text2 }}>{m.fillSeats}</span>
      ) : null}
    </div>
  );

  const column: CSSProperties = {
    display: 'grid',
    gap: shortWide || compact ? 4 : 9,
    alignContent: 'start',
    minWidth: 0,
  };

  return (
    <div
      data-testid={is3D ? 'lobby-3d' : 'lobby-glass'}
      data-reduced-motion={reducedMotion ? 'true' : undefined}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background: VOID_BG,
        fontFamily: GLASS.font,
        color: GLASS.text,
        boxSizing: 'border-box',
      }}
    >
      {backdrop ? (
        <div
          data-testid="lobby-3d-backdrop"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.85 }}
        >
          {backdrop(sideScene)}
        </div>
      ) : null}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          overflowY: pinFrame ? 'hidden' : 'auto',
          boxSizing: 'border-box',
          padding: `${pad + insets.top}px ${pad + insets.right}px ${bottomPad}px ${pad + insets.left}px`,
        }}
      >
        <div
          style={{
            maxWidth: sideScene ? 560 : twoCol ? 1040 : 720,
            margin: sideScene ? '0 0 0 24px' : '0 auto',
            minHeight: compact ? undefined : '100%',
            ...(pinFrame
              ? {
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: sideScene || (!is3D && !compact) ? 'center' : undefined,
                  gap: compact ? (stacked ? 6 : 10) : 14,
                }
              : { display: 'grid', alignContent: 'center', gap: 14 }),
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: landscapeHeader ? 'center' : 'flex-end',
              justifyContent: 'space-between',
              gap: compact && stacked ? 8 : 12,
              flexWrap: 'wrap',
              flex: 'none',
              ...(landscapeHeader ? { minHeight: LANDSCAPE_HEADER_MIN_H } : null),
            }}
          >
            <div
              style={
                landscapeHeader
                  ? { display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 100, flex: 1 }
                  : { display: 'grid', gap: compact ? 2 : 4 }
              }
            >
              {(!landscapeHeader || width >= 660) && (
                <span style={{ ...labelStyle, whiteSpace: 'nowrap' }}>
                  {isSolo ? m.soloVsBots : m.onlineMatch}
                </span>
              )}
              <h1
                style={{
                  margin: 0,
                  fontFamily: GLASS.serif,
                  fontSize: landscapeHeader || (compact && stacked) ? 20 : compact ? 24 : 28,
                  whiteSpace: 'nowrap',
                  fontWeight: 700,
                  letterSpacing: -0.3,
                  lineHeight: 1.05,
                  color: GLASS.text,
                }}
              >
                {isQuickMatch ? m.quickMatchQueue : m.lobby}
              </h1>
              {!landscapeHeader && !isQuickMatch && (
                <span
                  style={{
                    fontSize: compact ? 12 : 13,
                    fontWeight: 500,
                    lineHeight: 1.25,
                    color: GLASS.text2,
                  }}
                >
                  {isLanHost
                    ? m.shareLanUrl
                    : isHost
                      ? isSolo
                        ? m.soloIntro
                        : m.shareCode
                      : m.waitingForHost}
                </span>
              )}
            </div>
            {matchCode && !isSolo ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  aria-label={codeCopied ? m.codeCopied : m.copyMatchCode(matchCode)}
                  onClick={() => copy(matchCode)}
                  className="mj-glass-btn"
                  style={glassStyle({
                    borderRadius: 999,
                    padding: '0 14px 0 8px',
                    height: 44,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                    border: codeCopied ? '1px solid rgba(58,160,102,0.7)' : GLASS.borderGold,
                  })}
                >
                  <span style={labelStyle}>{m.code}</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                      fontSize: 15,
                      fontWeight: 700,
                      letterSpacing: 3,
                      color: codeCopied ? MENU.successHi : GLASS.gold,
                    }}
                  >
                    {codeCopied ? m.copied.toUpperCase() : matchCode}
                  </span>
                </button>
                {inviteUrl ? (
                  <GlassButton
                    kind={inviteCopied ? 'primary' : 'secondary'}
                    minHeight={44}
                    ariaLabel={inviteCopied ? m.inviteLinkCopied : m.copyInviteLink}
                    onClick={() => copy(inviteUrl)}
                    style={{ fontSize: 13, fontWeight: 650, letterSpacing: 0 }}
                  >
                    {inviteCopied ? m.linkCopied : m.copyInviteLink}
                  </GlassButton>
                ) : null}
              </div>
            ) : null}
            <FullscreenPrompt inline="table" />
          </header>
          {merged ? (
            <div
              style={
                pinMerged
                  ? {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: shortWide ? 4 : compact ? 8 : 9,
                      flex: '0 1 auto',
                      minHeight: 0,
                      minWidth: 0,
                    }
                  : column
              }
            >
              {is3D ? inviteCard : null}
              <GlassPanel
                testID="lobby-merged-panel"
                style={{
                  padding: 0,
                  position: 'relative',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 0,
                }}
              >
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    flex: '1 1 auto',
                    minHeight: 0,
                  }}
                >
                  <div
                    ref={panelRef}
                    data-testid="lobby-merged-scroll"
                    style={{
                      padding: shortWide ? '6px 8px' : compact ? PHONE_PANEL_PAD : 18,
                      display: 'grid',
                      gridTemplateColumns: shortWide && botsBody ? '1fr 1fr 1fr' : '1fr 1fr',
                      gap: 0,
                      minHeight: 0,
                      overflowY: pinMerged ? 'auto' : 'visible',
                      scrollPaddingBottom: PANEL_FADE_H + 6,
                    }}
                  >
                    {!is3D && inviteBody ? (
                      <div
                        style={{
                          gridColumn: '1 / -1',
                          paddingBottom: compact ? 10 : 14,
                          marginBottom: compact ? 10 : 14,
                          borderBottom: GLASS.border,
                        }}
                      >
                        {inviteBody}
                      </div>
                    ) : null}
                    <div
                      style={{
                        ...column,
                        paddingRight: shortWide ? 8 : compact ? PHONE_PANEL_PAD : 18,
                      }}
                    >
                      {seatsBody}
                      {botsUnderSeats && botsBody ? (
                        <div
                          data-testid="lobby-merged-bots"
                          style={{
                            ...column,
                            marginTop: 7,
                            paddingTop: 16,
                            borderTop: GLASS.border,
                          }}
                        >
                          {botsBody}
                        </div>
                      ) : null}
                    </div>
                    <div
                      style={{
                        ...column,
                        paddingLeft: shortWide ? 8 : compact ? PHONE_PANEL_PAD : 18,
                        paddingRight: shortWide && botsBody ? 8 : 0,
                        borderLeft: GLASS.border,
                      }}
                    >
                      {useAccordion ? (
                        <GlassDisclosure
                          title={m.rules}
                          summary={m.rulesRowShort(rules.faanMin, timerSecs)}
                          open={isOpen('rules')}
                          onToggle={() => toggleSection('rules')}
                          compact
                        >
                          {rulesBody}
                        </GlassDisclosure>
                      ) : (
                        rulesBody
                      )}
                    </div>
                    {botsBody && !botsUnderSeats ? (
                      shortWide ? (
                        <div
                          data-testid="lobby-merged-bots"
                          style={{
                            ...column,
                            paddingLeft: 8,
                            borderLeft: GLASS.border,
                          }}
                        >
                          {useAccordion ? (
                            <GlassDisclosure
                              title={m.bots}
                              summary={m.botCount(botCount)}
                              open={isOpen('bots')}
                              onToggle={() => toggleSection('bots')}
                              compact
                            >
                              {botsBodyFor(true)}
                            </GlassDisclosure>
                          ) : (
                            botsBodyFor(true)
                          )}
                        </div>
                      ) : (
                        <div
                          data-testid="lobby-merged-bots"
                          style={{
                            ...column,
                            gridColumn: '1 / -1',
                            marginTop: compact ? 12 : 16,
                            paddingTop: compact ? 12 : 16,
                            borderTop: GLASS.border,
                          }}
                        >
                          {botsBody}
                        </div>
                      )
                    ) : null}
                  </div>
                  {moreBelow ? (
                    <div
                      data-testid="lobby-panel-fade"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: PANEL_FADE_H,
                        pointerEvents: 'none',
                        background:
                          'linear-gradient(180deg, rgba(12,25,21,0) 0%, rgba(12,25,21,0.52) 100%)',
                      }}
                    />
                  ) : null}
                </div>
                <div
                  data-testid="lobby-merged-actions"
                  style={{
                    flex: 'none',
                    padding: shortWide ? '5px 8px' : '10px 18px',
                    borderTop: GLASS.border,
                  }}
                >
                  {actions}
                </div>
              </GlassPanel>
            </div>
          ) : stacked ? (
            <>
              <GlassPanel
                testID="lobby-portrait-panel"
                style={{
                  padding: 0,
                  position: 'relative',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  flex: '0 1 auto',
                  minHeight: 0,
                }}
              >
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    flex: '1 1 auto',
                    minHeight: 0,
                  }}
                >
                  <div
                    ref={panelRef}
                    data-testid="lobby-portrait-scroll"
                    data-fold-snapped={foldMaxHeight !== undefined ? 'true' : 'false'}
                    style={{
                      padding: compact
                        ? '8px 10px'
                        : `${PHONE_PANEL_PAD}px ${PHONE_PANEL_PAD + 2}px`,
                      display: 'grid',
                      gap: compact ? 8 : 12,
                      minHeight: 0,
                      overflowY: 'auto',
                      scrollPaddingBottom: PANEL_FADE_H + 6,
                      boxSizing: 'border-box',
                      ...(foldMaxHeight !== undefined ? { maxHeight: foldMaxHeight } : null),
                    }}
                  >
                    {inviteCard}
                    <div style={column}>{seatsBody}</div>
                    {botsBody ? (
                      <div
                        data-testid="lobby-portrait-bots"
                        style={{
                          ...column,
                          paddingTop: compact ? 8 : 12,
                          borderTop: GLASS.border,
                        }}
                      >
                        {useAccordion ? (
                          <GlassDisclosure
                            title={m.bots}
                            summary={`${m.botCount(botCount)} · ${m.tapToTune}`}
                            open={isOpen('bots')}
                            onToggle={() => toggleSection('bots')}
                            compact={false}
                          >
                            {botsBody}
                          </GlassDisclosure>
                        ) : (
                          botsBody
                        )}
                      </div>
                    ) : null}
                    {rulesCollapsed ? null : (
                      <div style={{ paddingTop: compact ? 8 : 12, borderTop: GLASS.border }}>
                        {useAccordion ? (
                          <GlassDisclosure
                            title={m.rules}
                            summary={m.rulesRow(rules.faanMin, timerSecs)}
                            open={isOpen('rules')}
                            onToggle={() => toggleSection('rules')}
                            compact={false}
                          >
                            {rulesBody}
                          </GlassDisclosure>
                        ) : (
                          rulesBody
                        )}
                      </div>
                    )}
                  </div>
                  {moreBelow ? (
                    <div
                      data-testid="lobby-panel-fade"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: PANEL_FADE_H,
                        pointerEvents: 'none',
                        background:
                          'linear-gradient(180deg, rgba(12,25,21,0) 0%, rgba(12,25,21,0.52) 100%)',
                      }}
                    />
                  ) : null}
                </div>
                {rulesCollapsed ? (
                  <div
                    data-testid="lobby-portrait-rules"
                    onClickCapture={(e) => {
                      const target = e.target as HTMLElement | null;
                      const btn = target?.closest?.('[aria-expanded]');
                      const label = btn?.getAttribute('aria-label');
                      if (label === m.showRules || label === m.hideRules) {
                        markRulesUserToggled();
                      }
                    }}
                    style={{
                      flex: '0 0 auto',
                      maxHeight: '75%',
                      overflowY: 'auto',
                      padding: `4px ${PHONE_PANEL_PAD + 2}px 6px`,
                      borderTop: GLASS.border,
                    }}
                  >
                    {rulesBody}
                  </div>
                ) : null}
              </GlassPanel>
              <div data-testid="lobby-portrait-actions" style={{ flex: 'none', marginTop: 'auto' }}>
                {actions}
              </div>
            </>
          ) : (
            <>
              <GlassPanel
                testID="lobby-desktop-panel"
                style={{
                  padding: 14,
                  display: 'grid',
                  gap: 10,
                  flex: '0 1 auto',
                  minHeight: 0,
                  overflowY: 'auto',
                }}
              >
                {inviteBody ? (
                  <div style={{ paddingBottom: 10, borderBottom: GLASS.border }}>{inviteBody}</div>
                ) : null}
                <div style={column}>{seatsBody}</div>
                {botsBody ? (
                  <div style={{ ...column, paddingTop: 10, borderTop: GLASS.border }}>
                    {botsBody}
                  </div>
                ) : null}
                <div style={{ paddingTop: 10, borderTop: GLASS.border }}>{rulesBody}</div>
              </GlassPanel>
              <div data-testid="lobby-desktop-actions" style={{ flex: 'none' }}>
                {actions}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
