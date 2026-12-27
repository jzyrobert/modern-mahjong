import type { Action, Seat } from '@mahjong/game-logic';
import { SEATS } from '@mahjong/game-logic';
import type { PublicPlayer, RuleConfig, SessionBotKind } from '@mahjong/protocol';
import * as Clipboard from 'expo-clipboard';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../../i18n';
import { canModerateGuestSeat } from '../../../net/host-controls';
import { buildInviteUrl, buildLanInviteUrl } from '../../../net/invite-url';
import type { JoinInfo } from '../../../net/join-info';
import type { LobbyState } from '../../../state/game';
import { BOT_KINDS } from '../../../ui/match/botOptions';
import { RulePanel } from '../../../ui/RulePanel';
import { useReducedMotion } from '../../../ui/tutorial/useReducedMotion';
import { SEAT_WIND_GLYPH } from '../../../ui/winds';
import { randomSeed } from '../../../util';
import { GLASS, GlassButton, GlassPanel, glassStyle, HUD_CSS, labelStyle } from './glass';
import {
  LOBBY_LANDSCAPE_FELT_BAND,
  LOBBY_PORTRAIT_FELT_BAND,
  LobbyTableBackdrop,
} from './LobbyTableBackdrop';

/**
 * Pre-game waiting room in the parlour's glass language, mounted by
 * `LobbyView` when the renderer resolves to `'3d'`. Same props and the
 * same accessible names as the classic lobby (`Start match`, `Leave`,
 * `Set seat N to …`, `Remove bot from seat N`) so the recipes and the
 * host-side rule logic (`RulePanel`) carry over unchanged. Web-only DOM.
 */
export interface Lobby3DViewProps {
  rules: RuleConfig;
  lobby: LobbyState | null;
  seat: Seat | null;
  isHost: boolean;
  matchCode: string | null;
  joinInfo: JoinInfo | null;
  onAction: (action: Action) => void;
  onLeave: () => void;
  onSeatBot: (seat: Seat, kind: SessionBotKind) => void;
  onUnseatBot: (seat: Seat) => void;
  onTransferHost?: ((seat: Seat) => void) | undefined;
  onKickSeat?: ((seat: Seat) => void) | undefined;
}

/** Deep jade void gradient matching the menu backdrop. */
const VOID_BG =
  'radial-gradient(ellipse 72% 42% at 50% 42%, rgba(28,66,51,0.72) 0%, rgba(18,44,34,0.42) 48%, rgba(11,21,18,0) 100%), ' +
  'radial-gradient(ellipse 42% 24% at 50% 42%, rgba(216,168,90,0.08) 0%, rgba(216,168,90,0) 100%), ' +
  'linear-gradient(180deg, #0b120f 0%, #0B1512 36%, #0B1512 72%, #0b120f 100%)';

/** Height of the scroll cue fade at the bottom of an overflowing panel. */
const PANEL_FADE_H = 22;
/**
 * Phone landscape: the header row is at least this tall so the merged
 * panel starts under the root `FullscreenPrompt` (its fullscreen pill
 * runs y 8–38 and the dismiss pill under it to y 64 at the top-right)
 * — round-6: the panel's top-right corner sat under the DISMISS pill.
 * 12 px pad + 47 + 10 px gap puts the panel's top edge at y = 69 (>= 68).
 */
const LANDSCAPE_HEADER_MIN_H = 47;
/** Phone panels (landscape three-column, portrait stack) use a tighter inset than desktop's 16. */
const PHONE_PANEL_PAD = 10;

/**
 * Whether a scroll container has more content below its fold — drives the
 * bottom fade. Re-measured on scroll and on size changes.
 */
function useOverflowBelow(ref: { current: HTMLDivElement | null }, enabled: boolean): boolean {
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) {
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
  }, [ref, enabled]);
  return more;
}

