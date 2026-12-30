import type { Action, Tile as MTile } from '@mahjong/game-logic';
import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../../../i18n';
import { ReadyHandBadge } from '../../../ui/match/ReadyHandBadge';
import type { SortMode } from '../../../ui/match/SortPicker';
import {
  LOW_CHOICE,
  type SelfDrawChoice,
  type SelfDrawOptions,
  useSelfDrawChoices,
} from '../../../ui/match/selfDrawChoices';
import { GLASS, GlassButton, glassStyle } from '../../../ui/match/tableGlass';
import type { ThumbSide } from '../../../ui/match/thumbHelpers';
import { MENU } from '../../../ui/menu/palette';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';

const SORT_OPTIONS: readonly SortMode[] = ['suit', 'num', 'manual'];

interface SortSegmentProps {
  mode: SortMode;
  onChange: (m: SortMode) => void;
  compact: boolean;
  /** Landscape footer: 30 px segments so the control stays ≤ 38 px tall. */
  dense?: boolean | undefined;
  /** The upright phone's footer: 44 px segments on a plain fill, without gold. */
  quiet?: boolean | undefined;
}

/** Glass segmented sort picker — same labels + a11y as `SortPicker`. */
export function SortSegment({
  mode,
  onChange,
  compact,
  dense = false,
  quiet = false,
}: SortSegmentProps) {
  const { m } = useI18n();
  return (
    <fieldset
      aria-label={m.sortMode}
      style={
        quiet
          ? {
              display: 'inline-flex',
              padding: 0,
              margin: 0,
              border: 0,
              minWidth: 0,
              borderRadius: 12,
              background: MENU.fill,
              pointerEvents: 'auto',
            }
          : glassStyle({
              display: 'inline-flex',
              padding: 3,
              margin: 0,
              borderRadius: 12,
              gap: 2,
              pointerEvents: 'auto',
            })
      }
    >
      {SORT_OPTIONS.map((o) => {
        const active = mode === o;
        return (
          <button
            key={o}
            type="button"
            aria-label={m.sortBy(m.sort[o])}
            aria-pressed={active}
            onClick={() => onChange(o)}
            className={quiet ? 'mj-quiet-btn' : 'mj-glass-btn'}
            style={{
              appearance: 'none',
              border: 0,
              cursor: 'pointer',
              borderRadius: quiet ? 12 : 9,
              padding: quiet ? '0 8px' : compact ? '0 9px' : '0 13px',
              minWidth: quiet ? 44 : undefined,
              minHeight: quiet ? 44 : dense ? 30 : compact ? 32 : 38,
              fontFamily: GLASS.font,
              fontSize: dense || compact ? 12 : 13,
              fontWeight: 650,
              letterSpacing: 0.1,
              color: active ? (quiet ? GLASS.text : GLASS.goldInk) : GLASS.text2,
              // The class of the quiet ones fills them under a finger.
              ...(quiet
                ? active
                  ? { background: MENU.hairline }
                  : null
                : { background: active ? GLASS.gold : 'transparent' }),
              transition: 'background 160ms ease-out, color 160ms ease-out',
            }}
          >
            {m.sort[o]}
          </button>
        );
      })}
    </fieldset>
  );
}

export interface ActionCtasProps extends SelfDrawOptions {
  readyWaits: readonly MTile[];
  onAction: (a: Action) => void;
  compact: boolean;
  /**
   * Render the ready-hand badge alongside the CTAs (default). Desktop
   * passes false and hosts the badge in the footer's left slot instead
   * (`ReadyBadgeCta`), so the centre slot under the hand only ever
   * holds one row of controls.
   */
  readyBadge?: boolean | undefined;
  /** The ready-hand badge has no room for its tiles, only for how many there are. */
  countOnly?: boolean | undefined;
  /** The low ready-hand badge, for the landscape footer. */
  dense?: boolean | undefined;
  /**
   * In portrait's action tray, and which side of it: several buttons, or any
   * for one thumb, are low two-line ones that fit on one row.
   */
  tray?: ThumbSide | 'center' | undefined;
}

interface ReadyBadgeCtaProps {
  waits: readonly MTile[];
  compact: boolean;
  /** Portrait footer: the compact badge replaces the sort control during a claim window. */
  dense?: boolean | undefined;
  /** Number of waits instead of their tiles. */
  countOnly?: boolean | undefined;
  /** The upright phone's: 44 px tall, without a glow. */
  quiet?: boolean | undefined;
}

