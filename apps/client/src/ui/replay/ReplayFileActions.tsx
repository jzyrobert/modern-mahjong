import { type ReactNode, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { COLORS } from '../colors';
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
  paper?: boolean;
  buttonSize: number;
  /** Phones have no room for one button each, so a sheet lists them by name. */
  collapsed: boolean;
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
  paper = false,
  collapsed,
}: ReplayFileActionsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();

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

  if (paper) {
    const deleteAction: FileAction | null = onDelete
      ? {
          testID: 'replay-delete',
          label: t.replayDelete,
          icon: (color) => <TrashIcon size={17} color={color} />,
          onPress: onDelete,
        }
      : null;
    return (
      <>
        {[exportAction, downloadAction, shareAction, saveAction, deleteAction].map((action) => {
          if (!action) return null;
          const destructive = action === deleteAction;
          const color = destructive ? COLORS.red : COLORS.ink;
          return (
            <Pressable
              key={action.testID}
              testID={action.testID}
              onPress={action.onPress}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              style={({ pressed }) => ({
                flexDirection: 'row',
                gap: 6,
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: buttonSize,
                minWidth: buttonSize,
                paddingHorizontal: 10,
                borderRadius: 10,
                borderColor: destructive ? COLORS.accentSalmonEdge : COLORS.hairline,
                borderWidth: 1,
                backgroundColor: pressed ? COLORS.creamLow : COLORS.paperHi,
              })}
            >
              {action.icon(color)}
              {width >= 880 ? (
                <Text style={{ color, fontSize: 12, fontWeight: '700' }}>{action.label}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </>
    );
  }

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
          testID="replay-more"
        />
        <GlassSheet
          open={open}
          title={t.replayOptions}
          onClose={() => setOpen(false)}
          placement="bottom"
        >
          <View style={{ padding: 16, gap: 10 }}>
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
                icon={<TrashIcon size={15} color="#e59a8b" />}
                onPress={pick(onDelete)}
                testID="replay-delete"
              >
                {t.replayDelete}
              </DangerButton>
            ) : null}
          </View>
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
          icon={<TrashIcon size={15} color="#e59a8b" />}
          onPress={onDelete}
          size={buttonSize}
          danger
          testID="replay-delete"
        />
      ) : null}
    </>
  );
}
