import type { Action, MatchLength, PayoutMode, Seat } from '@mahjong/game-logic';
import { FAAN_OPTIONS, FAAN_UNCAPPED, SEATS, faanCapOf } from '@mahjong/game-logic';
import type { PublicPlayer, RuleConfig, SessionBotKind } from '@mahjong/protocol';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { canModerateGuestSeat } from '../../net/host-controls';
import { buildInviteUrl, buildLanInviteUrl } from '../../net/invite-url';
import type { JoinInfo } from '../../net/join-info';
import { type LobbyState, useGame } from '../../state/game';
import { randomSeed } from '../../util';
import { GhostButton, PrimaryButton } from '../buttons';
import { COLORS, SUCCESS_PILL } from '../colors';
import { LanHostNote } from '../menu/LanInviteCard';
import { useIsLandscape } from '../useOrientation';
import { SEAT_WIND_GLYPH } from '../winds';
import { BOT_KINDS } from './botOptions';
import { RULE_PRESETS, matchingPresetId, presetLabel, presetRulePatch } from './rulePresets';

/**
 * Phone-class redesign of the pre-game waiting room. Replaces the
 * single-scroll `LobbyView` body on viewports below `Match.tsx`'s
 * DESKTOP breakpoint — the legacy layout pushes the primary
 * `Start match` CTA below the fold on short viewports (and out of
 * sight entirely in landscape).
 *
 * The redesign keeps the match code, player roster, and seat grid
 * always visible at the top, demotes Bots / Rules / Invite into
 * independently collapsible accordion rows, and pins the
 * Start / Leave buttons to a sticky bottom action bar so the host's
 * primary action is never scrolled off screen.
 *
 * Dispatched from `LobbyView` once viewport classification falls
 * below the desktop threshold; tablets and desktop browsers keep
 * the existing layout.
 *
 * Behaviour mirrors `LobbyView`'s desktop layout where the UX is
 * unchanged (action discriminators, lobbyRulePrefs persistence,
 * remove-bot for online/LAN, deep-link generated via
 * `Linking.createURL`). Two design assumptions in the handoff
 * needed adjustment to match the rest of the client; see the inline
 * notes at each call site.
 */

/** Seconds per turn; 0 is no limit. */
const TURN_TIMER_OPTIONS = [0, 10, 20, 45] as const;

type AccordionSection = 'bots' | 'rules' | 'invite';

