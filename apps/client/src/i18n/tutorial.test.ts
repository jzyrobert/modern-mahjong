import { SCORING_RULES } from '@mahjong/game-logic';
import { act, createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { useGame } from '../state/game';
import { LESSONS } from '../state/tutorial';
import { STEPS } from '../ui/learn/course';
import { missedStep } from '../ui/tutorial/lessons/_shared';
import { claimTermsFor, getMessages, type Locale, TERMINOLOGIES } from './index';
import { MATCH_MESSAGES } from './match';
import { patternName } from './patterns';
import { type LessonText, TUTORIAL_MESSAGES, useLessonText, useTutorialMessages } from './tutorial';

const CHINESE = ['zh-HK', 'zh-Hans'] as const;
type Chinese = (typeof CHINESE)[number];

interface Located {
  where: string;
  text: LessonText;
}

const LESSON_TEXTS: Located[] = Object.values(LESSONS).flatMap((lesson) => [
  { where: `${lesson.id} title`, text: lesson.title },
  { where: `${lesson.id} blurb`, text: lesson.blurb },
  ...lesson.steps.flatMap(({ id, caption, onlyDiscard, claim }) => [
    { where: `${lesson.id}/${id} title`, text: caption.title },
    { where: `${lesson.id}/${id} body`, text: caption.body },
    ...(onlyDiscard ? [{ where: `${lesson.id}/${id} hint`, text: onlyDiscard.otherwise }] : []),
    ...(claim
      ? Object.values(missedStep(claim).caption).map((text) => ({
          where: `${lesson.id}/${id} missed`,
          text,
        }))
      : []),
  ]),
]);

const COURSE_TEXTS: Located[] = STEPS.flatMap(
  ({ id, chapter, title, body, caption, question, choices }) => [
    { where: `course/${id} chapter`, text: chapter },
    { where: `course/${id} title`, text: title },
    { where: `course/${id} body`, text: body },
    ...(caption ? [{ where: `course/${id} caption`, text: caption }] : []),
    { where: `course/${id} question`, text: question },
    ...choices.flatMap(({ label, feedback }, i) => [
      { where: `course/${id} choice ${i}`, text: label },
      { where: `course/${id} feedback ${i}`, text: feedback },
    ]),
  ],
);

const TEXTS = [...LESSON_TEXTS, ...COURSE_TEXTS];

/** The text under each claim-term setting. */
function readings(text: LessonText, locale: 'en' | Chinese): string[] {
  const copy = text[locale];
  if (typeof copy === 'string') return [copy];
  return TERMINOLOGIES.map((terminology) => copy(claimTermsFor(locale, terminology)));
}

const read = (text: LessonText, locale: 'en' | Chinese) => readings(text, locale)[0]!;

/** `where: text` for every Chinese text that fails. */
const failing = (locale: Chinese, isWrong: (text: string, english: string) => boolean) =>
  TEXTS.flatMap(({ where, text }) =>
    readings(text, locale)
      .filter((copy) => isWrong(copy, read(text, 'en')))
      .map((copy) => `${where}: ${copy}`),
  );

it.each(TERMINOLOGIES)('names the English claim and declaration buttons in %s', (terminology) => {
  const terms = claimTermsFor('en', terminology);
  const m = MATCH_MESSAGES.en;
  const label = (body: LessonText) => (typeof body.en === 'string' ? body.en : body.en(terms));
  for (const lesson of Object.values(LESSONS)) {
    for (const { claim, caption, targetId } of lesson.steps) {
      if (claim) expect(label(caption.body), lesson.id).toContain(terms[claim].label);
      if (targetId === 'promote-gang')
        expect(label(caption.body)).toContain(m.promoteGang(terms.gang));
    }
  }
  const declare = LESSONS['hidden-gang']!.steps.find(({ id }) => id === 'declare')!;
  expect(label(declare.caption.body)).toContain(m.declareGang(terms.gang));
});

describe.each(CHINESE)('the lessons and the beginner course in %s', (locale) => {
  it('are complete, with no English left', () => {
    expect(LESSON_TEXTS.length).toBeGreaterThan(150);
    expect(COURSE_TEXTS.length).toBeGreaterThan(250);
    expect(failing(locale, (copy) => !/\p{Script=Han}/u.test(copy))).toEqual([]);
    expect(failing(locale, (copy) => /[A-Za-z]/.test(copy))).toEqual([]);
  });

  it('have a blurb that fits the two lines of its card on a phone', () => {
    const blurbs = Object.values(LESSONS).map(({ blurb }) => read(blurb, locale));
    expect(blurbs.filter((blurb) => blurb.length > 23)).toEqual([]);
  });

  it('point at a player by where they sit, since the table shows no seat numbers', () => {
    expect(failing(locale, (copy) => copy.includes('座位'))).toEqual([]);
  });

  it('name each button by the words on it', () => {
    const m = MATCH_MESSAGES[locale];
    const { gotIt, done } = TUTORIAL_MESSAGES[locale];
    const labels = new Set([gotIt, done, m.declareWin]);
    for (const terminology of TERMINOLOGIES) {
      const claims = claimTermsFor(locale, terminology);
      labels.add(m.declareGang(claims.gang)).add(m.promoteGang(claims.gang));
      for (const { label } of Object.values(claims)) labels.add(label);
    }
    const pressed = TEXTS.flatMap(({ text }) =>
      readings(text, locale).flatMap((copy) =>
        [...copy.matchAll(/[按点](?:金色的)?[「“]([^」”]+)/g)].map(([, label]) => label!),
      ),
    );
    expect(pressed.length).toBeGreaterThan(10);
    expect(pressed.filter((label) => !labels.has(label))).toEqual([]);
  });

  it('follow the claim-term setting', () => {
    const claim = LESSONS.claims!.steps.find(({ id }) => id === 'claim')!.caption.body;
    const win = LESSONS.ron!.steps.find(({ id }) => id === 'claim')!.caption.body;
    TERMINOLOGIES.forEach((terminology, i) => {
      const { chi, hu } = claimTermsFor(locale, terminology);
      expect(readings(claim, locale)[i]).toMatch(new RegExp(`[按点][「“]${chi.label}[」”]`));
      expect(readings(win, locale)[i]).toMatch(new RegExp(`[按点]金色的[「“]${hu.label}[」”]`));
    });
  });

  it('give the scoring patterns the names and faan of the result card', () => {
    const names = new Set(SCORING_RULES.map(({ name }) => name.split(' ')[0]!));
    const patterns = (english: string) => [...names].filter((name) => english.includes(name));
    expect(
      failing(locale, (copy, english) =>
        patterns(english).some((name) => !copy.includes(patternName(name, locale))),
      ),
    ).toEqual([]);
    expect(
      failing(locale, (copy, english) =>
        [...english.matchAll(/(\d+) faan/g)].some(([, faan]) => !copy.includes(`${faan} 番`)),
      ),
    ).toEqual([]);
  });

  it('name other lessons and the hint setting as the menu does', () => {
    const t = getMessages(locale);
    const body = (lesson: string, step: string) =>
      read(LESSONS[lesson]!.steps.find(({ id }) => id === step)!.caption.body, locale);
    const title = (lesson: string) => read(LESSONS[lesson]!.title, locale);
    expect(body('basics', 'complete')).toContain(title('ron'));
    expect(body('scoring-intro', 'complete')).toContain(title('yaku-gallery'));
    expect(body('yaku-gallery', 'intro')).toContain(title('scoring-intro'));
    expect(body('safety', 'hint')).toContain(t.settings);
    expect(body('safety', 'hint')).toContain(t.discardHint);
  });

  it('have a translated card and menu around them', () => {
    const render = (language: 'en' | Chinese) =>
      Object.entries(TUTORIAL_MESSAGES[language]).map(([key, entry]) => ({
        key,
        text:
          typeof entry === 'string' ? entry : (entry as (...values: unknown[]) => string)(77, 88),
      }));
    const english = render('en');
    for (const [i, { key, text }] of render(locale).entries()) {
      expect(text, key).toMatch(/\p{Script=Han}/u);
      expect(text, key).not.toMatch(/[A-Za-z]/);
      for (const value of english[i]!.text.match(/77|88/g) ?? [])
        expect(text, key).toContain(value);
    }
  });
});

describe('corrupted locale fallback in tutorial hooks', () => {
  it('falls back to English in useLessonText and useTutorialMessages without crashing', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const prev = useGame.getState().settings;
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => { render: (node: unknown) => void; unmount: () => void };
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    let renderedLesson = '';
    let renderedGotIt = '';
    const sample: LessonText = {
      en: (c) => `Press ${c.chi.label}`,
      'zh-HK': (c) => `按「${c.chi.label}」`,
      'zh-Hans': (c) => `点“${c.chi.label}”`,
    };
    const Probe = () => {
      const lessonText = useLessonText();
      const tm = useTutorialMessages();
      renderedLesson = lessonText(sample);
      renderedGotIt = tm.gotIt;
      return null;
    };
    try {
      useGame.setState({
        settings: { ...prev, locale: 'bogus' as unknown as Locale, terminology: 'mandarin' },
      });
      await act(async () => {
        root.render(createElement(Probe));
      });
      expect(renderedLesson).toBe('Press Chi');
      expect(renderedGotIt).toBe('Got it');
    } finally {
      await act(async () => root.unmount());
      useGame.setState({ settings: prev });
    }
  });
});
