import type { Action } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { GoldButton } from '../menu/MenuButtons';
import { TutorialTarget } from '../tutorial/TargetRegistry';
import {
  LOW_CHOICE,
  type SelfDrawChoice,
  type SelfDrawOptions,
  useSelfDrawChoices,
} from './selfDrawChoices';
import type { ThumbSide } from './thumbHelpers';

interface SelfDrawActionsProps extends SelfDrawOptions {
  onAction: (action: Action) => void;
  /** Low two-line buttons against this side, for one thumb. */
  thumbSide?: ThumbSide | null | undefined;
}

/** The win and kong buttons of the player's own turn, shared by the classic shells. */
export function SelfDrawActions({ onAction, thumbSide = null, ...options }: SelfDrawActionsProps) {
  const choices = useSelfDrawChoices(options);
  const button = (choice: SelfDrawChoice) => (
    <GoldButton
      size="sm"
      key={choice.key}
      onPress={() => onAction(choice.action)}
      {...(thumbSide
        ? {
            accessibilityLabel: choice.spoken,
            style: {
              height: LOW_CHOICE.height,
              minWidth: LOW_CHOICE.minWidth,
              paddingVertical: 0,
              paddingHorizontal: LOW_CHOICE.padH,
            },
          }
        : {})}
    >
      {thumbSide ? (
        <Text style={{ fontSize: LOW_CHOICE.font, lineHeight: 15 }}>
          {choice.short}
          {choice.detail ? (
            <Text style={{ fontSize: LOW_CHOICE.detailFont }}>{`\n${choice.detail}`}</Text>
          ) : null}
        </Text>
      ) : (
        choice.label
      )}
    </GoldButton>
  );
  const promoted = choices.filter((choice) => choice.kind === 'promote');
  const gap = thumbSide ? LOW_CHOICE.gap : 8;
  return (
    <View
      // Taps beside the buttons reach the table underneath.
      pointerEvents="box-none"
      style={{
        flexDirection: 'row',
        gap,
        flexWrap: 'wrap',
        justifyContent:
          thumbSide === 'left' ? 'flex-start' : thumbSide === 'right' ? 'flex-end' : 'center',
      }}
    >
      {choices.filter((choice) => choice.kind !== 'promote').map(button)}
      {promoted.length > 0 ? (
        <TutorialTarget id="promote-gang">
          <View style={{ flexDirection: 'row', gap, flexWrap: 'wrap' }}>
            {promoted.map(button)}
          </View>
        </TutorialTarget>
      ) : null}
    </View>
  );
}
