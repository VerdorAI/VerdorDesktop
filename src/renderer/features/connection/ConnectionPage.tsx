/**
 * `[Renderer]` 幽篁多模式节点接入向导页面（本机发现 / 远端直连 / VerdorHub 中继）。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0004`、`design/0033`、`design/0034`、`spec/0002` 与 `spec/0007`。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { connectionDiagnostic, presentError } from '@/lib/presentError';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Check, Copy, Info, Unplug } from 'lucide-react';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { VerdorBrandIcon } from '@/components/icons';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { useHasRootAmbientCanvas } from '@/app/layout/WorkbenchAmbientCanvas';
import { isMacPlatform } from '@/lib/keybindings';
import {
  cancelStartupSplashHandoff,
  completeStartupSplashHandoff,
  registerStartupSplashHost,
} from '@/lib/launchHandoff';
import {
  CHOREO_SPLASH_EXIT_FADE_MS,
  CHOREO_SPLASH_SETTLE_HOLD_MS,
  CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { HubAccountCard } from './HubAccountCard';
import { LaunchSplash, type LaunchSplashPhase } from './LaunchSplash';
import { LocalDaemonCard } from './LocalDaemonCard';
import { RemoteNodeCard } from './RemoteNodeCard';
import { WelcomeOnboardingSplit } from './WelcomeOnboardingSplit';

// ==============================
// 导出属性契约与连接向导页组件
// ==============================

/**
 * {@link ConnectionPage} 组件的输入属性。
 */
export interface ConnectionPageProps {
  /** 任意连接卡片握手成功后的自定义回调；未传入时默认导航至 `/nodes/$nodeId`。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到最外层页面容器的样式类名。 */
  className?: string;
}

interface ConnectionErrorBannerProps {
  detail: string;
}

