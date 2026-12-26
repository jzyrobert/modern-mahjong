import { parseInviteQuery } from '@/src/net/invite-url';
import { matchUrlFor } from '@/src/net/join-info';
import { fetchLobbySummary, formatLiveActivityLabel } from '@/src/net/lobby-filters';
import { fetchRoomPreview, formatRoomPreviewLabel } from '@/src/net/room-preview';
import { resolveServerHost } from '@/src/net/server-host';
import { useTransport } from '@/src/net/transport-context';
import {
  type LobbyAggregateSummary,
  type LobbySummary,
  generateMatchCode,
  normalizeMatchCode,
} from '@mahjong/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { errorText } from '../../i18n/errors';
import { useTutorialMessages } from '../../i18n/tutorial';
import { getDisplayName, setDisplayName } from '../../identity';
import { listHeaders } from '../../replay/storage';
import type { ReplayHeader } from '../../replay/types';
import { isActiveMatchState, useGame } from '../../state/game';
import { LESSON_ORDER } from '../../state/tutorial';
import { BrowseLobbyModal } from '../BrowseLobbyModal';
import { JoinLanModal } from '../JoinLanModal';
import { Main } from '../Main';
import { SettingsPanel } from '../match/SettingsPanel';
import { PersonalStatsModal } from '../stats/PersonalStatsModal';
import { useIsLandscape } from '../useOrientation';
import { useStableViewportHeight } from '../useStableViewportHeight';
import {
  ConfirmLeaveMatchModal,
  type PendingLeaveAction,
  hasActiveMatchToConfirm,
} from './ConfirmLeaveMatchModal';
import { GlassCard } from './GlassCard';
import { GlassSheet } from './GlassSheet';
import { HeroBandSlot } from './HeroBandSlot';
import { AppBarTilesButton, LearnMahjongCta, TileReferenceButton } from './LearnCtas';
import { LessonProgress, LessonRail, useLessonItems } from './LessonPicker';
import { Footer, InlineHint, OnlineConnectionStatus } from './Lobby';
import { LobbyBackdrop } from './LobbyBackdrop';
import { IdentityPill, TitleBlock } from './LobbyHeader';
import { LobbyPreview } from './LobbyPreview';
import { GlassButton, GoldButton, MenuTextField, Pill } from './MenuButtons';
import { CardHeader, IconSwatch, ModeCard } from './ModeCard';
import { Reveal } from './Reveal';
import { PHONE_SHORT_EDGE_MAX } from './heroAnchor';
import {
  BotIcon,
  BoxIcon,
  ChevronRightIcon,
  GlobeIcon,
  PlayIcon,
  SettingsIcon,
  TrophyIcon,
  TutorialIcon,
  WifiIcon,
} from './icons';
import { replaySubtitleFor, summariseReplays } from './replaySubtitle';
import { HOVER_TRANSITION, MENU, TYPE, glass } from './theme';
import { useLanHost } from './useLanHost';
import { useMenuOccluder } from './useMenuOccluder';
import { useResumeMatch } from './useResumeMatch';

/**
 * Phone-class lobby. Portrait: sticky glass app bar (identity pill +
 * brand mark), title block over the hero band, then the Online and
 * Practice cards and three secondary rows (Tutorial expands inline to
 * a horizontal lesson rail, LAN expands inline, Replays navigates).
 * Landscape: an identity row, then a title column on the left (the
 * 3D rack + dice render under it) with the cards + rows in a denser
 * grid on the right; Tutorial / LAN open glass sheets because the
 * inline expansion is taller than a 412 px viewport.
 *
 * Phone cards use `borderRadius: 12` as an inline style — the
 * lobby-layout spec walks up from each row title to its 12 px-radius
 * ancestor to assert the rows stack without overlap.
 */
const PHONE_RADIUS = 12;
/** Landscape header row height — the root fullscreen chip is ≈ 52 px
 *  tall from y = 8, so cards start below y ≈ 66. */
