import { type ReactNode, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { useI18n } from '../../i18n';
import { GlassSheet } from '../menu/GlassSheet';
import { ImportIcon, TrashIcon } from '../menu/icons';
import { DangerButton, GlassButton } from '../menu/MenuButtons';
import { MENU } from '../menu/theme';
import { ChromeIconButton } from './glassParts';
import { CopyIcon, DownloadIcon, MoreIcon, ShareLinkIcon } from './icons';

export interface ReplayPlayerActions {
  onBack: () => void;
  onExport: () => void;
  onDownload?: (() => void) | undefined;
  /** Marks a download that comes from the server rather than from this device. */
  cloudDownload: boolean;
  onShare?: (() => void) | undefined;
  /** Copy a replay that is not in the library into it. */
  onSave?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
}

interface ReplayFileActionsProps extends Omit<ReplayPlayerActions, 'onBack'> {
  buttonSize: number;
  /** Phones have no room for one button each, so a sheet lists them by name. */
  collapsed: boolean;
  /** The collapsed button has no ground or rim (upright phone). */
  flat?: boolean;
}

interface FileAction {
  testID: string;
  label: string;
  icon: (color: string) => ReactNode;
  onPress: () => void;
}

/** What the player can do with the recording itself: export, download, share, save, delete. */
export function ReplayFileActions({
  onExport,
  onDownload,
  cloudDownload,
  onShare,
  onSave,
  onDelete,
  buttonSize,
  collapsed,
  flat = false,
}: ReplayFileActionsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const exportAction: FileAction = {
    testID: 'replay-export',
    label: t.replayExport,
    icon: (color) => <CopyIcon size={16} color={color} />,
    onPress: onExport,
  };
  const downloadAction: FileAction | null = onDownload
    ? {
        testID: cloudDownload ? 'download-cloud-replay' : 'download-local-replay',
        label: cloudDownload ? t.replaysDownloadJson : t.replaysDownloadFile,
        icon: (color) => <DownloadIcon size={16} color={color} />,
        onPress: onDownload,
      }
    : null;
  const shareAction: FileAction | null = onShare
    ? {
        testID: 'replay-share',
        label: t.replayShare,
        icon: (color) => <ShareLinkIcon size={15} color={color} />,
        onPress: onShare,
      }
    : null;
  const saveAction: FileAction | null = onSave
    ? {
        testID: 'replay-save-copy',
        label: t.replaysSaveCopy,
        icon: (color) => <ImportIcon size={16} color={color} />,
        onPress: onSave,
      }
    : null;

  if (collapsed) {
    const pick = (action: () => void) => () => {
      setOpen(false);
      action();
    };
    return (
      <>
        <ChromeIconButton
          label={t.replayOptions}
          icon={<MoreIcon size={18} color={MENU.text2} />}
          onPress={() => setOpen(true)}
          size={buttonSize}
          flat={flat}
          testID="replay-more"
        />
        <GlassSheet
          open={open}
          title={t.replayOptions}
          onClose={() => setOpen(false)}
          placement="bottom"
        >
          <ScrollView
            style={{ flexShrink: 1, minHeight: 0 }}
            contentContainerStyle={{ padding: 16, gap: 10 }}
          >
            {[exportAction, downloadAction, shareAction, saveAction].map((action) =>
              action ? (
                <GlassButton
                  key={action.testID}
                  full
                  size="lg"
                  icon={action.icon(MENU.goldHi)}
                  onPress={pick(action.onPress)}
                  testID={action.testID}
                >
                  {action.label}
                </GlassButton>
              ) : null,
            )}
            {onDelete ? (
              <DangerButton
                full
                size="lg"
                icon={<TrashIcon size={15} color={MENU.redHi} />}
                onPress={pick(onDelete)}
                testID="replay-delete"
              >
                {t.replayDelete}
              </DangerButton>
            ) : null}
          </ScrollView>
        </GlassSheet>
      </>
    );
  }

  return (
    <>
      <ChromeIconButton
        label={exportAction.label}
        icon={exportAction.icon(MENU.text2)}
        onPress={exportAction.onPress}
        size={buttonSize}
        testID={exportAction.testID}
      />
      {downloadAction ? (
        <Pressable
          testID={downloadAction.testID}
          accessibilityRole="button"
          accessibilityLabel={downloadAction.label}
          onPress={downloadAction.onPress}
          style={({ pressed }) => ({
            height: buttonSize,
            paddingHorizontal: 12,
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? 'rgba(255,255,255,0.14)' : MENU.glassBg,
            borderWidth: 1,
            borderColor: cloudDownload ? MENU.goldEdge : MENU.hairline,
          })}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              color: cloudDownload ? MENU.goldHi : MENU.text2,
            }}
          >
            {downloadAction.label}
          </Text>
        </Pressable>
      ) : null}
      {[shareAction, saveAction].map((action) =>
        action ? (
          <ChromeIconButton
            key={action.testID}
            label={action.label}
            icon={action.icon(MENU.goldHi)}
            onPress={action.onPress}
            size={buttonSize}
            testID={action.testID}
          />
        ) : null,
      )}
      {onDelete ? (
        <ChromeIconButton
          label={t.replayDelete}
          icon={<TrashIcon size={15} color={MENU.redHi} />}
          onPress={onDelete}
          size={buttonSize}
          danger
          testID="replay-delete"
        />
      ) : null}
    </>
  );
}
