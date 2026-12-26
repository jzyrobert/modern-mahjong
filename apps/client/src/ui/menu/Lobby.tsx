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
import { Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { errorText } from '../../i18n/errors';
import { useTutorialMessages } from '../../i18n/tutorial';
import { getDisplayName, setDisplayName } from '../../identity';
import { listHeaders } from '../../replay/storage';
import { isActiveMatchState, useGame } from '../../state/game';
import { LESSON_ORDER } from '../../state/tutorial';
import { BrowseLobbyModal } from '../BrowseLobbyModal';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { JoinLanModal } from '../JoinLanModal';
import { Main } from '../Main';
import { SettingsPanel } from '../match/SettingsPanel';
import { PersonalStatsModal } from '../stats/PersonalStatsModal';
import { useRefusal } from '../useRefusal';
import { useStableViewportHeight } from '../useStableViewportHeight';
import {
  ConfirmLeaveMatchModal,
  type PendingLeaveAction,
  hasActiveMatchToConfirm,
} from './ConfirmLeaveMatchModal';
import { HeroBandSlot } from './HeroBandSlot';
import { AppBarTilesButton, LearnMahjongCta, TileReferenceButton } from './LearnCtas';
import { LessonGrid, LessonProgress, useLessonItems, useLessonProgressLabel } from './LessonPicker';
import { LobbyBackdrop } from './LobbyBackdrop';
import { BrandMark, IdentityPill, TitleBlock } from './LobbyHeader';
import { LobbyPreview } from './LobbyPreview';
import { GlassButton, GoldButton, MenuTextField, Pill } from './MenuButtons';
import { AppBarIconButtons, MobileLobby, useIsPhoneViewport } from './MobileLobby';
import { Columns, ModeCard } from './ModeCard';
import { Reveal } from './Reveal';
import {
  BotIcon,
  BoxIcon,
  GlobeIcon,
  PlayIcon,
  SettingsIcon,
  TrophyIcon,
  TutorialIcon,
  WifiIcon,
} from './icons';
import { MENU, TYPE } from './theme';
import { useLanHost } from './useLanHost';
import { useMenuOccluder } from './useMenuOccluder';
import { useResumeMatch } from './useResumeMatch';

/**
 * Top-level menu screen (route `/`). Phone-class viewports (either
 * dimension ≤ 480 px) get `<MobileLobby>`; tablets and desktops get the
 * `DesktopLobby` below: a centred title block over the 3D hero backdrop
 * (`LobbyBackdrop` → `Menu3DBackdrop` when the renderer resolves to
 * `'3d'`), then glass mode cards in independent columns.
 *
 * Every accessible name the legacy Playwright suite relies on is kept:
 * heading "Modern Mahjong", "Match code" field, "Join match" / "Create
 * new match" / "Browse open lobbies", "Play vs bots", "Join LAN match",
 * "Open library", and the `Start|Replay <lesson>` lesson buttons.
 */
export function Lobby() {
  const { isPhone, isLandscape } = useIsPhoneViewport();
  if (isPhone) return <MobileLobby isLandscape={isLandscape} />;
  return <DesktopLobby />;
}

function DesktopLobby() {
  const router = useRouter();
  const transport = useTransport();
  const { locale, t, m } = useI18n();
  const { width } = useWindowDimensions();
  // Width-latched: a tablet's URL bar retracting mid-scroll must not
  // resize the hero column (and with it the hero canvas).
  const height = useStableViewportHeight();
  const lobby = useGame((s) => s.lobby);
  const roomNotice = useGame((s) => s.roomNotice);
  const setRoomNotice = useGame((s) => s.setRoomNotice);
  const lessons = useLessonItems();
  const completedCount = lessons.filter((l) => l.done).length;
  const lessonProgressLabel = useLessonProgressLabel(completedCount, LESSON_ORDER.length);
  const { guidedLessons } = useTutorialMessages();
  // Lazy initialiser — `getDisplayName()` reads from preferences.
  const [name, setName] = useState(() => getDisplayName());
  const [code, setCode] = useState('');
  const [invitedRoom, setInvitedRoom] = useState<string | null>(null);
  const [joinLanOpen, setJoinLanOpen] = useState(false);
  const [browseLobbiesOpen, setBrowseLobbiesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [quickMatching, setQuickMatching] = useState(false);
  const [quickMatchError, setQuickMatchError] = useState<string | null>(null);
  const [replayCount, setReplayCount] = useState(0);
  const [liveSummary, setLiveSummary] = useState<LobbyAggregateSummary | null>(null);
  const [roomPreview, setRoomPreview] = useState<LobbySummary | null>(null);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<PendingLeaveAction | null>(null);
  const lobbyFaanMin = useGame((s) => s.settings.lobbyRulePrefs.faanMin);
  const inviteHandledRef = useRef(false);
  const { canHostLan, hostStatus, hostError, onHostLan } = useLanHost(transport);
  const resumeMatch = useResumeMatch();
  const PlayButton = resumeMatch ? GlassButton : GoldButton;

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

  useFocusEffect(useCallback(() => setReplayCount(listHeaders().length), []));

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

  // Parse ?join=<CODE> or ?spectate=<CODE> on web mount to prefill/open
  // the online join flow from a shared invite URL.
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

  const columns = width >= 960 ? 3 : 2;
  // A landscape phone whose URL bar has retracted (915 × 512) lands
  // here rather than in the phone lobby; the root fullscreen prompt's
  // fixed corner chip would then sit on the identity pill and, once
  // scrolled, on the LAN card's copy — host it in this header instead
  // (it claims the root instance while mounted).
  const inlinePrompt = Platform.OS === 'web' && height < 600;
  // Below this the labels of the header buttons don't fit beside the name.
  const compactHeader = width < (inlinePrompt ? 960 : 760);
  // Reserve the upper ~38 % for the hero: the title block sits at the
  // top of this band and the fan renders in the measured slot below it
  // (`HeroBandSlot` — the 3D rack is fitted into that slot). Together
  // with the single-line footer this keeps a 1440 × 900 lobby fold-free.
  const heroMinHeight = Math.max(300, Math.round(height * 0.38));
  const inlineFooter = width >= 1280;

  const onlineCard = (
    <ModeCard
      title={t.onlineMatch}
      subtitle={t.onlineSubtitle}
      icon={<GlobeIcon color={MENU.text} />}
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
      />
      <GoldButton
        full
        onPress={() => code && runOrConfirmLeave({ kind: 'join', code })}
        disabled={code.length !== 5}
        occlude
      >
        {t.joinMatch}
      </GoldButton>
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
          {t.inviteReady(invitedRoom)}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <GlassButton
          style={{ flex: 1 }}
          testID="quick-match-button"
          disabled={quickMatching}
          onPress={onQuickMatch}
        >
          {quickMatching ? t.findingMatch : t.quickMatch}
        </GlassButton>
        <GlassButton
          style={{ flex: 1 }}
          onPress={() => {
            const fresh = generateMatchCode();
            setCode(fresh);
            transport.joinOnline(fresh);
          }}
        >
          {t.createNewMatch}
        </GlassButton>
        <GlassButton style={{ flex: 1 }} onPress={() => setBrowseLobbiesOpen(true)}>
          {t.browseOpenLobbies}
        </GlassButton>
      </View>
      {quickMatchError ? (
        <Text style={{ fontSize: 12, color: '#e59a8b', fontWeight: '700', lineHeight: 16 }}>
          {errorText(quickMatchError, locale)}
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
      <OnlineConnectionStatus />
    </ModeCard>
  );

  const practiceCard = (
    <ModeCard
      accent
      title={t.practiceVsBots}
      subtitle={t.practiceSubtitle}
      icon={<BotIcon color={MENU.goldHi} />}
      testID="mode-practice"
    >
      <Text style={TYPE.body}>{t.practiceIntro}</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Pill tone="gold">{m.botName.heuristic}</Pill>
        <Pill>{m.botName.simple}</Pill>
        <Pill>{m.botName.passive}</Pill>
      </View>
      {resumeMatch ? (
        <GoldButton full testID="resume-match-button" onPress={resumeMatch} occlude>
          {t.resumeMatch}
        </GoldButton>
      ) : null}
      <PlayButton full onPress={() => runOrConfirmLeave({ kind: 'solo' })} occlude>
        {t.playVsBots}
      </PlayButton>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <GlassButton
          style={{ flex: 1 }}
          testID="daily-puzzle-button"
          onPress={() => router.push('/puzzle')}
        >
          {t.dailyPuzzle}
        </GlassButton>
        <GlassButton
          style={{ flex: 1 }}
          testID="hand-calculator-button"
          onPress={() => router.push('/calculator')}
        >
          {t.handCalculator}
        </GlassButton>
      </View>
    </ModeCard>
  );

  const tutorialCard = (
    <ModeCard
      title={t.tutorial}
      subtitle={lessonProgressLabel}
      icon={<TutorialIcon color={MENU.text} />}
      style={GROW}
      testID="mode-tutorial"
    >
      <LearnMahjongCta />
      <View style={{ gap: 8, marginTop: 2 }}>
        <Text style={TYPE.label}>{guidedLessons}</Text>
        <LessonProgress done={completedCount} total={LESSON_ORDER.length} />
        <LessonGrid items={lessons} onStart={(id) => transport.joinSoloTutorial(id)} columns={2} />
      </View>
    </ModeCard>
  );

  const lanCard = (
    <ModeCard
      quiet
      title={t.lanOffline}
      subtitle={t.lanSubtitle}
      icon={<WifiIcon color={MENU.text} />}
      style={columns === 3 ? GROW : undefined}
      testID="mode-lan"
    >
      <Text style={TYPE.body}>{canHostLan ? t.lanIntro : t.lanIntroGuest}</Text>
      <InlineHint icon={<BoxIcon color={MENU.text2} />}>{t.lanOfflineHint}</InlineHint>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {canHostLan ? (
          <GoldButton onPress={onHostLan} disabled={hostStatus === 'starting'}>
            {hostStatus === 'starting' ? t.startingHost : t.hostLanMatch}
          </GoldButton>
        ) : null}
        <GlassButton onPress={() => setJoinLanOpen(true)}>{t.joinLanMatch}</GlassButton>
      </View>
      {hostError ? (
        <Text style={{ fontSize: 12, color: '#e59a8b', fontWeight: '700', lineHeight: 16 }}>
          {hostError}
        </Text>
      ) : null}
    </ModeCard>
  );

  const replaysCard = (
    <ModeCard
      quiet
      title={t.replays}
      subtitle={t.replaysSubtitle}
      icon={<PlayIcon color={MENU.text} />}
      style={GROW}
      testID="mode-replays"
    >
      <Text style={TYPE.body}>{t.savedReplays(replayCount)}</Text>
      <GlassButton onPress={() => router.push('/replays')}>{t.openLibrary}</GlassButton>
    </ModeCard>
  );

  // Independent column stacks — a tall Tutorial card doesn't stretch
  // its neighbours' *content*. The first card of every column shares
  // stagger slot 0 so the Online / Practice / Tutorial titles line up
  // during the entrance (the lobby-layout spec measures them
  // mid-animation). The last card of every column grows (`GROW`) so
  // the three columns share one bottom line instead of ending ragged.
  const stacks: ReactNode[][] =
    columns === 3
      ? [
          [
            <Reveal key="practice" index={0}>
              {practiceCard}
            </Reveal>,
            <Reveal key="lan" index={1} style={GROW}>
              {lanCard}
            </Reveal>,
          ],
          [
            <Reveal key="online" index={0}>
              {onlineCard}
            </Reveal>,
            <Reveal key="replays" index={1} style={GROW}>
              {replaysCard}
            </Reveal>,
          ],
          [
            <Reveal key="tutorial" index={0} style={GROW}>
              {tutorialCard}
            </Reveal>,
          ],
        ]
      : [
          [
            <Reveal key="practice" index={0}>
              {practiceCard}
            </Reveal>,
            <Reveal key="tutorial" index={1} style={GROW}>
              {tutorialCard}
            </Reveal>,
          ],
          [
            <Reveal key="online" index={0}>
              {onlineCard}
            </Reveal>,
            <Reveal key="lan" index={1}>
              {lanCard}
            </Reveal>,
            <Reveal key="replays" index={2} style={GROW}>
              {replaysCard}
            </Reveal>,
          ],
        ];

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <LobbyBackdrop />
      <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ScrollView
          style={{ flex: 1, backgroundColor: 'transparent' }}
          contentContainerStyle={{ paddingBottom: 24 }}
        >
          <View
            style={{
              minHeight: heroMinHeight,
              paddingTop: 20,
              paddingHorizontal: 24,
              maxWidth: 1120,
              width: '100%',
              alignSelf: 'center',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              {compactHeader ? null : <BrandMark size={26} />}
              <View
                testID="lobby-header"
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  gap: 10,
                }}
              >
                {inlinePrompt ? <FullscreenPrompt inline /> : null}
                {compactHeader ? (
                  <>
                    <AppBarTilesButton />
                    <AppBarIconButtons
                      onOpenStats={() => setStatsOpen(true)}
                      onOpenSettings={() => setSettingsOpen(true)}
                    />
                  </>
                ) : (
                  <>
                    <TileReferenceButton />
                    <GlassButton
                      size="md"
                      testID="lobby-stats-button"
                      accessibilityLabel={t.personalStatsTitle}
                      icon={<TrophyIcon size={15} color={MENU.goldHi} />}
                      onPress={() => setStatsOpen(true)}
                      style={{ paddingHorizontal: 12 }}
                    >
                      {t.stats}
                    </GlassButton>
                    <GlassButton
                      size="md"
                      testID="lobby-settings-button"
                      accessibilityLabel={t.settings}
                      icon={<SettingsIcon size={15} color={MENU.text2} />}
                      onPress={() => setSettingsOpen(true)}
                      style={{ paddingHorizontal: 12 }}
                    >
                      {t.settings}
                    </GlassButton>
                  </>
                )}
                <View
                  style={
                    compactHeader
                      ? { flexDirection: 'row', flexGrow: 1, flexBasis: 180, maxWidth: 280 }
                      : null
                  }
                >
                  <IdentityPill
                    compact={compactHeader}
                    grow={compactHeader}
                    name={name}
                    onChangeName={(v) => {
                      setName(v);
                      setDisplayName(v);
                    }}
                  />
                </View>
              </View>
            </View>
            <View style={{ alignItems: 'center', marginTop: 26 }}>
              <TitleBlock size="lg" align="center" />
            </View>
            <HeroBandSlot style={{ flex: 1, minHeight: 120 }} />
          </View>

          <Main>
            {roomNotice ? (
              <View
                testID="room-notice-banner"
                style={{
                  maxWidth: 1120,
                  width: '100%',
                  alignSelf: 'center',
                  paddingHorizontal: 24,
                  marginBottom: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 12,
                    backgroundColor: MENU.redTint,
                    borderWidth: 1,
                    borderColor: MENU.redEdge,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: MENU.text, flex: 1 }}>
                    {roomNotice}
                  </Text>
                  <GlassButton size="sm" onPress={() => setRoomNotice(null)}>
                    {t.dismiss}
                  </GlassButton>
                </View>
              </View>
            ) : null}

            <Columns columns={stacks} gap={14} />

            {lobby ? (
              <View
                style={{
                  maxWidth: 1120,
                  width: '100%',
                  alignSelf: 'center',
                  paddingHorizontal: 24,
                }}
              >
                <LobbyPreview lobby={lobby} matchCode={null} />
              </View>
            ) : null}
          </Main>
          <Footer inline={inlineFooter} />
        </ScrollView>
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
          onJoin={(matchCode, opts) => {
            transport.joinOnline(matchCode, opts);
          }}
        />
        <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <PersonalStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
        <ConfirmLeaveMatchModal
          open={pendingLeaveAction !== null}
          onStay={stayInCurrentMatch}
          onConfirm={confirmLeaveAndProceed}
        />
      </SafeAreaView>
    </View>
  );
}

/** Grow-to-fill style for the last card of a desktop column. */
const GROW = { flex: 1 } as const;

const SOUND_SITE = 'みんなの創作支援サイトＴスタ';

/** Credit lines under the cards — sound licence + the CC0 asset policy.
 *  Registers as a `solid` occluder so no drift tile crosses the copy. */
export function Footer({
  compact = false,
  align = 'center',
  inline = false,
}: { compact?: boolean; align?: 'center' | 'left' | 'right'; inline?: boolean }) {
  const { t } = useI18n();
  const items = align === 'center' ? 'center' : align === 'left' ? 'flex-start' : 'flex-end';
  const occluder = useMenuOccluder('solid');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      style={{
        alignSelf: items,
        alignItems: items,
        gap: 4,
        marginTop: compact ? 18 : 24,
        paddingHorizontal: compact ? 12 : 24,
      }}
    >
      {inline ? (
        <Text style={[TYPE.small, { textAlign: align }]}>
          {t.soundCredit(SOUND_SITE)} · {t.assetCredit}
        </Text>
      ) : (
        <>
          <Text style={[TYPE.small, { textAlign: align }]}>{t.soundCredit(SOUND_SITE)}</Text>
          <Text style={[TYPE.small, { textAlign: align }]}>{t.assetCredit}</Text>
        </>
      )}
    </View>
  );
}

/**
 * Inline status line under the Online match buttons: "Connecting…"
 * while the WebSocket opens, the server's reason when it turns the join
 * down, and a "Couldn't reach server" hint once the socket closes without
 * delivering a state.
 */
export function OnlineConnectionStatus({ compact = false }: { compact?: boolean }) {
  const transport = useTransport();
  const refusal = useRefusal();
  const { t } = useI18n();
  const state = useGame((s) => s.state);
  if (refusal) {
    return (
      <View
        testID="join-refused"
        accessibilityRole="alert"
        style={{
          gap: 6,
          backgroundColor: 'rgba(216,168,90,0.14)',
          borderColor: MENU.goldEdge,
          borderWidth: 1,
          borderRadius: 10,
          padding: 10,
        }}
      >
        <Text style={{ fontSize: compact ? 11 : 12, color: MENU.goldHi, fontWeight: '800' }}>
          {refusal.message}
        </Text>
        {refusal.action ? (
          <View style={{ flexDirection: 'row' }}>
            <GlassButton size="sm" onPress={refusal.action.onPress}>
              {refusal.action.label}
            </GlassButton>
          </View>
        ) : null}
      </View>
    );
  }
  if (transport.status === 'idle' || state) return null;
  if (transport.status === 'connecting') {
    return (
      <Text style={[TYPE.small, { color: MENU.text2 }]}>
        {t.connectingTo} {transport.resolvedHost}…
      </Text>
    );
  }
  if (transport.status === 'closed') {
    const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
    return (
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: compact ? 11 : 12, color: '#e59a8b', fontWeight: '800' }}>
          {t.serverUnreachable}
        </Text>
        <Text style={TYPE.small}>
          {isDev ? (
            <>
              Tried {transport.resolvedHost || '(no host)'}.{' '}
              {compact ? null : (
                <>
                  Make sure{' '}
                  <Text style={[TYPE.mono, { color: MENU.text2 }]}>
                    pnpm --filter @mahjong/server dev
                  </Text>{' '}
                  is running, or set EXPO_PUBLIC_SERVER_URL.
                </>
              )}
            </>
          ) : (
            t.serverUnreachableHint
          )}
        </Text>
      </View>
    );
  }
  return null;
}

export function InlineHint({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: MENU.fill,
        borderColor: MENU.hairlineSoft,
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 8,
      }}
    >
      {icon}
      <Text style={[TYPE.small, { flex: 1 }]}>{children}</Text>
    </View>
  );
}
