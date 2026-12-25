/**
 * `[Renderer]` 跨路由常驻的 `verdor://` 魔术地址接收、安全确认弹窗排队与延迟跳转协调器。
 *
 * @remarks
 * 挂载于根组件 `App.tsx` 中，与 `AppRouterHost` 同级常驻（同时覆盖 `/connect` 与 `/nodes/$nodeId/*`）：
 * 1. 通过 `getVerdorClient().deepLink` 订阅热唤醒事件并执行冷启动 `takePending()` 拉取（绝不直访 `window.verdor`）；
 * 2. 将 `hub_pair` / `hub_login` / `connect` 排队送入 {@link DeepLinkConfirmDialog} 强制人工确认；
 * 3. 将 `session` / `artifact` 路由至对应工作台会话；若冷启动阶段尚未连上节点，自动暂存 60 秒 TTL，
 *    待 `connection.status === 'connected'` 后自动消费跳转一次并清除。
 */

import * as React from 'react';
import type { VerdorDeepLinkEvent } from '@shared/contracts/apis/deep-link';
import type { VerdorRouter } from '@/app/routes';
import { formatHubErrorMessage } from '@/features/hub';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import {
  hasAnyLiveDeviceInStore,
  useConnectionStore,
} from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  DeepLinkConfirmDialog,
  type ConfirmableDeepLinkEvent,
} from './DeepLinkConfirmDialog';

// ==============================
// 导出常量与属性契约
// ==============================

/** 未连接状态下暂存 `session` / `artifact` 待跳目标的最长等待时长（60 秒）。 */
export const PENDING_DEEP_LINK_NAV_TTL_MS = 60_000;

/** {@link DeepLinkCoordinator} 组件属性。 */
export interface DeepLinkCoordinatorProps {
  /** 应用集中式 TanStack Router 实例，用于跨路由安全导航。 */
  readonly router: VerdorRouter;
}

type NavigableDeepLinkEvent = Extract<
  VerdorDeepLinkEvent,
  { readonly kind: 'session' | 'artifact' }
>;

interface PendingNavigationTarget {
  readonly event: NavigableDeepLinkEvent;
  readonly expiresAtMs: number;
}

// 模块级冷启动深链事件缓冲与活跃分发句柄：
// 防止 React 19 StrictMode 双次挂载期间主进程 takePending() 出队后的异步回调因首次 cleanup 被丢弃。
let activeDeepLinkDispatcher: ((event: VerdorDeepLinkEvent) => void) | null = null;
const strictModePendingBuffer: VerdorDeepLinkEvent[] = [];
let pendingTakeInFlight: Promise<void> | null = null;

function deliverOrBufferDeepLinkEvents(events: readonly VerdorDeepLinkEvent[]): void {
  for (const evt of events) {
    if (activeDeepLinkDispatcher) {
      activeDeepLinkDispatcher(evt);
    } else {
      strictModePendingBuffer.push(evt);
    }
  }
}

function flushBufferedDeepLinkEvents(dispatcher: (event: VerdorDeepLinkEvent) => void): void {
  if (strictModePendingBuffer.length === 0) return;
  const drained = strictModePendingBuffer.splice(0, strictModePendingBuffer.length);
  for (const evt of drained) {
    dispatcher(evt);
  }
}

// ==============================
// 导出根级魔术地址协调器组件
// ==============================

/**
 * `[Renderer]` 全局 `verdor://` 魔术地址协调器与确认弹窗宿主。
 */
