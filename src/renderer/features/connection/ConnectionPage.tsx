import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Info, Loader2, Unplug } from 'lucide-react';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { HubAccountCard } from './HubAccountCard';
import { LocalDaemonCard } from './LocalDaemonCard';
import { RemoteNodeCard } from './RemoteNodeCard';
import { BIYORI_XUAN_THEME_VARS, WelcomeOnboardingSplit } from './WelcomeOnboardingSplit';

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

/**
 * `[Renderer]` `/connect` 首次欢迎引导与「节点与接入方式」管理视图。
 *
 * @remarks
 * - **Electron 无边框窗口拖拽**：顶部固定挂载 48px 可拖拽标题栏（`WebkitAppRegion: 'drag'`），
 *   macOS 下预留左上角红绿灯 `76px` 安全区，交互按钮区域显式隔离为 `no-drag`，修复引导页无法拖动窗口的问题；
 * - **首次欢迎引导与自动进入**：首次进入尚未保存引导配置时启用纸墨轩「日和竹影宣纸手卷」双栏引导视图
 *   （{@link WelcomeOnboardingSplit}），外层与顶栏统一应用 {@link BIYORI_XUAN_THEME_VARS} 宣纸浅色氛围，
 *   默认推荐「直接启动（本机临时运行时）」，下方保留可平滑滚动直达的 `#manual-nodes-section` 完整接入卡片；
 *   保存并接入成功后记录 `onboardingCompleted`，后续打开将自动检测本机 Daemon 并直接进入工作台；
 * - 依据 `getPlatformCapabilities` 与 `useUiStore.simulatedRuntime` 动态裁剪本机 capability，纯静态 Web 态自动隐藏本机 UDS 与边车能力。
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

  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const onboardingCompleted = useUiStore((s) => s.onboardingCompleted);
  const storedLaunchMode = useUiStore((s) => s.localLaunchMode);
  const setOnboardingCompleted = useUiStore((s) => s.setOnboardingCompleted);
  const setLocalLaunchMode = useUiStore((s) => s.setLocalLaunchMode);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const [selectedLaunchMode, setSelectedLaunchMode] =
    React.useState<LocalRuntimeLaunchMode>(storedLaunchMode);
  const [onboardingError, setOnboardingError] = React.useState<string | null>(null);
  const [manualSelectOpen, setManualSelectOpen] = React.useState(false);
  const manualNodesRef = React.useRef<HTMLElement | null>(null);
  const autoProbedRef = React.useRef(false);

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

  const isElectron = capabilities.runtime === 'electron';
  const isWebRuntime = capabilities.runtime === 'web';
  const isConnected = connection.status === 'connected' && Boolean(activeNodeId);
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
  const showWelcomeGuide = !onboardingCompleted && !isConnected && canUseLocalRuntime;
  const showAutoConnectSplash = startupAutoConnecting && !manualSelectOpen && !isConnected;

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  return (
    <div
      data-slot="connection-page"
      style={showWelcomeGuide ? BIYORI_XUAN_THEME_VARS : undefined}
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      {/* 固定顶部可拖拽栏：Electron 无边框窗口下确保引导与节点页均可稳定拖动 */}
      <header
        data-slot="connect-title-bar"
        style={dragBarStyle}
        className={cn(
          'relative flex shrink-0 items-center justify-between gap-3 px-4 select-none',
          isElectron ? 'h-[52px] pt-2.5 pl-[92px]' : 'h-12',
          showWelcomeGuide
            ? 'border-b border-[#e2dfd5]/75 bg-[#faf9f5] text-[#1e1d1a]'
            : 'border-b border-border/40',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <VerdorBrandIcon size={18} />
          <span
            className={cn(
              'truncate text-[13.5px] font-medium',
              showWelcomeGuide ? 'text-[#3c3a35]' : 'text-foreground',
            )}
          >
            {showWelcomeGuide ? '幽篁 · Verdor' : '节点与接入方式'}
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
          <span className="hidden font-serif text-[12px] tracking-[0.14em] text-[#6d6a61] sm:inline">
            纸墨轩 · 日和竹影
          </span>
        ) : null}
      </header>

      {showAutoConnectSplash ? (
        <div
          data-slot="startup-autoconnect-card"
          className="flex flex-1 flex-col items-center justify-center px-6 py-12"
        >
          <div className="flex w-full max-w-[440px] flex-col items-center rounded-2xl border border-border bg-card p-7 text-center shadow-sm">
            <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Loader2 className="size-6 animate-spin" strokeWidth={1.75} />
            </div>
            <h1 className="text-[17px] font-medium text-foreground">正在启动幽篁运行时…</h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
              {storedLaunchMode === 'persistent'
                ? '正在检测并连接本机后台常驻 Daemon，随后直接进入工作台。'
                : '正在检测本机 Daemon，未运行时将自动启动本机临时运行时。'}
            </p>
            <div className="mt-5">
              <Button variant="outline" size="sm" onClick={() => setManualSelectOpen(true)}>
                手动切换节点
              </Button>
            </div>
          </div>
        </div>
      ) : showWelcomeGuide ? (
        <div className="flex-1 overflow-y-auto scroll-smooth">
          <WelcomeOnboardingSplit
            selectedLaunchMode={selectedLaunchMode}
            onSelectLaunchMode={setSelectedLaunchMode}
            probeResult={probeResult}
            probingLocal={probingLocal}
            error={onboardingError}
            onSaveAndEnter={handleSaveAndEnter}
            onExploreManualNodes={handleExploreManualNodes}
          />

          <section
            id="manual-nodes-section"
            ref={manualNodesRef}
            aria-label="其他节点接入"
            className="border-t border-[#e2dfd5] bg-[#f4f1e8]/75 px-6 py-10 sm:px-8"
          >
            <div className="mx-auto w-full max-w-[720px] space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 font-serif text-[12px] tracking-[0.12em] text-[#1e4d3b]">
                  <span aria-hidden="true" className="h-[1px] w-4 bg-[#1e4d3b]/50" />
                  <span>其他节点接入</span>
                </div>
                <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#1e1d1a]">
                  手动选择特定守护进程或远端中继节点
                </h2>
                <p className="text-[12.5px] leading-relaxed text-[#5f5c54]">
                  支持直连本机常驻 Daemon、单独拉起临时试用边车、接入 VerdorHub 零知识中继或配置远端直连节点。
                </p>
              </div>

              {connection.status === 'error' && connection.error ? (
                <div className="rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-[13px] text-destructive">
                  连接失败：{connection.error}
                </div>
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
                  节点与接入方式
                </h1>
              </div>
              <p className="text-[13.5px] text-muted-foreground">
                同一套工作台框架支持本机守护、临时边车与远端零知识中继节点。
              </p>
            </div>

            {/* 当前已连接节点摘要条 */}
            {isConnected ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-card px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <StatusIndicator status="connected" />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-foreground">
                      已连接：{connection.handshake?.hostname || activeNodeId}
                    </div>
                    <div className="truncate font-mono text-[12px] text-muted-foreground">
                      {connection.transportLabel || connection.mode} · {connection.endpointAddress}
                    </div>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={handleReturnToWorkbench}>
                  进入会话画布
                </Button>
              </div>
            ) : null}

            {/* 纯静态 Web 运行态诚实能力降级提示条 */}
            {isWebRuntime ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/60 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground"
              >
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span>
                  当前处于纯静态 Web 运行态，已按{' '}
                  <span className="font-mono text-foreground">PlatformCapabilities</span> 自动隐藏本机
                  UDS 与 <span className="font-mono text-foreground">--ephemeral</span> 边车节点。
                </span>
              </div>
            ) : null}

            {/* 节点连接失败全局错误信息条 */}
            {connection.status === 'error' && connection.error ? (
              <div className="rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-[13px] text-destructive">
                连接失败：{connection.error}
              </div>
            ) : null}

            {/* 三类节点接入卡片列表 */}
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
