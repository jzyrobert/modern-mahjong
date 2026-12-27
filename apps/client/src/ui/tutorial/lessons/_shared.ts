import type { LessonText } from '../../../i18n/tutorial';
import type { LessonStep } from '../types';

/** Title of every lesson's last card. */
export const LESSON_COMPLETE: LessonText = {
  en: 'Lesson complete!',
  'zh-HK': '這一課完成！',
  'zh-Hans': '这一课完成！',
};

/** What the card says in place of a step whose `claim` the player let go. */
export const missedStep = (claim: NonNullable<LessonStep['claim']>): LessonStep => ({
  id: 'missed',
  caption: {
    title: {
      en: 'That chance has gone',
      'zh-HK': '錯過了機會',
      'zh-Hans': '错过了机会',
    },
    body: {
      en: ({ [claim]: { label } }) =>
        `This lesson can't go on without "${label}". Restart it, and tap "${label}" this time.`,
      'zh-HK': ({ [claim]: { label } }) =>
        `這一課要按「${label}」才能繼續。重新開始，這次記得按「${label}」。`,
      'zh-Hans': ({ [claim]: { label } }) =>
        `这一课要点“${label}”才能继续。重新开始，这次记得点“${label}”。`,
    },
  },
});
