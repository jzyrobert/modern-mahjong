import type { Locale } from '../i18n';

export const guideRoutes = ['how-to-play', 'scoring'] as const;
export type GuideRoute = (typeof guideRoutes)[number];

export function guideUrl(route: GuideRoute, locale: Locale): string {
  return locale === 'en' ? `/${route}/` : `/${locale}/${route}/`;
}
