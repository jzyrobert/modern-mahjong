/**
 * 32-bit random seed for kicking off a new hand. Used by the lobby's
 * "Start match" button and the result panel's "Next hand" button.
 *
 * Includes a Playwright test-override hatch: when the runtime sets
 * `globalThis.__MAHJONG_TEST_SEED__`, that value is returned instead.
 * Tests use `addInitScript` to pin the seed before navigation so the
 * dice rolls + dealer pick + tile order are deterministic across runs.
 * Production / dev environments never set the global so the fallback
 * is the regular `Math.random`-driven seed.
 */
export function randomSeed(): number {
  if (typeof globalThis !== 'undefined') {
    const override = (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__;
    if (typeof override === 'number') return override;
  }
  return Math.floor(Math.random() * 0xffffffff);
}

const WIDE_INITIAL =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
function letters(word: string): string[] {
  return segmenter
    ? Array.from(segmenter.segment(word), ({ segment }) => segment)
    : Array.from(word);
}

/** The lobby and both tables use the same initials. One full-width character
 * fills a small avatar. Keep joined emoji and accented letters together. */
export function computeInitials(name: string): string {
  const trimmed = name.trim().normalize('NFC').toUpperCase();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/);
  const [first = '?', second = ''] = letters(parts[0]!);
  const last = parts.length === 1 ? second : (letters(parts[parts.length - 1]!)[0] ?? '');
  return WIDE_INITIAL.test(first + last) ? first : first + last;
}
