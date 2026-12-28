import { router } from 'expo-router';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { useGame } from '../state/game';
import { formatRecoveryError, resetClientLocalCache } from './errorRecovery';
import { heading, MENU, TYPE } from './menu/theme';

export { formatRecoveryError, resetClientLocalCache };

export interface ErrorRecoveryProps {
  error: Error;
  /** The 3D table failed, not the whole app. */
  scene?: boolean;
  onRetry?: (() => void) | undefined;
  onSwitchClassic?: (() => void) | undefined;
}

/**
 * Shared recovery card rendered by both the root Expo Router
 * `ErrorBoundary` and the 3D-scene boundary. Always offers safe paths
 * out: return to lobby, switch to the classic renderer, or clear local
 * client cache.
 */
export function ErrorRecoveryView({
  error,
  scene = false,
  onRetry,
  onSwitchClassic,
}: ErrorRecoveryProps) {
  const text = useI18n().m.crash;
  const handleLobby = () => {
    try {
      useGame.getState().reset();
      router.replace('/');
    } catch {
      if (typeof window !== 'undefined') window.location.assign('/');
    }
    onRetry?.();
  };

  const handleClassic = () => {
    try {
      useGame.getState().setSettings({ renderer: 'classic' });
    } catch {
      /* fall through to retry */
    }
    if (onSwitchClassic) onSwitchClassic();
    else onRetry?.();
  };

  const handleResetCache = () => {
    resetClientLocalCache();
    try {
      useGame.getState().reset();
    } catch {
      /* ignore */
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
      return;
    }
    onRetry?.();
  };

  return (
    <View
      testID="error-boundary-fallback"
      style={{
        flex: 1,
        backgroundColor: MENU.void0,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 440,
          borderRadius: 16,
          padding: 22,
          gap: 12,
          backgroundColor: MENU.glassSolid,
          borderWidth: 1,
          borderColor: MENU.hairline,
        }}
      >
        <Text style={[TYPE.label, { color: MENU.gold }]}>{text.recovery}</Text>
        <Text accessibilityRole="header" style={heading(24)}>
          {scene ? text.sceneTitle : text.title}
        </Text>
        <Text style={[TYPE.body, { color: MENU.text2 }]}>
          {formatRecoveryError(error, text.body)}
        </Text>
        <View style={{ gap: 8, marginTop: 6 }}>
          <RecoveryButton primary label={text.returnToLobby} onPress={handleLobby} />
          <RecoveryButton label={text.switchToClassic} onPress={handleClassic} />
          <RecoveryButton label={text.resetCache} onPress={handleResetCache} danger />
        </View>
      </View>
    </View>
  );
}

function RecoveryButton({
  label,
  onPress,
  primary = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 16,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: primary ? 'rgba(255,235,190,0.55)' : danger ? MENU.redEdge : MENU.hairline,
        backgroundColor: primary
          ? pressed
            ? MENU.goldPressed
            : MENU.gold
          : danger
            ? pressed
              ? 'rgba(224,90,71,0.22)'
              : MENU.redTint
            : pressed
              ? MENU.fillHi
              : MENU.fill,
      })}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: '800',
          color: primary ? MENU.goldInk : danger ? MENU.redHi : MENU.text,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

interface SceneErrorBoundaryProps {
  children: ReactNode;
  onFallbackClassic?: (() => void) | undefined;
}

interface SceneErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates crashes inside the WebGL 3D match shell so the user can
 * recover immediately to the classic renderer or return to the lobby.
 */
export class SceneErrorBoundary extends Component<
  SceneErrorBoundaryProps,
  SceneErrorBoundaryState
> {
  override state: SceneErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): SceneErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('3D scene boundary caught error:', error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <ErrorRecoveryView
          error={this.state.error}
          scene
          onRetry={this.reset}
          onSwitchClassic={() => {
            this.props.onFallbackClassic?.();
            this.reset();
          }}
        />
      );
    }
    return this.props.children;
  }
}
