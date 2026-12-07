/**
 * `[Renderer]` `/hub` 统一 VerdorHub 账号中心、强制二次验证、设备目录与令牌管理主页面。
 *
 * @remarks
 * 双栖（Electron 桌面端与纯 Web 网页端）共享本视图：
 * - 未登录或处于待完成二次验证阶段时，渲染 {@link HubAuthFlow}；
 * - 已登录态下以零过程可见性视角呈现三大管理分区（我的设备、设备接入令牌、账号与安全）；
 * - 点击在线设备「进入工作台」时通过 `getVerdorClient().hub.connectNode` 发起端到端加密连接，
 *   遇公钥变更则由 {@link PubKeyMismatchDialog} 硬阻断并要求核对指纹。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowLeft,
  KeyRound,
  Laptop,
  Loader2,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  HubMfaStatus,
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubRelayTokenInfo,
  HubRuntimeConfig,
  HubSessionSummary,
} from '@shared/contracts/desktop-api';
import { VerdorBrandIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { HubAuthFlow } from './HubAuthFlow';
import { HubDevicesPanel } from './HubDevicesPanel';
import { HubSecurityPanel } from './HubSecurityPanel';
import { HubTokensPanel } from './HubTokensPanel';
import { PubKeyMismatchDialog } from './PubKeyMismatchDialog';
import { formatHubErrorMessage } from './hub-passkey-browser';

// ==============================
// 导出属性契约与常量定义
// ==============================

/** `/hub` 页面的默认分区页签标识。 */
export type HubPageSection = 'devices' | 'tokens' | 'security';

/**
 * {@link HubPage} 组件输入属性。
 */
