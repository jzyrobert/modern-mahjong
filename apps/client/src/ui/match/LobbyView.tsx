import type { Action, Seat } from '@mahjong/game-logic';
import { DEFAULT_RULES, SEATS } from '@mahjong/game-logic';
import type { PublicPlayer, RuleConfig, SessionBotKind } from '@mahjong/protocol';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { canModerateGuestSeat } from '../../net/host-controls';
import { buildOnlineInviteUrl } from '../../net/invite-url';
import type { JoinInfo } from '../../net/join-info';
import { type LobbyState, useGame } from '../../state/game';
import { Lobby3DView } from '../../three/entry';
import { resolveRenderer } from '../../three/renderer';
import { randomSeed } from '../../util';
import { RulePanel } from '../RulePanel';
import { GhostButton, PrimaryButton } from '../buttons';
import { COLORS, SUCCESS_PILL } from '../colors';
import { LanInviteCard } from '../menu/LanInviteCard';
import { LobbyPreview } from '../menu/LobbyPreview';
import { SEAT_WIND_GLYPH } from '../winds';
import { LobbyAccordion } from './LobbyAccordion';
import { BOT_DIFFICULTY_OPTIONS } from './botOptions';

// Phone-class viewport gate, kept in sync with `Match.tsx`'s shell
// switch so the lobby + the live match agree on what counts as
// "phone". Either dimension falling short routes here — catches both
// portrait (393×852, height >= 600 but width < 768) and landscape
// (852×393, width >= 768 but height < 600).
const DESKTOP_WIDTH = 768;
const DESKTOP_HEIGHT = 600;

