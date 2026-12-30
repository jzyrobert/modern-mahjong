import { useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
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
import { isPortraitPhone, PHONE_SHORT_EDGE_MAX } from './heroAnchor';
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
import { IconSwatch } from './ModeCard';
import { Reveal } from './Reveal';
import { replaySubtitleFor, summariseReplays } from './replaySubtitle';
import { ThumbSidePicker } from './ThumbSidePicker';
import { glass, HOVER_TRANSITION, MENU, TYPE, webStyle } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

/**
 * Phone-class lobby. Portrait: fixed glass app bar (identity pill +
 * brand mark) above the scrolling page, which has the title block over the
 * hero band, then the Online and Practice cards and three secondary rows
 * (Tutorial expands inline to a horizontal lesson rail, LAN expands
 * inline, Replays navigates).
 * Landscape: an identity row, then a title column on the left (the
 * 3D rack + dice render under it) with the cards + rows in a denser
 * grid on the right; Tutorial / LAN open glass sheets because the
 * inline expansion is taller than a 412 px viewport. The narrowest
 * landscape phones put the title above the cards and leave out the rack
 * (`landscapeStacks`).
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
 * "Replays" mid-word (round-6 menu critic). Where the rows get less
 * they drop the swatch and the chevron (`SecondaryRow`'s `tight`), and
 * below `LANDSCAPE_TIGHT_ROW_MIN_W` the third row wraps to a
 * full-width second line.
 */
const LANDSCAPE_ROW_MIN_W = 184;
/** What a 640 px phone leaves each of its three rows. */
const LANDSCAPE_TIGHT_ROW_MIN_W = 124;
/** Under these a tight row also trims its icon and padding (`trim`), then
 *  drops the icon (`narrow`). "LAN / offline" stays on one line that way: it
 *  is 98 px wide in DejaVu Sans, which many Linux browsers fall back to. */
const LANDSCAPE_TRIM_ROW_MAX_W = 144;
const LANDSCAPE_NARROW_ROW_MAX_W = 132;
/** Landscape page padding, title column and the gaps beside it. */
const LANDSCAPE_PAD = 12;
const LANDSCAPE_ROW_GAP = 10;

/** The title column's least width. The narrower one just holds the title and
 *  its seal, and gives a 667 px phone's three rows one line. */
function landscapeTitleMinWidth(viewportWidth: number): number {
  return viewportWidth < 700 ? 212 : 220;
}

/** Whether a sideways phone is too narrow for two cards beside the title. The
 *  title and course link then share a line above them, without the rack, so
 *  Play vs bots and Quick Match both show on a 320 px tall screen. */
export function landscapeStacks(viewportWidth: number): boolean {
  return viewportWidth < 640;
}

/** How the landscape secondary rows share one line. `tight` rows drop their
 *  swatches and chevrons, as a second line pushes the footer off a 412 px tall
 *  screen. `trim` ones (up to about 700 px) have a smaller icon and less
 *  padding. `narrow` ones (640 to 663 px) have no icon, and the gaps above
 *  them close up to keep them on a 360 px tall screen. */
function landscapeRowFit(viewportWidth: number): {
  tight: boolean;
  trim: boolean;
  narrow: boolean;
} {
  const page = viewportWidth - 2 * LANDSCAPE_PAD;
  const cards = landscapeStacks(viewportWidth)
    ? page
    : page - Math.max(landscapeTitleMinWidth(viewportWidth), page * 0.3) - 12;
  const row = (cards - 2 * LANDSCAPE_ROW_GAP) / 3;
  const tight = row >= LANDSCAPE_TIGHT_ROW_MIN_W && row < LANDSCAPE_ROW_MIN_W;
  return {
    tight,
    trim: tight && row < LANDSCAPE_TRIM_ROW_MAX_W,
    narrow: tight && row < LANDSCAPE_NARROW_ROW_MAX_W,
  };
}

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
  return Math.min(132, Math.max(104, Math.round(viewportHeight * 0.15)));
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
  /** One-handed play: the main buttons and Settings, below the page. Null when
   *  it is off, and while the keyboard needs the room. */
  dock: ReactNode;
  oneHanded: boolean;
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
  dock,
  oneHanded,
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
  const stacked = isLandscape && landscapeStacks(width);
  const rowFit = landscapeRowFit(width);
  const tightRows = isLandscape && rowFit.tight;
  const trimRows = isLandscape && rowFit.trim;
  const narrowRows = isLandscape && rowFit.narrow;
  const portraitPhone = isPortraitPhone(width, height);
  const rowIconSize = trimRows ? 14 : 18;
  const rowCell = tightRows ? LANDSCAPE_TIGHT_ROW_CELL : LANDSCAPE_ROW_CELL;
  const tutorialExpanded = !isLandscape && expandedRow === 'tutorial';
  const lanExpanded = !isLandscape && expandedRow === 'lan';
  const tutorialSubtitle = isLandscape
    ? tm.lessonCount(completedCount, LESSON_ORDER.length)
    : tutorialExpanded
      ? tm.lessonCountSwipe(completedCount, LESSON_ORDER.length)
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
      icon={<TutorialIcon color={MENU.text} size={rowIconSize} />}
      title={t.tutorial}
      subtitle={tutorialSubtitle}
      onPress={() => toggle('tutorial')}
      expanded={isLandscape ? undefined : tutorialExpanded}
      tight={tightRows}
      trim={trimRows}
      narrow={narrowRows}
      cellIndex={portraitPhone ? 2 : undefined}
      testID="mode-tutorial"
    >
      {tutorialBody}
    </SecondaryRow>
  );
  const lanRow = (
    <SecondaryRow
      icon={<WifiIcon color={MENU.text} size={rowIconSize} />}
      title={t.lanOffline}
      subtitle={lanSubtitle}
      onPress={() => toggle('lan')}
      expanded={isLandscape ? undefined : lanExpanded}
      tight={tightRows}
      trim={trimRows}
      narrow={narrowRows}
      cellIndex={portraitPhone ? 3 : undefined}
      testID="mode-lan"
    >
      {lanBody}
    </SecondaryRow>
  );
  const replaysRow = (
    <SecondaryRow
      icon={<PlayIcon color={MENU.text} size={rowIconSize} />}
      title={t.replays}
      subtitle={replaySubtitle}
      onPress={() => router.push('/replays')}
      tight={tightRows}
      trim={trimRows}
      narrow={narrowRows}
      cellIndex={portraitPhone ? 4 : undefined}
      testID="mode-replays"
    />
  );

  // RN Web promotes a stock fade to the active dialog only when it finishes.
  // Animate the card inside Modal so opening Join LAN immediately cannot leave
  // the keyboard trapped on the sheet behind it.
  const modals = (
    <>
      <Modal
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
          contentContainerStyle={{ padding: LANDSCAPE_PAD, paddingBottom: 8, flexGrow: 1 }}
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
          <Main
            style={{
              flexDirection: stacked ? 'column' : 'row',
              gap: stacked ? 10 : 12,
              alignItems: 'stretch',
              marginTop: narrowRows ? 6 : 10,
            }}
          >
            {/* Title column stretches to the card stack's height; the
                  slot under the title is the hero band the 3D rack +
                  dice (or the classic fan) are fitted into. */}
            <View
              style={
                stacked
                  ? { flexDirection: 'row', alignItems: 'center', paddingLeft: 4, gap: 12 }
                  : {
                      width: '30%',
                      minWidth: landscapeTitleMinWidth(width),
                      paddingLeft: 4,
                      paddingTop: 6,
                      gap: 8,
                    }
              }
            >
              <TitleBlock size="sm" align="left" tagline={false} />
              <View style={stacked ? { flex: 1, minWidth: 0 } : undefined}>
                <LearnMahjongCta compact />
              </View>
              {/* Bounds unused vertical space when the rack is width-limited on landscape phones. */}
              {stacked ? null : (
                <HeroBandSlot style={{ flex: 1, minHeight: 120, maxHeight: 236 }} />
              )}
            </View>
            <View
              style={stacked ? { gap: 10 } : { flex: 1, minWidth: 0, gap: narrowRows ? 6 : 10 }}
            >
              {noticeBanner}
              <Reveal index={0}>
                <View style={{ flexDirection: 'row', gap: 10, alignItems: 'stretch' }}>
                  {practiceCard}
                  {onlineCard}
                </View>
              </Reveal>
              <Reveal index={1}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: LANDSCAPE_ROW_GAP }}>
                  <View style={rowCell}>{tutorialRow}</View>
                  <View style={rowCell}>{lanRow}</View>
                  <View style={rowCell}>{replaysRow}</View>
                </View>
              </Reveal>
              {lobby ? <LobbyPreview lobby={lobby} matchCode={null} /> : null}
            </View>
          </Main>
          <View style={{ flex: 1 }} />
          <Footer compact inline align="right" />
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
      <AppBar
        name={name}
        onChangeName={onChangeName}
        onOpenStats={onOpenStats}
        onOpenSettings={oneHanded ? undefined : onOpenSettings}
      />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 10 }}>
        <Main>
          <View style={{ paddingHorizontal: 12, paddingTop: 6 }}>
            <TitleBlock size="md" align="center" />
            <HeroBandSlot style={{ height: heroBandHeight }} />
          </View>
          <View style={{ paddingHorizontal: 12, paddingTop: 4, paddingBottom: 4, gap: 7 }}>
            <LearnMahjongCta compact />
            {noticeBanner}
            <Reveal index={0}>{practiceCard}</Reveal>
            <Reveal index={1}>{onlineCard}</Reveal>
            {oneHanded || !portraitPhone ? null : (
              <Reveal index={2}>
                <GlassCard
                  quiet
                  hover={false}
                  radius={PHONE_RADIUS}
                  style={{ paddingVertical: 4, paddingHorizontal: 12 }}
                >
                  <ThumbSidePicker />
                </GlassCard>
              </Reveal>
            )}
            {portraitPhone ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                {tutorialRow}
                {lanRow}
                {replaysRow}
              </View>
            ) : (
              <>
                <Reveal index={2}>{tutorialRow}</Reveal>
                <Reveal index={3}>{lanRow}</Reveal>
                <Reveal index={4}>{replaysRow}</Reveal>
              </>
            )}
            {lobby ? <LobbyPreview lobby={lobby} matchCode={null} /> : null}
          </View>
        </Main>
        <Footer compact />
      </ScrollView>
      {dock}
      {modals}
    </>
  );
}

