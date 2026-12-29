import {
  type LobbyAggregateSummary,
  type LobbySummary,
  normalizeMatchCode,
} from '@mahjong/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { parseInviteFromLocation } from '@/src/net/invite-url';
import { fetchLobbySummary, formatLiveActivityLabel } from '@/src/net/lobby-filters';
import type { QuickMatchFailure } from '@/src/net/quick-match';
import { fetchRoomPreview, formatRoomPreviewLabel } from '@/src/net/room-preview';
import { resolveServerHost } from '@/src/net/server-host';
import { useTransport } from '@/src/net/transport-context';
import { listHeaders } from '@/src/replay/headers';
import { guideUrl } from '../../guides/routes';
import { quickMatchErrorText, useI18n } from '../../i18n';
import { useTutorialMessages } from '../../i18n/tutorial';
import { getDisplayName, setDisplayName } from '../../identity';
import type { ReplayHeader } from '../../replay/types';
import { useGame } from '../../state/game';
import { LESSON_ORDER } from '../../state/tutorial';
import { BrowseLobbyModal } from '../BrowseLobbyModal';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { JoinLanModal } from '../JoinLanModal';
import { Main } from '../Main';
import { SettingsPanel } from '../match/SettingsPanel';
import { focusPanel } from '../modalFocus';
import { PersonalStatsModal } from '../stats/PersonalStatsModal';
import { useRefusal } from '../useRefusal';
import { useStableViewportHeight } from '../useStableViewportHeight';
import { ConfirmLeaveMatchModal, hasActiveMatchToConfirm } from './ConfirmLeaveMatchModal';
import { HeroBandSlot } from './HeroBandSlot';
import { isPortraitPhone } from './heroAnchor';
import {
  BotIcon,
  DiceIcon,
  GlobeIcon,
  PlayIcon,
  SettingsIcon,
  TrophyIcon,
  TutorialIcon,
  WifiIcon,
} from './icons';
import { AppBarTilesButton, LearnMahjongCta, TileReferenceButton } from './LearnCtas';
import { LessonGrid, LessonProgress, useLessonItems, useLessonProgressLabel } from './LessonPicker';
import { LobbyBackdrop } from './LobbyBackdrop';
import { BrandMark, IdentityPill, TitleBlock } from './LobbyHeader';
import { LobbyPreview } from './LobbyPreview';
import { GlassButton, GoldButton, MenuTextField, Pill } from './MenuButtons';
import {
  AppBarIconButtons,
  landscapeStacks,
  MobileLobby,
  SettingsIconButton,
  useIsPhoneViewport,
} from './MobileLobby';
import { Columns, ModeCard } from './ModeCard';
import { OneHandedDock } from './OneHandedDock';
import { Reveal } from './Reveal';
import { MENU, TYPE } from './theme';
import { useConfirmLeaveMatch } from './useConfirmLeaveMatch';
import { useLanHost } from './useLanHost';
import { useMenuOccluder } from './useMenuOccluder';
import { useResumeMatch } from './useResumeMatch';

/**
 * Top-level menu screen (route `/`). Phone-class viewports (either
 * dimension ≤ 480 px) get `<MobileLobby>`; tablets and desktops get the
 * a centred title block over the 3D hero backdrop
 * (`LobbyBackdrop` → `Menu3DBackdrop` when the renderer resolves to
 * `'3d'`), then glass mode cards in independent columns.
 *
 * LessonPicker supplies the same numbered Start and Replay actions
 * on both layouts. The mobile lesson rail also names the description
 * printed on each card.
 */
