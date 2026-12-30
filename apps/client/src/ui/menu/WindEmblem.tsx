import { type ReactNode, useId } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { MENU } from './palette';

interface WindEmblemProps {
  /** Wind glyph to show on the emblem face — defaults to 東. */
  wind?: ReactNode;
  /** Width in px; height auto-derives from the tile aspect. */
  size?: number;
}

/**
 * Decorative wind tile for saved replays and the empty library.
 */
export function WindEmblem({ wind = '東', size = 100 }: WindEmblemProps) {
  // The shelf can have many copies. Each SVG needs its own gradient IDs.
  const uid = `we${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const r = size * 0.14;
  const h = size * 1.32;
  return (
    <View
      style={{
        width: size,
        height: h,
        position: 'relative',
        // Match the SVG's rounded silhouette so the shadow casts as a
        // rounded shape instead of a square rectangle. RN 0.76+ ships
        // a CSS-like `boxShadow` that respects borderRadius on every
        // platform, replacing the old `shadow*` + `elevation` pair.
        borderRadius: r,
        boxShadow: '0px 8px 18px rgba(0,0,0,0.18)',
      }}
    >
      <Svg width={size} height={h} viewBox={`0 0 ${size} ${h}`}>
        <Defs>
          <LinearGradient id={`${uid}-side`} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0%" stopColor="#e3d8c0" />
            <Stop offset="100%" stopColor="#bfae8c" />
          </LinearGradient>
          <LinearGradient id={`${uid}-face`} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0%" stopColor="#f4ede0" />
            <Stop offset="100%" stopColor="#e6dec9" />
          </LinearGradient>
        </Defs>
        <Rect
          x={0}
          y={size * 0.05}
          width={size}
          height={size * 1.27}
          rx={r}
          fill={`url(#${uid}-side)`}
        />
        <Rect x={0} y={0} width={size} height={size * 1.21} rx={r} fill={`url(#${uid}-face)`} />
        <Rect
          x={2}
          y={2}
          width={size - 4}
          height={size * 1.21 - 4}
          rx={r - 1}
          fill="none"
          stroke="#cdc1ad"
          strokeWidth={1.2}
        />
      </Svg>
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          alignItems: 'center',
          justifyContent: 'center',
          paddingBottom: size * 0.13,
          pointerEvents: 'none',
        }}
      >
        <Text
          style={{
            fontFamily: 'Noto Serif TC',
            fontWeight: '700',
            fontSize: size * 0.78,
            lineHeight: size * 0.78,
            color: MENU.red,
          }}
        >
          {wind}
        </Text>
      </View>
    </View>
  );
}