/** A landscape secondary row's cell: grows to share the line, wraps
 *  below `LANDSCAPE_ROW_MIN_W`. */
const LANDSCAPE_ROW_CELL = { flexGrow: 1, flexBasis: LANDSCAPE_ROW_MIN_W, minWidth: 0 } as const;
/** Three equal cells on one line (`landscapeRowFit`). */
const LANDSCAPE_TIGHT_ROW_CELL = { flex: 1, minWidth: 0 } as const;
/** An open section on an upright phone: a line of its own below the three
 *  cells, though it follows its own button in the page (and so for Tab). */
const PORTRAIT_SECTION = { width: '100%', ...webStyle({ order: 1 }) } as const;

// ─── App bar (portrait) ─────────────────────────────────────────────

/**
 * Fixed app bar. It sits above the ScrollView, not over it: a bar over the
 * page can hide part of a button, or a control that has keyboard focus. Its
 * ground is the near-opaque void (`MENU.glassSolid`).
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
  onOpenSettings: (() => void) | undefined;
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
        paddingVertical: 6,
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

/** Stats and Settings as bare icons, where the bar has no room for labels.
 *  Without `onOpenSettings`, Settings is elsewhere on the page. */
export function AppBarIconButtons({
  onOpenStats,
  onOpenSettings,
}: {
  onOpenStats: () => void;
  onOpenSettings: (() => void) | undefined;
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
      {onOpenSettings ? <SettingsIconButton onPress={onOpenSettings} /> : null}
    </>
  );
}

