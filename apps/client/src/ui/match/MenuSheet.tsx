import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useI18n } from '../../i18n';
import { useLessonText } from '../../i18n/tutorial';
import { useTransport } from '../../net/transport-context';
import { useRecorder } from '../../replay/recorder';
import { useGame } from '../../state/game';
import { nextLesson, useTutorial } from '../../state/tutorial';
import { COLORS } from '../colors';
import { Modal } from '../Modal';
import { ConfirmLeaveMatchModal, hasActiveMatchToConfirm } from '../menu/ConfirmLeaveMatchModal';
import { CheckIcon, TrophyIcon, TutorialIcon } from '../menu/icons';
import { basicsLesson } from '../tutorial/lessons/basics';
import { SheetBody } from './SheetBody';
import { type SheetTheme, sheetPalette } from './sheetTheme';

export interface MenuSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenLog: () => void;
  onOpenReference: () => void;
  onOpenScoring: () => void;
  onOpenShortcuts?: (() => void) | undefined;
  onLeave: () => void;
  /** Optional chat callback kept for caller compatibility. */
  onSendChat?: ((text: string) => void) | undefined;
  /** `paper` (default) is the classic cream sheet; `glass` is the 3D
   *  HUD's dark frosted panel with inline SVG row icons. */
  theme?: SheetTheme;
}

/** Row glyph — emoji on paper, an inline stroke icon on glass. */
export type MenuIconId =
  | 'settings'
  | 'log'
  | 'reference'
  | 'scoring'
  | 'shortcuts'
  | 'tutorial'
  | 'save'
  | 'saved'
  | 'record-on'
  | 'record-off'
  | 'leave';

const PAPER_ICON: Record<MenuIconId, string> = {
  settings: '⚙',
  log: '📜',
  reference: '📖',
  scoring: '🏆',
  shortcuts: '⌨',
  tutorial: '🎓',
  save: '💾',
  saved: '✓',
  'record-on': '◉',
  'record-off': '○',
  leave: '←',
};

interface MenuRowProps {
  icon: MenuIconId;
  title: string;
  hint: string;
  onPress: () => void;
  destructive?: boolean;
  /** Optional `data-testid` for rows that scripts / specs drive
   *  directly (e.g. `open-settings`, shared with the 3D HUD). */
  testID?: string;
  theme?: SheetTheme;
}

/**
 * Bottom-sheet ☰ menu that consolidates the per-match utilities —
 * Settings / Game log / Tile reference / Leave — into one entry
 * point on the `TopBar`. Replaces the four individual icon
 * buttons that used to live there. On a 320 px iPhone SE the
 * row of icon buttons clipped Leave even with flex-wrap; collapsing
 * them into a single ☰ button frees the slot and matches the
 * design's `app-mobile.jsx` reference for the menu pane.
 *
 * Each row in the sheet calls back to `Match.tsx`'s individual
 * `setSettingsOpen` / `setLogOpen` / `setReferenceOpen` /
 * `onLeave` handlers, then immediately closes the menu so the
 * downstream sheet/modal opens cleanly.
 *
 * The row list + state subscriptions are factored into `<MenuRowsList>`
 * so the desktop `<MenuSidePanel>` can reuse the exact same content
 * inside its slide-in container without duplicating the recorder /
 * tutorial / auto-record logic.
 */
export function useConfirmTutorial(open: boolean, onClose: () => void) {
  const transport = useTransport();
  const [confirmTutorialLessonId, setConfirmTutorialLessonId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) setConfirmTutorialLessonId(null);
  }, [open]);

  const requestConfirm = (lessonId: string) => {
    setConfirmTutorialLessonId(lessonId);
  };
  const stay = () => {
    setConfirmTutorialLessonId(null);
  };
  const confirm = () => {
    const lessonId = confirmTutorialLessonId;
    setConfirmTutorialLessonId(null);
    if (!lessonId) return;
    onClose();
    transport.joinSoloTutorial(lessonId);
  };

  return {
    confirming: open && confirmTutorialLessonId !== null,
    requestConfirm,
    stay,
    confirm,
  };
}

