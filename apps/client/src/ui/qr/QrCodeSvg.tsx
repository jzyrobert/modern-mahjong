import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { encodeQrMatrix } from './qrEncode';

interface QrCodeSvgProps {
  /** URL or text payload to encode into the QR code. */
  value: string;
  /** Rendered square size in CSS/logical px (includes quiet zone). */
  size?: number;
  /** Accessible description for screen readers. */
  accessibilityLabel?: string;
}

const QUIET_ZONE = 4;

/**
 * Zero-dependency inline SVG QR code built on `react-native-svg` + our pure
 * ISO/IEC 18004 encoder (`qrEncode.ts`). Renders a single combined SVG `<Path>`
 * on a high-contrast white quiet zone so camera scanners lock on reliably.
 */
export function QrCodeSvg({
  value,
  size = 152,
  accessibilityLabel = 'QR code for LAN join link',
}: QrCodeSvgProps) {
  const encoded = useMemo(() => {
    if (!value) return null;
    try {
      const qr = encodeQrMatrix(value);
      const parts: string[] = [];
      for (let r = 0; r < qr.size; r++) {
        const row = qr.modules[r]!;
        for (let c = 0; c < qr.size; c++) {
          if (row[c]) {
            const x = c + QUIET_ZONE;
            const y = r + QUIET_ZONE;
            parts.push(`M${x} ${y}h1v1h-1z`);
          }
        }
      }
      return { viewSize: qr.size + QUIET_ZONE * 2, d: parts.join('') };
    } catch {
      return null;
    }
  }, [value]);

  if (!encoded) return null;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      testID="lan-qr-code"
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        overflow: 'hidden',
        backgroundColor: '#ffffff',
      }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${encoded.viewSize} ${encoded.viewSize}`}>
        <Rect x={0} y={0} width={encoded.viewSize} height={encoded.viewSize} fill="#ffffff" />
        <Path d={encoded.d} fill="#0b1512" />
      </Svg>
    </View>
  );
}