export function SettingsIconButton({ onPress }: { onPress: () => void }) {
  const { t } = useI18n();
  return (
    <AppBarIconButton
      testID="lobby-settings-button"
      label={t.settings}
      onPress={onPress}
      icon={<SettingsIcon size={18} color={MENU.text} />}
    />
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
  testID: string;
  expanded?: boolean | undefined;
  /** A third of a narrow line: a bare icon, no chevron, and a subtitle that
   *  may take a second line. */
  tight?: boolean;
  /** With `tight`: less padding at the sides. */
  trim?: boolean;
  /** With `trim`: no icon, and down to a 44 px target. */
  narrow?: boolean;
  /** One of three cells side by side on an upright phone, with the icon above
   *  the text: its turn in the entrance. */
  cellIndex?: number | undefined;
  children?: ReactNode;
}

/** Keep the disclosure button mounted. Tab can then move directly from
 * the expanded header to the lesson or LAN controls, including after a
 * different section was open. Landscape rows open separate dialogs. */
function SecondaryRow({
  icon,
  title,
  subtitle,
  onPress,
  testID,
  expanded,
  tight = false,
  trim = false,
  narrow = false,
  cellIndex,
  children,
}: SecondaryRowProps) {
  const { m } = useI18n();
  const label = `${expanded ? m.collapse(title) : title} · ${subtitle}`;
  const body = expanded ? (
    <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12, gap: 12 }}>
      {children}
    </View>
  ) : null;
  const chevron = (
    <View style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}>
      <ChevronRightIcon size={11} color={MENU.text4} />
    </View>
  );
  if (cellIndex !== undefined) {
    return (
      <>
        <Reveal index={cellIndex} style={LANDSCAPE_TIGHT_ROW_CELL}>
          <GlassCard radius={PHONE_RADIUS} quiet={!expanded} style={{ flexGrow: 1 }}>
            <Pressable
              onPress={onPress}
              accessibilityRole="button"
              accessibilityLabel={label}
              aria-expanded={expanded}
              testID={testID}
              style={({ pressed }) => ({
                flexGrow: 1,
                alignItems: 'center',
                paddingHorizontal: 4,
                paddingVertical: 6,
                borderRadius: PHONE_RADIUS,
                backgroundColor: pressed ? MENU.fillHi : 'transparent',
                ...HOVER_TRANSITION,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              })}
            >
              {icon}
              <Text
                style={[
                  TYPE.sans,
                  {
                    fontSize: 14,
                    fontWeight: '700',
                    color: MENU.text,
                    lineHeight: 18,
                    marginTop: 2,
                    textAlign: 'center',
                  },
                ]}
              >
                {title}{' '}
              </Text>
              <Text
                style={[TYPE.cardSubtitle, { fontSize: 12, lineHeight: 16, textAlign: 'center' }]}
              >
                {subtitle}
              </Text>
              <View style={{ position: 'absolute', top: 9, right: 8 }}>{chevron}</View>
            </Pressable>
          </GlassCard>
        </Reveal>
        {body ? <PortraitSection testID={`${testID}-section`}>{body}</PortraitSection> : null}
      </>
    );
  }
  return (
    <GlassCard radius={PHONE_RADIUS} quiet={!expanded}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        aria-expanded={expanded}
        testID={testID}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: trim ? 4 : tight ? 6 : 10,
          paddingHorizontal: narrow ? 6 : trim ? 4 : tight ? 8 : 10,
          paddingVertical: narrow ? 3 : 6,
          minHeight: narrow ? 44 : 48,
          borderRadius: PHONE_RADIUS,
          backgroundColor: pressed ? MENU.fillHi : 'transparent',
          ...HOVER_TRANSITION,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}
      >
        {narrow ? null : tight ? icon : <IconSwatch icon={icon} size={30} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={[
              TYPE.sans,
              { fontSize: 14, fontWeight: '700', color: MENU.text, lineHeight: 18 },
            ]}
          >
            {title}{' '}
          </Text>
          <Text
            style={[TYPE.cardSubtitle, { fontSize: 12, lineHeight: 16, marginTop: 1 }]}
            numberOfLines={expanded || tight ? 2 : 1}
          >
            {subtitle}
          </Text>
        </View>
        {tight ? null : chevron}
      </Pressable>
      {body}
    </GlassCard>
  );
}

/** A `PORTRAIT_SECTION` that comes into view as it opens. Focus stays on its button. */
function PortraitSection({ testID, children }: { testID: string; children: ReactNode }) {
  const section = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = section.current as unknown as HTMLElement | null;
    if (!el) return;
    // `nearest` leaves a visible section alone, and shows the top of one too
    // tall to fit.
    el.style.scrollMargin = '8px 0';
    el.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <View ref={section} style={PORTRAIT_SECTION}>
      <GlassCard radius={PHONE_RADIUS} testID={testID}>
        {children}
      </GlassCard>
    </View>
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