const LANDSCAPE_HEADER_H = 44;
/** Width of the top-right strip reserved for that chip. */
const LANDSCAPE_CHIP_W = 220;
/** Narrower than this, the labels on Stats and Settings would reach that chip. */
const LANDSCAPE_LABELS_MIN_W = 740;
/**
 * Landscape secondary rows (Tutorial / LAN / Replays) share one line
 * only while each gets at least this: icon swatch + gaps + chevron take
 * ~90 px, and "LAN / offline" needs ~90 more. A 700 px-wide phone's
 * ~440 px card column split three ways gave each 141 px and broke
 * "Replays" mid-word (round-6 menu critic); there the third row wraps
 * to a full-width second line.
 */
const LANDSCAPE_ROW_MIN_W = 184;

/**
 * Portrait hero band height: the slot under the title block that the
 * rack + dice are fitted into (`HeroBandSlot` → `heroBand.ts`). A
 * fifth of the viewport, floored so a 640 px phone still shows the
 * rack at a readable size (the scene scales down to fit rather than
 * overlap the title or the first card) and capped so a tall phone
 * keeps its first card above the fold. Fed the *width-latched* height
 * (`useStableViewportHeight`): Android Chrome's URL bar retracting on
 * scroll grows `innerHeight` by 56–100 px, and a band that followed it
 * resized the hero canvas — a re-fit of the rack — under the finger.
 */
export function portraitHeroBandHeight(viewportHeight: number): number {
  return Math.min(220, Math.max(130, Math.round(viewportHeight * 0.2)));
}

interface MobileLobbyProps {
  isLandscape: boolean;
}