export interface HubPageProps {
  /** 可选：初始激活的管理分区页签（默认为 `'devices'`）。 */
  readonly initialSection?: HubPageSection;
  /** 可选：成功连接远端设备并准备进入工作台时的回调；未传入时默认导航至 `/nodes/$nodeId`。 */
  readonly onConnectedNode?: (nodeId: string) => void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

const EMPTY_SESSION: HubSessionSummary = {
  authenticated: false,
  status: 'unauthenticated',
  hubUrl: '',
  profile: null,
  availableMethods: [],
  mfaExpiresMs: null,
  mfaStatus: null,
  persistedInSecureStorage: false,
};

const DEFAULT_RUNTIME_CONFIG: HubRuntimeConfig = {
  defaultHubUrl: '',
  allowCustomHubUrl: true,
  passkeySupported: false,
};

// ==============================
// 导出主页面组件
// ==============================

/**
 * `[Renderer]` `/hub` VerdorHub 账号与设备中心主视图。
 */
export const HubPage: React.FC<HubPageProps> = ({
  initialSection = 'devices',
  onConnectedNode,
  className,
}) => {
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const applyConnectionState = useConnectionStore((s) => s.applyConnectionState);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const hub = getVerdorClient().hub;

  const [initializing, setInitializing] = React.useState(true);
  const [session, setSession] = React.useState<HubSessionSummary>(EMPTY_SESSION);
  const [runtimeConfig, setRuntimeConfig] = React.useState<HubRuntimeConfig>(DEFAULT_RUNTIME_CONFIG);
  const [activeTab, setActiveTab] = React.useState<HubPageSection>(initialSection);

  // 已登录管理数据状态
  const [nodes, setNodes] = React.useState<HubNodeInfo[]>([]);
  const [tokens, setTokens] = React.useState<HubRelayTokenInfo[]>([]);
  const [mfaStatus, setMfaStatus] = React.useState<HubMfaStatus | null>(null);
  const [nodesLoading, setNodesLoading] = React.useState(false);
  const [tokensLoading, setTokensLoading] = React.useState(false);
  const [pageError, setPageError] = React.useState<string | null>(null);

  // 设备建连与 TOFU 公钥不一致阻断弹窗状态
  const [connectingDaemonId, setConnectingDaemonId] = React.useState<string | null>(null);
  const [mismatchState, setMismatchState] = React.useState<{
    readonly mismatch: HubPubKeyMismatchDetail;
    readonly deviceName: string;
  } | null>(null);
  const [mismatchReconnecting, setMismatchReconnecting] = React.useState(false);
  const [mismatchError, setMismatchError] = React.useState<string | null>(null);

  const loadGenRef = React.useRef(0);

  React.useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  const loadDashboardData = React.useCallback(async () => {
    if (!hub) return;
    const gen = ++loadGenRef.current;
    setNodesLoading(true);
    setTokensLoading(true);
    setPageError(null);
    try {
      const [nextNodes, nextTokens, nextMfa] = await Promise.all([
        hub.listMyNodes(),
        hub.listRelayTokens(),
        hub.getMfaStatus(),
      ]);
      if (loadGenRef.current !== gen) return;
      setNodes(nextNodes);
      setTokens(nextTokens);
      setMfaStatus(nextMfa);
    } catch (err) {
      if (loadGenRef.current !== gen) return;
      setPageError(formatHubErrorMessage(err, '读取账号设备与安全信息失败，请点击刷新重试。'));
    } finally {
      if (loadGenRef.current === gen) {
        setNodesLoading(false);
        setTokensLoading(false);
      }
    }
  }, [hub]);

  // 首次挂载水合当前会话与运行期 Hub 配置
  React.useEffect(() => {
    let cancelled = false;
    if (!hub) {
      setInitializing(false);
      return;
    }

    void Promise.all([
      hub.getSession().catch(() => EMPTY_SESSION),
      hub.getRuntimeHubConfig().catch(() => DEFAULT_RUNTIME_CONFIG),
    ]).then(([loadedSession, loadedConfig]) => {
      if (cancelled) return;
      setSession(loadedSession);
      setRuntimeConfig(loadedConfig);
      setInitializing(false);
      if (loadedSession.authenticated) {
        void loadDashboardData();
      }
    });

    return () => {
      cancelled = true;
      loadGenRef.current += 1;
    };
  }, [hub, loadDashboardData]);

  const handleAuthenticated = React.useCallback(
    (nextSession: HubSessionSummary) => {
      setSession(nextSession);
      setPageError(null);
      void loadDashboardData();
    },
    [loadDashboardData],
  );

  const handleRefreshNodes = React.useCallback(async () => {
    if (!hub) return;
    setNodesLoading(true);
    setPageError(null);
    try {
      const nextNodes = await hub.listMyNodes();
      setNodes(nextNodes);
    } catch (err) {
      setPageError(formatHubErrorMessage(err, '刷新设备列表失败，请重试。'));
    } finally {
      setNodesLoading(false);
    }
  }, [hub]);

  const handleRefreshTokens = React.useCallback(async () => {
    if (!hub) return;
    setTokensLoading(true);
    setPageError(null);
    try {
      const nextTokens = await hub.listRelayTokens();
      setTokens(nextTokens);
    } catch (err) {
      setPageError(formatHubErrorMessage(err, '刷新接入令牌失败，请重试。'));
    } finally {
      setTokensLoading(false);
    }
  }, [hub]);

  const handleRefreshMfaStatus = React.useCallback(async () => {
    if (!hub) return;
    const nextStatus = await hub.getMfaStatus();
    setMfaStatus(nextStatus);
  }, [hub]);

  const navigateToConnectedWorkbench = React.useCallback(
    (nodeId: string) => {
      if (onConnectedNode) {
        onConnectedNode(nodeId);
        return;
      }
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId },
      });
    },
    [navigate, onConnectedNode],
  );

  // 点击「进入工作台」发起零知识 E2EE 建连
  const handleConnectNode = React.useCallback(
    async (node: HubNodeInfo) => {
      if (!hub) return;
      setPageError(null);
      setConnectingDaemonId(node.daemonId);
      try {
        const result = await hub.connectNode(node.daemonId);
        if (result.ok) {
          applyConnectionState(result.connectionState);
          const targetNodeId =
            useConnectionStore.getState().activeNodeId || result.daemonId;
          pushToast(`已安全连接至设备「${node.hostname || node.daemonId}」`);
          navigateToConnectedWorkbench(targetNodeId);
          return;
        }
        if (result.mismatch) {
          setMismatchError(null);
          setMismatchState({
            mismatch: result.mismatch,
            deviceName: node.hostname || node.daemonId,
          });
          return;
        }
        setPageError(result.error || '暂时无法连接到该设备，请确认设备在线后重试。');
      } catch (err) {
        setPageError(formatHubErrorMessage(err, '连接目标设备失败，请重试。'));
      } finally {
        setConnectingDaemonId(null);
      }
    },
    [applyConnectionState, hub, navigateToConnectedWorkbench, pushToast],
  );

  // 用户在 TOFU 阻断弹窗核对指纹并二次确认后覆盖信任并重连
  const handleConfirmTrustMismatch = React.useCallback(
    async (mismatch: HubPubKeyMismatchDetail) => {
      if (!hub) return;
      setMismatchReconnecting(true);
      setMismatchError(null);
      try {
        const result = await hub.connectNode(mismatch.daemonId, {
          trustNewPubKey: true,
          expectedPubKeyB64: mismatch.actualPubKeyB64,
        });
        if (result.ok) {
          const deviceLabel = mismatchState?.deviceName || mismatch.daemonId;
          setMismatchState(null);
          applyConnectionState(result.connectionState);
          const targetNodeId =
            useConnectionStore.getState().activeNodeId || result.daemonId;
          pushToast(`已更新设备「${deviceLabel}」身份信任并进入工作台`);
          navigateToConnectedWorkbench(targetNodeId);
          return;
        }
        if (result.mismatch) {
          setMismatchState((prev) => ({
            mismatch: result.mismatch!,
            deviceName: prev?.deviceName || mismatch.daemonId,
          }));
          setMismatchError('目标设备指纹再次发生变化，请重新核对。');
          return;
        }
        setMismatchError(result.error || '更新信任后重连失败，请重试。');
      } catch (err) {
        setMismatchError(formatHubErrorMessage(err, '更新信任并连接失败，请重试。'));
      } finally {
        setMismatchReconnecting(false);
      }
    },
    [applyConnectionState, hub, mismatchState?.deviceName, navigateToConnectedWorkbench, pushToast],
  );

  const handleRemoveNode = React.useCallback(
    async (daemonId: string) => {
      if (!hub) return;
      await hub.removeMyNode(daemonId);
      setNodes((prev) => prev.filter((item) => item.daemonId !== daemonId));
      pushToast('已移除该设备');
    },
    [hub, pushToast],
  );

  const handleCreateToken = React.useCallback(
    async (label: string, expiresInSec?: number) => {
      if (!hub) {
        throw new Error('当前环境暂不可用账号中继服务');
      }
      const created = await hub.createRelayToken(label, expiresInSec);
      await handleRefreshTokens();
      return created;
    },
    [handleRefreshTokens, hub],
  );

  const handleRevokeToken = React.useCallback(
    async (tokenId: string) => {
      if (!hub) return;
      await hub.revokeRelayToken(tokenId);
      await handleRefreshTokens();
      pushToast('已吊销该设备接入令牌');
    },
    [handleRefreshTokens, hub, pushToast],
  );

  const handleLogout = React.useCallback(async () => {
    if (!hub) return;
    await hub.logout();
    setSession({
      ...EMPTY_SESSION,
      hubUrl: runtimeConfig.defaultHubUrl || session.hubUrl,
    });
    setNodes([]);
    setTokens([]);
    setMfaStatus(null);
    setPageError(null);
    pushToast('已安全退出 VerdorHub 账号');
  }, [hub, pushToast, runtimeConfig.defaultHubUrl, session.hubUrl]);

  const isConnectedWorkbench = connection.status === 'connected' && Boolean(activeNodeId);
  const onlineCount = React.useMemo(() => nodes.filter((n) => n.online).length, [nodes]);
  const activeTokenCount = React.useMemo(
    () => tokens.filter((t) => t.revokedAtMs === 0).length,
    [tokens],
  );

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  return (
    <div
      data-slot="hub-page"
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-hidden bg-background text-foreground select-none',
        className,
      )}
    >
      {/* 顶部标题栏（兼容 Electron 无边框拖拽与 macOS 红绿灯安全区） */}
      <header
        data-slot="hub-title-bar"
        style={dragBarStyle}
        className={cn(
          'relative flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background px-4 text-foreground',
          isElectron ? 'h-[52px] pt-2.5 pl-[92px]' : 'h-12',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <VerdorBrandIcon size={18} />
          <span className="truncate text-[13.5px] font-medium text-foreground">
            VerdorHub 账号与设备中心
          </span>
          {session.authenticated && session.profile ? (
            <Badge variant="default" className="hidden sm:inline-flex">
              {session.profile.username}
            </Badge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2" style={noDragStyle}>
          {isConnectedWorkbench && activeNodeId ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="hub-return-workbench-btn"
              onClick={() => navigateToConnectedWorkbench(activeNodeId)}
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              <span>返回工作台</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="hub-goto-connect-btn"
            onClick={() => void navigate({ to: '/connect' })}
          >
            <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
            <span>其他连接方式</span>
          </Button>
        </div>
      </header>

      {/* 主滚动内容区 */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[840px] space-y-6 px-5 py-7 sm:px-8">
          {initializing ? (
            <div
              data-slot="hub-loading"
              className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground"
            >
              <Loader2 className="size-5 animate-spin text-primary" strokeWidth={1.75} />
              <span>正在检查 VerdorHub 账号状态…</span>
            </div>
          ) : !hub ? (
            <div
              data-slot="hub-unavailable"
              className="rounded-xl border border-border bg-card p-6 text-center text-[13px] text-muted-foreground"
            >
              当前运行环境尚未启用 VerdorHub 账号中继接口，请返回其他连接方式。
            </div>
          ) : !session.authenticated ? (
            <div className="space-y-5">
              <div className="mx-auto max-w-[520px] space-y-1 text-center">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[11.5px] font-medium text-muted-foreground">
                  <Radio className="size-3 text-primary" strokeWidth={1.75} />
                  <span>端到端加密中继 · 中继服务不解密正文</span>
                </div>
                <h1 className="pt-1 text-[21px] font-semibold tracking-[-0.015em] text-foreground">
                  随时安全访问您的远端工作台
                </h1>
              </div>

              <HubAuthFlow
                hub={hub}
                session={session}
                runtimeConfig={runtimeConfig}
                onAuthenticated={handleAuthenticated}
                onSessionChanged={setSession}
              />
            </div>
          ) : (
            <div data-slot="hub-dashboard" className="space-y-5">
              {/* 顶部摘要标题 */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-foreground">
                    账号与设备管理
                  </h1>
                  <p className="text-[13px] text-muted-foreground">
                    统一管理已登记的电脑设备、设备接入令牌与二次验证安全设置。
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <span className="truncate font-mono text-[11.5px]">{session.hubUrl}</span>
                </div>
              </div>

              {pageError ? (
                <div
                  role="alert"
                  data-slot="hub-page-error"
                  className="rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12.5px] text-destructive"
                >
                  {pageError}
                </div>
              ) : null}

              {/* 三分区管理视图 */}
              <Tabs
                value={activeTab}
                onValueChange={(next) => setActiveTab(next as HubPageSection)}
              >
                <TabsList className="grid w-full grid-cols-3 sm:w-auto sm:inline-grid">
                  <TabsTrigger value="devices" data-slot="hub-tab-devices">
                    <Laptop className="size-3.5" strokeWidth={1.75} />
                    <span>我的设备</span>
                    <span className="tabular text-[11px] text-muted-foreground">
                      ({onlineCount})
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="tokens" data-slot="hub-tab-tokens">
                    <KeyRound className="size-3.5" strokeWidth={1.75} />
                    <span>设备接入令牌</span>
                    <span className="tabular text-[11px] text-muted-foreground">
                      ({activeTokenCount})
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="security" data-slot="hub-tab-security">
                    <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                    <span>账号与安全</span>
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="devices" className="mt-5">
                  <HubDevicesPanel
                    nodes={nodes}
                    loading={nodesLoading}
                    connectingDaemonId={connectingDaemonId}
                    activeNodeId={activeNodeId}
                    onRefresh={handleRefreshNodes}
                    onConnectNode={handleConnectNode}
                    onRemoveNode={handleRemoveNode}
                    onGoToTokens={() => setActiveTab('tokens')}
                  />
                </TabsContent>

                <TabsContent value="tokens" className="mt-5">
                  <HubTokensPanel
                    hubUrl={session.hubUrl}
                    tokens={tokens}
                    loading={tokensLoading}
                    onRefresh={handleRefreshTokens}
                    onCreateToken={handleCreateToken}
                    onRevokeToken={handleRevokeToken}
                  />
                </TabsContent>

                <TabsContent value="security" className="mt-5">
                  <HubSecurityPanel
                    hub={hub}
                    session={session}
                    mfaStatus={mfaStatus}
                    runtimeConfig={runtimeConfig}
                    onRefreshStatus={handleRefreshMfaStatus}
                    onLogout={handleLogout}
                    onNotify={(msg) => pushToast(msg)}
                  />
                </TabsContent>
              </Tabs>
            </div>
          )}
        </div>
      </main>

      {/* TOFU 公钥变更安全阻断弹窗 */}
      <PubKeyMismatchDialog
        open={Boolean(mismatchState)}
        mismatch={mismatchState?.mismatch ?? null}
        deviceName={mismatchState?.deviceName}
        reconnecting={mismatchReconnecting}
        error={mismatchError}
        onCancel={() => {
          setMismatchState(null);
          setMismatchError(null);
        }}
        onConfirmTrust={handleConfirmTrustMismatch}
      />
    </div>
  );
};
HubPage.displayName = 'HubPage';