export function MenuSheet({
  open,
  onClose,
  onOpenSettings,
  onOpenLog,
  onOpenReference,
  onOpenScoring,
  onOpenShortcuts,
  onLeave,
  theme = 'paper',
}: MenuSheetProps) {
  const glass = theme === 'glass';
  const { t } = useI18n();
  const tutorialConfirm = useConfirmTutorial(open, onClose);
  return (
    <>
      {/* Unmount the sheet while ConfirmLeaveMatchModal is active so the two
          modals never stack (broken on native) or leave duplicate controls in
          the DOM behind the confirmation dialog on web. */}
      {tutorialConfirm.confirming ? null : (
        <Modal
          open={open}
          title={t.menuTitle}
          onClose={onClose}
          placement="bottom"
          maxWidth={520}
          variant={theme}
        >
          {/* `SheetBody` (a ScrollView with a fold cue) so short viewports
              (iPhone SE in landscape, or mobile portrait once Tutorial /
              Save-match / Auto-record rows stack above Leave) can still
              reach every row. The Modal's 90% maxHeight already caps the
              sheet; the body just lets content beyond that height scroll
              instead of clipping Leave off the bottom, and still hugs its
              content when everything fits. */}
          <SheetBody theme={theme} contentContainerStyle={{ padding: 14, gap: glass ? 6 : 8 }}>
            <MenuRowsList
              onClose={onClose}
              onOpenSettings={onOpenSettings}
              onOpenLog={onOpenLog}
              onOpenReference={onOpenReference}
              onOpenScoring={onOpenScoring}
              onOpenShortcuts={onOpenShortcuts}
              onLeave={onLeave}
              onRequestConfirmTutorial={tutorialConfirm.requestConfirm}
              theme={theme}
            />
          </SheetBody>
        </Modal>
      )}
      <ConfirmLeaveMatchModal
        open={tutorialConfirm.confirming}
        onStay={tutorialConfirm.stay}
        onConfirm={tutorialConfirm.confirm}
      />
    </>
  );
}

interface MenuRowsListProps {
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenLog: () => void;
  onOpenReference: () => void;
  onOpenScoring: () => void;
  onOpenShortcuts?: (() => void) | undefined;
  onLeave: () => void;
  onRequestConfirmTutorial: (lessonId: string) => void;
  theme?: SheetTheme;
}

/**
 * Renders the menu's row list (Settings / Game log / Tile reference /
 * Scoring rules / conditional Tutorial / conditional Save / Auto-record /
 * Leave) as a fragment. No outer wrapper — the caller provides the
 * scroll container so layout (bottom-sheet vs side-panel) stays in
 * the caller's hands.
 *
 * Owns the recorder / tutorial / auto-record subscriptions so both
 * `<MenuSheet>` (mobile bottom-sheet) and `<MenuSidePanel>` (desktop
 * right-anchored panel) get the same rows without duplicating the
 * hook calls.
 */