export function MobileLobby({ isLandscape }: MobileLobbyProps) {
  const router = useRouter();
  const transport = useTransport();
  const { locale, t, m, r } = useI18n();
  // Width-latched: the URL bar retracting mid-scroll must not resize
  // the hero band (and with it the hero canvas and the card stack).
  const { width } = useWindowDimensions();
  const height = useStableViewportHeight();
  const lobby = useGame((s) => s.lobby);
  const roomNotice = useGame((s) => s.roomNotice);
  const setRoomNotice = useGame((s) => s.setRoomNotice);
  const lessons = useLessonItems();
  const completedCount = lessons.filter((l) => l.done).length;
  const tm = useTutorialMessages();
  const [name, setName] = useState(() => getDisplayName());
  const [code, setCode] = useState('');
  const [invitedRoom, setInvitedRoom] = useState<string | null>(null);
  const [joinLanOpen, setJoinLanOpen] = useState(false);
  const [browseLobbiesOpen, setBrowseLobbiesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [quickMatching, setQuickMatching] = useState(false);
  const [quickMatchError, setQuickMatchError] = useState<string | null>(null);
  const [headers, setHeaders] = useState<readonly ReplayHeader[]>([]);
  const [liveSummary, setLiveSummary] = useState<LobbyAggregateSummary | null>(null);
  const [roomPreview, setRoomPreview] = useState<LobbySummary | null>(null);
  const [expandedRow, setExpandedRow] = useState<'tutorial' | 'lan' | null>(null);
  const [openSheet, setOpenSheet] = useState<'tutorial' | 'lan' | null>(null);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<PendingLeaveAction | null>(null);
  const lobbyFaanMin = useGame((s) => s.settings.lobbyRulePrefs.faanMin);
  const inviteHandledRef = useRef(false);
  const { canHostLan, hostStatus, hostError, onHostLan } = useLanHost(transport);
  const resumeMatch = useResumeMatch();

  const runOrConfirmLeave = useCallback(
    (action: PendingLeaveAction) => {
      if (hasActiveMatchToConfirm({ includeSavedSolo: true })) {
        setPendingLeaveAction(action);
        return;
      }
      if (action.kind === 'solo') {
        transport.joinSolo();
      } else {
        transport.joinOnline(action.code, action.asSpectator ? { asSpectator: true } : undefined);
      }
    },
    [transport],
  );

  const stayInCurrentMatch = useCallback(() => {
    setPendingLeaveAction(null);
    if (isActiveMatchState(useGame.getState().state)) {
      router.dismissTo(matchUrlFor(transport.joinInfo));
    }
  }, [router, transport.joinInfo]);

  const confirmLeaveAndProceed = useCallback(() => {
    const action = pendingLeaveAction;
    setPendingLeaveAction(null);
    if (!action) return;
    if (isActiveMatchState(useGame.getState().state)) {
      transport.leave();
    }
    if (action.kind === 'solo') {
      transport.joinSolo();
    } else {
      transport.joinOnline(action.code, action.asSpectator ? { asSpectator: true } : undefined);
    }
  }, [pendingLeaveAction, transport]);

  const onQuickMatch = async () => {
    if (quickMatching) return;
    setQuickMatching(true);
    setQuickMatchError(null);
    const res = await transport.quickMatch(lobbyFaanMin);
    setQuickMatching(false);
    if (res.ok) {
      setCode(res.matchCode);
    } else {
      setQuickMatchError(res.error);
    }
  };

  useFocusEffect(useCallback(() => setHeaders(listHeaders()), []));

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void fetchLobbySummary(resolveServerHost()).then((summary) => {
        if (!cancelled) setLiveSummary(summary);
      });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  useEffect(() => {
    const normalized = normalizeMatchCode(code);
    if (!normalized) {
      setRoomPreview(null);
      return;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let active = true;
    const timer = setTimeout(() => {
      void fetchRoomPreview(resolveServerHost(), normalized, {
        ...(controller ? { signal: controller.signal } : {}),
      }).then((res) => {
        if (!active) return;
        setRoomPreview(res.status === 'found' ? res.lobby : null);
      });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [code]);

  const roomPreviewLabel = roomPreview ? formatRoomPreviewLabel(roomPreview, { t, m }) : null;

  const liveActivityLabel = formatLiveActivityLabel(liveSummary, {
    open: t.lobbyLiveOpen,
    playing: t.lobbyLivePlaying,
    watching: t.lobbyLiveWatching,
  });

  useEffect(() => {
    if (inviteHandledRef.current || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const parsed = parseInviteQuery(window.location.search);
    if (!parsed) return;
    inviteHandledRef.current = true;
    setCode(parsed.code);
    if (parsed.kind === 'spectate') {
      if (hasActiveMatchToConfirm({ includeSavedSolo: true })) {
        setPendingLeaveAction({ kind: 'join', code: parsed.code, asSpectator: true });
      } else {
        transport.joinOnline(parsed.code, { asSpectator: true });
      }
    } else {
      setInvitedRoom(parsed.code);
      if (
        parsed.code !== transport.matchCode &&
        hasActiveMatchToConfirm({ includeSavedSolo: true })
      ) {
        setPendingLeaveAction({ kind: 'join', code: parsed.code });
      }
    }
  }, [transport]);

  const toggle = (row: 'tutorial' | 'lan') => {
    if (isLandscape) setOpenSheet((s) => (s === row ? null : row));
    else setExpandedRow((r) => (r === row ? null : row));
  };

  const replaySummary = summariseReplays(headers);
  const replaySubtitle = replaySubtitleFor(
    headers.length,
    replaySummary.wins,
    replaySummary.streak,
    isLandscape,
    r,
  );
  const tutorialSubtitle = isLandscape
    ? tm.lessonCount(completedCount, LESSON_ORDER.length)
    : tm.lessonCountPick(completedCount, LESSON_ORDER.length);
  const lanSubtitle = isLandscape ? t.sameWifi : t.sameWifiNoAccounts;

  const startLesson = (id: string) => {
    setOpenSheet(null);
    setExpandedRow(null);
    transport.joinSoloTutorial(id);
  };

  const tutorialBody = (
    <View style={{ gap: 10 }}>
      <Text style={TYPE.label}>{tm.guidedLessons}</Text>
      <LessonProgress done={completedCount} total={LESSON_ORDER.length} />
      <LessonRail items={lessons} onStart={startLesson} gutter={14} />
    </View>
  );

  const lanBody = (
    <>
      <Text style={TYPE.body}>{t.lanIntroPhone}</Text>
      <InlineHint icon={<BoxIcon color={MENU.text2} />}>{t.lanOfflineHint}</InlineHint>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {canHostLan ? (
          <GoldButton size="sm" onPress={onHostLan} disabled={hostStatus === 'starting'}>
            {hostStatus === 'starting' ? t.startingHost : t.hostLanMatch}
          </GoldButton>
        ) : null}
        <GlassButton size="sm" onPress={() => setJoinLanOpen(true)}>
          {t.joinLanMatch}
        </GlassButton>
      </View>
      {hostError ? (
        <Text style={{ fontSize: 12, color: '#e59a8b', fontWeight: '700', lineHeight: 16 }}>
          {hostError}
        </Text>
      ) : null}
    </>
  );

  const onlineCard = (
    <ModeCard
      compact
      radius={PHONE_RADIUS}
      title={t.onlineMatch}
      subtitle={t.onlineSubtitle}
      icon={<GlobeIcon color={MENU.text} size={18} />}
      style={isLandscape ? { flex: 1 } : undefined}
      testID="mode-online"
    >
      <MenuTextField
        label={t.matchCode}
        value={code}
        onChangeText={(v) => setCode(v.toUpperCase())}
        placeholder="ABCDE"
        mono
        maxLength={5}
        autoCapitalize="characters"
        compact
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <GoldButton
          size={isLandscape ? 'sm' : 'md'}
          onPress={() => code && runOrConfirmLeave({ kind: 'join', code })}
          disabled={code.length !== 5}
          style={{ flexGrow: 1, ...(isLandscape ? { minHeight: 40 } : {}) }}
          occlude
        >
          {t.joinMatch}
        </GoldButton>
        <GlassButton
          size={isLandscape ? 'sm' : 'md'}
          testID="quick-match-button"
          disabled={quickMatching}
          style={{ paddingHorizontal: 12, ...(isLandscape ? { minHeight: 40 } : {}) }}
          onPress={onQuickMatch}
        >
          {quickMatching ? t.findingMatch : t.quickMatch}
        </GlassButton>
        <GlassButton
          size={isLandscape ? 'sm' : 'md'}
          style={{ paddingHorizontal: 12, ...(isLandscape ? { minHeight: 40 } : {}) }}
          onPress={() => {
            const fresh = generateMatchCode();
            setCode(fresh);
            transport.joinOnline(fresh);
          }}
        >
          {t.create}
        </GlassButton>
        <GlassButton
          size={isLandscape ? 'sm' : 'md'}
          style={{ paddingHorizontal: 12, ...(isLandscape ? { minHeight: 40 } : {}) }}
          onPress={() => setBrowseLobbiesOpen(true)}
        >
          {t.browse}
        </GlassButton>
      </View>
      {quickMatchError ? (
        <Text style={{ fontSize: 11, color: '#e59a8b', fontWeight: '700', lineHeight: 15 }}>
          {errorText(quickMatchError, locale)}
        </Text>
      ) : null}
      {roomPreviewLabel ? (
        <View
          testID="invite-room-preview"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
        >
          <Pill tone="gold">{roomPreviewLabel}</Pill>
        </View>
      ) : null}
      {invitedRoom ? (
        <Text style={[TYPE.small, { color: MENU.goldHi }]} testID="invite-query-hint">
          {t.inviteReadyShort(invitedRoom)}
        </Text>
      ) : null}
      {liveActivityLabel ? (
        <View
          testID="lobby-live-activity"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <Pill tone="gold">{liveActivityLabel}</Pill>
        </View>
      ) : null}
      <OnlineConnectionStatus compact />
    </ModeCard>
  );

  const PlayButton = resumeMatch ? GlassButton : GoldButton;
  const mainButton = {
    size: isLandscape ? 'sm' : 'md',
    full: !isLandscape,
    style: isLandscape ? { flex: 1, minHeight: 40 } : undefined,
    occlude: true,
  } as const;

  const practiceCard = (
    <ModeCard
      accent
      compact
      radius={PHONE_RADIUS}
      title={t.practiceVsBots}
      subtitle={isLandscape ? t.vsBotsOffline : t.practiceSubtitle}
      icon={<BotIcon color={MENU.goldHi} size={18} />}
      style={isLandscape ? { flex: 1 } : undefined}
      testID="mode-practice"
    >
      <Text style={[TYPE.small, { lineHeight: 17 }]}>
        {t.threeBots.lead}
        <Text style={{ color: MENU.text2, fontWeight: '600' }}>{m.botName.heuristic}</Text>
        {t.threeBots.comma}
        <Text style={{ color: MENU.text2, fontWeight: '600' }}>{m.botName.simple}</Text>
        {t.threeBots.and}
        <Text style={{ color: MENU.text2, fontWeight: '600' }}>{m.botName.passive}</Text>
        {t.threeBots.end}
      </Text>
      {isLandscape ? <View style={{ flex: 1 }} /> : null}
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: isLandscape ? 'row' : 'column', gap: 6 }}>
          {resumeMatch ? (
            <GoldButton {...mainButton} testID="resume-match-button" onPress={resumeMatch}>
              {t.resumeMatch}
            </GoldButton>
          ) : null}
          <PlayButton {...mainButton} onPress={() => runOrConfirmLeave({ kind: 'solo' })}>
            {t.playVsBots}
          </PlayButton>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <GlassButton
            size={isLandscape ? 'sm' : 'md'}
            testID="daily-puzzle-button"
            onPress={() => router.push('/puzzle')}
            style={{
              flex: 1,
              ...(isLandscape ? { minHeight: 40, paddingHorizontal: 10 } : {}),
            }}
          >
            {t.dailyPuzzle}
          </GlassButton>
          <GlassButton
            size={isLandscape ? 'sm' : 'md'}
            testID="hand-calculator-button"
            onPress={() => router.push('/calculator')}
            style={{
              flex: 1,
              ...(isLandscape ? { minHeight: 40, paddingHorizontal: 4 } : {}),
            }}
          >
            {t.handCalculator}
          </GlassButton>
        </View>
      </View>
    </ModeCard>
  );

  const tutorialRow = (
    <SecondaryRow
      icon={<TutorialIcon color={MENU.text} size={18} />}
      title={t.tutorial}
      subtitle={tutorialSubtitle}
      onPress={() => toggle('tutorial')}
      testID="mode-tutorial"
    />
  );
  const lanRow = (
    <SecondaryRow
      icon={<WifiIcon color={MENU.text} size={18} />}
      title={t.lanOffline}
      subtitle={lanSubtitle}
      onPress={() => toggle('lan')}
      testID="mode-lan"
    />
  );
  const replaysRow = (
    <SecondaryRow
      icon={<PlayIcon color={MENU.text} size={18} />}
      title={t.replays}
      subtitle={replaySubtitle}
      onPress={() => router.push('/replays')}
      testID="mode-replays"
    />
  );

  const modals = (
    <>
      <GlassSheet
        open={openSheet === 'tutorial'}
        title={t.tutorial}
        onClose={() => setOpenSheet(null)}
      >
        <View style={{ padding: 14, gap: 10 }}>
          <Text style={TYPE.cardSubtitle}>
            {tm.lessonCountStart(completedCount, LESSON_ORDER.length)}
          </Text>
          {tutorialBody}
        </View>
      </GlassSheet>
      <GlassSheet
        open={openSheet === 'lan'}
        title={t.lanOffline}
        onClose={() => setOpenSheet(null)}
      >
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>{lanBody}</ScrollView>
      </GlassSheet>
      <JoinLanModal
        open={joinLanOpen}
        onClose={() => setJoinLanOpen(false)}
        onJoin={(hostUrl, matchCode) => {
          setJoinLanOpen(false);
          transport.joinLan(hostUrl, matchCode);
        }}
      />
      <BrowseLobbyModal
        open={browseLobbiesOpen}
        onClose={() => setBrowseLobbiesOpen(false)}
        onJoin={(matchCode, opts) => transport.joinOnline(matchCode, opts)}
      />
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <PersonalStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
      <ConfirmLeaveMatchModal
        open={pendingLeaveAction !== null}
        onStay={stayInCurrentMatch}
        onConfirm={confirmLeaveAndProceed}
      />
    </>
  );

  const onChangeName = (v: string) => {
    setName(v);
    setDisplayName(v);
  };

  const noticeBanner = roomNotice ? (
    <View
      testID="room-notice-banner"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: PHONE_RADIUS,
        backgroundColor: MENU.redTint,
        borderWidth: 1,
        borderColor: MENU.redEdge,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: '700', color: MENU.text, flex: 1 }}>
        {roomNotice}
      </Text>
      <GlassButton size="sm" onPress={() => setRoomNotice(null)}>
        {t.dismiss}
      </GlassButton>
    </View>
  ) : null;

  if (isLandscape) {
    return (
      <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
        <LobbyBackdrop />
        <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }}>
          <ScrollView
            style={{ flex: 1 }}
            // `flexGrow: 1` + the spacer below pin the credit line to the
            // bottom-right corner, clear of the hero fan + dice that sit
            // under the title column (`heroAnchor` → x ≈ 0.16, y ≈ 0.58).
            contentContainerStyle={{ padding: 12, paddingBottom: 12, flexGrow: 1 }}
          >
            {/* Header row: identity pill left. The right ~220 × 60 px is
                left empty for the root FULLSCREEN / DISMISS chip
                (`FullscreenPrompt`, landscape phones only) so it never
                lands on a card header. */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: LANDSCAPE_HEADER_H,
                paddingRight: LANDSCAPE_CHIP_W,
              }}
            >
              <View style={{ width: '30%', minWidth: 200, maxWidth: 280 }}>
                <IdentityPill name={name} onChangeName={onChangeName} compact grow />
              </View>
              <TileReferenceButton />
              {width < LANDSCAPE_LABELS_MIN_W ? (
                <AppBarIconButtons
                  onOpenStats={() => setStatsOpen(true)}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              ) : (
                <>
                  <GlassButton
                    size="md"
                    testID="lobby-stats-button"
                    accessibilityLabel={t.personalStatsTitle}
                    icon={<TrophyIcon size={15} color={MENU.goldHi} />}
                    onPress={() => setStatsOpen(true)}
                    style={{ paddingHorizontal: 10 }}
                  >
                    {t.stats}
                  </GlassButton>
                  <GlassButton
                    size="md"
                    testID="lobby-settings-button"
                    accessibilityLabel={t.settings}
                    icon={<SettingsIcon size={15} color={MENU.text2} />}
                    onPress={() => setSettingsOpen(true)}
                    style={{ paddingHorizontal: 10 }}
                  >
                    {t.settings}
                  </GlassButton>
                </>
              )}
            </View>
            <Main style={{ flexDirection: 'row', gap: 12, alignItems: 'stretch', marginTop: 10 }}>
              {/* Title column stretches to the card stack's height; the
                  slot under the title is the hero band the 3D rack +
                  dice (or the classic fan) are fitted into. */}
              <View style={{ width: '30%', minWidth: 220, paddingLeft: 4, paddingTop: 6, gap: 8 }}>
                <TitleBlock size="sm" align="left" tagline={false} />
                <LearnMahjongCta compact />
                {/* Bounds unused vertical space when the rack is width-limited on landscape phones. */}
                <HeroBandSlot style={{ flex: 1, minHeight: 120, maxHeight: 236 }} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
                {noticeBanner}
                <Reveal index={0}>
                  <View style={{ flexDirection: 'row', gap: 10, alignItems: 'stretch' }}>
                    {practiceCard}
                    {onlineCard}
                  </View>
                </Reveal>
                <Reveal index={1}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    <View style={LANDSCAPE_ROW_CELL}>{tutorialRow}</View>
                    <View style={LANDSCAPE_ROW_CELL}>{lanRow}</View>
                    <View style={LANDSCAPE_ROW_CELL}>{replaysRow}</View>
                  </View>
                </Reveal>
                {lobby ? <LobbyPreview lobby={lobby} matchCode={null} /> : null}
              </View>
            </Main>
            <View style={{ flex: 1 }} />
            <Footer compact align="right" />
          </ScrollView>
          {modals}
        </SafeAreaView>
      </View>
    );
  }

  // Portrait: the band under the title is reserved for the hero and
  // measured for the backdrop (`HeroBandSlot`).
  const heroBandHeight = portraitHeroBandHeight(height);
  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <LobbyBackdrop />
      <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          stickyHeaderIndices={[0]}
        >
          <AppBar
            name={name}
            onChangeName={onChangeName}
            onOpenStats={() => setStatsOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          <Main>
            <View style={{ paddingHorizontal: 16, paddingTop: 18 }}>
              <TitleBlock size="md" align="left" />
              <HeroBandSlot style={{ height: heroBandHeight }} />
            </View>
            <View style={{ padding: 12, gap: 10 }}>
              <LearnMahjongCta compact />
              {noticeBanner}
              <Reveal index={0}>{practiceCard}</Reveal>
              <Reveal index={1}>{onlineCard}</Reveal>
              <Reveal index={2}>
                {expandedRow === 'tutorial' ? (
                  <ExpandedCard
                    icon={<TutorialIcon color={MENU.text} size={18} />}
                    title={t.tutorial}
                    subtitle={tm.lessonCountSwipe(completedCount, LESSON_ORDER.length)}
                    onCollapse={() => toggle('tutorial')}
                  >
                    {tutorialBody}
                  </ExpandedCard>
                ) : (
                  tutorialRow
                )}
              </Reveal>
              <Reveal index={3}>
                {expandedRow === 'lan' ? (
                  <ExpandedCard
                    icon={<WifiIcon color={MENU.text} size={18} />}
                    title={t.lanOffline}
                    subtitle={lanSubtitle}
                    onCollapse={() => toggle('lan')}
                  >
                    {lanBody}
                  </ExpandedCard>
                ) : (
                  lanRow
                )}
              </Reveal>
              <Reveal index={4}>{replaysRow}</Reveal>
              {lobby ? <LobbyPreview lobby={lobby} matchCode={null} /> : null}
              <Footer compact />
            </View>
          </Main>
        </ScrollView>
        {modals}
      </SafeAreaView>
    </View>
  );
}

