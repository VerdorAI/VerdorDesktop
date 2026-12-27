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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Laptop,
  Link2,
  Network,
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
import { openLocalProxySettings } from '@/features/settings/settingsTargetNode';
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

function getDaemonRelayBadgeMeta(
  state: HubDaemonRelayState | undefined,
  t: (key: string) => string,
): RelayStatusBadgeMeta | null {
  switch (state) {
    case 'connected':
      return { label: t('connection.hub.relayState.connected'), variant: 'default' };
    case 'connecting':
      return { label: t('connection.hub.relayState.connecting'), variant: 'muted' };
    case 'disconnected':
      return { label: t('connection.hub.relayState.disconnected'), variant: 'muted' };
    case 'revoked':
      return { label: t('connection.hub.relayState.revoked'), variant: 'amber' };
    case 'stopped':
      return { label: t('connection.hub.relayState.stopped'), variant: 'muted' };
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
  const { t } = useAppTranslation('nav');
  const { t: tSettings } = useAppTranslation('settings');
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
                error: formatHubErrorMessage(err, t('connection.hub.fetchNodesFailed')),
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
  }, [fetchSessionsList, reprobeLocalIfNeeded, t]);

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
        error: t('connection.hub.manualUrlRequired'),
      };
    }
    try {
      const parsed = parseHubPairingInput(raw, manualMode ? manualHubUrl.trim() : undefined);
      return { ok: true as const, parsed };
    } catch (err) {
      return {
        ok: false as const,
        empty: false as const,
        error: formatHubErrorMessage(err, t('connection.hub.invalidPairingLink')),
      };
    }
  }, [manualHubUrl, manualMode, manualPairingKey, pairingLinkInput, t]);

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
        error: formatHubErrorMessage(err, t('connection.hub.invalidOAuthUrl')),
      };
    }
  }, [oauthHubUrl, t]);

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
      setActionError(formatHubErrorMessage(err, t('connection.hub.oauthFailed')));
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
      setActionError(
        manualMode ? t('connection.hub.manualKeyRequired') : t('connection.hub.pairingLinkRequired'),
      );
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
      setActionError(formatHubErrorMessage(err, t('connection.hub.pairFailed')));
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
      setActionError(formatHubErrorMessage(err, t('connection.hub.unpairFailed')));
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
      setActionError(
        result.error ||
          t('connection.hub.connectNodeFailedNamed', { name: node.hostname || node.daemonId }),
      );
    } catch (err) {
      await loadHubState();
      setActionError(formatHubErrorMessage(err, t('connection.hub.connectNodeFailed')));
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
        setMismatchError(t('connection.hub.mismatchChangedAgain'));
        return;
      }
      setMismatchError(result.error || t('connection.hub.mismatchReconnectFailed'));
    } catch (err) {
      setMismatchError(formatHubErrorMessage(err, t('connection.hub.mismatchTrustFailed')));
    } finally {
      setMismatchReconnecting(false);
    }
  };

  const isHubConnected =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    /hub|relay|\u4e2d\u7ee7/i.test(connection.transportLabel);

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
                ? t('connection.hub.formTitleRebind')
                : manualMode
                  ? t('connection.hub.formTitleManual')
                  : t('connection.hub.formTitleLink')}
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                data-slot="hub-manual-toggle"
                onClick={() => {
                  setManualMode((prev) => !prev);
                  setActionError(null);
                }}
                className="inline-flex items-center gap-1 text-[11.5px] text-emphasis tx-fast cursor-pointer hover:underline"
              >
                <KeyRound className="size-3" strokeWidth={1.75} />
                <span>
                  {manualMode
                    ? t('connection.hub.toggleUseFullLink')
                    : t('connection.hub.toggleUseManual')}
                </span>
              </button>
              {options.onCancel ? (
                <button
                  type="button"
                  onClick={options.onCancel}
                  className="text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                >
                  {t('connection.hub.cancel')}
                </button>
              ) : null}
            </div>
          </div>

          {manualMode ? (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[11.5px] text-muted-foreground">
                  {t('connection.hub.hubUrlLabel')}
                </label>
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
                <label className="text-[11.5px] text-muted-foreground">
                  {t('connection.hub.pairingKeyLabel')}
                </label>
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
                  placeholder={t('connection.hub.pairingInputPlaceholder')}
                  aria-label={t('connection.hub.pairingInputAria')}
                  className={cn(REMOTE_INPUT_CLASS, 'select-text pl-8 font-mono text-[12.5px]')}
                />
              </div>
            </div>
          )}

          {!parsedPreview.empty ? (
            parsedPreview.ok ? (
              <div
                data-slot="hub-pairing-preview"
                className="flex items-center gap-1.5 rounded-md border border-emphasis/30 bg-emphasis/8 px-2.5 py-1.5 text-[11.5px] text-foreground"
              >
                <CheckCircle2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                <span className="truncate">
                  {t('connection.hub.recognizedServiceUrl')}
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
              placeholder={t('connection.hub.clientNamePlaceholder')}
              aria-label={t('connection.hub.clientNameAria')}
              className={cn(REMOTE_INPUT_CLASS, 'select-text flex-1')}
            />
            <AsyncActionButton
              variant="default"
              size="sm"
              data-slot="hub-pair-submit-btn"
              disabled={!parsedPreview.ok || pairing}
              loading={pairing}
              loadingText={t('connection.hub.pairingLoading')}
              onClick={() => handlePairSubmit(options.replaceHubUrl)}
              className="h-9 shrink-0 px-4"
            >
              <span>
                {isRebind
                  ? t('connection.hub.confirmRebind')
                  : t('connection.hub.pairAndEnableRemote')}
              </span>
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
            {isRebind ? t('connection.hub.oauthTitleRebind') : t('connection.hub.oauthTitleNew')}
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
                className="text-[11.5px] text-emphasis tx-fast cursor-pointer hover:underline"
              >
                {t('connection.hub.switchToPairLink')}
              </button>
            ) : capabilities.canProbeLocalDaemon ? (
              <button
                type="button"
                data-slot="hub-reprobe-local-btn"
                disabled={probingLocal}
                onClick={() => void probeLocalDaemon().catch(() => {})}
                className="inline-flex items-center gap-1 text-[11.5px] text-emphasis tx-fast cursor-pointer hover:underline disabled:opacity-60"
              >
                <RotateCw
                  className={cn('size-3', probingLocal && 'animate-spin')}
                  strokeWidth={1.75}
                />
                <span>
                  {probingLocal
                    ? t('connection.hub.probingLocal')
                    : t('connection.hub.reprobeLocal')}
                </span>
              </button>
            ) : null}
            {options.onCancel ? (
              <button
                type="button"
                onClick={options.onCancel}
                className="text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
              >
                {t('connection.hub.cancel')}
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
            placeholder={t('connection.hub.oauthUrlPlaceholder')}
            aria-label={t('connection.hub.oauthUrlAria')}
            className={cn(REMOTE_INPUT_CLASS, 'select-text font-mono text-[12.5px]')}
          />

          {!oauthUrlPreview.empty ? (
            oauthUrlPreview.ok ? (
              <div
                data-slot="hub-oauth-preview"
                className="flex items-center gap-1.5 rounded-md border border-emphasis/30 bg-emphasis/8 px-2.5 py-1.5 text-[11.5px] text-foreground"
              >
                <CheckCircle2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                <span className="truncate">
                  {t('connection.hub.oauthRedirectHint')}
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
              placeholder={t('connection.hub.oauthDevicePlaceholder')}
              aria-label={t('connection.hub.oauthDeviceAria')}
              className={cn(REMOTE_INPUT_CLASS, 'select-text flex-1')}
            />
            <AsyncActionButton
              variant="default"
              size="sm"
              data-slot="hub-oauth-login-btn"
              disabled={!oauthUrlPreview.ok || oauthLoggingIn}
              loading={oauthLoggingIn}
              loadingText={t('connection.hub.oauthLoading')}
              onClick={() => handleOAuthLogin(options.replaceHubUrl)}
              className="h-9 shrink-0 px-4"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
              <span>
                {isRebind ? t('connection.hub.oauthRebindBtn') : t('connection.hub.oauthLoginBtn')}
              </span>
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
        ? t('connection.hub.headerMulti', { count: sessions.length })
        : !isHubEntryInvalid(singleSession!)
          ? t('connection.hub.headerConnected', {
              name:
                singleSession!.clientName ||
                singleSession!.profile?.username ||
                t('connection.hub.headerConnectedFallback'),
            })
          : t('connection.hub.headerExpired');

  return (
    <>
      <div
        data-slot="hub-account-card"
        className={cn(
          'rounded-lg border bg-card p-4 tx-fast select-none',
          isHubConnected || pairedCount > 0 ? 'border-emphasis/40' : 'border-border',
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
                  <span>{t('connection.hub.onlineDevicesBadge', { count: totalOnlineNodes })}</span>
                </Badge>
              ) : null}
            </div>

            {sessions.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {loading
                  ? t('connection.hub.checkingStatus')
                  : hasPersistentLocalDaemon
                    ? t('connection.hub.descWithLocalDaemon')
                    : t('connection.hub.descControllerOnly')}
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
                  <span>
                    {probingLocal
                      ? t('connection.hub.probingShort')
                      : t('connection.hub.reprobeLocal')}
                  </span>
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
                <span>
                  {showAddForm ? t('connection.hub.collapseAdd') : t('connection.hub.addHub')}
                </span>
              </Button>
              <AsyncActionButton
                variant="outline"
                size="sm"
                data-slot="hub-card-refresh-btn"
                loading={loading}
                loadingText={t('connection.hub.refreshing')}
                onClick={loadHubState}
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
                <span>{t('connection.hub.refresh')}</span>
              </AsyncActionButton>
            </div>
          ) : null}
        </div>

        {/* 卡片级全局操作错误提示 */}
        {actionError ? (
          <div
            role="alert"
            data-slot="hub-card-error"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            <span className="min-w-0 flex-1">{presentError(actionError).message}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="hub-card-configure-proxy-btn"
              onClick={openLocalProxySettings}
              className="h-6 shrink-0 gap-1 px-2 text-[11.5px] text-foreground"
            >
              <Network className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{tSettings('sections.proxy.configureProxyAction')}</span>
            </Button>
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
              const relayBadge = getDaemonRelayBadgeMeta(entry.daemonRelayState, t);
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
                              {entry.authMode === 'daemon_token'
                                ? t('connection.hub.authModeDaemonToken')
                                : t('connection.hub.authModeOAuth')}
                            </span>
                          </Badge>
                        ) : (
                          <Badge data-slot="hub-card-expired-badge" variant="amber">
                            <AlertTriangle className="size-3" strokeWidth={1.75} />
                            <span>{t('connection.hub.connectionExpiredBadge')}</span>
                          </Badge>
                        )}
                        {relayBadge ? (
                          <Badge
                            data-slot="hub-entry-relay-status"
                            variant={relayBadge.variant}
                          >
                            <span>
                              {t('connection.hub.localDaemonRelayLabel', {
                                status: relayBadge.label,
                              })}
                            </span>
                          </Badge>
                        ) : null}
                      </div>

                      {!entryInvalid ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1 tabular">
                            <Laptop className="size-3" strokeWidth={1.75} />
                            <span>
                              {t('connection.hub.onlineCountSummary', {
                                online: entryOnlineCount,
                                total: entryNodes.length,
                              })}
                            </span>
                          </span>
                          {entry.daemonTokenPrefix ? (
                            <span className="font-mono text-[11px] text-muted-foreground/80">
                              {t('connection.hub.tokenPrefixLabel', {
                                prefix: entry.daemonTokenPrefix,
                              })}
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
                        <span>
                          {isRebindingThis
                            ? t('connection.hub.collapseRebind')
                            : t('connection.hub.rebind')}
                        </span>
                      </Button>

                      <AsyncActionButton
                        variant="ghost"
                        size="sm"
                        data-slot={unpairSlot}
                        data-hub-url={entry.hubUrl}
                        loading={isUnpairingThis}
                        loadingText={t('connection.hub.unpairing')}
                        disabled={Boolean(unpairingHubUrl)}
                        onClick={() => handleUnpair(entry.hubUrl)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Unlink className="size-3.5" strokeWidth={1.75} />
                        <span>{t('connection.hub.unpair')}</span>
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
                          {entry.expiredReason || t('connection.hub.expiredFallbackReason')}
                        </div>
                        <div className="text-[11.5px] text-muted-foreground">
                          {t('connection.hub.originalServiceUrl')}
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
                          {t('connection.hub.daemonOnlyHint')}
                        </div>
                      ) : entryNodes.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border bg-background/50 px-3.5 py-3.5 text-center text-[12px] text-muted-foreground">
                          {loading
                            ? t('connection.hub.loadingDevices')
                            : entryError
                              ? t('connection.hub.devicesUnavailable')
                              : t('connection.hub.noDevicesRegistered')}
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
                                  ? 'border-emphasis/45 bg-emphasis/6'
                                  : 'border-border bg-background/60',
                              )}
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusIndicator
                                    status={
                                      isCurrent && connection.reconnecting
                                        ? 'connecting'
                                        : node.online
                                          ? 'connected'
                                          : 'idle'
                                    }
                                    size="sm"
                                  />
                                  <span className="truncate text-[13px] font-medium text-foreground">
                                    {node.hostname || node.daemonId}
                                  </span>
                                  <Badge variant={node.online ? 'default' : 'muted'}>
                                    {node.online
                                      ? t('connection.hub.online')
                                      : t('connection.hub.offline')}
                                  </Badge>
                                  {isCurrent ? (
                                    <Badge variant="default">
                                      {t('connection.hub.currentWorkbench')}
                                    </Badge>
                                  ) : null}
                                  {isCurrent && connection.reconnecting ? (
                                    <Badge
                                      data-slot={`hub-node-reconnecting-${node.daemonId}`}
                                      variant="amber"
                                    >
                                      {t('connection.hub.reconnectingBadge')}
                                    </Badge>
                                  ) : isCurrent && typeof connection.latencyMs === 'number' ? (
                                    <span
                                      data-slot={`hub-node-latency-${node.daemonId}`}
                                      className="font-mono text-[11px] tabular-nums text-muted-foreground"
                                    >
                                      {t('connection.hub.latencyMs', {
                                        ms: connection.latencyMs,
                                      })}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
                                  {node.osArch ? <span>{node.osArch}</span> : null}
                                  {node.pubKeyFingerprint ? (
                                    <span className="inline-flex items-center gap-1">
                                      <span>{t('connection.hub.fingerprint')}</span>
                                      <code
                                        data-slot={`hub-node-fingerprint-${node.daemonId}`}
                                        className="select-text rounded-xs border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                                      >
                                        {node.pubKeyFingerprint}
                                      </code>
                                    </span>
                                  ) : null}
                                  {node.trustStatus === 'trusted' ? (
                                    <span className="inline-flex items-center gap-1 text-emphasis">
                                      <ShieldCheck className="size-3" strokeWidth={1.75} />
                                      <span>{t('connection.hub.fingerprintTrusted')}</span>
                                    </span>
                                  ) : node.trustStatus === 'mismatch' ? (
                                    <span className="inline-flex items-center gap-1 text-destructive">
                                      <ShieldAlert className="size-3" strokeWidth={1.75} />
                                      <span>{t('connection.hub.fingerprintMismatch')}</span>
                                    </span>
                                  ) : (
                                    <span>{t('connection.hub.fingerprintFirstTime')}</span>
                                  )}
                                  {!node.online && node.lastSeenUnixMs > 0 ? (
                                    <span>
                                      {t('connection.hub.lastSeen', {
                                        time: formatHubTimestamp(node.lastSeenUnixMs),
                                      })}
                                    </span>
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
                                  loadingText={t('connection.hub.connecting')}
                                  onClick={() => handleConnectNode(node, entry.hubUrl)}
                                >
                                  <span>
                                    {isCurrent
                                      ? t('connection.hub.reconnect')
                                      : t('connection.hub.connectWorkbench')}
                                  </span>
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