interface LobbyAccordionProps {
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

export function LobbyAccordion(props: LobbyAccordionProps) {
  // `useIsLandscape` reads `matchMedia('(orientation: landscape)')` on
  // web so the Android soft keyboard's `innerHeight` shrink doesn't
  // flip the orientation guard mid-tap and unmount the focused subtree
  // — see the hook's comment for the wider rationale and PR #389's
  // matching fix in `MobileLobby`.
  const isLandscape = useIsLandscape();
  return isLandscape ? <LandscapeBody {...props} /> : <PortraitBody {...props} />;
}

/**
 * Per-body derived state shared between `PortraitBody` and
 * `LandscapeBody`. Each body renders a structurally different layout
 * but consumes the same predicates and counts; hoisting the
 * derivation here keeps the two layouts in lockstep and makes the
 * "what's the same" / "what's different" boundary visible to a
 * reader. Only one body renders at a time so the hook is called at
 * most once per `LobbyAccordion` render.
 */
function useLobbyAccordionState(props: LobbyAccordionProps) {
  const { rules, lobby, matchCode, isHost, joinInfo, onAction } = props;
  const isSolo = matchCode === 'SOLO';
  const isLanHost = !!(isHost && joinInfo?.kind === 'lan' && joinInfo.hostUrl && matchCode);
  const players = lobby?.players ?? [];
  const allFilled = isAllSeatsFilled(lobby);
  const humanCount = players.filter((p) => !p.isBot && p.connected).length;
  const botCount = players.filter((p) => p.isBot).length;
  const timerSecs = rules.turnTimeoutMs === 0 ? null : Math.round(rules.turnTimeoutMs / 1000);
  const set = useRuleSetter(onAction);
  const { isOpen, toggleSection } = usePersistedOpenSections();
  return {
    isSolo,
    isLanHost,
    players,
    allFilled,
    humanCount,
    botCount,
    timerSecs,
    set,
    isOpen,
    toggleSection,
  };
}

// ─── Portrait layout ────────────────────────────────────────────────

function PortraitBody(props: LobbyAccordionProps) {
  const { m } = useI18n();
  const {
    rules,
    lobby,
    seat: mySeat,
    isHost,
    matchCode,
    joinInfo,
    onAction,
    onLeave,
    onSeatBot,
    onUnseatBot,
  } = props;
  const {
    isSolo,
    isLanHost,
    players,
    allFilled,
    humanCount,
    botCount,
    timerSecs,
    set,
    isOpen,
    toggleSection,
  } = useLobbyAccordionState(props);

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 10 }}>
          <HeaderRow humanCount={humanCount} compact={false} />
          {/* SOLO matches don't have a server-side code worth sharing —
              the legacy LobbyView already hid the share affordance for
              this case, so keep parity here. */}
          {matchCode && !isSolo ? (
            <MatchCodeChip
              matchCode={matchCode}
              inviteUrl={isLanHost ? null : buildInviteUrl(joinInfo, matchCode)}
              compact={false}
            />
          ) : null}
          <LanHostNote />
          <SeatGrid
            players={players}
            compact={false}
            isHost={isHost}
            isSolo={isSolo}
            mySeat={mySeat}
            onTransferHost={props.onTransferHost}
            onKickSeat={props.onKickSeat}
          />
          {/* The handoff puts Bots above Rules unconditionally. For
              non-hosts there's nothing actionable in Bots (skill
              picker requires host privileges); hide the row entirely
              instead of rendering a disabled placeholder — matches
              the legacy LobbySeatControls visibility gate. */}
          {isHost && lobby && mySeat !== null ? (
            <AccordionRow
              sectionKey="bots"
              title={m.bots}
              summary={`${m.botCount(botCount)} · ${m.tapToTune}`}
              open={isOpen('bots')}
              onToggle={toggleSection}
              compact={false}
            >
              <BotsBody
                players={lobby.players}
                mySeat={mySeat}
                isSolo={isSolo}
                onSeat={onSeatBot}
                onUnseat={onUnseatBot}
                compact={false}
              />
            </AccordionRow>
          ) : null}
          <AccordionRow
            sectionKey="rules"
            title={m.rules}
            summary={m.rulesRow(rules.faanMin, timerSecs)}
            open={isOpen('rules')}
            onToggle={toggleSection}
            compact={false}
          >
            <RulesBody rules={rules} disabled={!isHost} onSet={set} />
            {!isHost ? (
              <Text style={{ marginTop: 6, fontSize: 11, color: COLORS.ink3 }}>
                {m.onlyHostRules}
              </Text>
            ) : null}
          </AccordionRow>
          {isLanHost && joinInfo?.kind === 'lan' ? (
            <AccordionRow
              sectionKey="invite"
              title={m.invite}
              summary={m.shareLan}
              open={isOpen('invite')}
              onToggle={toggleSection}
              compact={false}
            >
              <InviteBody hostUrl={joinInfo.hostUrl} matchCode={matchCode ?? ''} compact={false} />
            </AccordionRow>
          ) : null}
        </ScrollView>
        <ActionBar
          isHost={isHost}
          allFilled={allFilled}
          onStart={() => onAction({ t: 'startHand', seed: randomSeed() })}
          onLeave={onLeave}
          compact={false}
        />
      </SafeAreaView>
    </View>
  );
}

// ─── Landscape layout ───────────────────────────────────────────────

function LandscapeBody(props: LobbyAccordionProps) {
  const { m } = useI18n();
  const {
    rules,
    lobby,
    seat: mySeat,
    isHost,
    matchCode,
    joinInfo,
    onAction,
    onLeave,
    onSeatBot,
    onUnseatBot,
  } = props;
  const { width } = useWindowDimensions();
  const {
    isSolo,
    isLanHost,
    players,
    allFilled,
    humanCount,
    botCount,
    timerSecs,
    set,
    isOpen,
    toggleSection,
  } = useLobbyAccordionState(props);

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
          {/* Left column: title + match-code + compact seat grid */}
          <ScrollView
            style={{ width: width * 0.42, borderRightColor: COLORS.hairline, borderRightWidth: 1 }}
            contentContainerStyle={{ padding: 10, gap: 6 }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 4,
              }}
            >
              <Text
                accessibilityRole="header"
                style={{ fontSize: 18, fontWeight: '900', color: COLORS.ink }}
              >
                {m.lobby}
              </Text>
              <Text
                style={{ fontSize: 9, fontWeight: '800', color: COLORS.ink3, letterSpacing: 0.5 }}
              >
                {isSolo ? m.solo.toUpperCase() : isLanHost ? m.lan : `${humanCount}/4`}
              </Text>
            </View>
            {matchCode && !isSolo ? (
              <MatchCodeChip
                matchCode={matchCode}
                inviteUrl={isLanHost ? null : buildInviteUrl(joinInfo, matchCode)}
                compact
              />
            ) : null}
            <LanHostNote />
            <SeatGrid
              players={players}
              compact
              isHost={isHost}
              isSolo={isSolo}
              mySeat={mySeat}
              onTransferHost={props.onTransferHost}
              onKickSeat={props.onKickSeat}
            />
          </ScrollView>
          {/* Right column: accordion rows */}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 10, gap: 6 }}>
            {isHost && lobby && mySeat !== null ? (
              <AccordionRow
                sectionKey="bots"
                title={m.bots}
                summary={m.botCount(botCount)}
                open={isOpen('bots')}
                onToggle={toggleSection}
                compact
              >
                <BotsBody
                  players={lobby.players}
                  mySeat={mySeat}
                  isSolo={isSolo}
                  onSeat={onSeatBot}
                  onUnseat={onUnseatBot}
                  compact
                />
              </AccordionRow>
            ) : null}
            <AccordionRow
              sectionKey="rules"
              title={m.rules}
              summary={m.rulesRowShort(rules.faanMin, timerSecs)}
              open={isOpen('rules')}
              onToggle={toggleSection}
              compact
            >
              <RulesBody rules={rules} disabled={!isHost} onSet={set} />
            </AccordionRow>
            {isLanHost && joinInfo?.kind === 'lan' ? (
              <AccordionRow
                sectionKey="invite"
                title={m.invite}
                summary={m.shareLan}
                open={isOpen('invite')}
                onToggle={toggleSection}
                compact
              >
                <InviteBody hostUrl={joinInfo.hostUrl} matchCode={matchCode ?? ''} compact />
              </AccordionRow>
            ) : null}
          </ScrollView>
        </View>
        <ActionBar
          isHost={isHost}
          allFilled={allFilled}
          onStart={() => onAction({ t: 'startHand', seed: randomSeed() })}
          onLeave={onLeave}
          compact
        />
      </SafeAreaView>
    </View>
  );
}

