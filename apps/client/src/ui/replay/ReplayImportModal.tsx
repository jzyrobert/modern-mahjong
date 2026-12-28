import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { errorText } from '../../i18n/errors';
import { tryImportRecord } from '../../replay/exportImport';
import { canPickLocalReplayFile, pickLocalReplayJsonFile } from '../../replay/importFile';
import { useGame } from '../../state/game';
import { GlassSheet } from '../menu/GlassSheet';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';

interface ReplayImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

/**
 * Paste-JSON import flow. An exported replay is plain JSON text
 * (`serializeReplayEnvelope`), so the user can copy it from one device's clipboard
 * (via the export action), paste here on another, and import. A fresh
 * id is assigned on import so duplicates don't collide; a lightweight
 * envelope check covers the common malformed-paste case.
 */
export function ReplayImportModal({ open, onClose, onImported }: ReplayImportModalProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const { t, r, locale } = useI18n();
  const replayQuota = useGame((s) => s.settings.replayQuota);
  const short = useWindowDimensions().height < 460;
  const request = useRef(0);
  const input = useRef<TextInput>(null);
  const filePickerAvailable = canPickLocalReplayFile();

  const onPasteFromClipboard = async () => {
    const id = ++request.current;
    setError(null);
    const value = await Clipboard.getStringAsync().catch(() => '');
    if (id !== request.current) return;
    if (value.trim()) setText(value);
    else {
      setError(r.clipboardFailed);
      input.current?.focus();
    }
  };

  const onPickJsonFile = async () => {
    request.current++;
    setError(null);
    const result = await pickLocalReplayJsonFile(replayQuota, {
      emptyError: t.replaysImportEmptyError,
      tooLargeError: t.replaysImportTooLargeError,
      corruptCompactError: t.replaysImportCorruptCompactError,
    });
    if (result.kind === 'ok') {
      setText('');
      onImported();
      return;
    }
    if (result.kind === 'error') {
      setError(result.error);
    }
  };

  const onImport = () => {
    request.current++;
    setError(null);
    const result = tryImportRecord(text, replayQuota, t.replaysImportCorruptCompactError);
    if (result.kind === 'ok') {
      setText('');
      onImported();
      return;
    }
    setError(result.error);
  };

  const onCancel = () => {
    request.current++;
    setText('');
    setError(null);
    onClose();
  };

  return (
    <GlassSheet open={open} title={r.importTitle} onClose={onCancel} maxWidth={560}>
      <ScrollView
        style={{ flexShrink: 1, minHeight: 0 }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={TYPE.body}>{r.importBody}</Text>
        <TextInput
          value={text}
          ref={input}
          onChangeText={(value) => {
            request.current++;
            setError(null);
            setText(value);
          }}
          multiline
          numberOfLines={short ? 3 : 6}
          placeholder='{"header":{...},"frames":[...],"bookmarks":[...]}'
          placeholderTextColor={MENU.text3}
          accessibilityLabel={r.pasteJson}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            borderColor: focused ? MENU.gold : MENU.hairline,
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
            backgroundColor: MENU.fill,
            color: MENU.text,
            ...TYPE.mono,
            fontSize: 13,
            lineHeight: 16,
            minHeight: short ? 80 : 140,
            textAlignVertical: 'top',
          }}
        />
        {error ? (
          <View
            accessibilityRole="alert"
            style={{
              backgroundColor: MENU.redTint,
              borderColor: MENU.redEdge,
              borderWidth: 1,
              borderRadius: 10,
              padding: 10,
            }}
          >
            <Text style={{ fontSize: 12, color: MENU.redHi, fontWeight: '700', lineHeight: 16 }}>
              {errorText(error, locale)}
            </Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <GlassButton size="sm" style={{ minHeight: 44 }} onPress={onPasteFromClipboard}>
            {r.pasteFromClipboard}
          </GlassButton>
          {filePickerAvailable ? (
            <GlassButton
              size="sm"
              testID="import-local-replay-file"
              style={{ minHeight: 44 }}
              onPress={() => void onPickJsonFile()}
            >
              {t.replaysImportJsonFile}
            </GlassButton>
          ) : null}
        </View>
      </ScrollView>
      <View
        style={{
          flexShrink: 0,
          borderTopWidth: 1,
          borderColor: MENU.hairlineSoft,
          paddingHorizontal: 16,
          paddingVertical: short ? 8 : 12,
          flexDirection: 'row',
          gap: 8,
          justifyContent: 'flex-end',
        }}
      >
        <GlassButton size="sm" style={{ minHeight: 44 }} onPress={onCancel}>
          {t.cancel}
        </GlassButton>
        <GoldButton
          size="sm"
          style={{ minHeight: 44 }}
          onPress={onImport}
          disabled={text.trim().length === 0}
        >
          {r.import}
        </GoldButton>
      </View>
    </GlassSheet>
  );
}
