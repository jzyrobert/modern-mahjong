import Svg, { Line, Path, Rect } from 'react-native-svg';

/**
 * Transport + chrome icons for the glass replay player — inline strokes
 * that paint with `color`, like `menu/icons.tsx` (asset policy §5: no
 * emoji, no bitmaps). The paper scrubber keeps its text glyphs.
 */
interface IconProps {
  size?: number;
  color?: string;
}

export function SkipBackIcon({ size = 14, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="6" y1="5" x2="6" y2="19" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M19 5v14L9 12l10-7z" fill={color} />
    </Svg>
  );
}

export function SkipForwardIcon({ size = 14, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="18" y1="5" x2="18" y2="19" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M5 5v14l10-7L5 5z" fill={color} />
    </Svg>
  );
}

export function StepBackIcon({ size = 14, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M16 5v14L6 12l10-7z" fill={color} />
    </Svg>
  );
}

export function StepForwardIcon({ size = 14, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M8 5v14l10-7L8 5z" fill={color} />
    </Svg>
  );
}

export function PlayGlyphIcon({ size = 16, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M8 5v14l11-7L8 5z" fill={color} />
    </Svg>
  );
}

export function PauseIcon({ size = 16, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="5" width="4" height="14" rx="1" fill={color} />
      <Rect x="14" y="5" width="4" height="14" rx="1" fill={color} />
    </Svg>
  );
}

/** Arrow up out of a tray — copy to clipboard. */
export function ExportIcon({ size = 16, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Chain link — upload and copy a shareable cloud replay URL. */
export function ShareLinkIcon({ size = 15, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.5 5.43"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.62-1.62"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Arrow down into a tray — save a file. */
export function DownloadIcon({ size = 16, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Shield with an exclamation mark — the discard danger map. */
export function ShieldIcon({ size = 16, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3l7.5 2.8v5.4c0 4.6-3.1 8-7.5 9.8-4.4-1.8-7.5-5.2-7.5-9.8V5.8L12 3z"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path d="M12 8v4.5M12 15.6v.1" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

/** Three dots — more actions. */
export function MoreIcon({ size = 18, color = 'currentColor' }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5 12h.01M12 12h.01M19 12h.01"
        stroke={color}
        strokeWidth={3.4}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Skips to a mistake: a chevron beside an exclamation mark. */
export function MistakeIcon({
  size = 16,
  color = 'currentColor',
  direction,
}: IconProps & { direction: 'previous' | 'next' }) {
  const [chevron, bar] = direction === 'previous' ? ['M11 6l-6 6 6 6', 17] : ['M13 6l6 6-6 6', 7];
  const stroke = { stroke: color, strokeWidth: 2.6, strokeLinecap: 'round' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={chevron} {...stroke} strokeLinejoin="round" />
      <Line x1={bar} y1="5" x2={bar} y2="13.5" {...stroke} />
      <Line x1={bar} y1="19" x2={bar} y2="19" {...stroke} />
    </Svg>
  );
}
