import {
  EXTENDED_YAKU_RULE_NAMES,
  SCORING_RULES,
  type ScoringRuleCategory,
} from '@mahjong/game-logic';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Locale } from '../i18n';
import { patternDescription, patternName } from '../i18n/patterns';
import { MENU } from '../ui/menu/palette';
import { EN, type GuideCopy } from './en';
import { patternNotes } from './patternNotes';
import { type GuideRoute, guideUrl } from './routes';
import { ZH_HANS } from './zh-Hans';
import { ZH_HK } from './zh-HK';

const languages: Record<Locale, { copy: GuideCopy; label: string }> = {
  en: { copy: EN, label: 'English' },
  'zh-HK': { copy: ZH_HK, label: '繁體中文' },
  'zh-Hans': { copy: ZH_HANS, label: '简体中文' },
};
export const editions = Object.keys(languages) as Locale[];
const origin = 'https://mahjong.robertj.in';
const exampleUrl = '/calculator?h=123m456p234sZZZEE&selfDraw=1';
const categories: Record<keyof GuideCopy['score']['sections'], ScoringRuleCategory> = {
  winning: 'win-condition',
  composition: 'composition',
  honors: 'honors',
  shapes: 'shape',
  blessings: 'blessing',
};

function Phrase({ text, link }: { text: GuideCopy['learn']['intro']; link?: string }) {
  const [before, words, after] = text;
  return (
    <React.Fragment>
      {before}
      {link ? <a href={link}>{words}</a> : <strong>{words}</strong>}
      {after}
    </React.Fragment>
  );
}

function Terms({
  items,
  glyphs,
}: {
  items: GuideCopy['learn']['actions'];
  glyphs?: readonly string[] | undefined;
}) {
  return (
    <dl className="terms">
      {items.map(([name, definition], i) => (
        <div key={name}>
          <dt>
            {name}
            {glyphs?.[i] && (
              <>
                {' '}
                <span lang="zh-Hant">{glyphs[i]}</span>
              </>
            )}
          </dt>
          <dd>{definition}</dd>
        </div>
      ))}
    </dl>
  );
}

function HowToPlay({ locale }: { locale: Locale }) {
  const c = languages[locale].copy.learn;
  return (
    <>
      <section id="tiles">
        <h2>{c.sections.tiles}</h2>
        <p>{c.tiles}</p>
        <Terms items={c.groups} />
        <p>
          <Phrase text={c.honors} />
        </p>
      </section>
      <section id="turn">
        <h2>{c.sections.turn}</h2>
        <p>{c.turn}</p>
        <ol className="steps">
          {c.steps.map(([step, explanation]) => (
            <li key={step}>
              <strong>{step}</strong>
              {explanation}
            </li>
          ))}
        </ol>
      </section>
      <section id="claims">
        <h2>{c.sections.claims}</h2>
        <p>{c.claims}</p>
        <Terms items={c.actions} glyphs={locale === 'en' ? ['吃', '碰', '槓'] : undefined} />
        <p>
          <Phrase text={c.pass} />
        </p>
      </section>
      <section id="win">
        <h2>{c.sections.win}</h2>
        <p>{c.shape}</p>
        <p>{c.win}</p>
        <p>
          <Phrase text={c.special} link={`${guideUrl('scoring', locale)}#shapes`} />
        </p>
      </section>
      <section id="faan">
        <h2>{c.sections.faan}</h2>
        <p>
          <Phrase text={c.faan} />
        </p>
        <p>
          <Phrase text={c.total} />
        </p>
      </section>
    </>
  );
}

