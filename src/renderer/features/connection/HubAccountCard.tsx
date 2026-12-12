/**
 * `[Renderer]` VerdorHub 多服务并行接入、实时中继状态对齐与设备安全连接卡片。
 *
 * @remarks
 * 支持单机同时接入多个 VerdorHub 服务：
 * - **多 Hub 并行与实时状态**：融合本机后台服务的实时中继状态（`已连接` / `连接中` / `连接断开` /
 *   `令牌已被吊销` / `已停用`），单 Hub 失效或拉取设备报错绝不阻塞其他健康 Hub 与操作入口；
 * - **一键重新配对替换与独立解绑**：每个 Hub 条目均常驻「重新配对替换」与「解除绑定」，支持原位或
 *   跨地址原子替换凭证，并按需精准解绑指定 Hub；
 * - **自动重探本机服务**：挂载、点击刷新或外部信号变更时自动重探本机后台服务，不再因首次探空锁死。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Laptop,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import type {
  HubDaemonRelayState,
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
// 导出属性契约与内部辅助函数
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

interface RelayStatusBadgeMeta {
  readonly label: string;
  readonly variant: 'default' | 'muted' | 'amber';
}

function getDaemonRelayBadgeMeta(state?: HubDaemonRelayState): RelayStatusBadgeMeta | null {
  switch (state) {
    case 'connected':
      return { label: '已连接', variant: 'default' };
    case 'connecting':
      return { label: '连接中', variant: 'muted' };
    case 'disconnected':
      return { label: '连接断开', variant: 'muted' };
    case 'revoked':
      return { label: '令牌已被吊销', variant: 'amber' };
    case 'stopped':
      return { label: '已停用', variant: 'muted' };
    default:
      return null;
  }
}

function isHubEntryInvalid(entry: HubSessionSummary): boolean {
  return (
    !entry.paired ||
    entry.status === 'expired' ||
    entry.daemonRelayState === 'revoked'
  );
}

// ==============================
// 导出 Hub 多服务接入与设备连接卡片组件
// ==============================

/**
 * `[Renderer]` VerdorHub 多服务并行配对接入、设备目录与安全中继连接卡片。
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
  const storeHubRefreshSignal = useConnectionStore((s) => s.hubRefreshSignal);
  const pendingDeepLinkDraft = useConnectionStore((s) => s.pendingDeepLinkDraft);
  const consumePendingDeepLinkDraft = useConnectionStore((s) => s.consumePendingDeepLinkDraft);
  const capabilities = getPlatformCapabilities();

  const [sessions, setSessions] = React.useState<HubSessionSummary[]>([]);
  const [nodesByHub, setNodesByHub] = React.useState<Record<string, HubNodeInfo[]>>({});
  const [hubErrors, setHubErrors] = React.useState<Record<string, string>>({});
  const [loading, setLoading] = React.useState(false);

  // 接入 / 替换表单共享状态（同一时刻至多展开一处表单）
  const [showAddForm, setShowAddForm] = React.useState(false);
  const [rebindingHubUrl, setRebindingHubUrl] = React.useState<string | null>(null);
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
  const [preferOAuthForm, setPreferOAuthForm] = React.useState(false);

  // 设备建连与解绑操作状态
  const [connectingKey, setConnectingKey] = React.useState<string | null>(null);
  const [unpairingHubUrl, setUnpairingHubUrl] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // 指纹变更高危阻断弹窗状态
  const [mismatchState, setMismatchState] = React.useState<{
    readonly mismatch: HubPubKeyMismatchDetail;
    readonly deviceName: string;
    readonly hubUrl?: string;
  } | null>(null);
  const [mismatchReconnecting, setMismatchReconnecting] = React.useState(false);
  const [mismatchError, setMismatchError] = React.useState<string | null>(null);

  const loadGenRef = React.useRef(0);
  const submitGenRef = React.useRef(0);
  const autoOpenedExpiredRef = React.useRef<string | null>(null);
  const deepLinkOpenedAddFormRef = React.useRef(false);

  const reprobeLocalIfNeeded = React.useCallback(() => {
    if (!capabilities.canProbeLocalDaemon) {
      return;
    }
    const storeState = useConnectionStore.getState();
    const persistentReady = Boolean(
      (storeState.probeResult?.alive && !storeState.probeResult.handshake?.ephemeral) ||
        (storeState.connection.mode === 'persistent' &&
          storeState.connection.status === 'connected' &&
          !storeState.connection.handshake?.ephemeral),
    );
    if (!persistentReady && !storeState.probingLocal) {
      void storeState.probeLocalDaemon().catch(() => {});
    }
  }, [capabilities.canProbeLocalDaemon]);

  const fetchSessionsList = React.useCallback(
    async (hub: NonNullable<ReturnType<typeof getVerdorClient>['hub']>) => {
      let nextSessions: HubSessionSummary[] = [];
      if (typeof hub.listSessions === 'function') {
        nextSessions = await hub.listSessions();
      }
      if (nextSessions.length === 0) {
        const fallbackSession = await hub.getSession();
        if (Array.isArray(fallbackSession.sessions) && fallbackSession.sessions.length > 0) {
          nextSessions = [...fallbackSession.sessions];
        } else if (fallbackSession.status !== 'unauthenticated') {
          nextSessions = [fallbackSession];
        }
      }
      return nextSessions;
    },
    [],
  );

  const loadHubState = React.useCallback(async () => {
    reprobeLocalIfNeeded();

    const hub = getVerdorClient().hub;
    if (!hub) {
      setSessions([]);
      setNodesByHub({});
      setHubErrors({});
      return;
    }

    const gen = ++loadGenRef.current;
    setLoading(true);
    try {
      const nextSessions = await fetchSessionsList(hub);
      if (loadGenRef.current !== gen) return;

      const nextNodesByHub: Record<string, HubNodeInfo[]> = {};
      const nextErrors: Record<string, string> = {};
      let resolvedSessions = nextSessions;

      const pairedEntries = nextSessions.filter(
        (item) => item.paired && item.hubUrl && !item.daemonOnly,
      );
      if (pairedEntries.length > 0) {
        const results = await Promise.all(
          pairedEntries.map(async (entry) => {
            try {
              const list = await hub.listMyNodes(entry.hubUrl);
              return {
                hubUrl: entry.hubUrl,
                ok: true as const,
                nodes: list.map((node) => ({ ...node, hubUrl: node.hubUrl || entry.hubUrl })),
              };
            } catch (err) {
              return {
                hubUrl: entry.hubUrl,
                ok: false as const,
                error: formatHubErrorMessage(err, '暂无法获取设备列表，请稍后重试。'),
              };
            }
          }),
        );
        if (loadGenRef.current !== gen) return;

        let hadError = false;
        for (const item of results) {
          if (item.ok) {
            nextNodesByHub[item.hubUrl] = item.nodes;
          } else {
            hadError = true;
            nextNodesByHub[item.hubUrl] = [];
            nextErrors[item.hubUrl] = item.error;
          }
        }

        if (hadError) {
          const refreshed = await fetchSessionsList(hub).catch(() => nextSessions);
          if (loadGenRef.current !== gen) return;
          resolvedSessions = refreshed;
        }
      }

      setSessions(resolvedSessions);
      setNodesByHub(nextNodesByHub);
      setHubErrors(nextErrors);

      // 当仅有单个失效 Hub 且未处于深链预填新增表单操作时，自动展开其替换表单以提供零点击修复入口
      if (
        resolvedSessions.length === 1 &&
        isHubEntryInvalid(resolvedSessions[0]) &&
        !deepLinkOpenedAddFormRef.current &&
        autoOpenedExpiredRef.current !== resolvedSessions[0].hubUrl
      ) {
        autoOpenedExpiredRef.current = resolvedSessions[0].hubUrl;
        setRebindingHubUrl(resolvedSessions[0].hubUrl);
        setShowAddForm(false);
      } else if (resolvedSessions.length === 0) {
        autoOpenedExpiredRef.current = null;
      }
    } catch {
      if (loadGenRef.current !== gen) return;
      setSessions([]);
      setNodesByHub({});
      setHubErrors({});
    } finally {
      if (loadGenRef.current === gen) {
        setLoading(false);
      }
    }
  }, [fetchSessionsList, reprobeLocalIfNeeded]);

  React.useEffect(() => {
    void loadHubState();
    return () => {
      loadGenRef.current += 1;
      submitGenRef.current += 1;
    };
  }, [loadHubState, refreshSignal, storeHubRefreshSignal]);

  // 消费来自 verdor://hub/login 或 verdor://connect?mode=hub 确认弹窗的瞬态预填草稿
  React.useEffect(() => {
    if (!pendingDeepLinkDraft) return;
    if (pendingDeepLinkDraft.kind === 'hub_login') {
      const draft = consumePendingDeepLinkDraft('hub_login');
      if (!draft) return;
      deepLinkOpenedAddFormRef.current = true;
      setOAuthHubUrl(draft.hubUrl);
      setPreferOAuthForm(true);
      setShowAddForm(true);
      setRebindingHubUrl(null);
      setActionError(null);
      return;
    }
    if (pendingDeepLinkDraft.kind === 'connect' && pendingDeepLinkDraft.mode === 'hub') {
      const draft = consumePendingDeepLinkDraft('connect');
      if (!draft) return;
      deepLinkOpenedAddFormRef.current = true;
      if (draft.endpoint) {
        setOAuthHubUrl(draft.endpoint);
      }
      if (draft.label) {
        setOAuthDeviceName(draft.label);
      }
      setPreferOAuthForm(true);
      setShowAddForm(true);
      setRebindingHubUrl(null);
      setActionError(null);
    }
  }, [consumePendingDeepLinkDraft, pendingDeepLinkDraft]);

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

  const resetFormInputs = () => {
    setPairingLinkInput('');
    setManualPairingKey('');
    setManualHubUrl('');
    setClientName('');
    setOAuthHubUrl('');
    setOAuthDeviceName('');
    setPreferOAuthForm(false);
    deepLinkOpenedAddFormRef.current = false;
  };

  const applySubmittedSessionResult = async (
    hub: NonNullable<ReturnType<typeof getVerdorClient>['hub']>,
    nextSession: HubSessionSummary,
    gen: number,
  ) => {
    if (submitGenRef.current !== gen) return;
    resetFormInputs();
    setShowAddForm(false);
    setRebindingHubUrl(null);

    if (Array.isArray(nextSession.sessions) && nextSession.sessions.length > 0) {
      await loadHubState();
      return;
    }

    if (nextSession.paired) {
      setSessions([nextSession]);
      const nextNodes = await hub.listMyNodes(nextSession.hubUrl).catch(() => []);
      if (submitGenRef.current !== gen) return;
      setNodesByHub({
        [nextSession.hubUrl]: nextNodes.map((n) => ({
          ...n,
          hubUrl: n.hubUrl || nextSession.hubUrl,
        })),
      });
      setHubErrors({});
      return;
    }

    await loadHubState();
  };

  const handleOAuthLogin = async (replaceHubUrl?: string) => {
    const hub = getVerdorClient().hub;
    if (!hub || oauthLoggingIn || !oauthUrlPreview.ok) return;

    setOAuthLoggingIn(true);
    setActionError(null);
    const gen = ++submitGenRef.current;

    try {
      const device = oauthDeviceName.trim() || undefined;
      const nextSession = replaceHubUrl
        ? await hub.loginWithOAuth(oauthUrlPreview.hubUrl, device, replaceHubUrl)
        : await hub.loginWithOAuth(oauthUrlPreview.hubUrl, device);
      if (submitGenRef.current !== gen) return;
      await applySubmittedSessionResult(hub, nextSession, gen);
    } catch (err) {
      if (submitGenRef.current !== gen) return;
      setActionError(formatHubErrorMessage(err, 'OAuth2 登录未完成或授权失败，请重试。'));
    } finally {
      if (submitGenRef.current === gen) {
        setOAuthLoggingIn(false);
      }
    }
  };

  const handlePairSubmit = async (replaceHubUrl?: string) => {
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
    const gen = ++submitGenRef.current;

    try {
      const label = clientName.trim() || undefined;
      const nextSession = replaceHubUrl
        ? await hub.pairWithLink(rawInput, label, fallbackUrl, replaceHubUrl)
        : await hub.pairWithLink(rawInput, label, fallbackUrl);
      if (submitGenRef.current !== gen) return;
      await applySubmittedSessionResult(hub, nextSession, gen);
    } catch (err) {
      if (submitGenRef.current !== gen) return;
      setActionError(formatHubErrorMessage(err, '配对接入失败，请确认链接未过期后重试。'));
    } finally {
      if (submitGenRef.current === gen) {
        setPairing(false);
      }
    }
  };

  const handleUnpair = async (targetHubUrl: string) => {
    const hub = getVerdorClient().hub;
    if (!hub || unpairingHubUrl) return;
    setUnpairingHubUrl(targetHubUrl);
    setActionError(null);
    try {
      await hub.unpair(targetHubUrl);
      if (rebindingHubUrl === targetHubUrl) {
        setRebindingHubUrl(null);
      }
      await loadHubState();
    } catch (err) {
      setActionError(formatHubErrorMessage(err, '解除绑定时遇到问题，请重试。'));
    } finally {
      setUnpairingHubUrl(null);
    }
  };

  const handleConnectNode = async (node: HubNodeInfo, entryHubUrl: string) => {
    const hub = getVerdorClient().hub;
    if (!hub || connectingKey) return;

    const targetHubUrl = node.hubUrl || entryHubUrl;
    const key = `${targetHubUrl}::${node.daemonId}`;
    setConnectingKey(key);
    setActionError(null);
    try {
      const result = await hub.connectNode(
        node.daemonId,
        targetHubUrl ? { hubUrl: targetHubUrl } : undefined,
      );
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
          hubUrl: targetHubUrl,
        });
        return;
      }
      await loadHubState();
      setActionError(result.error || `暂无法连接到设备「${node.hostname || node.daemonId}」`);
    } catch (err) {
      await loadHubState();
      setActionError(formatHubErrorMessage(err, '连接远端设备失败，请稍后重试。'));
    } finally {
      setConnectingKey(null);
    }
  };

  const handleConfirmTrustMismatch = async (mismatch: HubPubKeyMismatchDetail) => {
    const hub = getVerdorClient().hub;
    if (!hub) return;
    setMismatchReconnecting(true);
    setMismatchError(null);
    const targetHubUrl = mismatch.hubUrl || mismatchState?.hubUrl;
    try {
      const result = await hub.connectNode(mismatch.daemonId, {
        ...(targetHubUrl ? { hubUrl: targetHubUrl } : {}),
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
          hubUrl: prev?.hubUrl || targetHubUrl,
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

  const pairedCount = React.useMemo(
    () => sessions.filter((item) => !isHubEntryInvalid(item)).length,
    [sessions],
  );
  const hasExpiredEntry = React.useMemo(
    () => sessions.some((item) => isHubEntryInvalid(item)),
    [sessions],
  );
  const totalOnlineNodes = React.useMemo(
    () =>
      Object.values(nodesByHub)
        .flat()
        .filter((item) => item.online).length,
    [nodesByHub],
  );

  // 渲染接入或原位/跨地址替换表单（宿主机节点配对 OR 纯控制端 OAuth2）
  const renderHubConnectForm = (options: {
    readonly replaceHubUrl?: string;
    readonly onCancel?: () => void;
  }) => {
    const isRebind = Boolean(options.replaceHubUrl);
    const usePairingForm = hasPersistentLocalDaemon && !preferOAuthForm;
    const slotName = isRebind
      ? 'hub-rebind-form'
      : usePairingForm
        ? 'hub-pairing-form'
        : 'hub-oauth-form';

    if (usePairingForm) {
      return (
        <div
          data-slot={slotName}
          className="mt-3.5 space-y-3 border-t border-border pt-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-foreground">
              {isRebind
                ? '重新配对替换当前 Hub 服务'
                : manualMode
                  ? '手动填写 Hub 地址与节点配对密钥'
                  : '粘贴节点一次性配对链接'}
            </span>
            <div className="flex items-center gap-3">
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
              {options.onCancel ? (
                <button
                  type="button"
                  onClick={options.onCancel}
                  className="text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                >
                  取消
                </button>
              ) : null}
            </div>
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
              <div data-slot="hub-pairing-hint" className="text-[11.5px] text-destructive">
                {parsedPreview.error}
              </div>
            )
          ) : null}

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
              onClick={() => handlePairSubmit(options.replaceHubUrl)}
              className="h-9 shrink-0 px-4"
            >
              <span>{isRebind ? '确认替换接入' : '接入节点并启用远程'}</span>
            </AsyncActionButton>
          </div>
        </div>
      );
    }

    return (
      <div
        data-slot={slotName}
        className="mt-3.5 space-y-3 border-t border-border pt-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-foreground">
            {isRebind ? '重新通过 OAuth2 授权替换当前 Hub' : 'OAuth2 账号登录（纯控制端）'}
          </span>
          <div className="flex items-center gap-3">
            {hasPersistentLocalDaemon && preferOAuthForm ? (
              <button
                type="button"
                data-slot="hub-switch-to-pair-btn"
                onClick={() => {
                  setPreferOAuthForm(false);
                  setActionError(null);
                }}
                className="text-[11.5px] text-primary tx-fast cursor-pointer hover:underline"
              >
                改用节点配对链接
              </button>
            ) : capabilities.canProbeLocalDaemon ? (
              <button
                type="button"
                data-slot="hub-reprobe-local-btn"
                disabled={probingLocal}
                onClick={() => void probeLocalDaemon().catch(() => {})}
                className="inline-flex items-center gap-1 text-[11.5px] text-primary tx-fast cursor-pointer hover:underline disabled:opacity-60"
              >
                <RotateCw
                  className={cn('size-3', probingLocal && 'animate-spin')}
                  strokeWidth={1.75}
                />
                <span>{probingLocal ? '正在检测本机服务…' : '重新检测本机服务'}</span>
              </button>
            ) : null}
            {options.onCancel ? (
              <button
                type="button"
                onClick={options.onCancel}
                className="text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
              >
                取消
              </button>
            ) : null}
          </div>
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
              onClick={() => handleOAuthLogin(options.replaceHubUrl)}
              className="h-9 shrink-0 px-4"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
              <span>{isRebind ? '重新通过 OAuth2 替换' : '通过 OAuth2 登录'}</span>
            </AsyncActionButton>
          </div>
        </div>
      </div>
    );
  };

  const singleSession = sessions.length === 1 ? sessions[0] : null;
  const headerTitle =
    sessions.length === 0
      ? 'VerdorHub'
      : sessions.length > 1
        ? `VerdorHub · 已接入 ${sessions.length} 个服务`
        : !isHubEntryInvalid(singleSession!)
          ? `VerdorHub · ${singleSession!.clientName || singleSession!.profile?.username || '已接入'}`
          : 'VerdorHub 接入凭据已失效';

  return (
    <>
      <div
        data-slot="hub-account-card"
        className={cn(
          'rounded-lg border bg-card p-4 tx-fast select-none',
          isHubConnected || pairedCount > 0 ? 'border-primary/40' : 'border-border',
          className,
        )}
      >
        {/* 顶部标题与全局操作栏 */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator
                status={
                  isHubConnected || pairedCount > 0
                    ? 'connected'
                    : hasExpiredEntry
                      ? 'warning'
                      : 'idle'
                }
              />
              <span className="text-[14px] font-medium text-foreground">{headerTitle}</span>
              {sessions.length > 1 ? (
                <Badge data-slot="hub-card-multi-badge" variant="default">
                  <span>在线 {totalOnlineNodes} 台设备</span>
                </Badge>
              ) : null}
            </div>

            {sessions.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {loading
                  ? '正在检查 VerdorHub 接入状态…'
                  : hasPersistentLocalDaemon
                    ? '检测到本机后台服务在线。粘贴 Hub 节点配对链接完成绑定后，本机将持有长期节点令牌，并可直接远程控制名下其他设备，无需重复 OAuth2 登录。'
                    : '当前为纯控制端模式（未检测到本机后台服务）。请使用 VerdorHub 账号 OAuth2 登录后加密访问您的在线节点。'}
              </p>
            ) : null}
          </div>

          {sessions.length >= 1 ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {capabilities.canProbeLocalDaemon && !hasPersistentLocalDaemon ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot="hub-reprobe-local-btn"
                  disabled={probingLocal}
                  onClick={() => void probeLocalDaemon().catch(() => {})}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <RotateCw
                    className={cn('size-3.5', probingLocal && 'animate-spin')}
                    strokeWidth={1.75}
                  />
                  <span>{probingLocal ? '检测中…' : '重新检测本机服务'}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant={showAddForm ? 'secondary' : 'outline'}
                size="sm"
                data-slot="hub-card-add-btn"
                onClick={() => {
                  setShowAddForm((prev) => {
                    const next = !prev;
                    if (next) {
                      setRebindingHubUrl(null);
                      resetFormInputs();
                    }
                    return next;
                  });
                  setActionError(null);
                }}
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
                <span>{showAddForm ? '收起添加' : '添加 Hub'}</span>
              </Button>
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
            </div>
          ) : null}
        </div>

        {/* 卡片级全局操作错误提示 */}
        {actionError ? (
          <div
            role="alert"
            data-slot="hub-card-error"
            className="mt-3 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            {presentError(actionError).message}
          </div>
        ) : null}

        {/* 添加另一个 Hub 表单（多 Hub 随时新增入口） */}
        {sessions.length >= 1 && showAddForm
          ? renderHubConnectForm({
              onCancel: () => {
                deepLinkOpenedAddFormRef.current = false;
                setShowAddForm(false);
                setActionError(null);
              },
            })
          : null}

        {/* 主体区：未接入时直接展示首次接入表单 / 已接入或失效态展示多 Hub 独立卡片列表 */}
        {sessions.length === 0 ? (
          renderHubConnectForm({})
        ) : (
          <div className="mt-3.5 space-y-3 border-t border-border pt-3.5">
            {sessions.map((entry) => {
              const entryInvalid = isHubEntryInvalid(entry);
              const entryNodes = nodesByHub[entry.hubUrl] ?? [];
              const entryOnlineCount = entryNodes.filter((n) => n.online).length;
              const relayBadge = getDaemonRelayBadgeMeta(entry.daemonRelayState);
              const entryError = hubErrors[entry.hubUrl];
              const isRebindingThis = rebindingHubUrl === entry.hubUrl;
              const isUnpairingThis = unpairingHubUrl === entry.hubUrl;
              const unpairSlot =
                sessions.length === 1 ? 'hub-card-unpair-btn' : 'hub-entry-unpair-btn';

              return (
                <div
                  key={entry.hubUrl}
                  data-slot="hub-entry-card"
                  className={cn(
                    'rounded-lg border p-3.5 tx-fast',
                    entryInvalid
                      ? 'border-amber-500/40 bg-amber-500/5'
                      : 'border-border bg-background/40',
                  )}
                >
                  {/* 单个 Hub 头部元信息与独立操作区 */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusIndicator
                          status={entryInvalid ? 'warning' : 'connected'}
                          size="sm"
                        />
                        <code
                          data-slot={sessions.length === 1 ? 'hub-card-url' : 'hub-entry-url'}
                          className="select-text truncate font-mono text-[12px] font-medium text-foreground"
                        >
                          {entry.hubUrl}
                        </code>
                        {entry.clientName ? (
                          <span className="text-[12px] text-muted-foreground">
                            · {entry.clientName}
                          </span>
                        ) : null}
                        {!entryInvalid ? (
                          <Badge data-slot="hub-card-paired-badge" variant="default">
                            <ShieldCheck className="size-3" strokeWidth={1.75} />
                            <span>
                              {entry.profile?.username ? `${entry.profile.username} · ` : ''}
                              {entry.authMode === 'daemon_token' ? '节点配对' : 'OAuth2 授权'}
                            </span>
                          </Badge>
                        ) : (
                          <Badge data-slot="hub-card-expired-badge" variant="amber">
                            <AlertTriangle className="size-3" strokeWidth={1.75} />
                            <span>连接已失效</span>
                          </Badge>
                        )}
                        {relayBadge ? (
                          <Badge
                            data-slot="hub-entry-relay-status"
                            variant={relayBadge.variant}
                          >
                            <span>本机后台：{relayBadge.label}</span>
                          </Badge>
                        ) : null}
                      </div>

                      {!entryInvalid ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1 tabular">
                            <Laptop className="size-3" strokeWidth={1.75} />
                            <span>
                              在线设备 {entryOnlineCount} / 共 {entryNodes.length} 台
                            </span>
                          </span>
                          {entry.daemonTokenPrefix ? (
                            <span className="font-mono text-[11px] text-muted-foreground/80">
                              凭证前缀：{entry.daemonTokenPrefix}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant={entryInvalid ? 'default' : 'outline'}
                        size="sm"
                        data-slot="hub-entry-rebind-btn"
                        onClick={() => {
                          const nextTarget =
                            rebindingHubUrl === entry.hubUrl ? null : entry.hubUrl;
                          setRebindingHubUrl(nextTarget);
                          setShowAddForm(false);
                          setActionError(null);
                          resetFormInputs();
                          if (nextTarget) {
                            setClientName(entry.clientName || '');
                            setOAuthHubUrl(entry.hubUrl);
                            setOAuthDeviceName(entry.clientName || '');
                          }
                        }}
                      >
                        <RefreshCw className="size-3.5" strokeWidth={1.75} />
                        <span>{isRebindingThis ? '收起替换' : '重新配对替换'}</span>
                      </Button>

                      <AsyncActionButton
                        variant="ghost"
                        size="sm"
                        data-slot={unpairSlot}
                        data-hub-url={entry.hubUrl}
                        loading={isUnpairingThis}
                        loadingText="解绑中…"
                        disabled={Boolean(unpairingHubUrl)}
                        onClick={() => handleUnpair(entry.hubUrl)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Unlink className="size-3.5" strokeWidth={1.75} />
                        <span>解除绑定</span>
                      </AsyncActionButton>
                    </div>
                  </div>

                  {/* 授权失效、令牌被吊销或单 Hub 拉取设备异常告警区 */}
                  {entryInvalid ? (
                    <div
                      role="alert"
                      data-slot="hub-card-expired-banner"
                      className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3 py-2.5 text-[12px] leading-relaxed text-foreground"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-amber-500"
                        strokeWidth={1.75}
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div>
                          {entry.expiredReason ||
                            '当前节点配对或授权已失效，请重新配对替换或解除绑定。'}
                        </div>
                        <div className="text-[11.5px] text-muted-foreground">
                          原服务地址：
                          <code className="select-text font-mono text-foreground">
                            {entry.hubUrl}
                          </code>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {entryError ? (
                    <div
                      role="alert"
                      data-slot="hub-entry-error"
                      className="mt-3 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
                    >
                      {presentError(entryError).message}
                    </div>
                  ) : null}

                  {/* 内联重新配对替换表单 */}
                  {isRebindingThis
                    ? renderHubConnectForm({
                        replaceHubUrl: entry.hubUrl,
                        onCancel: () => {
                          setRebindingHubUrl(null);
                          setActionError(null);
                        },
                      })
                    : null}

                  {/* 该 Hub 下属设备列表 */}
                  {!entryInvalid ? (
                    <div
                      data-slot="hub-nodes-list"
                      className="mt-3 space-y-2 border-t border-border/70 pt-3"
                    >
                      {entry.daemonOnly ? (
                        <div
                          data-slot="hub-entry-daemon-only-hint"
                          className="rounded-lg border border-dashed border-border bg-background/50 px-3.5 py-3.5 text-center text-[12px] leading-relaxed text-muted-foreground"
                        >
                          本机后台已接入该 Hub，当前桌面端未托管查询凭证；如需查看设备列表，可点击上方“重新配对替换”，或直接“解除绑定”。
                        </div>
                      ) : entryNodes.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border bg-background/50 px-3.5 py-3.5 text-center text-[12px] text-muted-foreground">
                          {loading
                            ? '正在读取可用设备…'
                            : entryError
                              ? '设备目录暂时不可用，您仍可随时重新配对替换、解除绑定或刷新重试。'
                              : '当前 Hub 账号下暂无已登记设备，请先在目标电脑启动幽篁服务并接入该 Hub。'}
                        </div>
                      ) : (
                        entryNodes.map((node) => {
                          const nodeKey = `${entry.hubUrl}::${node.daemonId}`;
                          const isCurrent = isHubConnected && activeNodeId === node.daemonId;
                          const isConnecting = connectingKey === nodeKey;
                          return (
                            <div
                              key={nodeKey}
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
                                  disabled={!node.online || Boolean(connectingKey)}
                                  loading={isConnecting}
                                  loadingText="连接中…"
                                  onClick={() => handleConnectNode(node, entry.hubUrl)}
                                >
                                  <span>{isCurrent ? '重新连接' : '连接工作台'}</span>
                                </AsyncActionButton>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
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