/**
 * Phone portrait: whether the Rules card collapses to its summary row.
 * The panel renders the expanded card first and measures its scroll
 * container before paint; only when the content overflows the capped
 * panel (height − header − Start row − felt band) does the card collapse
 * — round-7: the tall 412×915 phone had the room but showed the summary
 * row over ~300 px of table. Re-measured (expanded again) when the
 * viewport or insets change, so a rotation re-decides from scratch.
 */
function usePortraitRulesCollapse(
  ref: { current: HTMLDivElement | null },
  enabled: boolean,
  width: number,
  height: number,
  insets: { top: number; bottom: number },
): boolean {
  const sizeKey = `${width}x${height}+${insets.top}+${insets.bottom}`;
  const [fit, setFit] = useState<{ key: string; collapsed: boolean } | null>(null);
  const collapsed = enabled && fit?.key === sizeKey ? fit.collapsed : false;
  useLayoutEffect(() => {
    if (!enabled || fit?.key === sizeKey) return;
    const el = ref.current;
    if (!el) return;
    setFit({ key: sizeKey, collapsed: el.scrollHeight - el.clientHeight > 2 });
  }, [ref, enabled, sizeKey, fit]);
  return collapsed;
}

/**
 * Phone portrait: the scroll region's fold snaps to a row boundary. The
 * panel is capped by the felt band and the Start row, so where its fold
 * lands on the content is chance — on a 360×640 phone it cut the SEAT 3
 * skill control mid-row, half under the fade (round-6). When a row
 * (`data-lobby-row`: a bot-skill row, a seat card) straddles the fold at
 * rest, the region shrinks to end `FOLD_ROW_GAP` above that row, so what
 * shows is whole rows and the fade dims the gap, not a control. Measured
 * unconstrained once per size / content key (the same discipline as
 * `usePortraitRulesCollapse`); a scrolled region is left alone.
 */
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

function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (text: string) => {
    Clipboard.setStringAsync(text)
      .then(() => setCopied(true))
      .catch(() => {
        // Clipboard can be denied off-HTTPS; the text stays selectable.
      });
  };
  return [copied, copy];
}