/** A landscape secondary row's cell: grows to share the line, wraps
 *  below `LANDSCAPE_ROW_MIN_W`. */
const LANDSCAPE_ROW_CELL = { flexGrow: 1, flexBasis: LANDSCAPE_ROW_MIN_W, minWidth: 0 } as const;

// ─── App bar (portrait) ─────────────────────────────────────────────

/**
 * Sticky app bar. Its ground is the near-opaque void (`MENU.glassSolid`,
 * 0.94) rather than quiet glass: the hero rack scrolls under it, and at
 * 0.42 the blurred ivory tinted the whole bar khaki (round-2 critic:
 * rgb(113,109,93) across the bar for ~140 px of scroll). At 0.94 the
 * bar stays inside the void family whatever passes beneath — the 6 %
 * leak of the blur reads as a faint warmth, not a colour.
 */
function AppBar({
  name,
  onChangeName,
  onOpenStats,
  onOpenSettings,
}: {
  name: string;
  onChangeName: (v: string) => void;
  onOpenStats: () => void;
  onOpenSettings: () => void;
}) {
  const occluder = useMenuOccluder('glass');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      testID="lobby-app-bar"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        ...glass({ quiet: true, radius: 0, flat: true }),
        backgroundColor: MENU.glassSolid,
        borderWidth: 0,
        borderBottomWidth: 1,
        borderBottomColor: MENU.hairlineSoft,
      }}
    >
      <IdentityPill name={name} onChangeName={onChangeName} compact grow />
      <AppBarTilesButton />
      <AppBarIconButtons onOpenStats={onOpenStats} onOpenSettings={onOpenSettings} />
    </View>
  );
}

