/**
 * `[Renderer]` VerdorHub 一次性配对链接接入与加密中继设备连接卡片。
 *
 * @remarks
 * 承接边界纠偏后的极简客户端配对模式（`plan/0035`）：
 * - **未配对 / 授权已失效**：支持直接粘贴 Hub 管理网页生成的 `https://xxxx#<密钥>` 一次性配对链接
 *   （实时预览已识别的 Hub 服务地址），或切换为手工填写服务地址与配对密钥，并可填写本机设备备注；
 * - **已配对**：展示已配对 Hub 服务地址、本机备注、所属账号与设备列表（在线态、系统架构、
 *   8 位设备身份指纹及本地确认状态），支持一键「连接工作台」「刷新」「解除配对」及
 *   {@link PubKeyMismatchDialog} 高危指纹变更阻断弹窗。
 */

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Laptop,
  Link2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import type {
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubSessionSummary,
} from '@shared/contracts/desktop-api';
import { assertSafeHubControlUrl, parseHubPairingInput } from '@shared/relay';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  PubKeyMismatchDialog,
  formatHubErrorMessage,
  formatHubTimestamp,
} from '@/features/hub';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { REMOTE_INPUT_CLASS } from './remoteNodeConfig';

// ==============================
// 导出属性契约与 Hub 配对接入卡片组件
// ==============================

/**
 * {@link HubAccountCard} 组件的输入属性。
 */
export interface HubAccountCardProps {
  /** 当成功通过中继连接到远端设备工作台时触发。 */
  readonly onConnected?: (nodeId: string) => void;
  /** 可选外部刷新信号：每当数值递增时自动重新拉取配对状态与在线设备目录。 */
  readonly refreshSignal?: number;
  /** 附加到最外层卡片容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` VerdorHub 一次性配对链接接入、设备目录与安全中继连接卡片。
 */
export const HubAccountCard: React.FC<HubAccountCardProps> = ({
  onConnected,
  refreshSignal = 0,
  className,
}) => {
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);
  const probingLocal = useConnectionStore((s) => s.probingLocal);
  const probeLocalDaemon = useConnectionStore((s) => s.probeLocalDaemon);
  const applyConnectionState = useConnectionStore((s) => s.applyConnectionState);
  const capabilities = getPlatformCapabilities();

  const [session, setSession] = React.useState<HubSessionSummary | null>(null);
  const [nodes, setNodes] = React.useState<HubNodeInfo[]>([]);
  const [loading, setLoading] = React.useState(false);

  // 宿主机节点配对链接表单状态
  const [manualMode, setManualMode] = React.useState(false);
  const [pairingLinkInput, setPairingLinkInput] = React.useState('');
  const [manualHubUrl, setManualHubUrl] = React.useState('');
  const [manualPairingKey, setManualPairingKey] = React.useState('');
  const [clientName, setClientName] = React.useState('');
  const [pairing, setPairing] = React.useState(false);

  // 纯控制机 OAuth2 登录表单状态
  const [oauthHubUrl, setOAuthHubUrl] = React.useState('');
  const [oauthDeviceName, setOAuthDeviceName] = React.useState('');
  const [oauthLoggingIn, setOAuthLoggingIn] = React.useState(false);

  // 已配对列表与建连状态
  const [connectingDaemonId, setConnectingDaemonId] = React.useState<string | null>(null);
  const [unpairing, setUnpairing] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // 指纹变更高危阻断弹窗状态
  const [mismatchState, setMismatchState] = React.useState<{
    readonly mismatch: HubPubKeyMismatchDetail;
    readonly deviceName: string;
  } | null>(null);
  const [mismatchReconnecting, setMismatchReconnecting] = React.useState(false);
  const [mismatchError, setMismatchError] = React.useState<string | null>(null);

  const loadGenRef = React.useRef(0);

