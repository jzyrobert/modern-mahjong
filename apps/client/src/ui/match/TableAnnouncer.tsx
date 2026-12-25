import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { watchTable } from './tableSpeech';

interface Message {
  text: string;
  /** Remounts the text, so a message that repeats the last one is read again. */
  seq: number;
}

const SILENCE: Message = { text: '', seq: 0 };

/**
 * What a screen reader says about the match. Two live regions with nothing to
 * see, mounted for as long as the match screen is, because a region that
 * appears together with its text is not read.
 */
export function TableAnnouncer() {
  const [news, setNews] = useState(SILENCE);
  const [offer, setOffer] = useState(SILENCE);
  useEffect(
    () =>
      watchTable(
        (text, urgent) => (urgent ? setOffer : setNews)(({ seq }) => ({ text, seq: seq + 1 })),
        Platform.OS !== 'web',
      ),
    [],
  );
  return (
    <>
      <Region testID="table-news" live="polite" message={news} />
      <Region testID="table-offer" live="assertive" message={offer} />
    </>
  );
}

/** Clipped to one pixel, not to nothing: TalkBack skips what is not on the screen at all. */
function Region({
  testID,
  live,
  message,
}: {
  testID: string;
  live: 'polite' | 'assertive';
  message: Message;
}) {
  return (
    <View
      testID={testID}
      accessibilityLiveRegion={live}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: 1,
        height: 1,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      <Text key={message.seq} numberOfLines={1} style={{ color: 'transparent' }}>
        {message.text}
      </Text>
    </View>
  );
}
