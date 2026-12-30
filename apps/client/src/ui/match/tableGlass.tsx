import type { CSSProperties, ReactNode } from 'react';
import { MENU } from '../menu/palette';

/**
 * Shared DOM controls for the waiting room and the WebGL table.
 * Plain DOM (`div` / `button`) rather than RN primitives so we get
 * `backdrop-filter`, `:hover` transitions and real `<button>`
 * semantics. Keep this module independent of the optional 3D scene.
 */
export const GLASS = {
  bg: MENU.glassBg,
  bgStrong: MENU.glassSolid,
  border: `1px solid ${MENU.hairline}`,
  borderGold: `1px solid ${MENU.goldEdge}`,
  shadow: MENU.shadow,
  blur: 'blur(8px) saturate(115%)',
  text: MENU.text,
  text2: MENU.text2,
  gold: MENU.gold,
  goldInk: MENU.goldInk,
  red: MENU.red,
  success: MENU.success,
  font: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: "Georgia, 'Noto Serif TC', 'Noto Serif CJK TC', serif",
} as const;

let pageHiddenListenerInstalled = false;

/**
 * Sync `document.documentElement.dataset.pageHidden` with `visibilityState`
 * via a single global listener so CSS-driven loops (`.mj-pulse`) pause
 * immediately when the page is backgrounded.
 */
export function ensurePageHiddenSync(): void {
  if (
    pageHiddenListenerInstalled ||
    typeof document === 'undefined' ||
    typeof document.addEventListener !== 'function'
  ) {
    return;
  }
  pageHiddenListenerInstalled = true;
  const sync = () => {
    const root = document.documentElement;
    if (!root) return;
    if (document.visibilityState === 'hidden') {
      root.dataset.pageHidden = 'true';
    } else {
      delete root.dataset.pageHidden;
    }
  };
  sync();
  document.addEventListener('visibilitychange', sync);
}

ensurePageHiddenSync();

/** HUD entrances (`HUD_CSS`) that belong to an element's arrival, not to its screen's. */
const ENTRANCES = new Set(['mjFade', 'mjStamp']);
let entranceListenersInstalled = false;

/**
 * Let each entrance play once. The match stays mounted, but not displayed, under
 * a screen opened from it, and a browser restarts an element's CSS animations
 * when it is displayed again. Leaving part-way cancels an entrance, which counts
 * as played. A new result is a new element, so it still gets its own.
 */
function ensureEntrancesPlayOnce(): void {
  if (
    entranceListenersInstalled ||
    typeof document === 'undefined' ||
    typeof document.addEventListener !== 'function'
  ) {
    return;
  }
  entranceListenersInstalled = true;
  const finish = (e: AnimationEvent) => {
    if (ENTRANCES.has(e.animationName) && e.target instanceof HTMLElement) {
      e.target.style.animationName = 'none';
    }
  };
  document.addEventListener('animationend', finish);
  document.addEventListener('animationcancel', finish);
}

ensureEntrancesPlayOnce();

export function isLowQualityTier(): boolean {
  return (
    typeof document !== 'undefined' && document.documentElement?.dataset?.qualityTier === 'low'
  );
}

function isNearOpaqueBg(bg: CSSProperties['background']): boolean {
  if (typeof bg !== 'string') return false;
  const trimmed = bg.trim().toLowerCase();
  if (trimmed.startsWith('#') || (trimmed.startsWith('rgb(') && !trimmed.startsWith('rgba('))) {
    return true;
  }
  const match = trimmed.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)$/);
  if (!match) return false;
  const alpha = Number.parseFloat(match[1] ?? '');
  return Number.isFinite(alpha) && alpha >= 0.92;
}

export const glassStyle = (extra?: CSSProperties): CSSProperties => {
  const skipBlur =
    extra?.backdropFilter === undefined &&
    (isLowQualityTier() || isNearOpaqueBg(extra?.background ?? extra?.backgroundColor));
  return {
    background: GLASS.bg,
    ...(skipBlur ? {} : { backdropFilter: GLASS.blur, WebkitBackdropFilter: GLASS.blur }),
    border: GLASS.border,
    borderRadius: 16,
    boxShadow: GLASS.shadow,
    color: GLASS.text,
    fontFamily: GLASS.font,
    boxSizing: 'border-box',
    ...extra,
  };
};

/**
 * A plain button for the class `mj-quiet-btn`. The class owns the ground, so
 * that hover, press and an open menu can fill it: keep `background` out of here.
 */
export const quietButtonStyle = (extra?: CSSProperties): CSSProperties => ({
  appearance: 'none',
  border: 0,
  borderRadius: 12,
  color: GLASS.text,
  fontFamily: GLASS.font,
  boxSizing: 'border-box',
  ...extra,
});

export const labelStyle: CSSProperties = {
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 1.6,
  fontWeight: 600,
  color: GLASS.text2,
  fontFamily: GLASS.font,
};

interface GlassPanelProps {
  children: ReactNode;
  style?: CSSProperties;
  pill?: boolean;
  testID?: string;
  className?: string;
}

