import { useGame } from '../state/game';
import { LESSONS, useTutorial } from '../state/tutorial';
import { GLASS } from './match/tableGlass';
import { useChineseFont } from './tableMarks';
import { INK_BOX } from './tileInk';

/** 和 as strokes, drawn like the tile characters, for a system with no Chinese font. */
const WIN_INK =
  'M50 11Q34 19 12 21 M6 39H54 M31 17V92 M30 41Q22 62 6 76 M33 42Q42 55 54 64 M63 30H92V79H63Z';

/** Decorative seal in the score header. Winning hands in example lessons stay unadorned. */
export function WinStamp({ compact }: { compact: boolean }) {
  const lessonId = useTutorial((s) => s.active?.lessonId);
  const reduced = useGame((s) => !s.settings.animations);
  const chineseFont = useChineseFont();
  if (lessonId && LESSONS[lessonId]?.suppressWinCelebration) return null;
  const size = compact ? 38 : 52;
  const markSize = Math.round(size * 0.58);
  const markColor = '#f3d9a0';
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
      {chineseFont ? (
        <span
          style={{
            fontFamily: GLASS.serif,
            fontWeight: 700,
            fontSize: markSize,
            lineHeight: 1,
            color: markColor,
            textShadow: '0 1px 0 rgba(0,0,0,0.35)',
          }}
        >
          和
        </span>
      ) : (
        <svg
          aria-hidden="true"
          width={markSize}
          height={markSize}
          viewBox={`0 0 ${INK_BOX} ${INK_BOX}`}
        >
          <path
            d={WIN_INK}
            fill="none"
            stroke={markColor}
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}
