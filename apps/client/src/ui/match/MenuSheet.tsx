import { useEffect, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useI18n } from '../../i18n';
import { useLessonText } from '../../i18n/tutorial';
import { useTransport } from '../../net/transport-context';
import { useGame } from '../../state/game';
import { nextLesson, useTutorial } from '../../state/tutorial';
import { useRenderer } from '../../three/renderer';
import { Modal } from '../Modal';
import { ConfirmLeaveMatchModal, hasActiveMatchToConfirm } from '../menu/ConfirmLeaveMatchModal';
import { isPortraitPhone } from '../menu/heroAnchor';
import { CheckIcon, SettingsIcon, TrophyIcon, TutorialIcon } from '../menu/icons';
import { basicsLesson } from '../tutorial/lessons/basics';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET } from './sheetTheme';
import { useReplaySave } from './useReplaySave';
import { useSheetThumbSide } from './useSheetThumbSide';

const G = GLASS_SHEET;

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
}

/** Row glyph — inline stroke icon in the glass sheet language. */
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

interface MenuRowProps {
  icon: MenuIconId;
  title: string;
  hint: string;
  onPress: () => void;
  destructive?: boolean;
  /** Optional `data-testid` for rows that scripts / specs drive
   *  directly (e.g. `open-settings`, shared with the 3D HUD). */
  testID?: string;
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
}: MenuSheetProps) {
  const { t } = useI18n();
  const tutorialConfirm = useConfirmTutorial(open, onClose);
  const thumbSide = useSheetThumbSide(open);
  const discardHelp = useDiscardHelpPlace();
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
          thumbSide={thumbSide}
        >
          {/* `SheetBody` (a ScrollView with a fold cue) so short viewports
              (iPhone SE in landscape, or mobile portrait once Tutorial /
              Save-match / Auto-record rows stack above Leave) can still
              reach every row. The Modal's 90% maxHeight already caps the
              sheet; the body just lets content beyond that height scroll
              instead of clipping Leave off the bottom, and still hugs its
              content when everything fits.
              In one-handed play Settings stays below the other rows, next to
              Close, however far they scroll. */}
          <SheetBody
            contentContainerStyle={{ padding: 14, gap: 6 }}
            footer={
              thumbSide ? (
                <View
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderTopWidth: 1,
                    borderColor: G.hairline,
                  }}
                >
                  <SettingsRow onClose={onClose} onOpenSettings={onOpenSettings} />
                </View>
              ) : null
            }
          >
            {discardHelp === 'above' ? <DiscardHelp /> : null}
            <MenuRowsList
              onClose={onClose}
              onOpenSettings={onOpenSettings}
              onOpenLog={onOpenLog}
              onOpenReference={onOpenReference}
              onOpenScoring={onOpenScoring}
              onOpenShortcuts={onOpenShortcuts}
              onLeave={onLeave}
              onRequestConfirmTutorial={tutorialConfirm.requestConfirm}
              settingsBelow={thumbSide !== null}
            />
            {discardHelp === 'below' ? <DiscardHelp /> : null}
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

/** From this height the usual rows and the discard help fit without scrolling. */
const HELP_ABOVE_MIN_HEIGHT = 740;

/**
 * Where the menu explains zooming and reading the discards, or null where the
 * table has no such gesture: the 2D view, a sideways phone, a lesson.
 *
 * The sheet stands on the bottom edge. With room to spare, help above the rows
 * leaves them where the thumb expects them. On a shorter phone the rows already
 * scroll, so it goes after the last one.
 */
function useDiscardHelpPlace(): 'above' | 'below' | null {
  const renderer = useRenderer();
  const inLesson = useTutorial((s) => s.active !== null);
  const { width, height } = useWindowDimensions();
  if (renderer !== '3d' || inLesson || !isPortraitPhone(width, height)) return null;
  return height >= HELP_ABOVE_MIN_HEIGHT ? 'above' : 'below';
}

