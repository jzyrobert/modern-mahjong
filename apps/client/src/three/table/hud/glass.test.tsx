import { describe, expect, it } from 'vitest';
import { HUD_CSS } from './glass';

describe('HUD_CSS reduced-motion rules', () => {
  it('disables animations and transitions for .mj-hud-fade, .mj-pulse, and .mj-win-stamp under [data-reduced-motion="true"]', () => {
    expect(HUD_CSS).toContain('[data-reduced-motion="true"] .mj-hud-fade');
    expect(HUD_CSS).toContain('[data-reduced-motion="true"] .mj-pulse');
    expect(HUD_CSS).toContain('[data-reduced-motion="true"] .mj-win-stamp');
    expect(HUD_CSS).toMatch(
      /\[data-reduced-motion="true"\]\s*\.mj-hud-fade,\s*\[data-reduced-motion="true"\]\s*\.mj-pulse,\s*\[data-reduced-motion="true"\]\s*\.mj-win-stamp\s*\{[^}]*animation:\s*none[^}]*transition:\s*none[^}]*\}/,
    );
  });

  it('keeps prefers-reduced-motion media query disabling the same classes', () => {
    expect(HUD_CSS).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.mj-hud-fade,\.mj-pulse,\.mj-win-stamp\s*\{[^}]*animation:\s*none[^}]*\}/,
    );
  });
});
