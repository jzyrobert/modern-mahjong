import { describe, expect, it } from 'vitest';
import { HUD_CSS } from './tableGlass';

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
  it('keeps interactive controls still on reduced motion without removing their feedback', () => {
    expect(HUD_CSS).toContain(
      '[data-reduced-motion="true"] .mj-glass-btn,[data-reduced-motion="true"] .mj-quiet-btn{transition:none !important;transform:none !important}',
    );
    expect(HUD_CSS).toContain(
      '@media (prefers-reduced-motion: reduce){.mj-glass-btn,.mj-quiet-btn{transition:none !important;transform:none !important}}',
    );
    expect(HUD_CSS).toContain('filter:brightness');
    expect(HUD_CSS).toContain('.mj-quiet-btn:active{background:');
  });
});

describe('HUD entrances', () => {
  const send = (el: HTMLElement, type: string, animationName: string) =>
    el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { animationName }));

  it.each([
    ['animationend', 'mjFade'],
    ['animationcancel', 'mjStamp'],
  ])('%s of %s keeps it from playing again on that element only', (type, name) => {
    const el = document.createElement('div');
    const child = document.createElement('div');
    el.append(child);
    document.body.append(el);
    send(child, type, name);
    expect(child.style.animationName).toBe('none');
    expect(el.style.animationName).toBe('');
    send(el, type, 'mjPulse');
    expect(el.style.animationName).toBe('');
    el.remove();
  });
});
