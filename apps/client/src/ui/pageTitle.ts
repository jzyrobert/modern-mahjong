import type { MessageCatalog } from '../i18n';

export const APP_NAME = 'Modern Mahjong';

/** Browser tab title for a route: `Hand Calculator · Modern Mahjong`. */
export function pageTitle(pathname: string, t: MessageCatalog): string {
  const page = pageName(pathname.split('/')[1], t);
  return page ? `${page} · ${APP_NAME}` : APP_NAME;
}

function pageName(section: string | undefined, t: MessageCatalog): string | null {
  switch (section) {
    case 'match':
      return t.matchTitle;
    case 'calculator':
      return t.handCalculator;
    case 'puzzle':
      return t.dailyPuzzle;
    case 'learn':
      return t.learnBeginnerCourse;
    case 'tiles':
      return t.tileReference;
    case 'replays':
      return t.replays;
    case '':
    case undefined:
      return null;
    default:
      return t.pageNotFound;
  }
}