export function Lobby() {
  // Keep drafts, invites and open dialogs alive across the phone/tablet breakpoint.
  const { isPhone, isLandscape } = useIsPhoneViewport();
  const router = useRouter();
  const transport = useTransport();
  const { locale, t, m } = useI18n();
  const { width, height: liveHeight } = useWindowDimensions();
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
  const [quickMatchError, setQuickMatchError] = useState<QuickMatchFailure | null>(null);
  const [headers, setHeaders] = useState<readonly ReplayHeader[]>([]);
  const skills = useGame((s) => s.settings.botSkills);
  const [liveSummary, setLiveSummary] = useState<LobbyAggregateSummary | null>(null);
  const [roomPreview, setRoomPreview] = useState<LobbySummary | null>(null);
  const lobbyFaanMin = useGame((s) => s.settings.lobbyRulePrefs.faanMin);
  const inviteHandledRef = useRef(false);
  const { canHostLan, hostStatus, hostError, onHostLan } = useLanHost(transport);
  const resumeMatch = useResumeMatch();
  const PlayButton = resumeMatch ? GlassButton : GoldButton;

  const onQuickMatch = async () => {
    const res = await transport.quickMatch(lobbyFaanMin);
    if (!res.ok && res.errorCode !== 'aborted') setQuickMatchError(res);
  };

  /** An online join is on its way to a table, so nothing else may start one. */
  const joining = transport.joinPhase !== null;
  // The room being joined stands in for what was typed, and goes when the join does.
  const shownCode = (transport.joinPhase === 'connecting' ? transport.matchCode : null) ?? code;
  useEffect(() => {
    if (joining) setQuickMatchError(null);
  }, [joining]);
  const quickMatchButton = useRef<View>(null);

  const {
    confirmLeaveOpen,
    runOrConfirmLeave,
    promptLeaveForInvite,
    stayInCurrentMatch,
    confirmLeaveAndProceed,
  } = useConfirmLeaveMatch({
    onStartQuickMatch: () => void onQuickMatch(),
    onStartHostLan: () => void onHostLan(),
  });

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

  const roomPreviewLabel =
    roomPreview && roomPreview.code === code ? formatRoomPreviewLabel(roomPreview, { t, m }) : null;

  const liveActivityLabel = formatLiveActivityLabel(liveSummary, {
    open: t.lobbyLiveOpen,
    playing: t.lobbyLivePlaying,
    watching: t.lobbyLiveWatching,
  });

  // Parse ?join=<CODE> or ?spectate=<CODE> on web mount to prefill/open
  // the online join flow from a shared invite URL.
  useEffect(() => {
    if (inviteHandledRef.current || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const parsed = parseInviteFromLocation(window.location.search, window.location.hash);
    if (!parsed) return;
    inviteHandledRef.current = true;
    setCode(parsed.code);
    if (parsed.kind === 'spectate') {
      runOrConfirmLeave({ kind: 'join', code: parsed.code, asSpectator: true });
    } else {
      setInvitedRoom(parsed.code);
      if (
        parsed.code !== transport.matchCode &&
        hasActiveMatchToConfirm({ includeSavedSolo: true })
      ) {
        promptLeaveForInvite({ code: parsed.code });
      }
    }
  }, [transport, runOrConfirmLeave, promptLeaveForInvite]);

  const columns = width >= 960 ? 3 : width >= 640 ? 2 : 1;
  // A landscape phone whose URL bar has retracted (915 × 512) lands
  // here rather than in the phone lobby; the root fullscreen prompt's
  // fixed corner chip would then sit on the identity pill and, once
  // scrolled, on the LAN card's copy — host it in this header instead
  // (it claims the root instance while mounted).
  const inlinePrompt = Platform.OS === 'web' && height < 600;
  // Below this the labels of the header buttons don't fit beside the name.
  const compactHeader = width < (inlinePrompt ? 960 : 760);

  const heroMinHeight = Math.max(280, Math.min(380, Math.round(height * 0.345)));
  const inlineFooter = width >= 1120;
  const sideways = isPhone && isLandscape;
  const thumbSide = useGame((s) => s.settings.thumbSide);
  // The side whose thumb the main buttons are docked for.
  const dockSide = isPortraitPhone(width, height) && thumbSide !== 'off' ? thumbSide : null;
  // An on-screen keyboard that shrinks the page needs the dock's room for the field.
  const typing =
    Platform.OS === 'web' &&
    !joining &&
    liveHeight < height - 120 &&
    document.activeElement instanceof HTMLInputElement;
  const cardProps = {
    compact: isPhone,
    radius: isPhone ? 12 : 16,
    style: sideways ? { flex: 1 } : !isPhone ? { minHeight: 270 } : undefined,
  };
  const pairedButton = {
    flex: 1,
    paddingHorizontal: width < 1120 ? 4 : 8,
    minHeight: 44,
  } as const;
  const size = sideways ? 'sm' : 'md';
  const join = () => {
    if (!joining && code.length === 5) runOrConfirmLeave({ kind: 'join', code });
  };

  const quickMatchAction = (
    <GlassButton
      ref={quickMatchButton}
      full
      tone="jade"
      style={{ minHeight: 44 }}
      size={size}
      testID="quick-match-button"
      disabled={joining}
      onPress={() => runOrConfirmLeave({ kind: 'quickMatch' })}
    >
      {t.quickMatch}
    </GlassButton>
  );
  const onlineStatus = (
    <>
      {quickMatchError ? (
        <Text style={{ fontSize: 12, color: MENU.redHi, fontWeight: '700', lineHeight: 16 }}>
          {quickMatchErrorText(quickMatchError.errorCode, locale, quickMatchError.status)}
        </Text>
      ) : null}
      <OnlineConnectionStatus compact={isPhone} side={dockSide ?? 'left'} />
    </>
  );
  const resumeAction = resumeMatch ? (
    <GoldButton full size={size} testID="resume-match-button" onPress={resumeMatch} occlude>
      {t.resumeMatch}
    </GoldButton>
  ) : null;
  const playAction = (
    <PlayButton
      accessibilityLabel={t.playVsBots}
      full
      size={size}
      onPress={() => runOrConfirmLeave({ kind: 'solo' })}
      style={{ minHeight: 44 }}
      icon={<DiceIcon color={resumeMatch ? MENU.goldHi : MENU.goldInk} size={17} />}
      occlude
    >
      {t.playVsBots}
    </PlayButton>
  );

  const onlineCard = (
    <ModeCard
      {...cardProps}
      title={t.onlineMatch}
      subtitle={t.onlineSubtitle}
      icon={<GlobeIcon color={MENU.text} size={isPhone ? 18 : 20} />}
      testID="mode-online"
    >
      <View style={{ gap: isPhone ? 4 : 6 }}>
        {isPhone && !sideways ? null : <Text style={TYPE.label}>{t.matchCode}</Text>}
        <View
          style={{
            flexDirection: 'row',
            gap: isPhone ? 6 : 8,
            flexWrap: isPhone && !sideways ? 'nowrap' : 'wrap',
            alignItems: 'stretch',
          }}
        >
          <View
            style={
              isPhone && !sideways
                ? { flex: 1, minWidth: 0 }
                : { flexBasis: sideways ? 92 : 104, flexGrow: 1 }
            }
          >
            <MenuTextField
              label={t.matchCode}
              hideLabel
              value={shownCode}
              readOnly={joining}
              onChangeText={(v) => setCode(v.toUpperCase())}
              onSubmitEditing={join}
              placeholder="ABCDE"
              mono
              maxLength={5}
              autoCapitalize="characters"
            />
          </View>
          <GoldButton
            accessibilityLabel={t.joinMatch}
            onPress={join}
            disabled={joining || code.length !== 5}
            size={size}
            style={
              isPhone && !sideways
                ? { flexShrink: 0, minWidth: 100, paddingHorizontal: 10 }
                : {
                    flexBasis: sideways ? 58 : 106,
                    flexGrow: 1,
                    paddingHorizontal: 5,
                    minHeight: 44,
                  }
            }
            occlude
          >
            {sideways && width < 740 ? t.browseJoin : t.joinMatch}
          </GoldButton>
        </View>
      </View>
      {roomPreviewLabel && shownCode === code ? (
        <View testID="invite-room-preview" style={{ alignItems: 'flex-start' }}>
          <Pill tone="gold">{roomPreviewLabel}</Pill>
        </View>
      ) : null}
      {invitedRoom === shownCode ? (
        <Text style={[TYPE.small, { color: MENU.goldHi }]} testID="invite-query-hint">
          {isPhone ? t.inviteReadyShort(shownCode) : t.inviteReady(shownCode)}
        </Text>
      ) : null}
      <View style={{ gap: isPhone ? 6 : 8 }}>
        {dockSide ? null : quickMatchAction}
        {joining && !dockSide ? (
          <PendingJoin returnFocusTo={quickMatchButton} />
        ) : (
          <View style={{ flexDirection: 'row', gap: isPhone ? 6 : 8 }}>
            <GlassButton
              size={size}
              accessibilityLabel={t.createNewMatch}
              disabled={joining}
              style={pairedButton}
              onPress={() => runOrConfirmLeave({ kind: 'create' })}
            >
              {t.create}
            </GlassButton>
            <GlassButton
              size={size}
              accessibilityLabel={t.browseOpenLobbies}
              disabled={joining}
              style={pairedButton}
              onPress={() => setBrowseLobbiesOpen(true)}
            >
              {t.browse}
            </GlassButton>
          </View>
        )}
      </View>
      {liveActivityLabel ? (
        <View
          testID="lobby-live-activity"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <Pill tone="gold">{liveActivityLabel}</Pill>
        </View>
      ) : null}
      {dockSide ? null : onlineStatus}
    </ModeCard>
  );

  const practiceCard = (
    <ModeCard
      {...cardProps}
      accent
      title={t.practiceVsBots}
      subtitle={sideways ? t.vsBotsOffline : t.practiceSubtitle}
      icon={<BotIcon color={MENU.goldHi} size={isPhone ? 18 : 20} />}
      testID="mode-practice"
    >
      {isPhone ? (
        <Text style={[TYPE.small, { fontSize: 11.5, lineHeight: 15, color: MENU.text2 }]}>
          {t.threeBots.lead}
          {m.botName[skills[0]]}
          {t.threeBots.comma}
          {m.botName[skills[1]]}
          {t.threeBots.and}
          {m.botName[skills[2]]}
          {t.threeBots.end}
        </Text>
      ) : (
        <View style={{ gap: 8 }}>
          <Text style={TYPE.body}>{t.practiceIntro}</Text>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            <Pill>{m.botName[skills[0]]}</Pill>
            <Pill>{m.botName[skills[1]]}</Pill>
            <Pill>{m.botName[skills[2]]}</Pill>
          </View>
        </View>
      )}
      <View style={{ gap: isPhone ? 6 : 8, flexGrow: 1, justifyContent: 'flex-end' }}>
        {dockSide ? null : resumeAction}
        {dockSide ? null : playAction}
        <View style={{ flexDirection: 'row', gap: isPhone ? 6 : 8 }}>
          <GlassButton
            size={size}
            style={pairedButton}
            testID="daily-puzzle-button"
            onPress={() => router.push('/puzzle')}
          >
            {t.dailyPuzzle}
          </GlassButton>
          <GlassButton
            size={size}
            style={pairedButton}
            testID="hand-calculator-button"
            onPress={() => router.push('/calculator')}
          >
            {t.handCalculator}
          </GlassButton>
        </View>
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
        <LessonGrid
          items={lessons}
          onStart={(id) => runOrConfirmLeave({ kind: 'tutorial', lessonId: id })}
          columns={2}
        />
      </View>
    </ModeCard>
  );

  const lanBody = (
    <>
      <Text style={[TYPE.body, { flexGrow: 1 }]}>{canHostLan ? t.lanIntro : t.lanIntroGuest}</Text>
      <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.lanOfflineHint}</Text>
      {canHostLan ? (
        <GoldButton
          full
          onPress={() => runOrConfirmLeave({ kind: 'hostLan' })}
          disabled={hostStatus === 'starting'}
        >
          {hostStatus === 'starting' ? t.startingHost : t.hostLanMatch}
        </GoldButton>
      ) : null}
      <GlassButton full onPress={() => setJoinLanOpen(true)}>
        {t.joinLanMatch}
      </GlassButton>
      {hostError ? (
        <Text style={{ fontSize: 12, color: MENU.redHi, fontWeight: '700', lineHeight: 16 }}>
          {hostError}
        </Text>
      ) : null}
    </>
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
      {lanBody}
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
      <Text style={[TYPE.body, { flexGrow: 1 }]}>{t.savedReplays(headers.length)}</Text>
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
    columns === 1
      ? [
          [practiceCard, onlineCard, tutorialCard, lanCard, replaysCard].map((card, index) => (
            <Reveal key={card.props.testID} index={index}>
              {card}
            </Reveal>
          )),
        ]
      : columns === 3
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
        borderRadius: 12,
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

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <LobbyBackdrop tiles={!(sideways && landscapeStacks(width))} />
      <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }}>
        {isPhone ? (
          <MobileLobby
            isLandscape={isLandscape}
            name={name}
            onChangeName={onChangeName}
            onOpenStats={() => setStatsOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onStartLesson={(lessonId) => runOrConfirmLeave({ kind: 'tutorial', lessonId })}
            headers={headers}
            onlineCard={onlineCard}
            practiceCard={practiceCard}
            lanBody={lanBody}
            noticeBanner={noticeBanner}
            oneHanded={dockSide !== null}
            dock={
              dockSide && !typing ? (
                <OneHandedDock
                  side={dockSide}
                  status={onlineStatus}
                  resume={resumeAction}
                  play={playAction}
                  online={
                    joining ? (
                      <PendingJoin returnFocusTo={quickMatchButton} side={dockSide} />
                    ) : (
                      quickMatchAction
                    )
                  }
                  settings={<SettingsIconButton onPress={() => setSettingsOpen(true)} />}
                />
              ) : null
            }
          />
        ) : (
          <ScrollView
            style={{ flex: 1, backgroundColor: 'transparent' }}
            contentContainerStyle={{ paddingBottom: inlineFooter ? 8 : 24 }}
          >
            <View
              role="banner"
              style={{
                minHeight: heroMinHeight,
                paddingTop: 16,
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
                      onChangeName={onChangeName}
                    />
                  </View>
                </View>
              </View>
              <View style={{ alignItems: 'center', marginTop: 12 }}>
                <TitleBlock size="lg" align="center" />
              </View>
              <HeroBandSlot style={{ flex: 1, minHeight: 120 }} />
            </View>

            <Main>
              {noticeBanner ? (
                <View
                  style={{
                    maxWidth: 1120,
                    width: '100%',
                    alignSelf: 'center',
                    paddingHorizontal: 24,
                    marginBottom: 12,
                  }}
                >
                  {noticeBanner}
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
        )}
        <JoinLanModal
          open={joinLanOpen}
          onClose={() => setJoinLanOpen(false)}
          onJoin={(hostUrl, matchCode) => {
            setJoinLanOpen(false);
            runOrConfirmLeave({ kind: 'lan', hostUrl, code: matchCode });
          }}
        />
        <BrowseLobbyModal
          open={browseLobbiesOpen}
          onClose={() => setBrowseLobbiesOpen(false)}
          onJoin={(matchCode, opts) => {
            setBrowseLobbiesOpen(false);
            runOrConfirmLeave({
              kind: 'join',
              code: matchCode,
              ...(opts?.asSpectator ? { asSpectator: true } : {}),
            });
          }}
        />
        <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <PersonalStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
        <ConfirmLeaveMatchModal
          open={confirmLeaveOpen}
          onStay={stayInCurrentMatch}
          onConfirm={confirmLeaveAndProceed}
        />
      </SafeAreaView>
    </View>
  );
}

/** Grow-to-fill style for the last card of a desktop column. */
const GROW = { flex: 1 } as const;

const SOUND_SITE = 'みんなの創作支援サイトTスタ/T-STUDIO';

// The guides have their own HTML entry points outside the Expo router.
const guideLinkStyle = {
  color: MENU.goldHi,
  minHeight: 44,
  display: 'inline-flex',
  alignItems: 'center',
  fontWeight: 600,
  fontFamily: TYPE.sans.fontFamily,
  fontSize: 13,
  textUnderlineOffset: 4,
  textDecorationColor: MENU.goldEdge,
  borderRadius: 5,
} as const;

/** Keep drifting tiles clear of the rules links and asset credits. */
export function Footer({
  compact = false,
  align = 'center',
  inline = false,
}: {
  compact?: boolean;
  align?: 'center' | 'left' | 'right';
  inline?: boolean;
}) {
  const { t, locale } = useI18n();
  const items = align === 'center' ? 'center' : align === 'left' ? 'flex-start' : 'flex-end';
  // Sideways phone: one line of links, with the credits wrapping beside them.
  const oneLine = inline && compact;
  const occluder = useMenuOccluder('solid');
  return (
    <View
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      role="contentinfo"
      style={{
        alignSelf: items,
        alignItems: oneLine ? 'center' : items,
        gap: 4,
        flexDirection: inline ? 'row' : 'column',
        justifyContent: items,
        maxWidth: '100%',
        flexWrap: inline && !compact ? 'wrap' : 'nowrap',
        columnGap: 22,
        marginTop: compact ? 4 : inline ? 10 : 16,
        paddingHorizontal: compact ? 12 : 24,
      }}
    >
      {Platform.OS === 'web' ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: items,
            flexWrap: 'wrap',
            columnGap: 18,
            maxWidth: '100%',
          }}
        >
          <a href={guideUrl('how-to-play', locale)} hrefLang={locale} style={guideLinkStyle}>
            {t.howToPlayGuide}
          </a>
          <a href={guideUrl('scoring', locale)} hrefLang={locale} style={guideLinkStyle}>
            {t.scoringGuide}
          </a>
        </View>
      ) : null}
      {inline || compact ? (
        <Text
          style={[
            TYPE.small,
            {
              textAlign: align,
              flexShrink: 1,
              ...(compact ? { fontSize: 11, lineHeight: 15 } : null),
            },
          ]}
        >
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
 * Takes the place of Create and Browse while an online join looks for a table
 * or waits for its seat. The pressed button is disabled or gone by then, so
 * keyboard focus moves to Cancel, and to `returnFocusTo` if there is no seat.
 * On a short phone the row can lie below the fold, so it scrolls into view.
 * In one-handed play it stands in for Quick Match, with Cancel on `side`.
 */
function PendingJoin({
  returnFocusTo,
  side,
}: {
  returnFocusTo: RefObject<View | null>;
  side?: 'left' | 'right';
}) {
  const transport = useTransport();
  const { t } = useI18n();
  const row = useRef<View>(null);
  const cancel = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (cancel.current) focusPanel(cancel.current as unknown as HTMLElement);
    const el = row.current as unknown as HTMLElement | null;
    if (el) {
      // Clear of the phone's sticky app bar and of the screen's edge.
      el.style.scrollMargin = '72px 0 16px';
      el.scrollIntoView({ block: 'nearest' });
    }
    return () => {
      if (useGame.getState().state !== null || document.activeElement !== document.body) return;
      const next = returnFocusTo.current as unknown as HTMLElement | null;
      if (next) focusPanel(next);
    };
  }, [returnFocusTo]);
  const { joinInfo } = transport;
  const searching =
    transport.joinPhase === 'finding' || (joinInfo?.kind === 'online' && joinInfo.quickMatch);
  return (
    <View
      ref={row}
      testID="join-pending"
      style={{
        flexDirection: side === 'left' ? 'row-reverse' : 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 44,
      }}
    >
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={2}
        style={[TYPE.small, { flex: 1, color: MENU.text2 }]}
      >
        {searching ? t.findingMatch : t.connecting}
      </Text>
      <GlassButton ref={cancel} testID="join-cancel" onPress={transport.leave}>
        {t.cancel}
      </GlassButton>
    </View>
  );
}

/**
 * Inline status line under the Online match buttons: "Connecting…"
 * while the WebSocket opens, the server's reason when it turns the join
 * down, and a "Couldn't reach server" hint once the socket closes without
 * delivering a state. Its button is on `side`.
 */
export function OnlineConnectionStatus({
  compact = false,
  side = 'left',
}: {
  compact?: boolean;
  side?: 'left' | 'right';
}) {
  const justifyContent = side === 'right' ? 'flex-end' : 'flex-start';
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
          <View style={{ flexDirection: 'row', justifyContent }}>
            <GlassButton onPress={refusal.action.onPress}>{refusal.action.label}</GlassButton>
          </View>
        ) : null}
      </View>
    );
  }
  // `PendingJoin` has the word while a first online join is on its way.
  if (transport.status === 'idle' || transport.joinPhase !== null || state) return null;
  if (transport.status === 'connecting') {
    return (
      <Text style={[TYPE.small, { color: MENU.text2 }]}>
        {transport.joinInfo?.kind === 'lan'
          ? `${t.connectingTo} ${transport.resolvedHost}…`
          : t.connecting}
      </Text>
    );
  }
  if (transport.status === 'closed') {
    const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
    return (
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: compact ? 11 : 12, color: MENU.redHi, fontWeight: '800' }}>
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
        <View style={{ flexDirection: 'row', justifyContent, marginTop: 4 }}>
          <GlassButton testID="join-retry" onPress={transport.reconnectNow}>
            {t.tryAgain}
          </GlassButton>
        </View>
      </View>
    );
  }
  return null;
}
