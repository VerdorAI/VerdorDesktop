/**
 * `[Renderer]` 幽篁多模式节点接入向导页面（本机发现 / 远端直连 / VerdorHub 中继）。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0004`、`design/0033`、`design/0034`、`spec/0002` 与 `spec/0007`。
 */

import * as React from 'react';
import { connectionDiagnostic, presentError } from '@/lib/presentError';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Check, Copy, Info, Unplug } from 'lucide-react';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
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
        <span className="font-medium text-destructive">无法连接目标设备</span>
        <span className="text-[12px] text-muted-foreground">
          {presentation.detail ? presentation.message : '请在下方对应设备卡片中核对配置后重试'}
        </span>
      </div>
      <details className="text-[12px] text-muted-foreground">
        <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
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
                  <Check className="size-3 text-primary" strokeWidth={1.75} />
                  <span>已复制诊断信息</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" strokeWidth={1.75} />
                  <span>复制诊断信息</span>
                </>
              )}
            </button>
            {copyState === 'failed' ? (
              <span className="text-[11px] text-muted-foreground">
                未能自动复制，请直接选中上方详情手动复制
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
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const probingLocal = useConnectionStore((s) => s.probingLocal);
  const startupAutoConnecting = useConnectionStore((s) => s.startupAutoConnecting);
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
  const manualNodesRef = React.useRef<HTMLElement | null>(null);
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
        }
      })
      .catch(() => {});
    const unsub = updater.onUpdateStateChanged((snap) => {
      if (mounted) {
        setBootstrapState(snap.bootstrap);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [updater]);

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
  const isWebRuntime = capabilities.runtime === 'web';
  const isConnected = connection.status === 'connected' && Boolean(activeNodeId);
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const showWelcomeGuide = !onboardingCompleted && !isConnected && canUseLocalRuntime;
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  // 维护启卷接力态：一旦进入冷启动自动连接，在连接就绪至路由正式切换至工作台前始终保持 LaunchSplash 挂载，
  // 杜绝中间闪现常规连接页导致 layoutId="verdor-launch-emblem" 共享元素飞渡断裂（spec/0020 条款 5–6）。
  const [splashPhase, setSplashPhase] = React.useState<LaunchSplashPhase | null>(() =>
    startupAutoConnecting && !isConnected ? 'connecting' : null,
  );

  React.useEffect(() => {
    if (manualSelectOpen) {
      setSplashPhase(null);
      return undefined;
    }
    if (startupAutoConnecting && !isConnected) {
      setSplashPhase('connecting');
      useUiStore.getState().markStartupIntroPending();
      return undefined;
    }
    if (isConnected && splashPhase === 'connecting') {
      setSplashPhase('settling');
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
    }
    if (!startupAutoConnecting && !isConnected && splashPhase !== null) {
      setSplashPhase(null);
    }
    return undefined;
  }, [effectiveMotion, isConnected, manualSelectOpen, splashPhase, startupAutoConnecting]);

  const showAutoConnectSplash =
    !manualSelectOpen &&
    ((startupAutoConnecting && !isConnected) || (isConnected && splashPhase !== null));

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  if (showAutoConnectSplash) {
    return (
      <div
        data-slot="connection-page"
        className={cn(
          'contain-panel flex h-full w-full flex-col overflow-hidden bg-background text-foreground',
          className,
        )}
      >
        <LaunchSplash
          launchMode={storedLaunchMode}
          isElectron={isElectron}
          phase={splashPhase ?? 'connecting'}
          onSwitchOtherDevice={() => {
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
          isElectron ? 'h-[52px] pt-2.5 pl-[92px]' : 'h-12',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <VerdorBrandIcon size={18} />
          <span className="truncate text-[13.5px] font-medium text-foreground">
            {showWelcomeGuide ? '幽篁 · Verdor' : '设备与连接'}
          </span>
        </div>

        {isConnected ? (
          <div className="flex shrink-0 items-center gap-2" style={noDragStyle}>
            <Button variant="outline" size="sm" onClick={handleReturnToWorkbench}>
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              返回工作台
            </Button>
            <AsyncActionButton
              variant="ghost"
              size="sm"
              loadingText="断开中…"
              onClick={async () => {
                await disconnect();
              }}
            >
              <Unplug className="size-3.5" strokeWidth={1.75} />
              断开
            </AsyncActionButton>
          </div>
        ) : showWelcomeGuide ? (
          <span className="hidden font-serif text-[12px] tracking-[0.14em] text-muted-foreground sm:inline">
            纸墨轩 · 日和竹影
          </span>
        ) : null}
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
            aria-label="连接其他设备"
            className="border-t border-border bg-muted/45 px-6 py-10 sm:px-8"
          >
            <div className="mx-auto w-full max-w-[720px] space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 font-serif text-[12px] tracking-[0.12em] text-primary">
                  <span aria-hidden="true" className="h-[1px] w-4 bg-primary/50" />
                  <span>连接其他设备</span>
                </div>
                <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-foreground">
                  选择本机服务或连接远端设备
                </h2>
                <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                  支持连接本机服务、通过账号使用中继加密连接，或手动配置远端服务器。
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
                  设备与连接
                </h1>
              </div>
              <p className="text-[13.5px] text-muted-foreground">
                选择本机服务或连接远端设备，随时在不同工作环境之间切换。
              </p>
            </div>

            {/* 当前已连接设备摘要条 */}
            {isConnected ? (
              <div
                data-slot="connected-node-summary"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/35 bg-card px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <StatusIndicator status="connected" />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-foreground">
                      已连接：{connection.handshake?.hostname || '本机'}
                    </div>
                    <div className="truncate text-[12px] text-muted-foreground">
                      {connection.transportLabel ||
                        (connection.mode === 'remote' ? '远端设备' : '本机服务')}
                    </div>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={handleReturnToWorkbench}>
                  进入工作台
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
                <span>网页端暂不支持直接启动本机服务，请连接远端设备或使用桌面端应用。</span>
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
