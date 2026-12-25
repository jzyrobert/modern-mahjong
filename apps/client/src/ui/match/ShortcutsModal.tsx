import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Modal } from '../Modal';
import { MENU, TYPE } from '../menu/theme';
import { SheetBody } from './SheetBody';
import { CLAIM_KEYS, type ShortcutEntry, localizedShortcuts } from './keyboardShortcuts';
import { GLASS_SHEET } from './sheetTheme';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const G = GLASS_SHEET;
const CALLS = ['peng', 'chi', 'gang', 'hu'] as const;

/**
 * Accessible keyboard-shortcuts reference modal opened via `?` on web or
 * the "Keyboard shortcuts" row in the match menu.
 */
export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { t, m, claims, locale } = useI18n();
  const shortcuts = localizedShortcuts(locale);
  const claimShortcuts: ShortcutEntry[] = [
    {
      keys: CALLS.map((call) => CLAIM_KEYS[call]).join(' / '),
      description: m.shortcutClaim(CALLS.map((call) => claims[call].label).join(' / ')),
    },
    { keys: CLAIM_KEYS.pass, description: m.shortcutPass },
  ];
  return (
    <Modal
      open={open}
      title={t.keyboardShortcuts}
      onClose={onClose}
      variant="glass"
      placement="center"
      maxWidth={440}
    >
      <SheetBody
        theme="glass"
        testID="shortcuts-modal"
        contentContainerStyle={{
          padding: 18,
          paddingBottom: 24,
          gap: 18,
        }}
      >
        <ShortcutSection
          title={t.shortcutsMatchSection}
          entries={[...claimShortcuts, ...shortcuts.match]}
        />
        <ShortcutSection title={t.shortcutsReplaySection} entries={shortcuts.replay} />
      </SheetBody>
    </Modal>
  );
}

function ShortcutSection({
  title,
  entries,
}: {
  title: string;
  entries: readonly ShortcutEntry[];
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={TYPE.label}>{title}</Text>
      <View
        style={{
          borderRadius: 12,
          backgroundColor: G.surface,
          borderWidth: 1,
          borderColor: G.hairline,
          overflow: 'hidden',
        }}
      >
        {entries.map((entry, idx) => (
          <View
            key={entry.keys}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderTopWidth: idx === 0 ? 0 : 1,
              borderTopColor: G.hairline,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: G.text, flex: 1 }}>
              {entry.description}
            </Text>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: 'rgba(216,168,90,0.14)',
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                minWidth: 36,
                alignItems: 'center',
              }}
            >
              <Text style={[TYPE.mono, { fontSize: 11, fontWeight: '800', color: MENU.goldHi }]}>
                {entry.keys}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