/** Stats and Settings as bare icons, where the bar has no room for labels. */
export function AppBarIconButtons({
  onOpenStats,
  onOpenSettings,
}: {
  onOpenStats: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <AppBarIconButton
        testID="lobby-stats-button"
        label={t.personalStatsTitle}
        onPress={onOpenStats}
        icon={<TrophyIcon size={17} color={MENU.goldHi} />}
      />
      <AppBarIconButton
        testID="lobby-settings-button"
        label={t.settings}
        onPress={onOpenSettings}
        icon={<SettingsIcon size={18} color={MENU.text} />}
      />
    </>
  );
}

function AppBarIconButton({
  testID,
  label,
  onPress,
  icon,
}: {
  testID: string;
  label: string;
  onPress: () => void;
  icon: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? MENU.fillHi : MENU.fill,
        borderWidth: 1,
        borderColor: hovered ? MENU.goldEdge : MENU.hairline,
        ...HOVER_TRANSITION,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      {icon}
    </Pressable>
  );
}

// ─── Secondary row ──────────────────────────────────────────────────

interface SecondaryRowProps {
  icon: ReactNode;
  title: string;
  subtitle: string;
  onPress: () => void;
  testID?: string;
}

/** Tappable quiet-glass row (Tutorial / LAN collapsed, Replays). */
function SecondaryRow({ icon, title, subtitle, onPress, testID }: SecondaryRowProps) {
  const [hovered, setHovered] = useState(false);
  const occluder = useMenuOccluder('glass');
  return (
    <Pressable
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      testID={testID}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        ...glass({ quiet: true, radius: PHONE_RADIUS }),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        minHeight: 56,
        ...(pressed ? { backgroundColor: 'rgba(24,34,28,0.7)' } : {}),
        ...HOVER_TRANSITION,
        transform: [{ translateY: hovered && !pressed ? -1 : 0 }, { scale: pressed ? 0.98 : 1 }],
      })}
    >
      <IconSwatch icon={icon} size={34} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={[TYPE.sans, { fontSize: 14, fontWeight: '700', color: MENU.text, lineHeight: 18 }]}
        >
          {title}
        </Text>
        <Text
          style={[TYPE.cardSubtitle, { fontSize: 12, lineHeight: 16, marginTop: 1 }]}
          numberOfLines={1}
        >
          {subtitle}
        </Text>
      </View>
      <ChevronRightIcon size={11} color={MENU.text4} />
    </Pressable>
  );
}

