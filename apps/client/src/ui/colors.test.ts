import { describe, expect, it } from 'vitest';
import { SEAT_COLOR } from './match/seatColor';
import { FELT_SKINS } from './match/skins';
import { MENU } from './menu/palette';
import { MISTAKE_TEXT } from './replay/analysisHelpers';

type Rgb = [number, number, number];

const hex = (s: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(s.slice(i, i + 2), 16)) as Rgb;

/** Composite the text or glass over the actual surface underneath it. */
function over(color: string, ground: Rgb): Rgb {
  if (color.startsWith('#')) return hex(color);
  const channels = color.slice(5, -1).split(',').map(Number);
  const alpha = channels[3]!;
  return ground.map((v, i) => channels[i]! * alpha + v * (1 - alpha)) as Rgb;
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

describe('web table contrast', () => {
  it.each(Object.entries(FELT_SKINS))(
    'glass controls and captions on the %s felt',
    (_, { top, bottom }) => {
      for (const felt of [top, bottom].map(hex)) {
        expect(contrast(over(MENU.captionOnFelt, felt), felt)).toBeGreaterThan(READABLE);
        for (const surface of [MENU.glassSolid, MENU.glassBg, MENU.glassQuiet]) {
          const bg = over(surface, felt);
          for (const label of [MENU.text, MENU.text2, MENU.goldHi, MENU.redHi, MENU.successHi]) {
            expect(contrast(over(label, bg), bg), label).toBeGreaterThan(READABLE);
          }
        }
      }
    },
  );

  it.each([MENU.void0, MENU.void1, MENU.voidMid])('muted captions over %s', (surface) => {
    const bg = hex(surface);
    expect(contrast(over(MENU.text3, bg), bg)).toBeGreaterThan(READABLE);
  });

  it.each([MENU.gold, MENU.goldHi, MENU.goldPressed])(
    'primary actions and selected options on %s',
    (surface) => {
      expect(contrast(hex(MENU.goldInk), hex(surface))).toBeGreaterThan(READABLE);
    },
  );

  it('dealer marks and secondary claim actions', () => {
    expect(contrast(hex('#ffffff'), hex(MENU.red))).toBeGreaterThan(READABLE);
    for (const fill of [MENU.fill, MENU.fillHi, MENU.goldTint]) {
      expect(contrast(hex(MENU.text), over(fill, hex(MENU.void1)))).toBeGreaterThan(READABLE);
    }
  });

  it.each(Object.entries(SEAT_COLOR))(
    'initials, wind and winner labels on the %s seat',
    (_, seat) => {
      expect(contrast(hex(MENU.goldInk), hex(seat))).toBeGreaterThan(READABLE);
    },
  );

  it('a mistake on its own tint in the review', () => {
    // The tint over the glass sheet at its lightest.
    expect(contrast(hex(MISTAKE_TEXT), hex('#503d37'))).toBeGreaterThan(READABLE);
  });
});