/**
 * The tenpai badge wrapped in its lesson target. Desktop's footer hosts
 * it at the head of the centre row, directly under the hand beside the
 * turn chip / claim strip, phone portrait swaps it in for the sort control
 * while the claim strip owns the action tray, so a tenpai player who is
 * offered a chi still sees 聽 and the waits.
 */
export function ReadyBadgeCta({
  waits,
  compact,
  dense = false,
  countOnly = false,
  quiet = false,
}: ReadyBadgeCtaProps) {
  if (waits.length === 0) return null;
  return (
    <TutorialTarget id="ready-hand-badge">
      <div style={{ pointerEvents: 'auto', display: 'inline-flex' }}>
        <ReadyHandBadge
          waits={waits}
          countOnly={countOnly}
          quiet={quiet}
          {...(dense
            ? { tileWidth: 18, tileHeight: 25, dense: true }
            : compact
              ? {}
              : { tileWidth: 32, tileHeight: 44, large: true })}
        />
      </div>
    </TutorialTarget>
  );
}

export function hasActionCtas(p: ActionCtasProps): boolean {
  return (
    p.canTsumo ||
    p.concealedGangTiles.length > 0 ||
    p.promotedGangTiles.length > 0 ||
    p.readyWaits.length > 0
  );
}

/**
 * Declare-win / declare-gang / promote-gang CTAs (gold primaries) plus
 * the ready-hand badge, wrapped in the `TutorialTarget` ids lessons
 * anchor to. Rendered inline in the action row on desktop and in the
 * slot above the hand on phones (where the bottom row is full).
 */
export function ActionCtas(p: ActionCtasProps) {
  const choices = useSelfDrawChoices(p);
  const { readyWaits, compact, tray } = p;
  const readyBadge = p.readyBadge ?? true;
  if (choices.length === 0 && !(readyBadge && readyWaits.length > 0)) return null;
  // Full-size buttons side by side are wider than a phone.
  const low = tray !== undefined && (tray !== 'center' || choices.length > 1);
  const gap = low ? LOW_CHOICE.gap : 8;
  const button = (choice: SelfDrawChoice) => (
    <GlassButton
      key={choice.key}
      kind="primary"
      minHeight={compact && !tray ? 40 : 44}
      onClick={() => p.onAction(choice.action)}
      {...(low
        ? {
            ariaLabel: choice.spoken,
            style: {
              flexDirection: 'column',
              gap: 0,
              height: LOW_CHOICE.height,
              minWidth: LOW_CHOICE.minWidth,
              padding: `0 ${LOW_CHOICE.padH}px`,
              fontSize: LOW_CHOICE.font,
              lineHeight: '15px',
            },
          }
        : {})}
    >
      {low ? (
        <>
          <span>{choice.short}</span>
          {choice.detail ? (
            <span style={{ fontSize: LOW_CHOICE.detailFont }}>{choice.detail}</span>
          ) : null}
        </>
      ) : (
        choice.label
      )}
    </GlassButton>
  );
  const promoted = choices.filter((choice) => choice.kind === 'promote');
  return (
    <div
      className="mj-hud-fade"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: compact ? 8 : 10,
        pointerEvents: 'none',
      }}
    >
      {readyBadge ? (
        <ReadyBadgeCta
          waits={readyWaits}
          compact={compact}
          dense={p.dense}
          countOnly={p.countOnly}
        />
      ) : null}
      {choices.length > 0 ? (
        <TutorialTarget id="tsumo-button">
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap, pointerEvents: 'auto' }}>
            {choices.filter((choice) => choice.kind !== 'promote').map(button)}
            {promoted.length > 0 ? (
              <TutorialTarget id="promote-gang">
                <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap }}>
                  {promoted.map(button)}
                </div>
              </TutorialTarget>
            ) : null}
          </div>
        </TutorialTarget>
      ) : null}
    </div>
  );
}

