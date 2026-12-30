import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../../../i18n';
import { GLASS, glassStyle, quietButtonStyle } from '../../../ui/match/tableGlass';
import { MenuIcon, SettingsIcon } from '../../../ui/menu/icons';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';

interface MenuButtonsProps {
  onOpenSettings: () => void;
  onOpenMenu: () => void;
  menuOpen: boolean;
  matchCode: string | null;
  viewers: number | null;
  compact: boolean;
  style?: CSSProperties | undefined;
  /** Extra control rendered before the gear (e.g. the river-zoom exit). */
  leading?: ReactNode;
  /** Button diameter, CSS px (44 default; landscape runs 40). */
  size?: number | undefined;
  /** The upright phone's plain icons: no ground, rim or shadow until touched. */
  quiet?: boolean | undefined;
}

/**
 * Top-right chrome: a direct Settings button (`open-settings`) and the
 * ☰ menu that hosts Settings / Game log / Players / Tile reference /
 * Scoring rules / Leave via the existing `MatchModals`.
 */
export function MenuButtons({
  onOpenSettings,
  onOpenMenu,
  menuOpen,
  matchCode,
  viewers,
  compact,
  style,
  leading,
  size = 44,
  quiet = false,
}: MenuButtonsProps) {
  const { t, m } = useI18n();
  const btn: CSSProperties = {
    appearance: 'none',
    width: size,
    height: size,
    borderRadius: quiet ? 12 : 999,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    pointerEvents: 'auto',
    color: GLASS.text,
    fontSize: 18,
    fontWeight: 700,
    fontFamily: GLASS.font,
  };
  const className = quiet ? 'mj-quiet-btn' : 'mj-glass-btn';
  // The plain menu button shows that its menu is open by its fill (`HUD_CSS`).
  const gold = menuOpen && !quiet;
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, ...style }}>
      {leading}
      {matchCode && !compact ? (
        <span
          style={glassStyle({
            borderRadius: 999,
            padding: '0 12px',
            height: size,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: 2,
            textTransform: 'uppercase',
            color: GLASS.text2,
          })}
        >
          {viewers !== null && viewers > 0 ? (
            <span style={{ color: GLASS.success }}>● {m.watchers(viewers)}</span>
          ) : null}
          <span>{matchCode === 'SOLO' ? m.solo.toUpperCase() : matchCode}</span>
        </span>
      ) : null}
      <button
        type="button"
        data-testid="open-settings"
        aria-label={t.settings}
        onClick={onOpenSettings}
        className={className}
        style={(quiet ? quietButtonStyle : glassStyle)(btn)}
      >
        <SettingsIcon size={20} color={GLASS.text} />
      </button>
      <TutorialTarget id="menu-pill">
        <button
          type="button"
          aria-label={m.openMenu}
          aria-expanded={menuOpen}
          onClick={onOpenMenu}
          className={className}
          style={
            quiet
              ? quietButtonStyle(btn)
              : glassStyle({
                  ...btn,
                  border: gold ? GLASS.borderGold : GLASS.border,
                  color: gold ? GLASS.gold : GLASS.text,
                })
          }
        >
          <MenuIcon color={gold ? GLASS.gold : GLASS.text} />
        </button>
      </TutorialTarget>
    </div>
  );
}