// ─── Shared sub-components ──────────────────────────────────────────

function HeaderRow({ humanCount, compact }: { humanCount: number; compact: boolean }) {
  const { m } = useI18n();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text
        accessibilityRole="header"
        style={{
          fontSize: compact ? 18 : 22,
          fontWeight: '900',
          color: COLORS.ink,
        }}
      >
        {m.lobby}
      </Text>
      <Text
        style={{
          fontSize: compact ? 9 : 11,
          fontWeight: '700',
          color: COLORS.ink3,
          letterSpacing: 0.4,
        }}
      >
        {m.playersOfFour(humanCount).toUpperCase()}
      </Text>
    </View>
  );
}

function MatchCodeChip({
  matchCode,
  compact,
  inviteUrl,
}: {
  matchCode: string;
  compact: boolean;
  /** `null` when the link has its own card, as it does for the LAN host. */
  inviteUrl: string | null;
}) {
  const { m } = useI18n();
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  useEffect(() => {
    if (!linkCopied) return;
    const t = setTimeout(() => setLinkCopied(false), 1500);
    return () => clearTimeout(t);
  }, [linkCopied]);
  const onCopy = async () => {
    try {
      await Clipboard.setStringAsync(matchCode);
      setCopied(true);
    } catch {
      // Clipboard denial — fall back to long-press selection on the
      // visible code text. Same fallback pattern as `LobbyPreview`.
    }
  };
  const onCopyLink = async () => {
    if (!inviteUrl) return;
    try {
      await Clipboard.setStringAsync(inviteUrl);
      setLinkCopied(true);
    } catch {
      /* silent */
    }
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 6 : 8 }}>
      <Pressable
        onPress={onCopy}
        accessibilityRole="button"
        accessibilityLabel={copied ? m.codeCopied : m.copyMatchCode(matchCode)}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 6 : 10,
          backgroundColor: copied
            ? SUCCESS_PILL.bg
            : pressed
              ? COLORS.creamPressed
              : COLORS.paperHi,
          borderColor: copied ? SUCCESS_PILL.border : COLORS.hairline,
          borderWidth: 1,
          borderRadius: compact ? 8 : 10,
          paddingVertical: compact ? 6 : 8,
          paddingHorizontal: compact ? 8 : 12,
        })}
      >
        <View
          style={{
            width: compact ? 7 : 8,
            height: compact ? 7 : 8,
            borderRadius: 4,
            backgroundColor: COLORS.success,
          }}
        />
        <Text
          style={{
            fontFamily: 'JetBrains Mono',
            fontSize: compact ? 13 : 16,
            fontWeight: '800',
            letterSpacing: compact ? 2 : 3,
            color: COLORS.ink,
          }}
        >
          {matchCode}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          style={{
            backgroundColor: copied ? SUCCESS_PILL.bg : COLORS.creamLow,
            borderColor: copied ? SUCCESS_PILL.border : COLORS.hairline,
            borderWidth: 1,
            borderRadius: compact ? 5 : 6,
            paddingVertical: compact ? 3 : 4,
            paddingHorizontal: compact ? 7 : 10,
          }}
        >
          <Text
            style={{
              fontSize: compact ? 9 : 11,
              fontWeight: '800',
              letterSpacing: 0.6,
              color: copied ? SUCCESS_PILL.fg : COLORS.ink,
            }}
          >
            {(copied ? m.copied : m.copy).toUpperCase()}
          </Text>
        </View>
      </Pressable>
      {inviteUrl ? (
        <Pressable
          onPress={onCopyLink}
          accessibilityRole="button"
          accessibilityLabel={linkCopied ? m.inviteLinkCopied : m.copyInviteLink}
          style={({ pressed }) => ({
            backgroundColor: linkCopied
              ? SUCCESS_PILL.bg
              : pressed
                ? COLORS.creamPressed
                : COLORS.paperHi,
            borderColor: linkCopied ? SUCCESS_PILL.border : COLORS.hairline,
            borderWidth: 1,
            borderRadius: compact ? 8 : 10,
            paddingVertical: compact ? 6 : 8,
            paddingHorizontal: compact ? 8 : 10,
          })}
        >
          <Text
            style={{
              fontSize: compact ? 10 : 11,
              fontWeight: '800',
              letterSpacing: 0.5,
              color: linkCopied ? SUCCESS_PILL.fg : COLORS.ink,
            }}
          >
            {(linkCopied ? m.linkCopied : m.copyLink).toUpperCase()}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function SeatGrid({
  players,
  compact,
  isHost = false,
  isSolo = true,
  mySeat = null,
  onTransferHost,
  onKickSeat,
}: {
  players: readonly PublicPlayer[];
  compact: boolean;
  isHost?: boolean;
  isSolo?: boolean;
  mySeat?: Seat | null;
  onTransferHost?: ((seat: Seat) => void) | undefined;
  onKickSeat?: ((seat: Seat) => void) | undefined;
}) {
  const { m } = useI18n();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: compact ? 4 : 8 }}>
      {SEATS.map((seat) => {
        const p = players.find((x) => x.seat === seat) ?? null;
        const filled = !!p && (p.isBot || p.connected);
        const radius = compact ? 8 : 10;
        const padV = compact ? 6 : 10;
        const padH = compact ? 8 : 10;
        return (
          <View
            key={seat}
            style={{
              flexBasis: '47%',
              flexGrow: 1,
              backgroundColor: filled ? COLORS.creamLow : 'transparent',
              borderColor: COLORS.hairline,
              borderWidth: 1,
              borderStyle: filled ? 'solid' : 'dashed',
              borderRadius: radius,
              paddingVertical: padV,
              paddingHorizontal: padH,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: compact ? 'center' : 'baseline',
                gap: compact ? 4 : 6,
              }}
            >
              <Text
                style={{
                  fontFamily: 'Noto Serif TC',
                  fontSize: compact ? 13 : 16,
                  color: COLORS.red,
                  fontWeight: '700',
                  lineHeight: compact ? 13 : 16,
                }}
              >
                {SEAT_WIND_GLYPH[seat]}
              </Text>
              <Text
                style={{
                  fontSize: compact ? 9 : 10,
                  fontWeight: '800',
                  color: COLORS.ink3,
                  letterSpacing: 0.6,
                }}
              >
                {m.seat(seat).toUpperCase()}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              style={{
                marginTop: compact ? 2 : 4,
                fontSize: compact ? 11 : 13,
                fontWeight: '800',
                color: filled ? COLORS.ink : COLORS.ink3,
                fontStyle: filled ? 'normal' : 'italic',
              }}
            >
              {filled && p ? p.displayName : `${m.openSeat}…`}
            </Text>
            {filled && p ? (
              <Text
                style={{
                  marginTop: 2,
                  fontSize: 9,
                  fontWeight: '800',
                  color: p.isBot ? COLORS.bot : SUCCESS_PILL.fg,
                  letterSpacing: 0.4,
                }}
              >
                {/* The handoff hardcoded a literal "BOT" badge for
                    all bot seats, which would have dropped the kind
                    info the legacy `LobbyPreview.StatusPill` surfaces
                    as "Bot (Smart)" / "Bot (Standard)" / "Bot (Easy)".
                    Use `botLabel` so the badge stays an at-a-
                    glance difficulty cue and the existing solo-bot-
                    skills e2e test continues to find it. */}
                {p.isBot
                  ? m.botLabel(p.botKind ?? 'simple')
                  : (p.connected ? m.online : m.offline).toUpperCase()}
              </Text>
            ) : null}
            {p && canModerateGuestSeat({ isHost, isSolo, mySeat, player: p }) ? (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                {onTransferHost ? (
                  <Pressable
                    testID={`make-host-seat-${seat}`}
                    onPress={() => onTransferHost(seat)}
                    accessibilityRole="button"
                    accessibilityLabel={m.makeNameHost(p.displayName)}
                    style={{
                      minHeight: 28,
                      justifyContent: 'center',
                      paddingHorizontal: 8,
                      borderRadius: 5,
                      borderWidth: 1,
                      borderColor: COLORS.hairline,
                      backgroundColor: 'white',
                    }}
                  >
                    <Text style={{ fontSize: 9, fontWeight: '800', color: COLORS.ink }}>
                      {m.makeHost}
                    </Text>
                  </Pressable>
                ) : null}
                {onKickSeat ? (
                  <Pressable
                    testID={`kick-seat-${seat}`}
                    onPress={() => onKickSeat(seat)}
                    accessibilityRole="button"
                    accessibilityLabel={m.kickName(p.displayName)}
                    style={{
                      minHeight: 28,
                      justifyContent: 'center',
                      paddingHorizontal: 8,
                      borderRadius: 5,
                      borderWidth: 1,
                      borderColor: COLORS.red,
                      backgroundColor: COLORS.accentSalmonSwatch,
                    }}
                  >
                    <Text style={{ fontSize: 9, fontWeight: '800', color: COLORS.red }}>
                      {m.kick}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

interface AccordionRowProps<K extends string> {
  sectionKey: K;
  title: string;
  summary: string;
  open: boolean;
  onToggle: (k: K) => void;
  compact: boolean;
  children: React.ReactNode;
}

function AccordionRow<K extends string>({
  sectionKey,
  title,
  summary,
  open,
  onToggle,
  compact,
  children,
}: AccordionRowProps<K>) {
  const { m } = useI18n();
  const vp = compact ? 8 : 10;
  const hp = compact ? 10 : 12;
  return (
    <View
      style={{
        backgroundColor: COLORS.paperHi,
        borderColor: COLORS.hairline,
        borderWidth: 1,
        borderRadius: 10,
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={() => onToggle(sectionKey)}
        accessibilityRole="button"
        accessibilityLabel={(open ? m.collapse : m.expand)(title)}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: vp,
          paddingHorizontal: hp,
          backgroundColor: pressed ? COLORS.creamPressed : 'transparent',
        })}
      >
        <Text
          style={{
            fontSize: compact ? 12 : 13,
            fontWeight: '900',
            color: COLORS.ink,
            width: compact ? 54 : 64,
          }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            fontSize: compact ? 11 : 12,
            color: COLORS.ink3,
            fontWeight: '600',
          }}
        >
          {summary}
        </Text>
        <Text style={{ fontSize: 14, color: COLORS.ink3, fontWeight: '800' }}>
          {open ? '−' : '+'}
        </Text>
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: hp, paddingBottom: vp, paddingTop: 2 }}>{children}</View>
      ) : null}
    </View>
  );
}

interface BotsBodyProps {
  players: readonly PublicPlayer[];
  mySeat: Seat;
  isSolo: boolean;
  onSeat: (seat: Seat, kind: SessionBotKind) => void;
  onUnseat: (seat: Seat) => void;
  compact: boolean;
}

function BotsBody({ players, mySeat, isSolo, onSeat, onUnseat, compact }: BotsBodyProps) {
  const { m } = useI18n();
  // Same predicate the legacy `LobbySeatControls` uses: my seat is
  // never editable, human-connected seats stay frozen so the host
  // can't kick a guest, but bot or open seats are tunable. The
  // predicate is typed as a type guard so the post-filter rows can
  // address `p.seat` as `Seat` without a downstream cast.
  const editable = players.filter(
    (p): p is PublicPlayer & { seat: Seat } =>
      p.seat !== null && p.seat !== mySeat && (p.isBot || !p.connected),
  );
  if (editable.length === 0) {
    return <Text style={{ fontSize: 11, color: COLORS.ink3 }}>{m.noBotSeats}</Text>;
  }
  return (
    <View style={{ gap: compact ? 6 : 8 }}>
      {editable.map((p) => {
        const seat = p.seat;
        return (
          <View
            key={seat}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: compact ? 6 : 8,
              flexWrap: 'wrap',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, minWidth: 60 }}>
              <Text
                style={{
                  fontFamily: 'Noto Serif TC',
                  fontSize: compact ? 13 : 14,
                  color: COLORS.red,
                  fontWeight: '700',
                }}
              >
                {SEAT_WIND_GLYPH[seat]}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '800', color: COLORS.ink3 }}>
                {m.seat(seat).toUpperCase()}
              </Text>
            </View>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={m.seatBotSkill(seat)}
              style={{
                flexDirection: 'row',
                flex: 1,
                minWidth: 160,
                backgroundColor: COLORS.creamLow,
                borderRadius: 6,
                padding: 2,
              }}
            >
              {BOT_KINDS.map((kind) => {
                const active = p.botKind === kind;
                return (
                  <Pressable
                    key={kind}
                    onPress={() => onSeat(seat, kind)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    aria-checked={active}
                    accessibilityLabel={m.setSeatTo(seat, m.botName[kind])}
                    style={({ pressed }) => ({
                      flexGrow: 1,
                      paddingVertical: compact ? 4 : 6,
                      minHeight: 32,
                      justifyContent: 'center',
                      borderRadius: 4,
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
                        fontSize: compact ? 9 : 10,
                        fontWeight: active ? '900' : '700',
                        color: active ? COLORS.red : COLORS.ink,
                        letterSpacing: 0.3,
                      }}
                    >
                      {m.botName[kind].toUpperCase()}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {/* Online/LAN hosts can vacate a bot to free the seat for
                a real guest. Solo has bots permanently in seats 1-3 so
                a remove control would be a no-op there — mirror the
                legacy gate. */}
            {!isSolo && p.isBot ? (
              <Pressable
                onPress={() => onUnseat(seat)}
                accessibilityRole="button"
                accessibilityLabel={m.removeBot(seat)}
                hitSlop={6}
                style={({ pressed }) => ({
                  paddingVertical: compact ? 4 : 6,
                  paddingHorizontal: compact ? 8 : 10,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: COLORS.hairline,
                  backgroundColor: pressed ? COLORS.creamPressed : 'transparent',
                })}
              >
                <Text
                  style={{
                    fontSize: compact ? 9 : 10,
                    fontWeight: '800',
                    color: COLORS.ink3,
                    letterSpacing: 0.3,
                  }}
                >
                  {m.remove.toUpperCase()}
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

interface RulesBodyProps {
  rules: RuleConfig;
  disabled: boolean;
  onSet: (patch: Partial<RuleConfig>) => void;
}

function RulesBody({ rules, disabled, onSet }: RulesBodyProps) {
  const { t, m } = useI18n();
  const timerOff = rules.turnTimeoutMs === 0;
  const secs = timerOff ? 0 : Math.round(rules.turnTimeoutMs / 1000);
  const activeLength: MatchLength = rules.matchLength ?? 'endless';
  const activePayout: PayoutMode = rules.payoutMode ?? 'linear';
  const activeFaanCap = faanCapOf(rules) ?? FAAN_UNCAPPED;
  const activePreset = matchingPresetId(rules);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 0.6,
            width: '100%',
            marginBottom: 2,
          }}
        >
          {t.rulePresetsLabel.toUpperCase()}
        </Text>
        {RULE_PRESETS.map((preset) => {
          const active = activePreset === preset.id;
          return (
            <Pressable
              key={preset.id}
              disabled={disabled}
              testID={`rule-preset-${preset.id}`}
              onPress={() => onSet(presetRulePatch(preset.id))}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(t.rulePresetsLabel, presetLabel(preset.id, t))}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingHorizontal: 9,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {presetLabel(preset.id, t)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 0.6,
            width: '100%',
            marginBottom: 2,
          }}
        >
          {m.faanMin.toUpperCase()}
        </Text>
        {FAAN_OPTIONS.map((n) => {
          const active = rules.faanMin === n;
          return (
            <Pressable
              key={n}
              disabled={disabled}
              onPress={() => onSet({ faanMin: n })}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(m.minFaan, n)}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingHorizontal: 10,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {n}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 0.6,
            alignSelf: 'center',
            marginRight: 4,
          }}
        >
          {m.timer.toUpperCase()}
        </Text>
        {TURN_TIMER_OPTIONS.map((seconds) => {
          const active = seconds === 0 ? timerOff : !timerOff && secs === seconds;
          const label = seconds === 0 ? '∞' : m.countdown(seconds);
          return (
            <Pressable
              key={seconds}
              disabled={disabled}
              onPress={() => onSet({ turnTimeoutMs: seconds * 1000 })}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(m.turnTimer, label)}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                flex: 1,
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                alignItems: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 0.6,
            width: '100%',
            marginBottom: 2,
          }}
        >
          {m.matchLength.toUpperCase()}
        </Text>
        {(['endless', 'east', 'full'] as const).map((value) => {
          const active = activeLength === value;
          const label = m.matchLengths[value];
          return (
            <Pressable
              key={value}
              disabled={disabled}
              onPress={() => onSet({ matchLength: value })}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(m.matchLength, label)}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingHorizontal: 10,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 0.6,
            width: '100%',
            marginBottom: 2,
          }}
        >
          {m.payoutAndCap.toUpperCase()}
        </Text>
        {(['linear', 'hk-exponential'] as const).map((value) => {
          const active = activePayout === value;
          const label = m.payoutModes[value];
          return (
            <Pressable
              key={value}
              disabled={disabled}
              onPress={() => onSet({ payoutMode: value })}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(m.payoutMode, label)}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingHorizontal: 10,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
        {[FAAN_UNCAPPED, 8, 10, 13].map((value) => {
          const active = activeFaanCap === value;
          const label = value === FAAN_UNCAPPED ? m.noCap : m.cap(value);
          return (
            <Pressable
              key={value}
              disabled={disabled}
              onPress={() => onSet({ faanMax: value })}
              accessibilityRole="radio"
              accessibilityLabel={m.labelled(m.faanCap, label)}
              accessibilityState={{ selected: active, checked: active, disabled }}
              aria-checked={active}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? COLORS.red : COLORS.hairline,
                backgroundColor: active
                  ? COLORS.accentSalmonSwatch
                  : pressed && !disabled
                    ? COLORS.creamPressed
                    : '#fff',
                borderRadius: 6,
                paddingHorizontal: 8,
                paddingVertical: 5,
                minHeight: 32,
                justifyContent: 'center',
                opacity: disabled ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '900' : '600',
                  color: active ? COLORS.red : COLORS.ink,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <Pressable
          disabled={disabled}
          onPress={() => onSet({ extendedYaku: !(rules.extendedYaku === true) })}
          accessibilityRole="switch"
          accessibilityLabel={t.extendedYakuLabel}
          accessibilityState={{ checked: rules.extendedYaku === true, disabled }}
          aria-checked={rules.extendedYaku === true}
          style={({ pressed }) => ({
            borderWidth: 1,
            borderColor: rules.extendedYaku ? COLORS.red : COLORS.hairline,
            backgroundColor: rules.extendedYaku
              ? COLORS.accentSalmonSwatch
              : pressed && !disabled
                ? COLORS.creamPressed
                : '#fff',
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 5,
            minHeight: 32,
            justifyContent: 'center',
            opacity: disabled ? 0.6 : 1,
          })}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: rules.extendedYaku ? '900' : '600',
              color: rules.extendedYaku ? COLORS.red : COLORS.ink,
            }}
          >
            {m.labelled(t.extendedYakuLabel, rules.extendedYaku ? m.on : m.off)}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

interface InviteBodyProps {
  hostUrl: string;
  matchCode: string;
  compact: boolean;
}

function InviteBody({ hostUrl, matchCode, compact }: InviteBodyProps) {
  const { m } = useI18n();
  // The deep-link prefix needs to match the binary the host is running
  // (Expo Go injects `exp://…/--/`, production uses `modernmahjong://`).
  // The design's hardcoded `modernmahjong://` would break Expo Go testers.
  const browserUrl = buildLanInviteUrl(hostUrl, matchCode);
  const deepLinkUrl = useMemo(
    () => Linking.createURL('/match', { queryParams: { code: matchCode, host: hostUrl } }),
    [hostUrl, matchCode],
  );
  // Native Share sheet only exists on iOS / Android. RN-Web does
  // ship `Share.share` but it requires user activation inside a
  // secure context and silently fails in many embedded browsers;
  // mirror `LanInviteCard`'s gate so the SHARE chip only appears
  // where it actually works.
  const canShare = Platform.OS === 'ios' || Platform.OS === 'android';
  return (
    <View style={{ gap: compact ? 6 : 8 }}>
      {browserUrl ? (
        <InviteLink
          title={m.browserLink.toUpperCase()}
          hint={m.browserLinkHint}
          url={browserUrl}
          canShare={canShare}
          compact={compact}
        />
      ) : null}
      <InviteLink
        title={m.appLink.toUpperCase()}
        hint={m.appLinkHint}
        url={deepLinkUrl}
        canShare={canShare}
        compact={compact}
      />
    </View>
  );
}

interface InviteLinkProps {
  title: string;
  hint: string;
  url: string;
  canShare: boolean;
  compact: boolean;
}

function InviteLink({ title, hint, url, canShare, compact }: InviteLinkProps) {
  const { m } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const onCopy = async () => {
    try {
      await Clipboard.setStringAsync(url);
      setCopied(true);
    } catch {
      // Clipboard denial — visible URL stays selectable as a fallback.
    }
  };
  const onShare = async () => {
    try {
      await Share.share({ message: m.joinMyMatch(url), url });
    } catch {
      // User dismissed the share sheet, or no share intent registered.
    }
  };
  const padV = compact ? 4 : 5;
  const padH = compact ? 9 : 10;
  return (
    <View>
      <Text
        style={{
          fontSize: 9,
          fontWeight: '800',
          color: COLORS.ink3,
          letterSpacing: 0.5,
          marginBottom: 4,
        }}
      >
        {title}
      </Text>
      <View
        style={{
          backgroundColor: COLORS.cream,
          borderColor: COLORS.hairline,
          borderWidth: 1,
          borderRadius: 7,
          paddingVertical: 5,
          paddingHorizontal: 7,
          marginBottom: 4,
        }}
      >
        <Text
          numberOfLines={1}
          selectable
          style={{
            fontFamily: 'JetBrains Mono',
            fontSize: 9,
            color: COLORS.ink,
            lineHeight: 13,
          }}
        >
          {url}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
        <Pressable
          onPress={onCopy}
          accessibilityRole="button"
          accessibilityLabel={(copied ? m.whatCopied : m.copyWhat)(title)}
          style={({ pressed }) => ({
            backgroundColor: copied
              ? SUCCESS_PILL.bg
              : pressed
                ? COLORS.creamPressed
                : COLORS.creamLow,
            borderColor: copied ? SUCCESS_PILL.border : COLORS.hairline,
            borderWidth: 1,
            borderRadius: 6,
            paddingVertical: padV,
            paddingHorizontal: padH,
          })}
        >
          <Text
            style={{
              fontSize: 9,
              fontWeight: '800',
              color: copied ? SUCCESS_PILL.fg : COLORS.ink,
              letterSpacing: 0.3,
            }}
          >
            {(copied ? m.copied : m.copy).toUpperCase()}
          </Text>
        </Pressable>
        {canShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel={m.shareWhat(title)}
            style={({ pressed }) => ({
              backgroundColor: pressed ? COLORS.creamPressed : COLORS.creamLow,
              borderColor: COLORS.hairline,
              borderWidth: 1,
              borderRadius: 6,
              paddingVertical: padV,
              paddingHorizontal: padH,
            })}
          >
            <Text style={{ fontSize: 9, fontWeight: '800', color: COLORS.ink, letterSpacing: 0.3 }}>
              {m.share.toUpperCase()}
            </Text>
          </Pressable>
        ) : null}
        <Text
          style={{ flex: 1, fontSize: 9, color: COLORS.ink3, fontWeight: '600', lineHeight: 13 }}
        >
          {hint}
        </Text>
      </View>
    </View>
  );
}

interface ActionBarProps {
  isHost: boolean;
  allFilled: boolean;
  onStart: () => void;
  onLeave: () => void;
  compact: boolean;
}

function ActionBar({ isHost, allFilled, onStart, onLeave, compact }: ActionBarProps) {
  const { m } = useI18n();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 8,
        paddingHorizontal: compact ? 10 : 14,
        paddingTop: compact ? 10 : 14,
        paddingBottom: compact ? 10 : 18,
        borderTopColor: COLORS.hairline,
        borderTopWidth: 1,
        backgroundColor: COLORS.paperHi,
        alignItems: 'center',
      }}
    >
      <View style={{ flex: 1 }}>
        <PrimaryButton disabled={!isHost || !allFilled} full onPress={onStart}>
          {m.startMatch}
        </PrimaryButton>
      </View>
      <GhostButton onPress={onLeave}>{m.leave}</GhostButton>
      {isHost && !allFilled ? (
        <Text
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -16,
            textAlign: 'center',
            fontSize: 10,
            color: COLORS.ink3,
            fontWeight: '700',
          }}
        >
          {m.fillSeats}
        </Text>
      ) : null}
    </View>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────

/** Server-side `startHand` SEATS gate, mirrored locally so the host
 *  gets a disabled button instead of a silent error. */
function isAllSeatsFilled(lobby: LobbyState | null): boolean {
  if (!lobby) return false;
  for (const seat of SEATS) {
    const p = lobby.players.find((x) => x.seat === seat);
    if (!p) return false;
    if (!p.connected && !p.isBot) return false;
  }
  return true;
}

/**
 * Reads / writes the persisted "which accordion sections are open"
 * set from `settings.lobbyAccordionOpen`. Returning a stable
 * `toggleSection` callback (via `useCallback`) keeps `AccordionRow`'s
 * props referentially stable across renders that don't actually
 * change the set — small win, but it keeps the Pressable inside
 * `AccordionRow` from re-rendering for unrelated state changes.
 *
 * The hook works for any section render policy: rendering Bots only
 * for hosts (or Invite only for LAN hosts) means a persisted key
 * that doesn't apply to the current role just stays in the set
 * harmlessly until the user is in a context where the row renders.
 */
function usePersistedOpenSections(): {
  isOpen: (k: AccordionSection) => boolean;
  toggleSection: (k: AccordionSection) => void;
} {
  const persisted = useGame((s) => s.settings.lobbyAccordionOpen);
  const setSettings = useGame((s) => s.setSettings);
  // Derive a Set for O(1) membership checks. New reference only when
  // the persisted array reference changes (i.e. after a toggle).
  const openSet = useMemo(() => new Set<AccordionSection>(persisted), [persisted]);
  const isOpen = useCallback((k: AccordionSection) => openSet.has(k), [openSet]);
  const toggleSection = useCallback(
    (k: AccordionSection) => {
      // Read live to avoid a stale closure if two toggles fire in the
      // same tick — `setSettings` is set-via-reducer in zustand so a
      // patch built from a stale `persisted` snapshot would overwrite
      // an in-flight earlier toggle.
      const live = useGame.getState().settings.lobbyAccordionOpen;
      const next = live.includes(k) ? live.filter((x) => x !== k) : [...live, k];
      setSettings({ lobbyAccordionOpen: next });
    },
    [setSettings],
  );
  return { isOpen, toggleSection };
}

/** Wraps `onAction({ t: 'setRules', ... })` and additionally mirrors
 *  `faanMin` / `turnTimeoutMs` into `settings.lobbyRulePrefs` so the
 *  host's choice persists across matches (same effect the legacy
 *  `RulePanel` had — without this the lobby's mount-time
 *  pref-apply effect would have nothing to re-apply on the next
 *  match).
 *
 *  Reads `lobbyRulePrefs` live via `useGame.getState()` inside the
 *  returned setter rather than capturing the render-time selector
 *  value. Two same-tick chip taps (e.g. faanMin then timer) would
 *  otherwise spread onto the same stale snapshot and the second write
 *  would clobber the first. Mirrors the fix `RulePanel` got in #384. */
function useRuleSetter(onAction: (a: Action) => void) {
  const setSettings = useGame((s) => s.setSettings);
  return (patch: Partial<RuleConfig>) => {
    onAction({ t: 'setRules', rules: patch });
    const livePrefs = useGame.getState().settings.lobbyRulePrefs;
    const prefsPatch: Partial<typeof livePrefs> = {};
    if (patch.faanMin !== undefined) prefsPatch.faanMin = patch.faanMin;
    if (patch.turnTimeoutMs !== undefined) prefsPatch.turnTimeoutMs = patch.turnTimeoutMs;
    if (Object.keys(prefsPatch).length > 0) {
      setSettings({ lobbyRulePrefs: { ...livePrefs, ...prefsPatch } });
    }
  };
}