/** 三段式连接失败反馈：自然语言结果 + 指引提示 + 默认折叠的详情与复制按钮。 */
function ConnectionErrorBanner({ detail }: ConnectionErrorBannerProps) {
  const { t } = useAppTranslation('nav');
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');

  const presentation = presentError(detail);
  const diagnostic = connectionDiagnostic(detail);
  const handleCopy = () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopyState('failed');
      return;
    }
    void navigator.clipboard
      .writeText(diagnostic)
      .then(() => {
        setCopyState('copied');
        window.setTimeout(() => setCopyState('idle'), 1800);
      })
      .catch(() => {
        setCopyState('failed');
      });
  };

  return (
    <div
      role="alert"
      data-slot="connection-error-banner"
      className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 px-4 py-3 text-[13px] text-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-destructive">
          {t('connection.errorBanner.cannotConnectTarget')}
        </span>
        <span className="text-[12px] text-muted-foreground">
          {presentation.detail ? presentation.message : t('connection.errorBanner.checkConfigHint')}
        </span>
      </div>
      <details className="text-[12px] text-muted-foreground">
        <summary className="cursor-pointer select-none hover:text-foreground">
          {t('connection.errorBanner.viewDetails')}
        </summary>
        <div className="mt-2 space-y-2 rounded-lg border border-border bg-background/80 p-2.5">
          <pre className="max-h-28 select-all overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
            {diagnostic}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              {copyState === 'copied' ? (
                <>
                  <Check className="size-3 text-emphasis" strokeWidth={1.75} />
                  <span>{t('connection.errorBanner.copiedDiagnostics')}</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" strokeWidth={1.75} />
                  <span>{t('connection.errorBanner.copyDiagnostics')}</span>
                </>
              )}
            </button>
            {copyState === 'failed' ? (
              <span className="text-[11px] text-muted-foreground">
                {t('connection.errorBanner.manualCopyHint')}
              </span>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}

/**
 * `[Renderer]` `/connect` 首次欢迎引导与「设备与连接」管理视图。
 *
 * @remarks
 * - **Electron 无边框窗口拖拽**：顶部固定挂载可拖拽标题栏（`WebkitAppRegion: 'drag'`），
 *   macOS 下预留左上角红绿灯安全区，交互按钮区域显式隔离为 `no-drag`；
 * - **首次欢迎引导与自动进入**：首次进入尚未保存引导配置时启用纸墨轩双栏引导视图
 *   （{@link WelcomeOnboardingSplit}），全部交互控件与顶栏均使用语义 CSS 变量原生适配 Light/Dark 双主题；
 *   下方保留可平滑滚动直达的 `#manual-nodes-section` 完整接入卡片；
 * - 依据 `getPlatformCapabilities` 动态裁剪本机 capability，纯静态 Web 态自动隐藏本机服务入口。
 */
export const ConnectionPage: React.FC<ConnectionPageProps> = ({ onConnected, className }) => {
  const { t } = useAppTranslation('nav');
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const probingLocal = useConnectionStore((s) => s.probingLocal);
  const startupAutoConnecting = useConnectionStore((s) => s.startupAutoConnecting);
  const startupHydrating = useConnectionStore((s) => s.startupHydrating);
  const startupSplashHint = useConnectionStore((s) => s.startupSplashHint);
  const bundledDaemonSync = useConnectionStore((s) => s.bundledDaemonSync);
  const bundledSyncDismissedBusy = useConnectionStore((s) => s.bundledSyncDismissedBusy);
  const dismissBundledSyncBusyGate = useConnectionStore((s) => s.dismissBundledSyncBusyGate);
  const setBundledDaemonSync = useConnectionStore((s) => s.setBundledDaemonSync);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const loadProfiles = useConnectionStore((s) => s.loadProfiles);
  const probeLocalDaemon = useConnectionStore((s) => s.probeLocalDaemon);
  const connectLocalByPreference = useConnectionStore((s) => s.connectLocalByPreference);
  const pendingDeepLinkDraft = useConnectionStore((s) => s.pendingDeepLinkDraft);

  const onboardingCompleted = useUiStore((s) => s.onboardingCompleted);
  const storedLaunchMode = useUiStore((s) => s.localLaunchMode);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const setOnboardingCompleted = useUiStore((s) => s.setOnboardingCompleted);
  const setLocalLaunchMode = useUiStore((s) => s.setLocalLaunchMode);

  const capabilities = getPlatformCapabilities();

  const [selectedLaunchMode, setSelectedLaunchMode] =
    React.useState<LocalRuntimeLaunchMode>(storedLaunchMode);
  const [onboardingError, setOnboardingError] = React.useState<string | null>(null);
  const [manualSelectOpen, setManualSelectOpen] = React.useState(false);
  const [bootstrapState, setBootstrapState] = React.useState<DaemonBootstrapState | null>(null);
  const [selectBinaryError, setSelectBinaryError] = React.useState<string | null>(null);
  const [forceBundledSyncPending, setForceBundledSyncPending] = React.useState(false);
  const manualNodesRef = React.useRef<HTMLElement | null>(null);
  const splashEmblemRef = React.useRef<HTMLDivElement | null>(null);
  const splashPhaseRef = React.useRef<LaunchSplashPhase | null>(null);
  const hasRootAmbient = useHasRootAmbientCanvas();
  const autoProbedRef = React.useRef(false);
  const autoBootstrapAttemptedRef = React.useRef(false);

  const updater = React.useMemo(() => {
    try {
      return getVerdorClient().updater;
    } catch {
      return undefined;
    }
  }, []);

  React.useEffect(() => {
    if (!updater) {
      return;
    }
    let mounted = true;
    void updater
      .getUpdateState()
      .then((snap) => {
        if (mounted) {
          setBootstrapState(snap.bootstrap);
          setBundledDaemonSync(snap.desktop.bundledDaemon ?? null);
        }
      })
      .catch(() => {});
    const unsub = updater.onUpdateStateChanged((snap) => {
      if (mounted) {
        setBootstrapState(snap.bootstrap);
        setBundledDaemonSync(snap.desktop.bundledDaemon ?? null);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [setBundledDaemonSync, updater]);

  React.useEffect(() => {
    setSelectedLaunchMode(storedLaunchMode);
  }, [storedLaunchMode]);

  React.useEffect(() => {
    void loadProfiles().catch(() => {});
  }, [loadProfiles]);

  React.useEffect(() => {
    if (!capabilities.canProbeLocalDaemon) {
      autoProbedRef.current = false;
      return;
    }
    if (!probeResult && !probingLocal && !autoProbedRef.current) {
      autoProbedRef.current = true;
      void probeLocalDaemon().catch(() => {});
    }
  }, [capabilities.canProbeLocalDaemon, probeLocalDaemon, probeResult, probingLocal]);

  // 首次引导且探测确认本机既无运行中服务也无可用程序时，自动触发一次按需下载准备
  React.useEffect(() => {
    if (
      !updater ||
      onboardingCompleted ||
      !capabilities.canSpawnSidecar ||
      !probeResult ||
      probeResult.alive ||
      probeResult.daemonBinaryPath ||
      autoBootstrapAttemptedRef.current
    ) {
      return;
    }
    autoBootstrapAttemptedRef.current = true;
    void updater
      .bootstrapLocalDaemon()
      .then((res) => {
        setBootstrapState(res);
        if (res.status === 'ready') {
          void probeLocalDaemon().catch(() => {});
        }
      })
      .catch(() => {});
  }, [
    capabilities.canSpawnSidecar,
    onboardingCompleted,
    probeLocalDaemon,
    probeResult,
    updater,
  ]);

  const handleRetryBootstrap = React.useCallback(() => {
    if (!updater) return;
    setSelectBinaryError(null);
    setOnboardingError(null);
    const shouldForce = Boolean(probeResult?.daemonBinaryPath);
    void updater
      .bootstrapLocalDaemon(shouldForce ? { force: true } : undefined)
      .then((res) => {
        setBootstrapState(res);
        if (res.status === 'ready') {
          void probeLocalDaemon().catch(() => {});
        }
      })
      .catch(() => {});
  }, [probeLocalDaemon, probeResult?.daemonBinaryPath, updater]);

  const handleReinstallBootstrap = React.useCallback(() => {
    if (!updater) return;
    setSelectBinaryError(null);
    setOnboardingError(null);
    setLocalLaunchMode(selectedLaunchMode);
    void updater
      .bootstrapLocalDaemon({ force: true })
      .then(async (res) => {
        setBootstrapState(res);
        if (res.status !== 'ready') {
          return;
        }
        await probeLocalDaemon().catch(() => {});
        const next = await connectLocalByPreference(selectedLaunchMode);
        if (next.status === 'connected') {
          const nodeId = useConnectionStore.getState().activeNodeId;
          if (nodeId) {
            if (!useUiStore.getState().onboardingCompleted) {
              setOnboardingCompleted(true);
            }
            if (onConnected) {
              onConnected(nodeId);
            } else {
              void navigate({
                to: '/nodes/$nodeId',
                params: { nodeId },
              });
            }
          }
        } else if (next.error) {
          setOnboardingError(next.error);
        }
      })
      .catch((err) => {
        setOnboardingError(err instanceof Error ? err.message : String(err));
      });
  }, [
    connectLocalByPreference,
    navigate,
    onConnected,
    probeLocalDaemon,
    selectedLaunchMode,
    setLocalLaunchMode,
    setOnboardingCompleted,
    updater,
  ]);

  const handleSelectLocalBinary = React.useCallback(() => {
    if (!updater) return;
    setSelectBinaryError(null);
    setOnboardingError(null);
    void updater
      .selectLocalDaemonBinary()
      .then((res) => {
        if (res.selected) {
          void probeLocalDaemon().catch(() => {});
        } else if (res.error) {
          setSelectBinaryError(res.error);
        }
      })
      .catch((err) => {
        setSelectBinaryError(err instanceof Error ? err.message : String(err));
      });
  }, [probeLocalDaemon, updater]);

  const handleConnected = React.useCallback(
    (nodeId: string, options?: { syncLaunchMode?: LocalRuntimeLaunchMode }) => {
      if (!useUiStore.getState().onboardingCompleted) {
        if (options?.syncLaunchMode) {
          setLocalLaunchMode(options.syncLaunchMode);
        } else {
          const mode = useConnectionStore.getState().connection.mode;
          if (mode === 'ephemeral' || mode === 'persistent') {
            setLocalLaunchMode(mode);
          }
        }
        setOnboardingCompleted(true);
      }

      // 若随包内置服务正处于更新或忙碌待确认门控中，或已切入启卷接力屏，交由启卷屏完成满轨礼仪后再跳转工作台
      const connState = useConnectionStore.getState();
      const syncStatus = connState.bundledDaemonSync?.syncStatus;
      if (
        syncStatus === 'syncing' ||
        (syncStatus === 'blocked_busy' && !connState.bundledSyncDismissedBusy) ||
        splashPhaseRef.current !== null
      ) {
        return;
      }

      if (onConnected) {
        onConnected(nodeId);
        return;
      }
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId },
      });
    },
    [navigate, onConnected, setLocalLaunchMode, setOnboardingCompleted],
  );

  const handleReturnToWorkbench = () => {
    if (!activeNodeId) return;
    void navigate({
      to: '/nodes/$nodeId',
      params: { nodeId: activeNodeId },
    });
  };

  const handleSaveAndEnter = async () => {
    setOnboardingError(null);
    setLocalLaunchMode(selectedLaunchMode);
    try {
      if (
        updater &&
        probeResult &&
        !probeResult.alive &&
        !probeResult.daemonBinaryPath &&
        bootstrapState?.status !== 'ready'
      ) {
        const prepared = await updater.bootstrapLocalDaemon();
        setBootstrapState(prepared);
        if (prepared.status !== 'ready') {
          return;
        }
        await probeLocalDaemon().catch(() => {});
      }
      const next = await connectLocalByPreference(selectedLaunchMode);
      if (next.status === 'connected') {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) {
          handleConnected(nodeId, { syncLaunchMode: selectedLaunchMode });
        }
      } else if (next.error) {
        setOnboardingError(next.error);
      }
    } catch (err) {
      setOnboardingError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExploreManualNodes = React.useCallback(() => {
    manualNodesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // 当通过 verdor:// 魔术地址确认跳转至连接页并带有预填草稿时，跳过自动连接等待卡并定位至接入卡片区
  React.useEffect(() => {
    if (!pendingDeepLinkDraft) return;
    setManualSelectOpen(true);
    const frame = window.requestAnimationFrame(() => {
      manualNodesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingDeepLinkDraft]);

  const isElectron = capabilities.runtime === 'electron';
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const isWebRuntime = capabilities.runtime === 'web';
  const isConnected = connection.status === 'connected' && Boolean(activeNodeId);
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const showWelcomeGuide = !onboardingCompleted && !isConnected && canUseLocalRuntime;
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const isBundledSyncUpdating = bundledDaemonSync?.syncStatus === 'syncing';
  const isBundledSyncBusyBlocked =
    bundledDaemonSync?.syncStatus === 'blocked_busy' && !bundledSyncDismissedBusy;
  const isBundledSyncActiveGate = isBundledSyncUpdating || isBundledSyncBusyBlocked;
  const isSplashWaiting =
    (startupHydrating && startupSplashHint && !isConnected) ||
    (startupAutoConnecting && !isConnected) ||
    isBundledSyncActiveGate;

  // 维护单一启卷接力状态机：在就绪并完成满轨礼仪（settling）与柔和退场（exiting）前
  // 始终保持 LaunchSplash 挂载，并在退场完成瞬间同步捕获品牌印记坐标触发唯一一次路由交接（spec/0020 条款 5–6）。
  const [splashPhase, setSplashPhase] = React.useState<LaunchSplashPhase | null>(() =>
    isSplashWaiting ? 'connecting' : null,
  );
  splashPhaseRef.current = splashPhase;

  const showAutoConnectSplash =
    (!manualSelectOpen || isBundledSyncUpdating) &&
    (isSplashWaiting || (isConnected && splashPhase !== null));

  // 在 useLayoutEffect 中同步注册活跃启卷宿主，早于父级 AppRouterHost 的 useEffect，确保秒连也完整走完礼仪与 FLIP 交接。
  React.useLayoutEffect(() => {
    if (!showAutoConnectSplash) return undefined;
    useUiStore.getState().markStartupIntroPending();
    return registerStartupSplashHost();
  }, [showAutoConnectSplash]);

  // 1. 纯状态迁移：不在此 effect 中持有跨阶段定时器，避免 splashPhase 变更触发 cleanup 提前取消 settling 倒计时。
  React.useEffect(() => {
    if (manualSelectOpen && !isBundledSyncUpdating) {
      setSplashPhase(null);
      return;
    }
    if (isSplashWaiting) {
      setSplashPhase('connecting');
      return;
    }
    if (isConnected && splashPhase === 'connecting') {
      setSplashPhase('settling');
      return;
    }
    if (!isSplashWaiting && !isConnected && splashPhase !== null) {
      setSplashPhase(null);
    }
  }, [
    isBundledSyncUpdating,
    isConnected,
    isSplashWaiting,
    manualSelectOpen,
    splashPhase,
  ]);

  // 2. 满轨礼仪定时推进：仅在 settling 态计时，完整走完 160ms（reduced 80ms / off 0ms）后进入 exiting 柔和上隐。
  React.useEffect(() => {
    if (splashPhase !== 'settling' || !isConnected || isBundledSyncActiveGate) {
      return undefined;
    }
    const holdMs =
      effectiveMotion === 'off'
        ? 0
        : effectiveMotion === 'reduced'
          ? CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS
          : CHOREO_SPLASH_SETTLE_HOLD_MS;
    if (holdMs === 0) {
      setSplashPhase('exiting');
      return undefined;
    }
    const exitTimer = window.setTimeout(() => {
      setSplashPhase('exiting');
    }, holdMs);
    return () => window.clearTimeout(exitTimer);
  }, [effectiveMotion, isBundledSyncActiveGate, isConnected, splashPhase]);

  // 3. 退场收束唯一交接出口：文案与光环完成柔和上隐后，同步拍下品牌印记坐标并一次性切入目标工作台。
  React.useEffect(() => {
    if (splashPhase !== 'exiting' || !isConnected || !activeNodeId || isBundledSyncActiveGate) {
      return undefined;
    }
    const exitDelayMs =
      effectiveMotion === 'off'
        ? 0
        : effectiveMotion === 'reduced'
          ? CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS
          : CHOREO_SPLASH_EXIT_FADE_MS;
    const finishNavigation = () => {
      completeStartupSplashHandoff(splashEmblemRef.current, () => {
        if (onConnected) {
          onConnected(activeNodeId);
          return;
        }
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: activeNodeId },
          replace: true,
        });
      });
    };
    if (exitDelayMs === 0) {
      finishNavigation();
      return undefined;
    }
    const timer = window.setTimeout(finishNavigation, exitDelayMs);
    return () => window.clearTimeout(timer);
  }, [
    activeNodeId,
    effectiveMotion,
    isBundledSyncActiveGate,
    isConnected,
    navigate,
    onConnected,
    splashPhase,
  ]);

  const handleForceBundledSync = React.useCallback(() => {
    if (!updater || forceBundledSyncPending) return;
    setForceBundledSyncPending(true);
    void updater
      .applyBundledDaemonUpdate({ forceWhenBusy: true })
      .then((snap) => {
        setBundledDaemonSync(snap.desktop.bundledDaemon ?? null);
        if (snap.desktop.bundledDaemon?.syncStatus === 'error') {
          dismissBundledSyncBusyGate();
          setManualSelectOpen(true);
        }
      })
      .catch(() => {
        dismissBundledSyncBusyGate();
        setManualSelectOpen(true);
      })
      .finally(() => {
        setForceBundledSyncPending(false);
      });
  }, [dismissBundledSyncBusyGate, forceBundledSyncPending, setBundledDaemonSync, updater]);

  const handleSkipBusyBundledSync = React.useCallback(() => {
    dismissBundledSyncBusyGate();
  }, [dismissBundledSyncBusyGate]);

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  // 冷启动首帧尚未确认是否首次引导前，呈现纯色静谧底布与拖拽区，彻底杜绝闪现首次引导页再切换
  if (startupHydrating && !startupSplashHint && !isConnected && !manualSelectOpen) {
    return (
      <div
        data-slot="connection-page"
        data-startup-hydrating="true"
        className={cn(
          'contain-panel relative flex h-full w-full flex-col overflow-hidden text-foreground select-none',
          hasRootAmbient ? 'bg-transparent' : 'bg-background',
          className,
        )}
      >
        <header
          data-slot="connect-title-bar"
          style={dragBarStyle}
          className="verdor-drag-region absolute inset-x-0 top-0 z-[1] flex h-[52px] items-center justify-end pr-3"
        >
          <WindowControls size="topbar" withDivider={false} />
        </header>
      </div>
    );
  }

  if (showAutoConnectSplash) {
    return (
      <div
        data-slot="connection-page"
        className={cn(
          'contain-panel flex h-full w-full flex-col overflow-hidden text-foreground',
          hasRootAmbient ? 'bg-transparent' : 'bg-background',
          className,
        )}
      >
        <LaunchSplash
          launchMode={storedLaunchMode}
          isElectron={isElectron}
          phase={splashPhase ?? 'connecting'}
          emblemRef={splashEmblemRef}
          bundledSync={bundledDaemonSync}
          onForceBundledSync={updater ? handleForceBundledSync : undefined}
          onSkipBusyBundledSync={handleSkipBusyBundledSync}
          forceSyncPending={forceBundledSyncPending}
          onSwitchOtherDevice={() => {
            cancelStartupSplashHandoff();
            dismissBundledSyncBusyGate();
            setSplashPhase(null);
            setManualSelectOpen(true);
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-slot="connection-page"
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      {/* 固定顶部可拖拽栏：Electron 无边框窗口下确保引导与设备页均可稳定拖动 */}
      <header
        data-slot="connect-title-bar"
        style={dragBarStyle}
        className={cn(
          'relative flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background px-4 text-foreground select-none',
          isElectron ? 'h-[52px]' : 'h-12',
          hasMacTrafficLights && 'pl-[92px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <VerdorBrandIcon size={18} />
          <span className="truncate text-[13.5px] font-medium text-foreground">
            {showWelcomeGuide
              ? t('connection.page.brandTitle')
              : t('connection.page.devicesAndConnections')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2" style={noDragStyle}>
          {isConnected ? (
            <>
              <Button variant="outline" size="sm" onClick={handleReturnToWorkbench}>
                <ArrowLeft className="size-3.5" strokeWidth={1.75} />
                {t('connection.page.returnWorkbench')}
              </Button>
              <AsyncActionButton
                variant="ghost"
                size="sm"
                loadingText={t('connection.page.disconnecting')}
                onClick={async () => {
                  await disconnect();
                }}
              >
                <Unplug className="size-3.5" strokeWidth={1.75} />
                {t('connection.page.disconnect')}
              </AsyncActionButton>
            </>
          ) : showWelcomeGuide ? (
            <span className="hidden font-serif text-[12px] tracking-[0.14em] text-muted-foreground sm:inline">
              {t('connection.page.welcomeTagline')}
            </span>
          ) : null}
          <WindowControls size="topbar" withDivider={isConnected || showWelcomeGuide} />
        </div>
      </header>

      {showWelcomeGuide ? (
        <div className="flex-1 overflow-y-auto scroll-smooth">
          <WelcomeOnboardingSplit
            selectedLaunchMode={selectedLaunchMode}
            onSelectLaunchMode={setSelectedLaunchMode}
            probeResult={probeResult}
            probingLocal={probingLocal}
            error={onboardingError}
            onSaveAndEnter={handleSaveAndEnter}
            onExploreManualNodes={handleExploreManualNodes}
            bootstrapState={bootstrapState}
            selectBinaryError={selectBinaryError}
            onRetryBootstrap={handleRetryBootstrap}
            onReinstallBootstrap={updater ? handleReinstallBootstrap : undefined}
            onSelectLocalBinary={handleSelectLocalBinary}
          />

          <section
            id="manual-nodes-section"
            ref={manualNodesRef}
            aria-label={t('connection.page.connectOtherDevices')}
            className="border-t border-border bg-muted/45 px-6 py-10 sm:px-8"
          >
            <div className="mx-auto w-full max-w-[720px] space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 font-serif text-[12px] tracking-[0.12em] text-emphasis">
                  <span aria-hidden="true" className="h-[1px] w-4 bg-primary/50" />
                  <span>{t('connection.page.connectOtherDevices')}</span>
                </div>
                <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-foreground">
                  {t('connection.page.chooseLocalOrRemoteHeading')}
                </h2>
                <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                  {t('connection.page.chooseLocalOrRemoteDesc')}
                </p>
              </div>

              {connection.status === 'error' && connection.error ? (
                <ConnectionErrorBanner detail={connection.error} />
              ) : null}

              <div className="space-y-3">
                <LocalDaemonCard
                  capabilities={capabilities}
                  onConnected={(nodeId) => handleConnected(nodeId)}
                />
                <HubAccountCard onConnected={(nodeId) => handleConnected(nodeId)} />
                <RemoteNodeCard
                  capabilities={capabilities}
                  onConnected={(nodeId) => handleConnected(nodeId)}
                />
              </div>
            </div>
          </section>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[720px] space-y-6 px-6 py-7 sm:px-8">
            {/* 页眉说明 */}
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <VerdorBrandIcon size={24} />
                <h1 className="text-[20px] font-medium tracking-[-0.015em] text-foreground">
                  {t('connection.page.devicesAndConnections')}
                </h1>
              </div>
              <p className="text-[13.5px] text-muted-foreground">
                {t('connection.page.headerSubtitle')}
              </p>
            </div>

            {/* 当前已连接设备摘要条 */}
            {isConnected ? (
              <div
                data-slot="connected-node-summary"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emphasis/35 bg-card px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <StatusIndicator
                    status={connection.reconnecting ? 'connecting' : 'connected'}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-foreground">
                      {t('connection.page.connectedPrefix', {
                        name: connection.handshake?.hostname || t('connection.page.localDefault'),
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 truncate text-[12px] text-muted-foreground">
                      <span className="truncate">
                        {connection.transportLabel ||
                          (connection.mode === 'remote'
                            ? t('connection.page.remoteDevice')
                            : t('connection.page.localService'))}
                      </span>
                      {connection.reconnecting ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-slot="connected-node-reconnecting"
                            className="text-foreground/85"
                          >
                            {t('connection.page.reconnectingStatus')}
                          </span>
                        </>
                      ) : connection.mode === 'remote' &&
                        typeof connection.latencyMs === 'number' ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-slot="connected-node-latency"
                            className="font-mono tabular-nums text-muted-foreground"
                          >
                            {t('connection.page.latencyMs', { ms: connection.latencyMs })}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={handleReturnToWorkbench}>
                  {t('connection.page.enterWorkbench')}
                </Button>
              </div>
            ) : null}

            {/* 纯网页端环境提示 */}
            {isWebRuntime ? (
              <div
                role="status"
                data-slot="web-runtime-notice"
                className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/60 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground"
              >
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span>{t('connection.page.webRuntimeNotice')}</span>
              </div>
            ) : null}

            {/* 连接失败三段式错误反馈 */}
            {connection.status === 'error' && connection.error ? (
              <ConnectionErrorBanner detail={connection.error} />
            ) : null}

            {/* 设备接入卡片列表 */}
            <div className="space-y-3">
              <LocalDaemonCard
                capabilities={capabilities}
                onConnected={(nodeId) => handleConnected(nodeId)}
              />
              <HubAccountCard onConnected={(nodeId) => handleConnected(nodeId)} />
              <RemoteNodeCard
                capabilities={capabilities}
                onConnected={(nodeId) => handleConnected(nodeId)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
ConnectionPage.displayName = 'ConnectionPage';