interface ActionRowProps extends ActionCtasProps {
  sortMode: SortMode;
  onSortModeChange: (m: SortMode) => void;
  /** Rendered at the left of the bottom row (the user's seat badge on phones). */
  leading?: ReactNode;
  /** Phones render the CTAs above the hand instead — skip them here. */
  ctasExternal?: boolean;
  style?: CSSProperties | undefined;
  /** Landscape: 30 px sort segments (footer ≤ 40 px). */
  dense?: boolean | undefined;
  /** Portrait: the plain 44 px sort segments. */
  quiet?: boolean | undefined;
  /**
   * `'end'` pins the sort control to the row's right edge and reserves
   * a centred slot for `centre` (desktop's claim strip); `'auto'` keeps
   * the phone layout (badge left, sort right, or sort centred alone).
   */
  sortAlign?: 'auto' | 'end' | 'replace' | undefined;
  /** Centred footer content (desktop / landscape claim strip). */
  centre?: ReactNode;
  /** `sortAlign: 'replace'`: `centre` may take all the room beside the badge. */
  centreFills?: boolean | undefined;
  /**
   * `sortAlign: 'end'`: px the sort control stops short of the row's
   * right edge. Desktop passes the run from the footer's edge to the
   * felt's near-right corner, so the control sits under the rail's
   * straight run instead of over its bottom-right mitre (round-5 critic).
   */
  sortInset?: number | undefined;
  /**
   * `sortAlign: 'end'`: px kept free at the row's left, where desktop's
   * footer passes under the user's own badge.
   */
  leadingRoom?: number | undefined;
  /** `sortAlign: 'end'`: false where the centre needs the sort control's room. */
  showSort?: boolean | undefined;
  /**
   * Phone layout (`sortAlign: 'auto'`): rendered in the sort control's
   * place. Portrait swaps the compact ready-hand badge in while the
   * claim strip owns the action tray (the sort mode is moot mid-call).
   */
  sortReplacement?: ReactNode;
}

/** Landscape claim footer: the widest the user's badge gets beside the strip. */
export const FOOTER_LEADING_MAX = 176;

/**
 * Bottom action row over the hand: sort picker and (on desktop) the
 * declare-win / gang CTAs + ready-hand badge. The turn state lives in
 * the status pill.
 */
export function ActionRow(props: ActionRowProps) {
  const {
    sortMode,
    onSortModeChange,
    compact,
    leading,
    ctasExternal,
    style,
    dense = false,
    quiet = false,
    sortAlign = 'auto',
    centre,
    centreFills = false,
    sortReplacement,
    sortInset = 0,
    leadingRoom = 0,
    showSort = true,
  } = props;
  const sort = (
    <SortSegment
      mode={sortMode}
      onChange={onSortModeChange}
      compact={compact}
      dense={dense}
      quiet={quiet}
    />
  );
  // Desktop: the CTAs take the footer's centred slot whenever the claim
  // strip is not in it, level with the sort control, instead of a row
  // stacked above it. Stacked, the declare-win button's top edge ran
  // under the projected hand (its top at ~782 CSS px against tile
  // bottoms at ~790 on 1440×900) and the tutorial ring around it cut
  // across the tiles' glyphs.
  const ctasInFooter = !ctasExternal && sortAlign === 'end' && centre === undefined;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        gap: compact ? 8 : 10,
        width: '100%',
        pointerEvents: 'none',
        ...style,
      }}
    >
      {ctasExternal || ctasInFooter ? null : <ActionCtas {...props} />}
      {sortAlign === 'replace' ? (
        // Landscape claim window: the claim strip *replaces* the sort
        // control (irrelevant while a claim is pending) and sits centred
        // on the viewport in the footer row, so it never lies on the near
        // wall's tile backs; the badge keeps its corner. A strip too wide for
        // that moves right, into the empty end of the row.
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 8,
            minHeight: dense ? 40 : 44,
          }}
        >
          <div
            style={{
              flex: '1 1 0',
              minWidth: 'max-content',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            {leading}
          </div>
          <div
            style={{
              flex: '0 1 auto',
              maxWidth: centreFills ? undefined : `calc(100% - ${2 * (FOOTER_LEADING_MAX + 12)}px)`,
              minWidth: 0,
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'flex-end',
              gap: 8,
            }}
          >
            {centre}
          </div>
          <div style={{ flex: '1 1 0' }} />
        </div>
      ) : sortAlign === 'end' ? (
        // Three columns: [leading] [centre] [sort], bottom-aligned so a
        // taller centre strip grows upward from the row's baseline.
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto 1fr',
            alignItems: 'end',
            gap: 12,
          }}
        >
          <div style={{ minWidth: leadingRoom, display: 'flex', alignItems: 'center' }}>
            {leading}
          </div>
          <div style={{ minWidth: 0, display: 'flex', justifyContent: 'center' }}>
            {ctasInFooter ? <ActionCtas {...props} /> : centre}
          </div>
          {showSort ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingRight: sortInset }}>
              {sort}
            </div>
          ) : null}
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: leading ? 'space-between' : 'center',
            gap: 8,
          }}
        >
          {leading ? (
            <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center' }}>
              {leading}
            </div>
          ) : null}
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center' }}>
            {sortReplacement ?? sort}
          </div>
        </div>
      )}
    </div>
  );
}
