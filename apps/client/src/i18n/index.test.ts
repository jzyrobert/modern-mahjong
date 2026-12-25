import { describe, expect, it } from 'vitest';
import { LOCALE_OPTIONS, MESSAGES, TERMINOLOGIES, claimTermsFor, getMessages } from './index';

describe('i18n message catalogs', () => {
  it('defines identical keys across en, zh-HK, and zh-Hans with non-empty copy', () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const cat = getMessages(locale);
      expect(Object.keys(cat).sort()).toEqual(enKeys);
      for (const key of enKeys) {
        const val = cat[key as keyof typeof cat];
        expect(typeof val).toBe(typeof MESSAGES.en[key as keyof typeof cat]);
        if (typeof val === 'string') expect(val.trim()).not.toBe('');
      }
    }
  });

  it('exposes all three locales and both terminology options', () => {
    expect(LOCALE_OPTIONS.map((o) => o.value)).toEqual(['en', 'zh-HK', 'zh-Hans']);
    expect(TERMINOLOGIES).toEqual(['mandarin', 'cantonese']);
  });

  it('preserves exact default English + Mandarin claim terms for E2E parity', () => {
    expect(claimTermsFor('en', 'mandarin')).toEqual({
      chi: { glyph: '吃', label: 'Chi' },
      peng: { glyph: '碰', label: 'Peng' },
      gang: { glyph: '槓', label: 'Gang' },
      hu: { glyph: '糊', label: 'Win' },
      pass: { glyph: '過', label: 'Pass' },
    });
  });

  it('switches to Cantonese claim terms in en, zh-HK, and zh-Hans', () => {
    expect(claimTermsFor('en', 'cantonese')).toEqual({
      chi: { glyph: '上', label: 'Sheung' },
      peng: { glyph: '碰', label: 'Pung' },
      gang: { glyph: '槓', label: 'Kong' },
      hu: { glyph: '食糊', label: 'Sik Wu' },
      pass: { glyph: '過', label: 'Pass' },
    });

    expect(claimTermsFor('zh-HK', 'cantonese').chi.glyph).toBe('上');
    expect(claimTermsFor('zh-HK', 'cantonese').hu.glyph).toBe('食糊');
    expect(claimTermsFor('zh-HK', 'mandarin').chi.glyph).toBe('吃');

    expect(claimTermsFor('zh-Hans', 'mandarin').gang.glyph).toBe('杠');
    expect(claimTermsFor('zh-Hans', 'mandarin').hu.glyph).toBe('和');
    expect(claimTermsFor('zh-Hans', 'cantonese').chi.glyph).toBe('上');
    expect(claimTermsFor('zh-Hans', 'cantonese').hu.glyph).toBe('食糊');
  });

  it('preserves exact English labels for Learn CTAs and CourseFinish E2E selectors', () => {
    const en = getMessages('en');
    expect(en.learnCtaStart).toBe('Learn mahjong');
    expect(en.learnCtaContinue).toBe('Continue learning');
    expect(en.tileReference).toBe('Tile reference');
    expect(en.courseCompleteTitle).toBe('Course Complete');
    expect(en.courseReadyTitle).toBe('Ready to Practice?');
    expect(en.coursePlayGuidedHand).toBe('Play a guided hand');
    expect(en.replaysSortFaan).toBe('Highest faan');
    expect(en.replayHighlightsTitle).toBe('Match highlights');
  });
});