interface LobbyViewProps {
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

/**
 * Pre-game waiting-room screen — shown while `state.phase === 'waiting'`.
 * Header + (LAN host's) join-URL copy chip + LAN invite card + lobby
 * preview + host bot-skill picker + rule panel + Start / Leave buttons.
 *
 * Extracted from `Match.tsx` so the live-match orchestrator only
 * concerns itself with the playing phases (spectator, stranded,
 * waiting-for-state, and the shell handoff). Local state for the
 * header copy-pulse lives here because no other render path of `Match`
 * mounts this component, so the hook order stays stable from `Match`'s
 * perspective.
 */
export function LobbyView(props: LobbyViewProps) {
  // Run the host-side prefs-apply effect once per mount regardless of
  // which layout renders below. Tracking it here means the dispatcher
  // is the single source of truth: a phone-vs-desktop flip during
  // mount (e.g. orientation change just as the lobby first appears)
  // doesn't fire a second setRules dispatch.
  useLobbyPrefsApply(props.isHost, props.rules, props.onAction);
  const { width, height } = useWindowDimensions();
  const rendererSetting = useGame((s) => s.settings.renderer);
  // The Three.js renderer gets the glass waiting room so the match
  // never opens on a cream page before cutting to the dark parlour.
  if (resolveRenderer(rendererSetting) === '3d' && Lobby3DView !== null) {
    return <Lobby3DView {...props} />;
  }
  const isPhone = width < DESKTOP_WIDTH || height < DESKTOP_HEIGHT;
  if (isPhone) return <LobbyAccordion {...props} />;
  return <DesktopLobbyView {...props} />;
}

function DesktopLobbyView({
  rules,
  lobby,
  seat,
  isHost,
  matchCode,
  joinInfo,
  onAction,
  onLeave,
  onSeatBot,
  onUnseatBot,
  onTransferHost,
  onKickSeat,
}: LobbyViewProps) {
  const isSolo = matchCode === 'SOLO';
  const isLanHost = !!(isHost && joinInfo?.kind === 'lan' && joinInfo.hostUrl && matchCode);
  // Mirror `LanInviteCard`'s URL construction so the header-row copy
  // button copies the same string guests would paste into a browser:
  // `<host>/match?code=<CODE>`. Trailing slashes on the host URL are
  // stripped to avoid `…//match?code=…`. Empty string when this user
  // isn't the LAN host (button is hidden in that case).
  const headerJoinUrl =
    isLanHost && joinInfo?.kind === 'lan'
      ? `${joinInfo.hostUrl.trim().replace(/\/$/, '')}/match?code=${encodeURIComponent(matchCode ?? '')}`
      : '';
  const onlineInviteUrl = matchCode && !isSolo && !isLanHost ? buildOnlineInviteUrl(matchCode) : '';

  // "COPIED" pulse for the header-row Copy URL / Copy invite link button.
  const [joinUrlCopied, setJoinUrlCopied] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  useEffect(() => {
    if (!joinUrlCopied) return;
    const t = setTimeout(() => setJoinUrlCopied(false), 1500);
    return () => clearTimeout(t);
  }, [joinUrlCopied]);
  useEffect(() => {
    if (!inviteCopied) return;
    const t = setTimeout(() => setInviteCopied(false), 1500);
    return () => clearTimeout(t);
  }, [inviteCopied]);

  const onCopyHeaderJoinUrl = async () => {
    if (!headerJoinUrl) return;
    try {
      await Clipboard.setStringAsync(headerJoinUrl);
      setJoinUrlCopied(true);
    } catch {
      // Clipboard access can be denied on non-HTTPS browsers or
      // backgrounded apps — the LanInviteCard below renders the
      // same URL with its own COPY/SHARE row as a fallback.
    }
  };

  const onCopyOnlineInvite = async () => {
    if (!onlineInviteUrl) return;
    try {
      await Clipboard.setStringAsync(onlineInviteUrl);
      setInviteCopied(true);
    } catch {
      /* clipboard denied — code remains selectable */
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.cream }} edges={['top', 'bottom']}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 24,
            maxWidth: 760,
            alignSelf: 'center',
            width: '100%',
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <Text
              accessibilityRole="header"
              style={{ fontSize: 28, fontWeight: '900', color: COLORS.ink }}
            >
              Lobby
            </Text>
            {/* Header-row quick-copy of the LAN join URL. Sits next to
             * the title so it's the first share affordance the host
             * sees on landing in the waiting room — the full
             * `LanInviteCard` below still has per-link COPY/SHARE
             * controls for the browser URL + native deep link. */}
            {isLanHost ? (
              <Pressable
                onPress={onCopyHeaderJoinUrl}
                accessibilityRole="button"
                accessibilityLabel={joinUrlCopied ? 'Join URL copied' : 'Copy join URL'}
                style={({ pressed }) => ({
                  backgroundColor: joinUrlCopied
                    ? SUCCESS_PILL.bg
                    : pressed
                      ? COLORS.creamPressed
                      : COLORS.creamLow,
                  borderColor: joinUrlCopied ? SUCCESS_PILL.border : COLORS.hairline,
                  borderWidth: 1,
                  borderRadius: 8,
                  paddingVertical: 6,
                  paddingHorizontal: 12,
                })}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '800',
                    letterSpacing: 0.6,
                    color: joinUrlCopied ? SUCCESS_PILL.fg : COLORS.ink,
                  }}
                >
                  {joinUrlCopied ? 'URL COPIED' : 'COPY JOIN URL'}
                </Text>
              </Pressable>
            ) : onlineInviteUrl ? (
              <Pressable
                onPress={onCopyOnlineInvite}
                accessibilityRole="button"
                accessibilityLabel={inviteCopied ? 'Invite link copied' : 'Copy invite link'}
                style={({ pressed }) => ({
                  backgroundColor: inviteCopied
                    ? SUCCESS_PILL.bg
                    : pressed
                      ? COLORS.creamPressed
                      : COLORS.creamLow,
                  borderColor: inviteCopied ? SUCCESS_PILL.border : COLORS.hairline,
                  borderWidth: 1,
                  borderRadius: 8,
                  paddingVertical: 6,
                  paddingHorizontal: 12,
                })}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '800',
                    letterSpacing: 0.6,
                    color: inviteCopied ? SUCCESS_PILL.fg : COLORS.ink,
                  }}
                >
                  {inviteCopied ? 'LINK COPIED' : 'COPY INVITE LINK'}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={{ marginTop: 4, marginBottom: 12, fontSize: 13, color: COLORS.ink3 }}>
            {isLanHost
              ? 'Share the join URL with friends on the same Wi-Fi. Start when everyone is ready.'
              : isHost
                ? 'Share the match code with friends. Start when everyone is ready.'
                : 'Waiting for the host to start the match.'}
          </Text>
          {/* Show the LAN invite URLs (with COPY/SHARE buttons) *above*
           * the LobbyPreview so the host's first reflex on landing in
           * the pre-game waiting room is to share the URL with guests
           * — the lobby preview is useful but secondary while the
           * other seats are still empty. */}
          {isLanHost && joinInfo?.kind === 'lan' ? (
            <LanInviteCard hostUrl={joinInfo.hostUrl} matchCode={matchCode ?? ''} />
          ) : null}
          {lobby ? <LobbyPreview lobby={lobby} matchCode={matchCode} /> : null}
          {lobby && isHost && seat !== null && !isSolo ? (
            <GuestModerationCard
              players={lobby.players}
              mySeat={seat}
              onTransferHost={onTransferHost}
              onKickSeat={onKickSeat}
            />
          ) : null}
          {lobby && isHost && seat !== null ? (
            <LobbySeatControls
              players={lobby.players}
              mySeat={seat}
              isSolo={isSolo}
              onSeat={onSeatBot}
              onUnseat={onUnseatBot}
            />
          ) : null}
          <RulePanel rules={rules} isHost={isHost} onAction={onAction} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <PrimaryButton
              // Mirror the server's all-seats-filled gate so the host
              // gets a disabled button instead of a silent error.
              disabled={!isHost || !allSeatsFilled(lobby)}
              // No explicit dealer — engine derives it from the
              // opening dice roll (highest sum wins; ties go to the
              // lowest-indexed seat). Subsequent hands rotate via
              // `nextDealer(state)` from `ResultPanel`'s "Start next
              // hand" button. Hardcoding `dealer: 0` here was the bug
              // that made the user always dealer regardless of dice.
              onPress={() => onAction({ t: 'startHand', seed: randomSeed() })}
            >
              Start match
            </PrimaryButton>
            <GhostButton onPress={onLeave}>Leave</GhostButton>
          </View>
          {isHost && !allSeatsFilled(lobby) ? (
            <Text style={{ marginTop: 6, fontSize: 12, color: COLORS.ink3 }}>
              Fill every seat with a player or a bot before starting.
            </Text>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

/**
 * Apply the user's persisted lobby rule preferences once per mount,
 * host-only. The server / solo transport always boots with
 * `DEFAULT_RULES`, so the first time the host lands in the lobby the
 * user's last-chosen `faanMin` + `turnTimeoutMs` need to be re-applied
 * via `setRules`. After that, any manual edit in `RulePanel` /
 * `LobbyAccordion`'s rule chips both updates the engine and writes
 * back to `lobbyRulePrefs`, so a reload-then-remount re-reads the
 * same prefs and the `applied` ref makes the dispatch a no-op when
 * state already matches.
 *
 * `looksFresh` gates the dispatch: only apply prefs when `state.rules`
 * still reads as the engine defaults. If anything (a test override
 * like `__MAHJONG_TEST_TURN_TIMEOUT_MS__`, a host's manual `setRules`
 * earlier in this match, a reload-restored non-default state) has
 * already moved `state.rules` off DEFAULT, leave it alone — otherwise
 * an e2e that explicitly arms a 800 ms timer would get stomped back
 * to 0 the moment the lobby mounts, and the test loses its hatch.
 *
 * Hoisted out of the original `LobbyView` body so the phone / desktop
 * dispatch in `LobbyView` can run it exactly once before deciding
 * which layout to render. Re-running it inside each branch would
 * dispatch `setRules` twice on an orientation flip while the lobby
 * was mounting.
 */
function useLobbyPrefsApply(
  isHost: boolean,
  rules: RuleConfig,
  onAction: (a: Action) => void,
): void {
  const prefsApplied = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally fire-once on mount as host. Including `rules` here would re-dispatch every time the user edits a rule in the rule editor (which both updates the engine state and writes back to lobbyPrefs) — that would race with the manual edit and overwrite it. `lobbyPrefs` is read live inside the effect for the same reason.
  useEffect(() => {
    if (!isHost || prefsApplied.current) return;
    prefsApplied.current = true;
    // Read both `rules` and `lobbyPrefs` live from the store at
    // effect-run time rather than the captured-at-render values. A
    // render between the host gaining `isHost` and this effect running
    // could otherwise miss a freshly-written pref or compare against
    // stale engine rules.
    const liveRules = useGame.getState().state?.rules ?? rules;
    const livePrefs = useGame.getState().settings.lobbyRulePrefs;
    const looksFresh =
      liveRules.faanMin === DEFAULT_RULES.faanMin &&
      liveRules.turnTimeoutMs === DEFAULT_RULES.turnTimeoutMs;
    if (!looksFresh) return;
    const drift =
      liveRules.faanMin !== livePrefs.faanMin ||
      liveRules.turnTimeoutMs !== livePrefs.turnTimeoutMs;
    if (drift) {
      onAction({
        t: 'setRules',
        rules: { faanMin: livePrefs.faanMin, turnTimeoutMs: livePrefs.turnTimeoutMs },
      });
    }
  }, [isHost]);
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

const BOT_KIND_OPTIONS = BOT_DIFFICULTY_OPTIONS;

interface LobbySeatControlsProps {
  players: readonly PublicPlayer[];
  mySeat: Seat;
  isSolo: boolean;
  onSeat: (seat: Seat, kind: SessionBotKind) => void;
  onUnseat: (seat: Seat) => void;
}

/**
 * Host's lobby controls — segmented Easy/Standard/Smart picker per
 * non-self, non-human-occupied seat, with a Remove button for online/LAN
 * (solo always has three bots in seats 1..3).
 */
function LobbySeatControls({ players, mySeat, isSolo, onSeat, onUnseat }: LobbySeatControlsProps) {
  // A bot reports `connected: true` (solo bots are "connected" to the
  // in-process loop), so the human predicate is connected-and-not-bot.
  const editable = players.filter(
    (p) => p.seat !== null && p.seat !== mySeat && (p.isBot || !p.connected),
  );
  if (editable.length === 0) return null;
  return (
    <View
      style={{
        marginTop: 12,
        backgroundColor: COLORS.paperHi,
        borderColor: COLORS.hairline,
        borderWidth: 1,
        borderRadius: 14,
        padding: 14,
        gap: 10,
      }}
    >
      <Text style={{ fontSize: 14, fontWeight: '900', color: COLORS.ink }}>Bot skill</Text>
      <Text style={{ fontSize: 12, color: COLORS.ink3, marginTop: -4 }}>
        {isSolo
          ? "Tune each opponent's strategy. Saved across sessions."
          : 'Fill empty seats with bots, or swap a bot’s strategy.'}
      </Text>
      {editable.map((p) => {
        const seat = p.seat as Seat;
        return (
          <View
            key={seat}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, minWidth: 70 }}>
              <Text
                style={{
                  fontFamily: 'Noto Serif TC',
                  fontSize: 16,
                  color: '#b14d3a',
                  fontWeight: '700',
                }}
              >
                {SEAT_WIND_GLYPH[seat]}
              </Text>
              <Text style={{ fontSize: 11, fontWeight: '800', color: COLORS.ink3 }}>
                SEAT {seat}
              </Text>
            </View>
            <View
              style={{
                flexDirection: 'row',
                flex: 1,
                minWidth: 220,
                backgroundColor: COLORS.creamLow,
                borderRadius: 8,
                padding: 2,
              }}
            >
              {BOT_KIND_OPTIONS.map((opt) => {
                const active = p.botKind === opt.kind;
                return (
                  <Pressable
                    key={opt.kind}
                    onPress={() => onSeat(seat, opt.kind)}
                    accessibilityLabel={`Set seat ${seat} to ${opt.label}`}
                    style={({ pressed }) => ({
                      flex: 1,
                      paddingVertical: 6,
                      borderRadius: 6,
                      alignItems: 'center',
                      backgroundColor: active
                        ? COLORS.accentSalmonSwatch
                        : pressed
                          ? COLORS.creamPressed
                          : 'transparent',
                    })}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: active ? '900' : '600',
                        color: active ? COLORS.red : COLORS.ink,
                        letterSpacing: 0.4,
                      }}
                    >
                      {opt.label.toUpperCase()}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {!isSolo && p.isBot ? (
              <Pressable
                onPress={() => onUnseat(seat)}
                accessibilityLabel={`Remove bot from seat ${seat}`}
                hitSlop={8}
                style={({ pressed }) => ({
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: COLORS.hairline,
                  backgroundColor: pressed ? COLORS.creamPressed : 'transparent',
                })}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.ink3 }}>REMOVE</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function GuestModerationCard({
  players,
  mySeat,
  onTransferHost,
  onKickSeat,
}: {
  players: readonly PublicPlayer[];
  mySeat: Seat;
  onTransferHost?: ((seat: Seat) => void) | undefined;
  onKickSeat?: ((seat: Seat) => void) | undefined;
}) {
  const guests = players.filter((p) =>
    canModerateGuestSeat({ isHost: true, isSolo: false, mySeat, player: p }),
  );
  if (guests.length === 0 || (!onTransferHost && !onKickSeat)) return null;
  return (
    <View
      style={{
        marginTop: 12,
        backgroundColor: COLORS.paperHi,
        borderColor: COLORS.hairline,
        borderWidth: 1,
        borderRadius: 14,
        padding: 14,
        gap: 8,
      }}
    >
      <Text style={{ fontSize: 14, fontWeight: '900', color: COLORS.ink }}>Guest seats</Text>
      {guests.map((p) => {
        const guestSeat = p.seat as Seat;
        return (
          <View
            key={guestSeat}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: COLORS.ink }}>
              {`${SEAT_WIND_GLYPH[guestSeat]} Seat ${guestSeat} · ${p.displayName}`}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {onTransferHost ? (
                <Pressable
                  testID={`make-host-seat-${guestSeat}`}
                  onPress={() => onTransferHost(guestSeat)}
                  accessibilityRole="button"
                  accessibilityLabel={`Make seat ${guestSeat} host`}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: COLORS.hairline,
                    backgroundColor: pressed ? COLORS.creamPressed : 'white',
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.ink }}>
                    Make host
                  </Text>
                </Pressable>
              ) : null}
              {onKickSeat ? (
                <Pressable
                  testID={`kick-seat-${guestSeat}`}
                  onPress={() => onKickSeat(guestSeat)}
                  accessibilityRole="button"
                  accessibilityLabel={`Kick seat ${guestSeat}`}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: COLORS.red,
                    backgroundColor: pressed ? COLORS.creamPressed : COLORS.accentSalmonSwatch,
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.red }}>Kick</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
