import { type ClaimTerms, type Locale, resolveLocale, useI18n } from './index';

/**
 * One text of a lesson in every language. A function where it names a claim
 * button, whose word follows the player's claim-term setting.
 */
export type LessonText = Record<Locale, string | ((claims: ClaimTerms) => string)>;

/** Reads the texts of the lessons in the player's language. */
export function useLessonText(): (text: LessonText) => string {
  const { locale, claims } = useI18n();
  const safeLocale = resolveLocale(locale);
  return (text) => {
    const copy = text[safeLocale] ?? text.en;
    return typeof copy === 'string' ? copy : copy(claims);
  };
}

const EN = {
  gotIt: 'Got it',
  done: 'Done',
  skip: 'Skip',
  skipLesson: 'Skip lesson',
  restart: 'Restart',
  restartLesson: 'Restart lesson',
  lessonOf: (lesson: number, total: number) => `Lesson ${lesson}/${total}`,
  stepOf: (step: number, total: number) => `Step ${step} of ${total}`,
  stepOfShort: (step: number, total: number) => `Step ${step}/${total}`,
  stepTitle: (title: string) => `Tutorial step: ${title}`,

  curriculumDone: (done: number, total: number) => `Curriculum · ${done}/${total} done`,
  niceWork: 'Nice work!',
  finished: (lesson: string) =>
    `You finished "${lesson}". Want to keep going with the next lesson, or keep playing this hand?`,
  finishedAll:
    "That's every lesson done. Keep playing this hand, or head back to the lobby for a real match.",
  nextLesson: (lesson: string) => `Next lesson: ${lesson}`,
  startNextLesson: (lesson: string) => `Start next lesson: ${lesson}`,
  continuePlaying: 'Continue playing',
  backToLobby: 'Back to lobby',

  guidedLessons: 'Guided lessons',
  startLesson: (lesson: string) => `Start ${lesson}`,
  replayLesson: (lesson: string) => `Replay ${lesson}`,
  noneDone: 'New here? Pick any lesson to begin',
  someDone: (done: number, total: number) => `${done}/${total} lessons done`,
  allDone: (total: number) => `All ${total} lessons complete`,
  lessonCount: (done: number, total: number) => `${done}/${total} lessons`,
  lessonCountPick: (done: number, total: number) => `${done}/${total} lessons · tap to pick one`,
  lessonCountSwipe: (done: number, total: number) => `${done}/${total} complete · swipe for more`,
  lessonCountStart: (done: number, total: number) =>
    `${done}/${total} lessons complete · tap a lesson to start`,
};

/** What surrounds the lessons: their card on the table and their lists in the menu. */
export const TUTORIAL_MESSAGES: Record<Locale, typeof EN> = {
  en: EN,
  'zh-HK': {
    gotIt: '知道了',
    done: '完成',
    skip: '跳過',
    skipLesson: '跳過這一課',
    restart: '重新開始',
    restartLesson: '重新開始這一課',
    lessonOf: (lesson, total) => `第 ${lesson}/${total} 課`,
    stepOf: (step, total) => `第 ${step} 步，共 ${total} 步`,
    stepOfShort: (step, total) => `步驟 ${step}/${total}`,
    stepTitle: (title) => `教學步驟：${title}`,

    curriculumDone: (done, total) => `課程 · 已完成 ${done}/${total} 課`,
    niceWork: '做得好！',
    finished: (lesson) => `你完成了「${lesson}」。想繼續下一課，還是先打完這一局？`,
    finishedAll: '全部課程都完成了。你可以繼續打這一局，或者返回大廳，真正開一場對局。',
    nextLesson: (lesson) => `下一課：${lesson}`,
    startNextLesson: (lesson) => `開始下一課：${lesson}`,
    continuePlaying: '繼續打這一局',
    backToLobby: '返回大廳',

    guidedLessons: '互動課程',
    startLesson: (lesson) => `開始「${lesson}」`,
    replayLesson: (lesson) => `重溫「${lesson}」`,
    noneDone: '第一次玩？隨便選一課開始',
    someDone: (done, total) => `已完成 ${done}/${total} 課`,
    allDone: (total) => `全部 ${total} 課已完成`,
    lessonCount: (done, total) => `${done}/${total} 課`,
    lessonCountPick: (done, total) => `${done}/${total} 課 · 輕觸選一課`,
    lessonCountSwipe: (done, total) => `已完成 ${done}/${total} 課 · 左右掃看更多`,
    lessonCountStart: (done, total) => `已完成 ${done}/${total} 課 · 輕觸一課開始`,
  },
  'zh-Hans': {
    gotIt: '知道了',
    done: '完成',
    skip: '跳过',
    skipLesson: '跳过这一课',
    restart: '重新开始',
    restartLesson: '重新开始这一课',
    lessonOf: (lesson, total) => `第 ${lesson}/${total} 课`,
    stepOf: (step, total) => `第 ${step} 步，共 ${total} 步`,
    stepOfShort: (step, total) => `步骤 ${step}/${total}`,
    stepTitle: (title) => `教程步骤：${title}`,

    curriculumDone: (done, total) => `课程 · 已完成 ${done}/${total} 课`,
    niceWork: '做得好！',
    finished: (lesson) => `你完成了“${lesson}”。想继续下一课，还是先打完这一局？`,
    finishedAll: '全部课程都完成了。你可以继续打这一局，或者返回大厅，真正开一场对局。',
    nextLesson: (lesson) => `下一课：${lesson}`,
    startNextLesson: (lesson) => `开始下一课：${lesson}`,
    continuePlaying: '继续打这一局',
    backToLobby: '返回大厅',

    guidedLessons: '互动课程',
    startLesson: (lesson) => `开始“${lesson}”`,
    replayLesson: (lesson) => `重温“${lesson}”`,
    noneDone: '第一次玩？随便选一课开始',
    someDone: (done, total) => `已完成 ${done}/${total} 课`,
    allDone: (total) => `全部 ${total} 课已完成`,
    lessonCount: (done, total) => `${done}/${total} 课`,
    lessonCountPick: (done, total) => `${done}/${total} 课 · 点击选一课`,
    lessonCountSwipe: (done, total) => `已完成 ${done}/${total} 课 · 左右滑动看更多`,
    lessonCountStart: (done, total) => `已完成 ${done}/${total} 课 · 点击一课开始`,
  },
};

export function useTutorialMessages(): typeof EN {
  return TUTORIAL_MESSAGES[resolveLocale(useI18n().locale)] ?? EN;
}