export function MenuRowsList({
  onClose,
  onOpenSettings,
  onOpenLog,
  onOpenReference,
  onOpenScoring,
  onOpenShortcuts,
  onLeave,
  onRequestConfirmTutorial,
  theme = 'paper',
}: MenuRowsListProps) {
  const handle = (cb: () => void) => () => {
    onClose();
    cb();
  };
  const { t, m, locale } = useI18n();
  const draftActive = useRecorder((s) => s.draft !== null);
  const savedThisMatch = useRecorder((s) => s.savedThisMatch);
  const saveExplicit = useRecorder((s) => s.saveExplicit);
  const discardThisMatch = useRecorder((s) => s.discardThisMatch);
  const autoRecord = useGame((s) => s.settings.autoRecordReplays);
  const replayQuota = useGame((s) => s.settings.replayQuota);
  const setSettings = useGame((s) => s.setSettings);
  const tutorialsCompleted = useGame((s) => s.settings.tutorialsCompleted);
  const tutorialActive = useTutorial((s) => s.active !== null);
  const transport = useTransport();
  // First-time players see the row only via the lobby card so the
  // in-match menu stays uncluttered; once they're in a lesson or
  // have completed at least one, the row gives them an in-match
  // restart hatch into the next-up lesson.
  const showTutorialRow = tutorialActive || tutorialsCompleted.length > 0;
  const tutorialTarget = nextLesson(tutorialsCompleted) ?? basicsLesson;
  const tutorialTitle = useLessonText()(tutorialTarget.title);
  const [saveError, setSaveError] = useState(false);

  const onSaveMatch = () => {
    if (savedThisMatch) {
      setSaveError(false);
      discardThisMatch();
    } else {
      const ok = saveExplicit(replayQuota);
      setSaveError(!ok);
    }
  };
  const onToggleAutoRecord = () => {
    setSettings({ autoRecordReplays: !autoRecord });
  };
  const onTutorialPress = () => {
    const activeLessonId = useTutorial.getState().active?.lessonId;
    if (activeLessonId) {
      onClose();
      transport.joinSoloTutorial(activeLessonId);
      return;
    }
    if (hasActiveMatchToConfirm()) {
      onRequestConfirmTutorial(tutorialTarget.id);
      return;
    }
    onClose();
    transport.joinSoloTutorial(tutorialTarget.id);
  };

  return (
    <>
      <MenuRow
        icon="settings"
        title={t.settings}
        hint={
          locale === 'en'
            ? 'Renderer, quality, felt, tile back, sound, animations.'
            : t.menuSettingsHint
        }
        onPress={handle(onOpenSettings)}
        testID="open-settings"
        theme={theme}
      />
      <MenuRow
        icon="log"
        title={t.menuGameLog}
        hint={locale === 'en' ? 'Recent engine events for this hand.' : t.menuGameLogHint}
        onPress={handle(onOpenLog)}
        theme={theme}
      />
      <MenuRow
        icon="reference"
        title={t.menuTileReference}
        hint={locale === 'en' ? 'All 136 tiles grouped by suit + honors.' : t.menuTileReferenceHint}
        onPress={handle(onOpenReference)}
        theme={theme}
      />
      <MenuRow
        icon="scoring"
        title={t.menuScoringRules}
        hint={
          locale === 'en' ? 'Every fan pattern with worked example hands.' : t.menuScoringRulesHint
        }
        onPress={handle(onOpenScoring)}
        theme={theme}
      />
      {onOpenShortcuts ? (
        <MenuRow
          icon="shortcuts"
          title={t.keyboardShortcuts}
          hint={t.keyboardShortcutsHint}
          onPress={handle(onOpenShortcuts)}
          testID="open-shortcuts"
          theme={theme}
        />
      ) : null}
      {showTutorialRow ? (
        <MenuRow
          icon="tutorial"
          title={tutorialActive ? m.restartTutorial : m.tutorial(tutorialTitle)}
          hint={tutorialActive ? m.restartTutorialHint : m.tutorialHint(tutorialTitle)}
          onPress={onTutorialPress}
          theme={theme}
        />
      ) : null}
      {draftActive ? (
        <MenuRow
          icon={savedThisMatch ? 'saved' : 'save'}
          title={saveError ? m.saveFailed : savedThisMatch ? m.savedMatch : m.saveMatch}
          hint={saveError ? m.saveFailedHint : savedThisMatch ? m.savedMatchHint : m.saveMatchHint}
          destructive={saveError}
          onPress={onSaveMatch}
          theme={theme}
        />
      ) : null}
      <MenuRow
        icon={autoRecord ? 'record-on' : 'record-off'}
        title={autoRecord ? m.autoRecordOn : m.autoRecordOff}
        hint={autoRecord ? m.autoRecordOnHint : m.autoRecordOffHint}
        onPress={onToggleAutoRecord}
        theme={theme}
      />
      <MenuRow
        icon="leave"
        title={t.menuLeaveMatch}
        hint={locale === 'en' ? 'Disconnects and returns to the lobby.' : t.menuLeaveMatchHint}
        onPress={handle(onLeave)}
        destructive
        theme={theme}
      />
    </>
  );
}