// ─── Inline-expanded card (portrait only) ───────────────────────────

interface ExpandedCardProps {
  icon: ReactNode;
  title: string;
  subtitle: string;
  onCollapse: () => void;
  children: ReactNode;
}

function ExpandedCard({ icon, title, subtitle, onCollapse, children }: ExpandedCardProps) {
  const { m } = useI18n();
  return (
    <GlassCard
      radius={PHONE_RADIUS}
      style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 12 }}
    >
      <Pressable
        onPress={onCollapse}
        accessibilityRole="button"
        accessibilityLabel={m.collapse(title)}
      >
        <CardHeader
          icon={icon}
          title={title}
          subtitle={subtitle}
          compact
          trailing={
            <View style={{ transform: [{ rotate: '90deg' }] }}>
              <ChevronRightIcon size={11} color={MENU.text4} />
            </View>
          }
        />
      </Pressable>
      {children}
    </GlassCard>
  );
}

// ─── Phone-class viewport classifier (consumed by Lobby.tsx) ────────

/**
 * True when the short edge of the viewport is at most 480 px. Catches
 * both portrait and landscape phones; tablets and desktops fall to the
 * desktop layout. `isLandscape` comes from the shared `useIsLandscape`
 * hook (matchMedia on web — soft-keyboard safe).
 */
export function useIsPhoneViewport(): { isPhone: boolean; isLandscape: boolean } {
  const { width, height } = useWindowDimensions();
  const isLandscape = useIsLandscape();
  return { isPhone: Math.min(width, height) <= PHONE_SHORT_EDGE_MAX, isLandscape };
}