function Scoring({ locale }: { locale: Locale }) {
  const c = languages[locale].copy.score;
  const [intro, optional, details] = c.extended;
  return (
    <>
      <p className="guide-note">
        {intro}
        <span className="optional">{optional}</span>
        {details}
      </p>
      <p className="guide-note">{c.payout}</p>
      {(Object.keys(categories) as (keyof typeof categories)[]).map((section) => (
        <section id={section} key={section}>
          <h2 id={`${section}-title`}>{c.sections[section]}</h2>
          <table aria-labelledby={`${section}-title`}>
            <thead>
              <tr>
                <th scope="col">{c.pattern}</th>
                <th scope="col">{c.points}</th>
                <th scope="col">{c.when}</th>
              </tr>
            </thead>
            <tbody>
              {SCORING_RULES.filter((rule) => rule.category === categories[section]).map((rule) => (
                <tr key={rule.name}>
                  <th scope="row">
                    <span lang={locale === 'en' ? 'zh-Hant' : locale}>
                      {locale === 'en' ? rule.name : patternName(rule.name, locale)}
                    </span>
                    {locale === 'en' && ` ${rule.english}`}
                    {EXTENDED_YAKU_RULE_NAMES.has(rule.name) && (
                      <span className="optional">{optional}</span>
                    )}
                  </th>
                  <td>
                    <span className="value">
                      {rule.faan}
                      <span className="unit">{c.unit}</span>
                    </span>
                  </td>
                  <td>
                    {locale === 'en'
                      ? (patternNotes[rule.name] ?? rule.description)
                      : patternDescription(rule, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

/** One static document per language. The pages work without JavaScript and
 * load even if the main bundle is still downloading or unavailable. */
export function renderGuide(route: GuideRoute, locale: Locale): string {
  const how = route === 'how-to-play';
  const t = languages[locale].copy;
  const article = how ? t.learn : t.score;
  const title = `${article.title} | ${t.brand}`;
  const canonical = origin + guideUrl(route, locale);
  // Render the same page, type and focus colors even when scripts are offline.
  const colors = {
    colorScheme: 'dark',
    '--felt': MENU.void0,
    '--ivory': MENU.text,
    '--gold': MENU.goldHi,
  } as const;
  return (
    '<!doctype html>\n' +
    renderToStaticMarkup(
      <html lang={locale} style={colors}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{title}</title>
          <meta name="description" content={article.description} />
          <link rel="canonical" href={canonical} />
          {editions.map((lang) => (
            <link
              key={lang}
              rel="alternate"
              hrefLang={lang}
              href={origin + guideUrl(route, lang)}
            />
          ))}
          <link rel="alternate" hrefLang="x-default" href={origin + guideUrl(route, 'en')} />
          <meta name="theme-color" content={MENU.void0} />
          <link rel="icon" href="/favicon.png" />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content={t.brand} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={article.description} />
          <meta property="og:url" content={canonical} />
          <meta property="og:image" content={`${origin}/og-image.png`} />
          <meta name="twitter:card" content="summary_large_image" />
          <link rel="stylesheet" href="/rules.css" />
        </head>
        <body id="top">
          <a className="skip" href="#guide">
            {t.skip}
          </a>
          <header>
            <div className="wrap bar">
              <a className="brand" href="/">
                <span lang="zh-Hant" aria-hidden="true">
                  麻
                </span>
                {t.brand}
              </a>
              <nav aria-label={t.nav}>
                <a href={guideUrl('how-to-play', locale)} aria-current={how ? 'page' : undefined}>
                  {t.how}
                </a>
                <a href={guideUrl('scoring', locale)} aria-current={how ? undefined : 'page'}>
                  {t.scoring}
                </a>
              </nav>
              <a className="button play" href="/">
                {t.play}
              </a>
            </div>
          </header>
          <main id="guide" className="wrap">
            <div className="hero">
              <div>
                <p className="eyebrow">{t.game}</p>
                <h1>
                  {article.heading}
                  {locale === 'en' && (
                    <span className="visually-hidden">
                      {how ? ' Hong Kong mahjong' : ' for Hong Kong mahjong'}
                    </span>
                  )}
                </h1>
                <p className="intro">{how ? <Phrase text={t.learn.intro} /> : t.score.intro}</p>
                <div className="actions">
                  <a className="button" href={how ? '/learn' : '/calculator'}>
                    {article.primary}
                  </a>
                  <a className="more" href={how ? '/tiles' : '#winning'}>
                    {article.secondary}
                  </a>
                </div>
              </div>
              <figure>
                <figcaption>{article.example}</figcaption>
                <img src="/winning-hand.svg" alt={t.handAlt} width="472" height="160" />
                <p>{article.caption}</p>
                <a className="more" href={exampleUrl}>
                  {t.tryHand}
                </a>
              </figure>
            </div>
            <div className="reading">
              <nav className="contents" aria-label={t.contents}>
                <h2 className="eyebrow">{t.contents}</h2>
                <ol>
                  {Object.entries(article.sections).map(([id, label]) => (
                    <li key={id}>
                      <a href={`#${id}`}>{label}</a>
                    </li>
                  ))}
                </ol>
              </nav>
              <article>
                {how ? <HowToPlay locale={locale} /> : <Scoring locale={locale} />}
                <section className="next">
                  <h2>{article.next}</h2>
                  <p>{article.body}</p>
                  <div className="actions">
                    <a className="button" href={how ? '/' : '/puzzle'}>
                      {article.start}
                    </a>
                    <a className="more" href={how ? guideUrl('scoring', locale) : '/calculator'}>
                      {article.more}
                    </a>
                  </div>
                </section>
              </article>
            </div>
          </main>
          <footer className="wrap">
            <a href="/">{t.brand}</a>
            <nav aria-label={t.language}>
              {editions.map((lang) => (
                <a
                  key={lang}
                  lang={lang}
                  hrefLang={lang}
                  href={guideUrl(route, lang)}
                  aria-current={locale === lang ? 'page' : undefined}
                >
                  {languages[lang].label}
                </a>
              ))}
            </nav>
            <a href="#top">{t.top}</a>
          </footer>
        </body>
      </html>,
    )
  );
}