function DiscardHelp() {
  const { m } = useI18n();
  return (
    <Text
      testID="menu-discard-help"
      style={{
        paddingHorizontal: 14,
        paddingVertical: 4,
        fontSize: 12,
        lineHeight: 16,
        fontWeight: '500',
        color: G.text2,
      }}
    >
      {m.discardHelp}
    </Text>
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
  /** The caller shows `SettingsRow` itself, below the list. */
  settingsBelow?: boolean;
}

function SettingsRow({
  onClose,
  onOpenSettings,
}: Pick<MenuRowsListProps, 'onClose' | 'onOpenSettings'>) {
  const { t } = useI18n();
  return (
    <MenuRow
      icon="settings"
      title={t.settings}
      hint={t.menuSettingsHint}
      onPress={() => {
        onClose();
        onOpenSettings();
      }}
      testID="open-settings"
    />
  );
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
  settingsBelow = false,
}: MenuRowsListProps) {
  const handle = (cb: () => void) => () => {
    onClose();
    cb();
  };
  const { t, m } = useI18n();
  const replay = useReplaySave();
  const autoRecord = useGame((s) => s.settings.autoRecordReplays);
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
      {settingsBelow ? null : <SettingsRow onClose={onClose} onOpenSettings={onOpenSettings} />}
      <MenuRow
        icon="log"
        title={t.menuGameLog}
        hint={t.menuGameLogHint}
        onPress={handle(onOpenLog)}
      />
      <MenuRow
        icon="reference"
        title={t.menuTileReference}
        hint={t.menuTileReferenceHint}
        onPress={handle(onOpenReference)}
      />
      <MenuRow
        icon="scoring"
        title={t.menuScoringRules}
        hint={t.menuScoringRulesHint}
        onPress={handle(onOpenScoring)}
      />
      {onOpenShortcuts ? (
        <MenuRow
          icon="shortcuts"
          title={t.keyboardShortcuts}
          hint={t.keyboardShortcutsHint}
          onPress={handle(onOpenShortcuts)}
          testID="open-shortcuts"
        />
      ) : null}
      {showTutorialRow ? (
        <MenuRow
          icon="tutorial"
          title={tutorialActive ? m.restartTutorial : m.tutorial(tutorialTitle)}
          hint={tutorialActive ? m.restartTutorialHint : m.tutorialHint(tutorialTitle)}
          onPress={onTutorialPress}
        />
      ) : null}
      {replay && !autoRecord ? (
        <MenuRow
          icon={replay.saving ? 'saved' : 'save'}
          title={replay.label}
          hint={replay.feedback ?? m.saveMatchHint}
          destructive={replay.failed}
          onPress={replay.toggle}
        />
      ) : null}
      <MenuRow
        icon={autoRecord ? 'record-on' : 'record-off'}
        title={autoRecord ? m.autoRecordOn : m.autoRecordOff}
        hint={autoRecord ? (replay?.feedback ?? m.autoRecordOnHint) : m.autoRecordOffHint}
        destructive={autoRecord && replay?.failed === true}
        onPress={onToggleAutoRecord}
      />
      <MenuRow
        icon="leave"
        title={t.menuLeaveMatch}
        hint={t.menuLeaveMatchHint}
        onPress={handle(onLeave)}
        destructive
      />
    </>
  );
}

export function MenuRow({ icon, title, hint, onPress, destructive, testID }: MenuRowProps) {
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
        borderRadius: 12,
        backgroundColor: pressed ? G.surfaceHi : G.surface,
        borderColor: destructive ? G.redBorder : G.hairline,
        borderWidth: 1,
      })}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: destructive ? G.redTint : G.surfaceHi,
          borderColor: destructive ? G.redBorder : G.border,
          borderWidth: 1,
        }}
      >
        <MenuGlyph id={icon} color={destructive ? G.red : G.gold} />
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 14,
            fontWeight: '800',
            color: destructive ? G.red : G.text,
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            color: G.text2,
            fontWeight: '500',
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
 * Inline stroke icons for the menu rows (asset policy: no emoji).
 * 24-unit viewBox, 2.2 stroke, painted in the row's accent colour.
 */
function MenuGlyph({ id, color }: { id: MenuIconId; color: string }) {
  const size = 18;
  const stroke = { stroke: color, strokeWidth: 2.2, strokeLinecap: 'round' as const };
  switch (id) {
    case 'settings':
      return <SettingsIcon size={size} color={color} />;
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