export function MenuRow({
  icon,
  title,
  hint,
  onPress,
  destructive,
  testID,
  theme = 'paper',
}: MenuRowProps) {
  const glass = theme === 'glass';
  const P = sheetPalette(theme);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: glass ? 12 : 10,
        backgroundColor: glass
          ? pressed
            ? P.surfaceHi
            : P.surface
          : pressed
            ? COLORS.creamLow
            : COLORS.paperHi,
        borderColor: glass ? (destructive ? P.redBorder : P.hairline) : COLORS.hairline,
        borderWidth: 1,
      })}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: glass ? 10 : 8,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: glass
            ? destructive
              ? P.redTint
              : P.surfaceHi
            : destructive
              ? COLORS.accentSalmonSwatch
              : '#ede5d3',
          borderColor: glass
            ? destructive
              ? P.redBorder
              : P.border
            : destructive
              ? COLORS.accentSalmonEdge
              : COLORS.hairline,
          borderWidth: 1,
        }}
      >
        {glass ? (
          <MenuGlyph id={icon} color={destructive ? P.red : P.gold} />
        ) : (
          <Text style={{ fontSize: 16, color: destructive ? COLORS.red : COLORS.ink }}>
            {PAPER_ICON[icon]}
          </Text>
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: glass ? '800' : '900',
            color: destructive ? P.red : P.text,
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            fontSize: glass ? 12 : 11,
            lineHeight: glass ? 16 : undefined,
            color: glass ? P.text2 : COLORS.ink3,
            fontWeight: glass ? '500' : '600',
            marginTop: 2,
          }}
        >
          {hint}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Inline stroke icons for the glass menu rows (asset policy: no emoji
 * inside the 3D flow). 24-unit viewBox, 2.2 stroke, painted in the
 * row's accent colour.
 */
function MenuGlyph({ id, color }: { id: MenuIconId; color: string }) {
  const size = 18;
  const stroke = { stroke: color, strokeWidth: 2.2, strokeLinecap: 'round' as const };
  switch (id) {
    case 'settings':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={3.4} {...stroke} />
          <Path
            d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"
            {...stroke}
          />
        </Svg>
      );
    case 'log':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={5} y={3} width={14} height={18} rx={2} {...stroke} />
          <Path d="M9 8h6M9 12h6M9 16h4" {...stroke} />
        </Svg>
      );
    case 'reference':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"
            {...stroke}
            strokeLinejoin="round"
          />
          <Path d="M4 19a2 2 0 0 1 2-2h13M8.5 7.5h6" {...stroke} />
        </Svg>
      );
    case 'scoring':
      return <TrophyIcon size={size} color={color} />;
    case 'shortcuts':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={2.5} y={6} width={19} height={12} rx={2.5} {...stroke} />
          <Path d="M6.5 10h1M10.5 10h1M14.5 10h1M17.5 10h0.5M7 14h10" {...stroke} />
        </Svg>
      );
    case 'tutorial':
      return <TutorialIcon size={size} color={color} />;
    case 'save':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M4 4h12l4 4v12H4z" {...stroke} strokeLinejoin="round" />
          <Path d="M8 4v5h6V4M8 20v-5h8v5" {...stroke} strokeLinejoin="round" />
        </Svg>
      );
    case 'saved':
      return <CheckIcon size={size} color={color} />;
    case 'record-on':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={8.5} {...stroke} />
          <Circle cx={12} cy={12} r={4} fill={color} />
        </Svg>
      );
    case 'record-off':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={8.5} {...stroke} />
        </Svg>
      );
    case 'leave':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M10 7l-5 5 5 5M5 12h10" {...stroke} strokeLinejoin="round" />
          <Path d="M15 4h4v16h-4" {...stroke} strokeLinejoin="round" />
        </Svg>
      );
  }
}
