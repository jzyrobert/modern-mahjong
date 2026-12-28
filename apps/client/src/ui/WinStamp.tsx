import { useGame } from '../state/game';
import { LESSONS, useTutorial } from '../state/tutorial';
import { GLASS } from './match/tableGlass';

/** Decorative seal in the score header. Winning hands in example lessons stay unadorned. */
export function WinStamp({ compact }: { compact: boolean }) {
  const lessonId = useTutorial((s) => s.active?.lessonId);
  const reduced = useGame((s) => !s.settings.animations);
  if (lessonId && LESSONS[lessonId]?.suppressWinCelebration) return null;
  const size = compact ? 38 : 52;
  return (
    <div
      data-testid="win-stamp"
      aria-hidden="true"
      className={reduced ? undefined : 'mj-win-stamp'}
      style={{
        boxSizing: 'border-box',
        flexShrink: 0,
        margin: 5,
        width: size,
        height: size,
        borderRadius: size / 2,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at 50% 40%, #b8503a 0%, #8f3628 100%)',
        border: '2px solid rgba(216,168,90,0.9)',
        boxShadow:
          '0 0 0 4px rgba(14,20,17,0.85), 0 0 0 5px rgba(216,168,90,0.45), 0 10px 30px rgba(0,0,0,0.45), inset 0 0 18px rgba(0,0,0,0.35)',
        transform: 'rotate(-8deg)',
        pointerEvents: 'none',
      }}
    >
      <span
        style={{
          fontFamily: GLASS.serif,
          fontWeight: 700,
          fontSize: Math.round(size * 0.58),
          lineHeight: 1,
          color: '#f3d9a0',
          textShadow: '0 1px 0 rgba(0,0,0,0.35)',
        }}
      >
        和
      </span>
    </div>
  );
}