export function GlassPanel({ children, style, pill, testID }: GlassPanelProps) {
  return (
    <div data-testid={testID} style={glassStyle({ borderRadius: pill ? 999 : 16, ...style })}>
      {children}
    </div>
  );
}

export type GlassButtonKind = 'primary' | 'secondary' | 'destructive' | 'ghost';

interface GlassButtonProps {
  children: ReactNode;
  onClick?: (() => void) | undefined;
  kind?: GlassButtonKind;
  ariaLabel?: string;
  testID?: string;
  disabled?: boolean;
  style?: CSSProperties;
  /** Min height — 44 keeps the touch target honest on phones. */
  minHeight?: number;
  ariaPressed?: boolean;
}

export function GlassButton({
  children,
  onClick,
  kind = 'secondary',
  ariaLabel,
  testID,
  disabled,
  style,
  minHeight = 44,
  ariaPressed,
}: GlassButtonProps) {
  const base: CSSProperties = {
    appearance: 'none',
    cursor: disabled ? 'default' : 'pointer',
    minHeight,
    padding: '0 16px',
    borderRadius: 12,
    fontFamily: GLASS.font,
    fontWeight: 650,
    fontSize: 13,
    letterSpacing: 0.2,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    transition: 'transform 160ms ease-out, filter 160ms ease-out, background 160ms ease-out',
    pointerEvents: 'auto',
    opacity: disabled ? 0.55 : 1,
    boxSizing: 'border-box',
    whiteSpace: 'nowrap',
  };
  const skipBlur = isLowQualityTier();
  const kinds: Record<GlassButtonKind, CSSProperties> = {
    primary: {
      background: `linear-gradient(180deg, ${MENU.goldHi} 0%, ${MENU.gold} 100%)`,
      color: GLASS.goldInk,
      border: '1px solid rgba(255,235,190,0.5)',
      boxShadow: '0 4px 14px rgba(216,168,90,0.24), inset 0 1px 0 rgba(255,244,220,0.3)',
    },
    secondary: {
      background: GLASS.bg,
      ...(skipBlur ? {} : { backdropFilter: GLASS.blur, WebkitBackdropFilter: GLASS.blur }),
      color: GLASS.text,
      border: GLASS.border,
      boxShadow: GLASS.shadow,
    },
    destructive: {
      background: MENU.redTint,
      color: MENU.redHi,
      border: '1px solid rgba(177,77,58,0.75)',
    },
    ghost: {
      background: 'transparent',
      color: GLASS.text2,
      border: '1px solid rgba(255,255,255,0.14)',
    },
  };
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      data-testid={testID}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className="mj-glass-btn"
      style={{ ...base, ...kinds[kind], ...style }}
    >
      {children}
    </button>
  );
}

/** Shared by the room, table and results. Installed once by the web document. */
export const HUD_CSS = `
.mj-glass-btn:hover:not(:disabled){transform:translateY(-1px);filter:brightness(1.05)}
.mj-glass-btn:active:not(:disabled){transform:scale(0.97)}
.mj-quiet-btn{background:transparent;transition:background-color 160ms ease-out}
@media (hover:hover){.mj-quiet-btn:hover{background:${MENU.fill}}}
.mj-quiet-btn[aria-expanded="true"]{background:${MENU.fillHi}}
.mj-quiet-btn:active{background:${MENU.hairline}}
.mj-hand-hit::before{content:"";position:absolute;inset:var(--mj-hit-inset,0);pointer-events:auto}
.mj-hit:focus-visible{outline:2px solid ${MENU.goldHi};outline-offset:2px}
.mj-hud-fade{animation:mjFade 200ms cubic-bezier(.2,.7,.2,1)}
@keyframes mjFade{from{transform:translateY(8px)}to{transform:none}}
.mj-pulse{animation:mjPulse 1.6s ease-in-out infinite}
[data-page-hidden="true"] .mj-pulse{animation:none !important}
@keyframes mjPulse{0%,100%{opacity:.55}50%{opacity:1}}
.mj-win-stamp{animation:mjStamp 520ms cubic-bezier(.2,.8,.2,1) both}
@keyframes mjStamp{0%{transform:rotate(-8deg) scale(1.24)}60%{transform:rotate(-8deg) scale(.94)}100%{transform:rotate(-8deg) scale(1)}}
@media (prefers-reduced-motion: reduce){.mj-hud-fade,.mj-pulse,.mj-win-stamp{animation:none;transition:none}}
[data-reduced-motion="true"] .mj-hud-fade,[data-reduced-motion="true"] .mj-pulse,[data-reduced-motion="true"] .mj-win-stamp{animation:none;transition:none}
@media (prefers-reduced-motion: reduce){.mj-glass-btn,.mj-quiet-btn{transition:none !important;transform:none !important}}
[data-reduced-motion="true"] .mj-glass-btn,[data-reduced-motion="true"] .mj-quiet-btn{transition:none !important;transform:none !important}
`;
