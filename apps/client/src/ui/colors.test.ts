import { describe, expect, it } from 'vitest';
import { CAPTION_ON_FELT, CLAIM_BUTTON, COLORS } from './colors';
import { FELT_SKINS } from './match/skins';

type Rgb = [number, number, number];

const hex = (s: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(s.slice(i, i + 2), 16)) as Rgb;

/** A translucent white, as it looks on `ground`. */
function whiteOn(rgba: string, ground: Rgb): Rgb {
  const alpha = Number(/^rgba\(255,255,255,([\d.]+)\)$/.exec(rgba)![1]);
  return ground.map((v) => 255 * alpha + v * (1 - alpha)) as Rgb;
}

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio. */
function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** What WCAG AA asks of text this small. */
const READABLE = 4.5;

describe('small text on the paper theme is readable', () => {
  it.each(['paperHi', 'paper', 'cream', 'creamLow'] as const)('captions on %s', (ground) => {
    expect(contrast(hex(COLORS.ink3), hex(COLORS[ground]))).toBeGreaterThan(READABLE);
  });

  it.each(Object.entries(CLAIM_BUTTON))('the %s button', (_, { bg, pressed, fg }) => {
    expect(contrast(hex(fg), hex(bg))).toBeGreaterThan(READABLE);
    expect(contrast(hex(fg), hex(pressed))).toBeGreaterThan(READABLE);
  });

  it.each(Object.entries(FELT_SKINS))('captions on the %s felt', (_, { top, bottom }) => {
    for (const felt of [top, bottom].map(hex)) {
      expect(contrast(whiteOn(CAPTION_ON_FELT, felt), felt)).toBeGreaterThan(READABLE);
    }
  });
});