export function LobbyGlass(props: Lobby3DViewProps) {
  const { m } = useI18n();
  const reducedMotion = useReducedMotion();
  const { rules, lobby, seat, isHost, matchCode, joinInfo, onAction, onLeave } = props;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compact = width < 768 || height < 600;
  const twoCol = width > height && width >= 700;
  // Phone landscape: one-row header, three-column panel, felt band below.
  const shortWide = compact && twoCol;
  // Phone portrait: header, one scrolling panel (Seats · Bot skill ·
  // collapsed Rules), the Start / Leave row, a felt band below — the
  // page itself never scrolls (`LOBBY_PORTRAIT_FELT_BAND`).
  const phonePortrait = compact && !twoCol;
  const sideScene = !compact && width >= 1100;
  const merged = twoCol && !sideScene;
  const pad = compact ? 12 : sideScene ? 16 : 24;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const moreBelow = useOverflowBelow(panelRef, shortWide || phonePortrait);
  const rulesCollapsed = usePortraitRulesCollapse(panelRef, phonePortrait, width, height, insets);
  const foldMaxHeight = useFoldSnap(
    panelRef,
    phonePortrait,
    `${width}x${height}+${insets.top}+${insets.bottom}|${rulesCollapsed ? 'c' : 'x'}|${
      lobby?.players.length ?? 0
    }|${matchCode ?? ''}`,
  );
  const isSolo = matchCode === 'SOLO';
  const isLanHost = !!(isHost && joinInfo?.kind === 'lan' && joinInfo.hostUrl && matchCode);
  const joinUrl =
    isLanHost && joinInfo?.kind === 'lan'
      ? buildLanInviteUrl(joinInfo.hostUrl, matchCode ?? '')
      : '';
  const inviteUrl = matchCode && !isSolo && !isLanHost ? buildInviteUrl(joinInfo, matchCode) : '';
  const [codeCopied, copyCode] = useCopied();
  const [urlCopied, copyUrl] = useCopied();
  const [inviteCopied, copyInvite] = useCopied();
  const filled = allSeatsFilled(lobby);
  const humans = lobby?.players.filter((p) => !p.isBot && p.connected).length ?? 0;

  const players = SEATS.map((s) => lobby?.players.find((p) => p.seat === s) ?? null);
  const editable = (lobby?.players ?? []).filter(
    (p) => p.seat !== null && p.seat !== seat && (p.isBot || !p.connected),
  );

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
          // 2×2 everywhere: four cards in one row squeeze a 14-char name
          // + 'Bot · Standard' into ~120 px on desktop's half-width column.
          gridTemplateColumns: '1fr 1fr',
          gap: shortWide ? 6 : 8,
        }}
      >
        {players.map((p, i) => {
          const s = i as Seat;
          const you = s === seat;
          // Server projects inert `bot-*` placeholders for empty online seats so
          // the lobby array stays length 4 (matching `LobbyPreview`); treat them
          // as open seats instead of disconnected human players.
          const isOpen = !p || (!p.isBot && !p.connected && p.playerId.startsWith('bot-'));
          const status = isOpen
            ? m.empty
            : p.isBot
              ? `${m.bot} · ${m.botName[p.botKind ?? 'simple']}`
              : p.connected
                ? m.online
                : m.disconnected;
          const statusColor = isOpen
            ? GLASS.text2
            : p.isBot
              ? '#c9b3e6'
              : p.connected
                ? '#7fd0a0'
                : '#f0a08e';
          return (
            <div
              key={s}
              data-lobby-row=""
              style={{
                borderRadius: 10,
                padding: shortWide ? '5px 8px' : compact ? '8px 10px' : '7px 10px',
                background: you ? 'rgba(216,168,90,0.13)' : 'rgba(255,255,255,0.04)',
                border: you ? GLASS.borderGold : GLASS.border,
                display: 'grid',
                gap: shortWide || !compact ? 2 : 4,
                minWidth: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span
                  style={{
                    fontFamily: GLASS.serif,
                    fontSize: shortWide ? 16 : 18,
                    fontWeight: 700,
                    color: GLASS.gold,
                    lineHeight: 1,
                  }}
                >
                  {SEAT_WIND_GLYPH[s]}
                </span>
                <span style={{ ...labelStyle, whiteSpace: 'nowrap' }}>{m.seat(s)}</span>
              </div>
              <span
                style={{
                  fontWeight: 500,
                  fontSize: shortWide ? 13 : 14,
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

  const hasBots = isHost && seat !== null && editable.length > 0;
  /**
   * Bot skill rows. `stacked` (the phone-landscape third column) puts
   * each seat's label above its segmented control instead of beside it,
   * so the control gets the column's full width rather than wrapping.
   * Phones drop the two-line hint: the segmented control explains
   * itself, and the 36 px it takes is what keeps the landscape column
   * from scrolling and the portrait panel above its felt band.
   */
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
                  ? { display: 'grid', gap: shortWide ? 2 : 5 }
                  : { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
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
                    fontSize: shortWide ? 13 : 16,
                    color: GLASS.gold,
                    lineHeight: 1.1,
                  }}
                >
                  {SEAT_WIND_GLYPH[s]}
                </span>
                <span style={{ ...labelStyle, lineHeight: 1.1 }}>{m.seat(s)}</span>
              </span>
              <fieldset
                aria-label={m.seatBotSkill(s)}
                style={{
                  display: 'flex',
                  flex: 1,
                  minWidth: stacked ? 0 : 220,
                  background: 'rgba(0,0,0,0.28)',
                  borderRadius: 10,
                  padding: shortWide ? 2 : 3,
                  margin: 0,
                  border: GLASS.border,
                  gap: 2,
                }}
              >
                {BOT_KINDS.map((kind) => {
                  const active = p.botKind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={active}
                      aria-label={m.setSeatTo(s, m.botName[kind])}
                      title={m.botHint[kind]}
                      onClick={() => props.onSeatBot(s, kind)}
                      className="mj-glass-btn"
                      style={{
                        appearance: 'none',
                        flex: 1,
                        border: 0,
                        cursor: 'pointer',
                        borderRadius: 8,
                        minHeight: shortWide ? 28 : 36,
                        fontFamily: GLASS.font,
                        fontSize: shortWide ? 12 : 13,
                        fontWeight: 650,
                        letterSpacing: 0,
                        color: active ? GLASS.goldInk : GLASS.text2,
                        background: active ? GLASS.gold : 'transparent',
                        transition: 'background 160ms ease-out, color 160ms ease-out',
                      }}
                    >
                      {m.botName[kind]}
                    </button>
                  );
                })}
              </fieldset>
              {!isSolo && p.isBot ? (
                <GlassButton
                  kind="ghost"
                  minHeight={shortWide ? 32 : 36}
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
          onClick={() => copyUrl(joinUrl)}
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

  // Phone portrait: the rules collapse to their one-line summary
  // (`Min 0 faan · no timer ▾`) only when the expanded card would push
  // the capped panel into a scroll (a phone in a browser); a tall phone
  // keeps the whole card (`usePortraitRulesCollapse`). A tap expands the
  // summary in place. `RulePanel` reads `collapsible` once, so the key
  // remounts it when the measurement flips.
  const rulesBody = (
    <RulePanel
      key={rulesCollapsed ? 'collapsed' : 'expanded'}
      rules={rules}
      isHost={isHost}
      onAction={onAction}
      theme="glass"
      collapsible={rulesCollapsed}
      flat
      compact={shortWide || sideScene}
      // On phones, make room for the settings that apply to this match.
      // Enabling the clock reveals the seconds field immediately.
      hideDisabledTimeout={compact}
    />
  );

  const actions = (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <GlassButton
          kind="primary"
          disabled={!isHost || !filled}
          onClick={() => onAction({ t: 'startHand', seed: randomSeed() })}
          style={{
            flex: 1,
            minWidth: 160,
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
    gap: shortWide ? 4 : compact ? 8 : 9,
    alignContent: 'start',
    minWidth: 0,
  };
  // Wide viewports: one 560 px content column at a 48 px inset on the
  // left, the whole waiting table framed in the free area right of it
  // (`LobbyTableBackdrop`, `lobbyCameraFor`).
  // Two-column viewports without a side scene (phone landscape, small
  // desktops): Seats, Rules and the Bot skill rows share one glass panel
  // split by hairlines instead of three panels with gutters — round-4 #4
  // found the 12 px slot between Seats and Rules showing a slice of plate
  // and wall, and round-4 #7 the one above Bot skill showing the rail.

  return (
    <div
      data-testid="lobby-3d"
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
      <style>{HUD_CSS}</style>
      <div
        data-testid="lobby-3d-backdrop"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.85 }}
      >
        <LobbyTableBackdrop side={sideScene} />
      </div>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          // Phones and desktop sideScene: the page itself never scrolls —
          // the panel scrolls internally so Start match stays pinned.
          overflowY: shortWide || phonePortrait || sideScene ? 'hidden' : 'auto',
          boxSizing: 'border-box',
          padding: `${pad + insets.top}px ${pad + insets.right}px ${
            shortWide
              ? LOBBY_LANDSCAPE_FELT_BAND + insets.bottom
              : phonePortrait
                ? LOBBY_PORTRAIT_FELT_BAND + insets.bottom
                : pad + insets.bottom
          }px ${pad + insets.left}px`,
        }}
      >
        <div
          style={{
            maxWidth: sideScene ? 560 : twoCol ? 1040 : 720,
            margin: sideScene ? '0 0 0 24px' : '0 auto',
            minHeight: compact ? undefined : '100%',
            ...(shortWide || phonePortrait || sideScene
              ? {
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: sideScene ? 'center' : undefined,
                  gap: 10,
                }
              : { display: 'grid', alignContent: 'center', gap: 14 }),
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: shortWide ? 'center' : 'flex-end',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              flex: 'none',
              ...(shortWide ? { minHeight: LANDSCAPE_HEADER_MIN_H } : null),
            }}
          >
            <div
              style={
                shortWide
                  ? { display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0, flex: 1 }
                  : { display: 'grid', gap: 4 }
              }
            >
              <span style={{ ...labelStyle, whiteSpace: 'nowrap' }}>
                {isSolo ? m.soloVsBots : m.onlineMatch}
              </span>
              <h1
                style={{
                  margin: 0,
                  fontFamily: GLASS.serif,
                  fontSize: shortWide ? 20 : compact ? 24 : 28,
                  fontWeight: 700,
                  letterSpacing: -0.3,
                  lineHeight: 1.05,
                  color: GLASS.text,
                }}
              >
                {m.lobby}
              </h1>
              <span
                style={{
                  fontSize: shortWide ? 12 : 13,
                  fontWeight: 500,
                  color: GLASS.text2,
                  ...(shortWide
                    ? {
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }
                    : null),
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
            </div>
            {matchCode && !isSolo ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  aria-label={codeCopied ? m.codeCopied : m.copyMatchCode(matchCode)}
                  onClick={() => copyCode(matchCode)}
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
                      color: codeCopied ? GLASS.success : GLASS.gold,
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
                    onClick={() => copyInvite(inviteUrl)}
                    style={{ fontSize: 13, fontWeight: 650, letterSpacing: 0 }}
                  >
                    {inviteCopied ? m.linkCopied : m.copyInviteLink}
                  </GlassButton>
                ) : null}
              </div>
            ) : null}
          </header>
          {merged ? (
            <div style={{ ...column, ...(shortWide ? { flex: '0 1 auto', minHeight: 0 } : null) }}>
              {inviteCard}
              {/* Phone landscape: three columns — Seats | Rules + Start |
                  Bot skill — inside a panel that never grows past the felt
                  band; when it still overflows (long names, invite card)
                  it scrolls inside, with a fade as the cue. Wider merged
                  viewports keep two columns with the bot rows underneath. */}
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
                      overflowY: shortWide ? 'auto' : 'visible',
                    }}
                  >
                    <div
                      style={{
                        ...column,
                        paddingRight: shortWide ? 8 : compact ? PHONE_PANEL_PAD : 18,
                      }}
                    >
                      {seatsBody}
                    </div>
                    <div
                      style={{
                        ...column,
                        paddingLeft: shortWide ? 8 : compact ? PHONE_PANEL_PAD : 18,
                        paddingRight: shortWide && botsBody ? 8 : 0,
                        borderLeft: GLASS.border,
                      }}
                    >
                      {rulesBody}
                    </div>
                    {botsBody ? (
                      shortWide ? (
                        <div
                          data-testid="lobby-merged-bots"
                          style={{
                            ...column,
                            paddingLeft: 8,
                            borderLeft: GLASS.border,
                          }}
                        >
                          {botsBodyFor(true)}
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
          ) : phonePortrait ? (
            <>
              {/* Phone portrait: Seats, Bot skill and the Rules share one
                  panel split by hairlines, capped so the Start / Leave row
                  and a band of the waiting table stay on screen; when it
                  still overflows (invite card, long names) it scrolls
                  inside with a fade as the cue. Collapsed Rules pin as the
                  panel's own footer row *under* the scroll region, so the
                  summary is never the line that sinks below the fold: on a
                  360×640 phone it sat clipped under the fade cue (round-6).
                  A tap expands it in place (its row grows, the scroll
                  region above gives way). */}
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
                      padding: `${PHONE_PANEL_PAD}px ${PHONE_PANEL_PAD + 2}px`,
                      display: 'grid',
                      gap: 12,
                      minHeight: 0,
                      overflowY: 'auto',
                      // The snapped height is the region's whole box (padding included).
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
                          paddingTop: 12,
                          borderTop: GLASS.border,
                        }}
                      >
                        {botsBody}
                      </div>
                    ) : null}
                    {rulesCollapsed ? null : (
                      <div style={{ paddingTop: 12, borderTop: GLASS.border }}>{rulesBody}</div>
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