export const DeepLinkCoordinator: React.FC<DeepLinkCoordinatorProps> = ({ router }) => {
  const { t } = useAppTranslation('nav');
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const connectionMode = useConnectionStore((s) => s.connection.mode);
  const connectionEphemeral = useConnectionStore((s) => s.connection.handshake?.ephemeral);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const probeResult = useConnectionStore((s) => s.probeResult);

  const [confirmQueue, setConfirmQueue] = React.useState<ConfirmableDeepLinkEvent[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [dialogError, setDialogError] = React.useState<string | null>(null);
  const [pairConsumed, setPairConsumed] = React.useState(false);
  const [pendingNav, setPendingNav] = React.useState<PendingNavigationTarget | null>(null);
  const approvalScrollTimerRef = React.useRef<number | null>(null);

  const capabilities = getPlatformCapabilities();
  const hasPersistentLocalDaemon =
    capabilities.canProbeLocalDaemon &&
    Boolean(
      (probeResult?.alive && !probeResult.handshake?.ephemeral) ||
        (connectionMode === 'persistent' &&
          connectionStatus === 'connected' &&
          !connectionEphemeral),
    );

  const currentConfirmEvent = confirmQueue[0] ?? null;

  const executeNavigation = React.useCallback(
    async (event: NavigableDeepLinkEvent, resolvedNodeId: string) => {
      const store = useConnectionStore.getState();
      let targetNodeId = resolvedNodeId;

      if (event.nodeId && event.nodeId !== resolvedNodeId) {
        const matchedLive =
          store.devices.find((d) => d.deviceId === event.nodeId && d.status === 'connected') ||
          store.nodes.find((n) => n.nodeId === event.nodeId && n.status === 'connected');
        if (matchedLive) {
          targetNodeId = event.nodeId;
        } else {
          const knownDevice =
            store.devicesById[event.nodeId] ??
            store.devices.find((d) => d.deviceId === event.nodeId);
          if (knownDevice) {
            useUiStore
              .getState()
              .pushToast(
                t('connection.deepLink.connectingTargetDevice', {
                  name: knownDevice.alias || knownDevice.deviceId,
                }),
                'info',
              );
            try {
              const connected = await store.connectDevice(event.nodeId);
              if (connected && connected.status === 'connected') {
                targetNodeId = event.nodeId;
              } else {
                useUiStore.getState().pushToast(t('connection.deepLink.toastOtherDevice'), 'warning');
                void router.navigate({ to: '/connect' });
                return;
              }
            } catch {
              useUiStore.getState().pushToast(t('connection.deepLink.toastOtherDevice'), 'warning');
              void router.navigate({ to: '/connect' });
              return;
            }
          } else {
            useUiStore.getState().pushToast(t('connection.deepLink.toastOtherDevice'), 'warning');
            void router.navigate({ to: '/connect' });
            return;
          }
        }
      }

      if (event.kind === 'session') {
        void router.navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: targetNodeId, sessionId: event.sessionId },
        });
        if (event.approvalId) {
          useUiStore.getState().pushToast(t('connection.deepLink.toastApprovalOpened'), 'info');
          if (approvalScrollTimerRef.current !== null) {
            window.clearTimeout(approvalScrollTimerRef.current);
          }
          // 等待时间线渲染后尝试定位对应的审批卡片
          approvalScrollTimerRef.current = window.setTimeout(() => {
            approvalScrollTimerRef.current = null;
            const rawApprovalId = event.approvalId!;
            const escapedId =
              typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                ? CSS.escape(rawApprovalId)
                : rawApprovalId.replace(/["\\]/g, '\\$&');
            const targetEl = document.querySelector(
              `[data-approval-id="${escapedId}"], [data-slot="approval-dock"]`,
            );
            if (targetEl && typeof targetEl.scrollIntoView === 'function') {
              targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }, 350);
        }
        return;
      }

      if (event.sessionId) {
        void router.navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: targetNodeId, sessionId: event.sessionId },
        });
        useUiStore.getState().pushToast(t('connection.deepLink.toastArtifactSessionOpened'), 'info');
      } else if (event.artifactId) {
        void router.navigate({
          to: '/nodes/$nodeId/artifacts',
          params: { nodeId: targetNodeId },
          search: { artifact: event.artifactId },
        });
        useUiStore.getState().pushToast(t('connection.deepLink.toastArtifactOpened'), 'info');
      } else {
        void router.navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: targetNodeId },
        });
        useUiStore
          .getState()
          .pushToast(t('connection.deepLink.toastArtifactWorkbenchOpened'), 'info');
      }
    },
    [router, t],
  );

  const handleIncomingEvent = React.useCallback(
    (event: VerdorDeepLinkEvent) => {
      if (event.kind === 'rejected') {
        useUiStore.getState().pushToast(event.reason, 'warning');
        return;
      }

      if (
        event.kind === 'hub_pair' ||
        event.kind === 'direct_pair' ||
        event.kind === 'hub_login' ||
        event.kind === 'connect'
      ) {
        setConfirmQueue((prev) => {
          if (prev.some((item) => item.requestId === event.requestId)) {
            return prev;
          }
          return [...prev, event];
        });
        return;
      }

      // session / artifact 深链导航：已有在线节点立即路由（跨节点可并行建连），未连接暂存 60 秒等待连接完成
      const connStore = useConnectionStore.getState();
      const resolvedNodeId = connStore.getPreferredTargetNodeId() || connStore.activeNodeId;
      if (hasAnyLiveDeviceInStore(connStore) && resolvedNodeId) {
        void executeNavigation(event, resolvedNodeId);
      } else {
        setPendingNav({
          event,
          expiresAtMs: Date.now() + PENDING_DEEP_LINK_NAV_TTL_MS,
        });
      }
    },
    [executeNavigation],
  );

  // 订阅热唤醒推送 + 冷启动拉取主进程暂存队列（兼容 React StrictMode 双次挂载零丢包，纯 Web 端安全跳过）
  React.useEffect(() => {
    let client;
    try {
      client = getVerdorClient();
    } catch {
      return undefined;
    }
    const bridge = client.deepLink;
    if (!bridge) {
      return undefined;
    }

    activeDeepLinkDispatcher = handleIncomingEvent;
    flushBufferedDeepLinkEvents(handleIncomingEvent);

    const unsub = bridge.onDeepLink((event) => {
      deliverOrBufferDeepLinkEvents([event]);
    });

    if (!pendingTakeInFlight) {
      pendingTakeInFlight = bridge
        .takePending()
        .then((events) => {
          if (Array.isArray(events) && events.length > 0) {
            deliverOrBufferDeepLinkEvents(events);
          }
        })
        .catch(() => {
          // 忽略旧版桥接异常
        })
        .finally(() => {
          pendingTakeInFlight = null;
        });
    }

    return () => {
      if (activeDeepLinkDispatcher === handleIncomingEvent) {
        activeDeepLinkDispatcher = null;
      }
      unsub();
    };
  }, [handleIncomingEvent]);

  // 消费冷启动期间暂存的 session / artifact 待跳目标（超时自动作废）
  React.useEffect(() => {
    if (!pendingNav) return undefined;

    const remainingMs = pendingNav.expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      setPendingNav(null);
      return undefined;
    }

    const connStore = useConnectionStore.getState();
    const resolvedNodeId = connStore.getPreferredTargetNodeId() || activeNodeId;
    if ((connectionStatus === 'connected' || hasAnyLiveDeviceInStore(connStore)) && resolvedNodeId) {
      const toRun = pendingNav.event;
      setPendingNav(null);
      void executeNavigation(toRun, resolvedNodeId);
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setPendingNav(null);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [activeNodeId, connectionStatus, executeNavigation, pendingNav]);

  // 切换队列头弹窗时清空上次错误与状态；遇到 hub_pair 且尚未探测本机后台时静默探测一次
  React.useEffect(() => {
    setDialogError(null);
    setPairConsumed(false);
    setSubmitting(false);
    if (
      currentConfirmEvent?.kind === 'hub_pair' &&
      capabilities.canProbeLocalDaemon &&
      !useConnectionStore.getState().probeResult &&
      !useConnectionStore.getState().probingLocal
    ) {
      void useConnectionStore
        .getState()
        .probeLocalDaemon()
        .catch(() => {});
    }
  }, [capabilities.canProbeLocalDaemon, currentConfirmEvent?.kind, currentConfirmEvent?.requestId]);

  React.useEffect(
    () => () => {
      if (approvalScrollTimerRef.current !== null) {
        window.clearTimeout(approvalScrollTimerRef.current);
        approvalScrollTimerRef.current = null;
      }
    },
    [],
  );

  const popConfirmEvent = React.useCallback((requestId: string) => {
    setConfirmQueue((prev) => prev.filter((item) => item.requestId !== requestId));
  }, []);

  const handleDismiss = React.useCallback(
    (requestId: string) => {
      const bridge = getVerdorClient().deepLink;
      if (bridge) {
        void bridge.dismiss(requestId).catch(() => {});
      }
      popConfirmEvent(requestId);
    },
    [popConfirmEvent],
  );

  const handleConfirmHubPair = React.useCallback(
    async (requestId: string, clientName?: string) => {
      const bridge = getVerdorClient().deepLink;
      if (!bridge || submitting) return;
      setSubmitting(true);
      setDialogError(null);
      try {
        const summary = await bridge.confirmHubPair(requestId, clientName);
        useConnectionStore.getState().bumpHubRefreshSignal();
        useUiStore
          .getState()
          .pushToast(
            summary.hubUrl
              ? t('connection.deepLink.toastHubPairedWithUrl', { url: summary.hubUrl })
              : t('connection.deepLink.toastHubPaired'),
            'info',
          );
        popConfirmEvent(requestId);
      } catch (err) {
        setPairConsumed(true);
        setDialogError(formatHubErrorMessage(err, t('connection.deepLink.hubPairFailed')));
      } finally {
        setSubmitting(false);
      }
    },
    [popConfirmEvent, submitting, t],
  );

  const handleConfirmDirectPair = React.useCallback(
    async (requestId: string, alias?: string) => {
      const bridge = getVerdorClient().deepLink;
      if (!bridge || typeof bridge.confirmDirectPair !== 'function' || submitting) return;
      setSubmitting(true);
      setDialogError(null);
      try {
        const device = await bridge.confirmDirectPair(requestId, alias);
        void useConnectionStore.getState().refreshDevices().catch(() => {});
        useUiStore
          .getState()
          .pushToast(
            t('connection.deepLink.directPairSuccess', {
              name: device?.alias || device?.deviceId || '',
            }),
            'info',
          );
        popConfirmEvent(requestId);
      } catch (err) {
        setPairConsumed(true);
        setDialogError(formatHubErrorMessage(err, t('connection.deepLink.hubPairFailed')));
      } finally {
        setSubmitting(false);
      }
    },
    [popConfirmEvent, submitting, t],
  );

  const handleSwitchHubPairToLogin = React.useCallback(
    (requestId: string, hubUrl: string) => {
      const bridge = getVerdorClient().deepLink;
      if (bridge) {
        void bridge.dismiss(requestId).catch(() => {});
      }
      useConnectionStore.getState().setPendingDeepLinkDraft({
        kind: 'hub_login',
        hubUrl,
        createdAtMs: Date.now(),
      });
      popConfirmEvent(requestId);
      void router.navigate({ to: '/connect', search: { mode: 'hub' } });
    },
    [popConfirmEvent, router],
  );

  const handleConfirmHubLogin = React.useCallback(
    (requestId: string, hubUrl: string) => {
      const bridge = getVerdorClient().deepLink;
      if (bridge) {
        void bridge.dismiss(requestId).catch(() => {});
      }
      useConnectionStore.getState().setPendingDeepLinkDraft({
        kind: 'hub_login',
        hubUrl,
        createdAtMs: Date.now(),
      });
      popConfirmEvent(requestId);
      void router.navigate({ to: '/connect', search: { mode: 'hub' } });
    },
    [popConfirmEvent, router],
  );

  const handleConfirmConnect = React.useCallback(
    (event: Extract<ConfirmableDeepLinkEvent, { readonly kind: 'connect' }>) => {
      const bridge = getVerdorClient().deepLink;
      if (bridge) {
        void bridge.dismiss(event.requestId).catch(() => {});
      }
      useConnectionStore.getState().setPendingDeepLinkDraft({
        kind: 'connect',
        mode: event.mode,
        endpoint: event.endpoint,
        fingerprint: event.fingerprint,
        label: event.label,
        createdAtMs: Date.now(),
      });
      popConfirmEvent(event.requestId);
      void router.navigate({
        to: '/connect',
        search: { mode: event.mode === 'hub' ? 'hub' : 'remote' },
      });
    },
    [popConfirmEvent, router],
  );

  return (
    <DeepLinkConfirmDialog
      event={currentConfirmEvent}
      hasPersistentLocalDaemon={hasPersistentLocalDaemon}
      submitting={submitting}
      error={dialogError}
      pairConsumed={pairConsumed}
      onConfirmHubPair={handleConfirmHubPair}
      onConfirmDirectPair={handleConfirmDirectPair}
      onSwitchHubPairToLogin={handleSwitchHubPairToLogin}
      onConfirmHubLogin={handleConfirmHubLogin}
      onConfirmConnect={handleConfirmConnect}
      onDismiss={handleDismiss}
    />
  );
};
DeepLinkCoordinator.displayName = 'DeepLinkCoordinator';
