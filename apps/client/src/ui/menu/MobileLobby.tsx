import { useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useTutorialMessages } from '../../i18n/tutorial';
import type { ReplayHeader } from '../../replay/types';
import { useGame } from '../../state/game';
import { LESSON_ORDER } from '../../state/tutorial';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { Main } from '../Main';
import { Modal } from '../Modal';
import { useIsLandscape } from '../useOrientation';
import { useStableViewportHeight } from '../useStableViewportHeight';
import { GlassCard } from './GlassCard';
import { HeroBandSlot } from './HeroBandSlot';
import { PHONE_SHORT_EDGE_MAX } from './heroAnchor';
import {
  ChevronRightIcon,
  PlayIcon,
  SettingsIcon,
  TrophyIcon,
  TutorialIcon,
  WifiIcon,
} from './icons';
import { AppBarTilesButton, LearnMahjongCta, TileReferenceButton } from './LearnCtas';
import { LessonProgress, LessonRail, useLessonItems } from './LessonPicker';
import { Footer } from './Lobby';
import { IdentityPill, TitleBlock } from './LobbyHeader';
import { LobbyPreview } from './LobbyPreview';
import { GlassButton } from './MenuButtons';
import { CardHeader, IconSwatch } from './ModeCard';
import { Reveal } from './Reveal';
import { replaySubtitleFor, summariseReplays } from './replaySubtitle';
import { glass, HOVER_TRANSITION, MENU, TYPE } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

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
/** Reserve room for the inline fullscreen controls before adding labels. */
const LANDSCAPE_LABELS_MIN_W = 820;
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
 * sixth of the viewport, floored so a 640 px phone still shows the
 * rack at a readable size (the scene scales down to fit rather than
 * overlap the title or the first card) and capped so a tall phone
 * keeps its first card above the fold. Fed the *width-latched* height
 * (`useStableViewportHeight`): Android Chrome's URL bar retracting on
 * scroll grows `innerHeight` by 56–100 px, and a band that followed it
 * resized the hero canvas — a re-fit of the rack — under the finger.
 */
export function portraitHeroBandHeight(viewportHeight: number): number {
  return Math.min(172, Math.max(112, Math.round(viewportHeight * 0.17)));
}

interface MobileLobbyProps {
  isLandscape: boolean;
  name: string;
  onChangeName: (value: string) => void;
  onOpenStats: () => void;
  onOpenSettings: () => void;
  onStartLesson: (id: string) => void;
  headers: readonly ReplayHeader[];
  onlineCard: ReactNode;
  practiceCard: ReactNode;
  lanBody: ReactNode;
  noticeBanner: ReactNode;
}

export function MobileLobby({
  isLandscape,
  name,
  onChangeName,
  onOpenStats,
  onOpenSettings,
  onStartLesson,
  headers,
  onlineCard,
  practiceCard,
  lanBody,
  noticeBanner,
}: MobileLobbyProps) {
  const router = useRouter();
  const { t, r } = useI18n();
  // Width-latched: the URL bar retracting mid-scroll must not resize
  // the hero band (and with it the hero canvas and the card stack).
  const { width } = useWindowDimensions();
  const height = useStableViewportHeight();
  const lobby = useGame((s) => s.lobby);
  const lessons = useLessonItems();
  const completedCount = lessons.filter((l) => l.done).length;
  const tm = useTutorialMessages();
  const [expandedRow, setExpandedRow] = useState<'tutorial' | 'lan' | null>(null);
  const [openSheet, setOpenSheet] = useState<'tutorial' | 'lan' | null>(null);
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
    onStartLesson(id);
  };

  const tutorialBody = (
    <View style={{ gap: 10 }}>
      <Text style={TYPE.label}>{tm.guidedLessons}</Text>
      <LessonProgress done={completedCount} total={LESSON_ORDER.length} />
      <LessonRail items={lessons} onStart={startLesson} gutter={14} />
    </View>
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

  // RN Web promotes a stock fade to the active dialog only when it finishes.
  // Animate the card inside Modal so opening Join LAN immediately cannot leave
  // the keyboard trapped on the sheet behind it.
  const modals = (
    <>
      <Modal
        variant="glass"
        maxWidth={480}
        open={openSheet === 'tutorial'}
        title={t.tutorial}
        onClose={() => setOpenSheet(null)}
      >
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>
          <Text style={TYPE.cardSubtitle}>
            {tm.lessonCountStart(completedCount, LESSON_ORDER.length)}
          </Text>
          {tutorialBody}
        </ScrollView>
      </Modal>
      <Modal
        variant="glass"
        maxWidth={480}
        open={openSheet === 'lan'}
        title={t.lanOffline}
        onClose={() => setOpenSheet(null)}
      >
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>{lanBody}</ScrollView>
      </Modal>
    </>
  );

  if (isLandscape) {
    return (
      <>
        <ScrollView
          style={{ flex: 1 }}
          // `flexGrow: 1` + the spacer below pin the credit line to the
          // bottom-right corner, clear of the hero fan + dice that sit
          // under the title column (`heroAnchor` → x ≈ 0.16, y ≈ 0.58).
          contentContainerStyle={{ padding: 12, paddingBottom: 12, flexGrow: 1 }}
        >
          <View
            role="banner"
            testID="lobby-header"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              minHeight: 44,
            }}
          >
            <View style={{ flexGrow: 1, flexBasis: 148, maxWidth: 280, flexDirection: 'row' }}>
              <IdentityPill name={name} onChangeName={onChangeName} compact grow />
            </View>
            {width < LANDSCAPE_LABELS_MIN_W ? <AppBarTilesButton /> : <TileReferenceButton />}
            {width < LANDSCAPE_LABELS_MIN_W ? (
              <AppBarIconButtons onOpenStats={onOpenStats} onOpenSettings={onOpenSettings} />
            ) : (
              <>
                <GlassButton
                  size="md"
                  testID="lobby-stats-button"
                  accessibilityLabel={t.personalStatsTitle}
                  icon={<TrophyIcon size={15} color={MENU.goldHi} />}
                  onPress={onOpenStats}
                  style={{ paddingHorizontal: 10 }}
                >
                  {t.stats}
                </GlassButton>
                <GlassButton
                  size="md"
                  testID="lobby-settings-button"
                  accessibilityLabel={t.settings}
                  icon={<SettingsIcon size={15} color={MENU.text2} />}
                  onPress={onOpenSettings}
                  style={{ paddingHorizontal: 10 }}
                >
                  {t.settings}
                </GlassButton>
              </>
            )}
            <FullscreenPrompt inline />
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
                <View
                  style={{
                    flexDirection: width < 640 ? 'column' : 'row',
                    gap: 10,
                    alignItems: 'stretch',
                  }}
                >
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
      </>
    );
  }

  // Portrait: the band under the title is reserved for the hero and
  // measured for the backdrop (`HeroBandSlot`).
  const heroBandHeight = portraitHeroBandHeight(height);
  return (
    <>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 24 }}
        stickyHeaderIndices={[0]}
      >
        <AppBar
          name={name}
          onChangeName={onChangeName}
          onOpenStats={onOpenStats}
          onOpenSettings={onOpenSettings}
        />
        <Main>
          <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
            <TitleBlock size="md" align="center" />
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
    </>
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
      role="banner"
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
  return {
    isPhone: Math.min(width, height) <= PHONE_SHORT_EDGE_MAX,
    isLandscape: isLandscape && width >= 540,
  };
}
