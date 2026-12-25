import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { MENU, webStyle } from '../menu/theme';

const FADE_H = 28;

interface ReadingColumnProps {
  scrollRef: RefObject<ScrollView | null>;
  label: string;
  children: ReactNode;
}

/**
 * A scrolling column of text with nothing in it to focus, so the column takes
 * focus itself and scrolls with the arrow keys. Its last lines fade out while
 * there is more below: phones hide the scroll bar.
 */
export function ReadingColumn({ scrollRef, label, children }: ReadingColumnProps) {
  const [more, setMore] = useState(false);
  const seen = useRef({ offset: 0, frame: 0, content: 0 });
  const update = (patch: Partial<typeof seen.current>) => {
    const { offset, frame, content } = Object.assign(seen.current, patch);
    setMore(frame > 0 && content - offset - frame > 1);
  };
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        // biome-ignore lint/a11y/useSemanticElements: react-native-web renders this as <section>
        role="region"
        tabIndex={0}
        accessibilityLabel={label}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingVertical: 12 }}
        scrollEventThrottle={32}
        onLayout={(e) => update({ frame: e.nativeEvent.layout.height })}
        onContentSizeChange={(_, content) => update({ content })}
        onScroll={(e) => update({ offset: e.nativeEvent.contentOffset.y })}
      >
        {children}
      </ScrollView>
      {more ? (
        <View
          testID="course-more-below"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: FADE_H,
            pointerEvents: 'none',
            ...webStyle({ backgroundImage: `linear-gradient(180deg, transparent, ${MENU.void0})` }),
          }}
        />
      ) : null}
    </View>
  );
}