  const loadHubState = React.useCallback(async () => {
    const hub = getVerdorClient().hub;
    if (!hub) {
      setSession(null);
      setNodes([]);
      return;
    }

    const gen = ++loadGenRef.current;
    setLoading(true);
    try {
      const nextSession = await hub.getSession();
      if (loadGenRef.current !== gen) return;
      setSession(nextSession);
      if (nextSession.paired) {
        try {
          const nextNodes = await hub.listMyNodes();
          if (loadGenRef.current !== gen) return;
          setNodes(nextNodes);
          setActionError(null);
        } catch (err) {
          if (loadGenRef.current !== gen) return;
          const refreshedSession = await hub.getSession().catch(() => nextSession);
          if (loadGenRef.current !== gen) return;
          setSession(refreshedSession);
          setNodes([]);
          setActionError(formatHubErrorMessage(err, '暂无法获取设备列表，请稍后重试。'));
        }
      } else {
        setNodes([]);
      }
    } catch {
      if (loadGenRef.current !== gen) return;
      setSession(null);
      setNodes([]);
    } finally {
      if (loadGenRef.current === gen) {
        setLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    void loadHubState();
    return () => {
      loadGenRef.current += 1;
    };
  }, [loadHubState, refreshSignal]);

  React.useEffect(() => {
    if (capabilities.canProbeLocalDaemon && probeResult === null && !probingLocal) {
      void probeLocalDaemon().catch(() => {});
    }
  }, [capabilities.canProbeLocalDaemon, probeLocalDaemon, probeResult, probingLocal]);

  // 检测当前是否运行了可绑定长期节点令牌的本机持久化后台服务
  const hasPersistentLocalDaemon =
    capabilities.canProbeLocalDaemon &&
    Boolean(
      (probeResult?.alive && !probeResult.handshake?.ephemeral) ||
        (connection.mode === 'persistent' &&
          connection.status === 'connected' &&
          !connection.handshake?.ephemeral),
    );

  // 宿主机节点配对链接实时校验预览
  const parsedPreview = React.useMemo(() => {
    const raw = manualMode ? manualPairingKey.trim() : pairingLinkInput.trim();
    if (!raw) {
      return { ok: false as const, empty: true as const };
    }
    if (manualMode && !manualHubUrl.trim()) {
      return {
        ok: false as const,
        empty: false as const,
        error: '请填写 Hub 服务地址（例如 https://hub.example.com）',
      };
    }
    try {
      const parsed = parseHubPairingInput(raw, manualMode ? manualHubUrl.trim() : undefined);
      return { ok: true as const, parsed };
    } catch (err) {
      return {
        ok: false as const,
        empty: false as const,
        error: formatHubErrorMessage(err, '配对链接格式无效，请核对后重试。'),
      };
    }
  }, [manualHubUrl, manualMode, manualPairingKey, pairingLinkInput]);

  // 纯控制机 OAuth2 服务地址实时安全校验预览
  const oauthUrlPreview = React.useMemo(() => {
    const raw = oauthHubUrl.trim();
    if (!raw) {
      return { ok: false as const, empty: true as const };
    }
    try {
      const safeUrl = assertSafeHubControlUrl(raw);
      return { ok: true as const, hubUrl: safeUrl };
    } catch (err) {
      return {
        ok: false as const,
        empty: false as const,
        error: formatHubErrorMessage(err, '请输入以 https:// 开头的 Hub 服务地址。'),
      };
    }
  }, [oauthHubUrl]);

  const handleOAuthLogin = async () => {
    const hub = getVerdorClient().hub;
    if (!hub || oauthLoggingIn || !oauthUrlPreview.ok) return;

    setOAuthLoggingIn(true);
    setActionError(null);
    const gen = ++loadGenRef.current;

    try {
      const nextSession = await hub.loginWithOAuth(
        oauthUrlPreview.hubUrl,
        oauthDeviceName.trim() || undefined,
      );
      if (loadGenRef.current !== gen) return;
      setSession(nextSession);

      if (nextSession.paired) {
        setOAuthHubUrl('');
        setOAuthDeviceName('');
        const nextNodes = await hub.listMyNodes().catch(() => []);
        if (loadGenRef.current !== gen) return;
        setNodes(nextNodes);
      }
    } catch (err) {
      if (loadGenRef.current !== gen) return;
      setActionError(formatHubErrorMessage(err, 'OAuth2 登录未完成或授权失败，请重试。'));
    } finally {
      if (loadGenRef.current === gen) {
        setOAuthLoggingIn(false);
      }
    }
  };

  const handlePairSubmit = async () => {
    const hub = getVerdorClient().hub;
    if (!hub || pairing) return;

    const rawInput = manualMode ? manualPairingKey.trim() : pairingLinkInput.trim();
    const fallbackUrl = manualMode ? manualHubUrl.trim() : undefined;
    if (!rawInput) {
      setActionError(manualMode ? '请输入配对密钥。' : '请粘贴来自 Hub 管理网页的配对链接。');
      return;
    }

    setPairing(true);
    setActionError(null);
    const gen = ++loadGenRef.current;

    try {
      const nextSession = await hub.pairWithLink(
        rawInput,
        clientName.trim() || undefined,
        fallbackUrl,
      );
      if (loadGenRef.current !== gen) return;
      setSession(nextSession);
      setPairingLinkInput('');
      setManualPairingKey('');
      setManualHubUrl('');

      if (nextSession.paired) {
        const nextNodes = await hub.listMyNodes().catch(() => []);
        if (loadGenRef.current !== gen) return;
        setNodes(nextNodes);
      }
    } catch (err) {
      if (loadGenRef.current !== gen) return;
      setActionError(formatHubErrorMessage(err, '配对接入失败，请确认链接未过期后重试。'));
    } finally {
      if (loadGenRef.current === gen) {
        setPairing(false);
      }
    }
  };

  const handleUnpair = async () => {
    const hub = getVerdorClient().hub;
    if (!hub || unpairing) return;
    setUnpairing(true);
    setActionError(null);
    const gen = ++loadGenRef.current;
    try {
      await hub.unpair();
      if (loadGenRef.current !== gen) return;
      const nextSession = await hub.getSession().catch(() => null);
      if (loadGenRef.current !== gen) return;
      setSession(nextSession);
      setNodes([]);
    } catch (err) {
      if (loadGenRef.current !== gen) return;
      setActionError(formatHubErrorMessage(err, '解除配对时遇到问题，请重试。'));
    } finally {
      if (loadGenRef.current === gen) {
        setUnpairing(false);
      }
    }
  };

  const handleConnectNode = async (node: HubNodeInfo) => {
    const hub = getVerdorClient().hub;
    if (!hub || connectingDaemonId) return;

    setConnectingDaemonId(node.daemonId);
    setActionError(null);
    try {
      const result = await hub.connectNode(node.daemonId);
      if (result.ok) {
        applyConnectionState(result.connectionState);
        const targetNodeId = useConnectionStore.getState().activeNodeId || result.daemonId;
        onConnected?.(targetNodeId);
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
      const nextSession = await hub.getSession().catch(() => null);
      if (nextSession) {
        setSession(nextSession);
      }
      setActionError(result.error || `暂无法连接到设备「${node.hostname || node.daemonId}」`);
    } catch (err) {
      const nextSession = await hub.getSession().catch(() => null);
      if (nextSession) {
        setSession(nextSession);
      }
      setActionError(formatHubErrorMessage(err, '连接远端设备失败，请稍后重试。'));
    } finally {
      setConnectingDaemonId(null);
    }
  };

  const handleConfirmTrustMismatch = async (mismatch: HubPubKeyMismatchDetail) => {
    const hub = getVerdorClient().hub;
    if (!hub) return;
    setMismatchReconnecting(true);
    setMismatchError(null);
    try {
      const result = await hub.connectNode(mismatch.daemonId, {
        trustNewPubKey: true,
        expectedPubKeyB64: mismatch.actualPubKeyB64,
      });
      if (result.ok) {
        setMismatchState(null);
        applyConnectionState(result.connectionState);
        const targetNodeId = useConnectionStore.getState().activeNodeId || result.daemonId;
        void loadHubState();
        onConnected?.(targetNodeId);
        return;
      }
      if (result.mismatch) {
        setMismatchState((prev) => ({
          mismatch: result.mismatch!,
          deviceName: prev?.deviceName || mismatch.daemonId,
        }));
        setMismatchError('目标设备指纹再次变更，请重新核对。');
        return;
      }
      setMismatchError(result.error || '更新信任后连接失败，请重试。');
    } catch (err) {
      setMismatchError(formatHubErrorMessage(err, '更新信任并连接失败，请重试。'));
    } finally {
      setMismatchReconnecting(false);
    }
  };

  const isHubConnected =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    (connection.transportLabel.toLowerCase().includes('hub') ||
      connection.transportLabel.includes('中继'));

  const isPaired = Boolean(session?.paired);
  const isExpired = session?.status === 'expired';
  const onlineNodeCount = React.useMemo(
    () => nodes.filter((item) => item.online).length,
    [nodes],
  );

  return (
    <>
      <div
        data-slot="hub-account-card"
        className={cn(
          'rounded-lg border bg-card p-4 tx-fast select-none',
          isHubConnected || isPaired ? 'border-primary/40' : 'border-border',
          className,
        )}
      >
        {/* 顶部标题与状态操作栏 */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator
                status={
                  isHubConnected || isPaired
                    ? 'connected'
                    : isExpired
                      ? 'warning'
                      : 'idle'
                }
              />
              <span className="text-[14px] font-medium text-foreground">
                {isPaired
                  ? `VerdorHub · ${session?.clientName || session?.profile?.username || '已接入'}`
                  : isExpired
                    ? 'VerdorHub 接入凭据已失效'
                    : 'VerdorHub 加密中继'}
              </span>
              {isPaired && session?.profile?.username ? (
                <Badge data-slot="hub-card-paired-badge" variant="default">
                  <ShieldCheck className="size-3" strokeWidth={1.75} />
                  <span>
                    {session.profile.username} ·{' '}
                    {session.authMode === 'daemon_token' ? '节点令牌' : 'OAuth2 授权'}
                  </span>
                </Badge>
              ) : isExpired ? (
                <Badge data-slot="hub-card-expired-badge" variant="amber">
                  <AlertTriangle className="size-3" strokeWidth={1.75} />
                  <span>需重新授权</span>
                </Badge>
              ) : null}
            </div>

            {isPaired && session ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                <code
                  data-slot="hub-card-url"
                  className="select-text truncate font-mono text-[11.5px] text-foreground/90"
                >
                  {session.hubUrl}
                </code>
                <span className="inline-flex items-center gap-1 tabular">
                  <Laptop className="size-3" strokeWidth={1.75} />
                  <span>
                    在线设备 {onlineNodeCount} / 共 {nodes.length} 台
                  </span>
                </span>
              </div>
            ) : (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {loading
                  ? '正在检查 VerdorHub 接入状态…'
                  : hasPersistentLocalDaemon
                    ? '检测到本机后台服务在线。粘贴 Hub 节点配对链接完成绑定后，本机将持有长期节点令牌，并可直接远程控制名下其他设备，无需重复 OAuth2 登录。'
                    : '当前为纯控制端模式（未运行本机长期后台服务）。请使用 VerdorHub 账号 OAuth2 登录后加密访问您的在线节点。'}
              </p>
            )}
          </div>

          {isPaired ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <AsyncActionButton
                variant="outline"
                size="sm"
                data-slot="hub-card-refresh-btn"
                loading={loading}
                loadingText="刷新中…"
                onClick={loadHubState}
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
                <span>刷新</span>
              </AsyncActionButton>
              <AsyncActionButton
                variant="ghost"
                size="sm"
                data-slot="hub-card-unpair-btn"
                loading={unpairing}
                loadingText="解除中…"
                onClick={handleUnpair}
                className="text-muted-foreground hover:text-destructive"
              >
                <Unlink className="size-3.5" strokeWidth={1.75} />
                <span>解除配对</span>
              </AsyncActionButton>
            </div>
          ) : null}
        </div>

        {/* 授权失效或吊销提示 */}
        {isExpired && session?.expiredReason ? (
          <div
            role="alert"
            data-slot="hub-card-expired-banner"
            className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3 py-2.5 text-[12px] leading-relaxed text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" strokeWidth={1.75} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div>{session.expiredReason}</div>
              {session.hubUrl ? (
                <div className="text-[11.5px] text-muted-foreground">
                  原服务地址：
                  <code className="select-text font-mono text-foreground">{session.hubUrl}</code>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* 错误反馈区 */}
        {actionError ? (
          <div
            role="alert"
            data-slot="hub-card-error"
            className="mt-3 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            {actionError}
          </div>
        ) : null}

        {/* 主体区：未接入表单（宿主机节点配对 OR 纯控制端 OAuth2） / 已接入设备列表 */}
        {!isPaired ? (
          hasPersistentLocalDaemon ? (
            <div data-slot="hub-pairing-form" className="mt-3.5 space-y-3 border-t border-border pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-foreground">
                  {manualMode ? '手动填写 Hub 地址与节点配对密钥' : '粘贴节点一次性配对链接'}
                </span>
                <button
                  type="button"
                  data-slot="hub-manual-toggle"
                  onClick={() => {
                    setManualMode((prev) => !prev);
                    setActionError(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11.5px] text-primary tx-fast cursor-pointer hover:underline"
                >
                  <KeyRound className="size-3" strokeWidth={1.75} />
                  <span>{manualMode ? '改用粘贴完整配对链接' : '分别填写地址与密钥'}</span>
                </button>
              </div>

              {manualMode ? (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-[11.5px] text-muted-foreground">Hub 服务地址</label>
                    <input
                      type="url"
                      data-slot="hub-manual-url-input"
                      value={manualHubUrl}
                      onChange={(e) => {
                        setManualHubUrl(e.target.value);
                        setActionError(null);
                      }}
                      placeholder="https://hub.example.com"
                      className={cn(REMOTE_INPUT_CLASS, 'select-text font-mono text-[12.5px]')}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] text-muted-foreground">节点配对密钥</label>
                    <input
                      type="text"
                      data-slot="hub-manual-key-input"
                      value={manualPairingKey}
                      onChange={(e) => {
                        setManualPairingKey(e.target.value);
                        setActionError(null);
                      }}
                      placeholder="vhubn_..."
                      className={cn(REMOTE_INPUT_CLASS, 'select-text font-mono text-[12.5px]')}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="relative">
                    <Link2
                      className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                    <input
                      type="text"
                      data-slot="hub-pairing-input"
                      value={pairingLinkInput}
                      onChange={(e) => {
                        setPairingLinkInput(e.target.value);
                        setActionError(null);
                      }}
                      placeholder="粘贴节点配对链接，例如 https://hub.example.com/#vhubn_..."
                      aria-label="VerdorHub 节点一次性配对链接"
                      className={cn(REMOTE_INPUT_CLASS, 'select-text pl-8 font-mono text-[12.5px]')}
                    />
                  </div>
                </div>
              )}

              {/* 链接解析预览或格式提示 */}
              {!parsedPreview.empty ? (
                parsedPreview.ok ? (
                  <div
                    data-slot="hub-pairing-preview"
                    className="flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/8 px-2.5 py-1.5 text-[11.5px] text-foreground"
                  >
                    <CheckCircle2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                    <span className="truncate">
                      已识别服务地址：
                      <code className="select-text font-mono">{parsedPreview.parsed.hubUrl}</code>
                    </span>
                  </div>
                ) : (
                  <div
                    data-slot="hub-pairing-hint"
                    className="text-[11.5px] text-destructive"
                  >
                    {parsedPreview.error}
                  </div>
                )
              ) : null}

              {/* 可选节点备注 + 兑换并接入按钮 */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  data-slot="hub-client-name-input"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="本机节点名称（可选，如：家里 Mac Studio）"
                  aria-label="本机节点名称"
                  className={cn(REMOTE_INPUT_CLASS, 'select-text flex-1')}
                />
                <AsyncActionButton
                  variant="default"
                  size="sm"
                  data-slot="hub-pair-submit-btn"
                  disabled={!parsedPreview.ok || pairing}
                  loading={pairing}
                  loadingText="兑换令牌并接入中…"
                  onClick={handlePairSubmit}
                  className="h-9 shrink-0 px-4"
                >
                  <span>接入节点并启用远程</span>
                </AsyncActionButton>
              </div>
            </div>
          ) : (
            <div data-slot="hub-oauth-form" className="mt-3.5 space-y-3 border-t border-border pt-3.5">
              <div className="text-[12px] font-medium text-foreground">
                OAuth2 账号登录（纯控制端）
              </div>
              <div className="space-y-2">
                <input
                  type="url"
                  data-slot="hub-oauth-url-input"
                  value={oauthHubUrl}
                  onChange={(e) => {
                    setOAuthHubUrl(e.target.value);
                    setActionError(null);
                  }}
                  placeholder="填写 Hub 服务地址，例如 https://hub.example.com"
                  aria-label="VerdorHub 服务地址"
                  className={cn(REMOTE_INPUT_CLASS, 'select-text font-mono text-[12.5px]')}
                />

                {!oauthUrlPreview.empty ? (
                  oauthUrlPreview.ok ? (
                    <div
                      data-slot="hub-oauth-preview"
                      className="flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/8 px-2.5 py-1.5 text-[11.5px] text-foreground"
                    >
                      <CheckCircle2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                      <span className="truncate">
                        将前往授权中心：
                        <code className="select-text font-mono">{oauthUrlPreview.hubUrl}</code>
                      </span>
                    </div>
                  ) : (
                    <div data-slot="hub-oauth-hint" className="text-[11.5px] text-destructive">
                      {oauthUrlPreview.error}
                    </div>
                  )
                ) : null}

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    data-slot="hub-oauth-device-name-input"
                    value={oauthDeviceName}
                    onChange={(e) => setOAuthDeviceName(e.target.value)}
                    placeholder="当前控制端备注（可选，如：出差轻薄本）"
                    aria-label="控制端设备备注"
                    className={cn(REMOTE_INPUT_CLASS, 'select-text flex-1')}
                  />
                  <AsyncActionButton
                    variant="default"
                    size="sm"
                    data-slot="hub-oauth-login-btn"
                    disabled={!oauthUrlPreview.ok || oauthLoggingIn}
                    loading={oauthLoggingIn}
                    loadingText="等待浏览器授权…"
                    onClick={handleOAuthLogin}
                    className="h-9 shrink-0 px-4"
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                    <span>通过 OAuth2 登录</span>
                  </AsyncActionButton>
                </div>
              </div>
            </div>
          )
        ) : (
          <div data-slot="hub-nodes-list" className="mt-3.5 space-y-2 border-t border-border pt-3.5">
            {nodes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-background/50 px-3.5 py-4 text-center text-[12.5px] text-muted-foreground">
                {loading
                  ? '正在读取可用设备…'
                  : '当前 Hub 账号下暂无已登记设备，请先在目标电脑启动幽篁服务并接入该 Hub。'}
              </div>
            ) : (
              nodes.map((node) => {
                const isCurrent = isHubConnected && activeNodeId === node.daemonId;
                const isConnecting = connectingDaemonId === node.daemonId;
                return (
                  <div
                    key={node.daemonId}
                    data-slot={`hub-node-item-${node.daemonId}`}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 tx-fast',
                      isCurrent
                        ? 'border-primary/45 bg-primary/6'
                        : 'border-border bg-background/60',
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusIndicator
                          status={node.online ? 'connected' : 'idle'}
                          size="sm"
                        />
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {node.hostname || node.daemonId}
                        </span>
                        <Badge variant={node.online ? 'default' : 'muted'}>
                          {node.online ? '在线' : '离线'}
                        </Badge>
                        {isCurrent ? <Badge variant="default">当前工作台</Badge> : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
                        {node.osArch ? <span>{node.osArch}</span> : null}
                        {node.pubKeyFingerprint ? (
                          <span className="inline-flex items-center gap-1">
                            <span>指纹</span>
                            <code
                              data-slot={`hub-node-fingerprint-${node.daemonId}`}
                              className="select-text rounded-xs border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                            >
                              {node.pubKeyFingerprint}
                            </code>
                          </span>
                        ) : null}
                        {node.trustStatus === 'trusted' ? (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <ShieldCheck className="size-3" strokeWidth={1.75} />
                            <span>已确认指纹</span>
                          </span>
                        ) : node.trustStatus === 'mismatch' ? (
                          <span className="inline-flex items-center gap-1 text-destructive">
                            <ShieldAlert className="size-3" strokeWidth={1.75} />
                            <span>指纹已变更</span>
                          </span>
                        ) : (
                          <span>首次连接将记录指纹</span>
                        )}
                        {!node.online && node.lastSeenUnixMs > 0 ? (
                          <span>最近在线：{formatHubTimestamp(node.lastSeenUnixMs)}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <AsyncActionButton
                        variant={isCurrent ? 'secondary' : 'default'}
                        size="sm"
                        data-slot={`hub-node-connect-btn-${node.daemonId}`}
                        disabled={!node.online || Boolean(connectingDaemonId)}
                        loading={isConnecting}
                        loadingText="连接中…"
                        onClick={() => handleConnectNode(node)}
                      >
                        <span>{isCurrent ? '重新连接' : '连接工作台'}</span>
                      </AsyncActionButton>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 设备身份指纹变更阻断确认弹窗 */}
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
    </>
  );
};
HubAccountCard.displayName = 'HubAccountCard';
