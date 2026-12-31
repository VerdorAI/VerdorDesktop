/**
 * `[Renderer]` 跨平台通知上下文同步与点击定位导航协调器（`design/0073`、`design/0085`）。
 *
 * @remarks
 * 挂载于根应用树并与集中式路由器同行，承担两项职责：
 * 1. 订阅 `client.notifications.onNavigate`，在用户点击系统通知或 macOS 灵动岛条目时
 *    精准跳转至对应对话、用量页或更新设置页，并按需拉起目标会话；
 * 2. 防抖（180ms）汇总当前活跃节点、活跃会话、路由、运行中会话/后台任务及待审批总数，
 *    通过 `client.notifications.reportContext` 上报给主进程/纯 Web 通知桥接层。
 */

import * as React from 'react';
import type { AnyRouter } from '@tanstack/react-router';
import { isSubSessionActive } from '@shared/types/index';
import type {
  NotificationFocusContext,
  NotificationLiveActivityItem,
  NotificationNavigateEvent,
} from '@shared/types/notifications';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  sampleNotchThemeColors,
  VERDOR_THEME_CHANGED_EVENT,
} from '@/lib/notchThemeSampler';
import { getVerdorClient } from '@/platform/runtime';
import { isDeviceLive, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';

/** `[Renderer]` {@link NotificationsCoordinator} 组件属性。 */
export interface NotificationsCoordinatorProps {
  readonly router: AnyRouter;
}

const CONTEXT_REPORT_DEBOUNCE_MS = 180;

function collectFocusContext(router: AnyRouter): NotificationFocusContext {
  const conn = useConnectionStore.getState();
  const sess = useSessionStore.getState();
  const term = useTerminalStore.getState();

  const activeNodeId =
    conn.focusedNodeId || conn.activeNodeId || conn.connection.handshake?.daemonId || null;
  const activeSessionId = sess.activeSessionId;
  const activeRoute = router.state?.location?.pathname || '/';

  const items: NotificationLiveActivityItem[] = [];
  let totalPendingApprovals = 0;

  for (const count of Object.values(sess.pendingApprovalBySession)) {
    if (typeof count === 'number' && count > 0) {
      totalPendingApprovals += count;
    }
  }
  for (const [sid, count] of Object.entries(sess.pendingDecisionBySession)) {
    if (typeof count === 'number' && count > 0 && (sess.pendingApprovalBySession[sid] ?? 0) <= 0) {
      totalPendingApprovals += count;
    }
  }

  const lng = getActiveRendererLocale();
  const t = (key: string, options?: Record<string, unknown>) =>
    String(rendererI18n.t(key, { ns: 'nav', lng, ...(options ?? {}) }));

  // 聚合全部已连接节点的会话（多设备并发池下从 sessionsByNode 聚合；单节点兼容回退 sess.sessions）
  const aggregatedSessions: Array<{
    readonly nodeId: string | undefined;
    readonly deviceAlias: string | undefined;
    readonly session: (typeof sess.sessions)[number];
  }> = [];
  const hasBuckets = Object.keys(sess.sessionsByNode).length > 0;
  if (hasBuckets) {
    for (const [nid, list] of Object.entries(sess.sessionsByNode)) {
      const dev = conn.devicesById[nid];
      if (conn.devices.length > 0 && dev && !isDeviceLive(dev)) {
        continue;
      }
      const alias = dev?.alias?.trim() || undefined;
      for (const s of list) {
        aggregatedSessions.push({
          nodeId: nid !== 'default' ? nid : (activeNodeId ?? undefined),
          deviceAlias: alias,
          session: s,
        });
      }
    }
  } else {
    const fallbackAlias = activeNodeId ? conn.devicesById[activeNodeId]?.alias?.trim() || undefined : undefined;
    for (const s of sess.sessions) {
      aggregatedSessions.push({
        nodeId: activeNodeId ?? undefined,
        deviceAlias: fallbackAlias,
        session: s,
      });
    }
  }

  // 1. 优先采集带待审批或待回答（ask_question）的跨节点会话，确保灵动岛展开列表首位即可直达待处理项
  const includedSessionKeys = new Set<string>();
  for (const { nodeId, deviceAlias, session: s } of aggregatedSessions) {
    if (s.spawnedBySessionId) continue;
    const dedupKey = `${nodeId ?? ''}::${s.sessionId}`;
    const pendingCount = sess.pendingApprovalBySession[s.sessionId] ?? 0;
    const waitingDecision =
      (sess.pendingDecisionBySession[s.sessionId] ?? 0) > 0 || Boolean(s.waitingForDecision);
    if (pendingCount > 0) {
      includedSessionKeys.add(dedupKey);
      const firstApprovalId = sess.pendingApprovalIdsBySession[s.sessionId]?.[0];
      items.push({
        id: `approval-session:${nodeId ?? 'local'}:${s.sessionId}`,
        kind: 'approval_pending',
        title: s.title || t('app.notifications.pendingApprovalTitle'),
        subtitle:
          pendingCount > 1
            ? t('app.notifications.pendingApprovalCount', { count: pendingCount })
            : t('app.notifications.waitingYourConfirmation'),
        ...(nodeId ? { nodeId } : {}),
        ...(deviceAlias ? { deviceAlias } : {}),
        sessionId: s.sessionId,
        approvalId: firstApprovalId,
      });
    } else if (waitingDecision) {
      includedSessionKeys.add(dedupKey);
      items.push({
        id: `decision-session:${nodeId ?? 'local'}:${s.sessionId}`,
        kind: 'approval_pending',
        title: s.title || t('app.notifications.waitingReplyTitle'),
        subtitle: t('app.notifications.waitingYourAnswer'),
        ...(nodeId ? { nodeId } : {}),
        ...(deviceAlias ? { deviceAlias } : {}),
        sessionId: s.sessionId,
      });
    }
  }

  // 2. 采集全部已连接节点运行中的顶层对话（包含主对话暂歇但 SubAgent / 派生子会话仍在后台运行的 WAITING_ASYNC 态），
  //    确保通知上下文与灵动岛统一维持「进行中」而非提前收敛为空闲/已完成；同时记录 WAITING_ASYNC 会话集合以对内部任务去重。
  const waitingAsyncSessionKeys = new Set<string>();
  const waitingAsyncSessionIds = new Set<string>();
  const activeViewFgPhase = sess.view.runtimeState?.foregroundPhase;
  for (const { nodeId, deviceAlias, session: s } of aggregatedSessions) {
    const dedupKey = `${nodeId ?? ''}::${s.sessionId}`;
    if (s.spawnedBySessionId) continue;
    const status = String(s.turnStatus ?? '');
    const isActiveSessMatch =
      s.sessionId === activeSessionId &&
      (!sess.activeSessionKey?.nodeId ||
        sess.activeSessionKey.nodeId === 'default' ||
        !nodeId ||
        sess.activeSessionKey.nodeId === nodeId);
    const effectiveFgPhase =
      isActiveSessMatch &&
      activeViewFgPhase &&
      activeViewFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
        ? activeViewFgPhase
        : s.foregroundPhase;
    const isWaitingAsync =
      String(effectiveFgPhase ?? '') === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      String(effectiveFgPhase ?? '') === '4';
    const hasActiveSubSession = (sess.subSessionsByParentId[s.sessionId] ?? []).some((child) =>
      isSubSessionActive(child),
    );
    const isRunningOrAsyncActive =
      status === 'TURN_STATUS_RUNNING' ||
      status === '1' ||
      isWaitingAsync ||
      hasActiveSubSession;
    if (isRunningOrAsyncActive) {
      if (isWaitingAsync || hasActiveSubSession) {
        waitingAsyncSessionKeys.add(dedupKey);
        waitingAsyncSessionIds.add(s.sessionId);
      }
      if (includedSessionKeys.has(dedupKey)) continue;
      includedSessionKeys.add(dedupKey);
      items.push({
        id: `session:${nodeId ?? 'local'}:${s.sessionId}`,
        kind: 'session_running',
        title: s.title || t('app.notifications.runningSessionTitle'),
        subtitle: s.modelId
          ? t('app.notifications.modelReplying', { model: s.modelId })
          : t('app.notifications.replying'),
        ...(nodeId ? { nodeId } : {}),
        ...(deviceAlias ? { deviceAlias } : {}),
        sessionId: s.sessionId,
      });
    }
  }

  // 3. 采集运行中的工作区级或非静默后台任务（跨已连接节点分桶合并，按需补充至最多 5 条）
  //    属于 WAITING_ASYNC 会话的会话级后台任务仅由右侧实况看板提示，不再在灵动岛重复刷屏（Q-13）。
  const taskEntries: Array<{ nodeId?: string; deviceAlias?: string; task: (typeof term.tasks)[number] }> = [];
  const seenTaskKeys = new Set<string>();
  const pushTasks = (nid: string | undefined, list: readonly (typeof term.tasks)[number][]) => {
    const alias = nid ? conn.devicesById[nid]?.alias?.trim() || undefined : undefined;
    for (const task of list) {
      const k = `${nid ?? ''}::${task.taskId}`;
      if (seenTaskKeys.has(k)) continue;
      seenTaskKeys.add(k);
      taskEntries.push({ nodeId: nid, deviceAlias: alias, task });
    }
  };
  pushTasks(term.activeNodeId !== 'default' ? term.activeNodeId : (activeNodeId ?? undefined), term.tasks);
  for (const [nid, bucket] of Object.entries(term.byNode)) {
    if (nid === term.activeNodeId) continue;
    pushTasks(nid !== 'default' ? nid : undefined, bucket.tasks);
  }
  for (const { nodeId, deviceAlias, task } of taskEntries) {
    if (items.length >= 5) break;
    const status = String(task.status ?? '');
    if (status === 'TASK_STATUS_RUNNING' || status === '1') {
      const taskScope = String(task.scope ?? '');
      const isSessionScoped =
        Boolean(task.sessionId) &&
        (taskScope === 'TASK_SCOPE_SESSION' || taskScope === '1');
      if (
        isSessionScoped &&
        task.sessionId &&
        (waitingAsyncSessionKeys.has(`${nodeId ?? ''}::${task.sessionId}`) ||
          waitingAsyncSessionIds.has(task.sessionId))
      ) {
        continue;
      }
      items.push({
        id: `task:${nodeId ?? 'local'}:${task.taskId}`,
        kind: 'background_task',
        title: task.title || t('app.notifications.backgroundTaskTitle'),
        subtitle: t('app.notifications.runningInBackground'),
        ...(nodeId ? { nodeId } : {}),
        ...(deviceAlias ? { deviceAlias } : {}),
        sessionId: task.sessionId || undefined,
      });
    }
  }

  const ui = useUiStore.getState();
  const themeColors = sampleNotchThemeColors({
    resolvedTheme: ui.resolvedTheme,
    colorPalette: ui.colorPalette,
  });

  return {
    activeNodeId,
    activeSessionId,
    activeRoute,
    runningItems: items.slice(0, 5),
    pendingApprovalCount: totalPendingApprovals,
    themeColors,
  };
}

/**
 * `[Renderer]` 无 UI 渲染的通知上下文同步与点击跳转协调组件（`design/0073`、`design/0085`）。
 *
 * @remarks
 * 挂载于根路由子树内，负责监听 `client.notifications.onNavigate` 并在多设备并行池下
 * 按需接入目标设备与定位会话，同时防抖上报当前聚焦上下文、运行态条目与主题色板给宿主通知层。
 */
export const NotificationsCoordinator: React.FC<NotificationsCoordinatorProps> = ({ router }) => {
  React.useEffect(() => {
    const client = getVerdorClient();
    const bridge = client.notifications;
    if (!bridge) return undefined;

    const handleNavigate = async (event: NotificationNavigateEvent) => {
      const conn = useConnectionStore.getState();
      const targetNodeId =
        event.nodeId ||
        conn.getPreferredTargetNodeId() ||
        conn.focusedNodeId ||
        conn.activeNodeId ||
        conn.connection.handshake?.daemonId ||
        null;

      // 若目标设备已在设备库中登记但当前未建连，并行建连该设备（绝不断开其他在线设备）。
      if (event.nodeId) {
        const knownDev = conn.devicesById[event.nodeId];
        if (knownDev && knownDev.status !== 'connected') {
          try {
            await conn.connectDevice(event.nodeId);
          } catch {
            // 建连失败时不阻塞后续安全降级导航
          }
        }
      }

      if (event.route === 'settings:about') {
        useUiStore.getState().openSettingsModal('about', 'settings-row-about-version');
        return;
      }

      if (event.route && event.route.includes('/usage') && targetNodeId) {
        useUiStore.getState().closeSettingsModal();
        void router.navigate({
          to: '/nodes/$nodeId/usage',
          params: { nodeId: targetNodeId },
        } as never);
        return;
      }

      if (event.sessionId) {
        const ui = useUiStore.getState();
        ui.closeSettingsModal();
        ui.setDiagnosticsModalOpen(false);
        ui.setCommandPaletteOpen(false);
        ui.setExportLogsModalOpen(false);
        ui.closeEditSessionModal();
        if (targetNodeId) {
          void router.navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: targetNodeId, sessionId: event.sessionId },
          } as never);
        }
        void useSessionStore
          .getState()
          .selectSession(event.sessionId, targetNodeId ?? undefined)
          .catch(() => {});
        return;
      }

      if (event.route && targetNodeId) {
        useUiStore.getState().closeSettingsModal();
        void router.navigate({ to: event.route } as never);
      }
    };

    const unsubNavigate = bridge.onNavigate((event) => {
      void handleNavigate(event);
    });

    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastSerialized = '';
    const flushContext = () => {
      timer = null;
      const ctx = collectFocusContext(router);
      const serialized = JSON.stringify(ctx);
      if (serialized === lastSerialized) return;
      lastSerialized = serialized;
      void bridge.reportContext(ctx).catch(() => {});
    };
    const scheduleReport = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flushContext, CONTEXT_REPORT_DEBOUNCE_MS);
    };

    // 首次立即同步一次当前上下文与主题色板，随后监听 Store、路由与根节点主题属性变更（含未来插件主题）
    flushContext();
    let prevThemeKey = `${useUiStore.getState().resolvedTheme}:${useUiStore.getState().colorPalette}`;
    const unsubConn = useConnectionStore.subscribe(scheduleReport);
    const unsubSess = useSessionStore.subscribe(scheduleReport);
    const unsubTerm = useTerminalStore.subscribe(scheduleReport);
    const unsubUi = useUiStore.subscribe((state) => {
      const nextKey = `${state.resolvedTheme}:${state.colorPalette}`;
      if (nextKey !== prevThemeKey) {
        prevThemeKey = nextKey;
        // 主题 / 配色切换时在下一帧（DOM data-theme / data-palette 与 CSS 变量生效后）采样并同步
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(flushContext);
        } else {
          scheduleReport();
        }
      }
    });
    const unsubRouter = router.subscribe('onResolved', scheduleReport);
    rendererI18n.on('languageChanged', scheduleReport);

    let themeObserver: MutationObserver | null = null;
    if (
      typeof MutationObserver !== 'undefined' &&
      typeof document !== 'undefined' &&
      document.documentElement
    ) {
      themeObserver = new MutationObserver(() => {
        scheduleReport();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-palette', 'data-plugin-theme'],
      });
    }
    const handleCustomThemeChanged = () => {
      scheduleReport();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(VERDOR_THEME_CHANGED_EVENT, handleCustomThemeChanged);
    }

    return () => {
      unsubNavigate();
      unsubConn();
      unsubSess();
      unsubTerm();
      unsubUi();
      unsubRouter();
      themeObserver?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener(VERDOR_THEME_CHANGED_EVENT, handleCustomThemeChanged);
      }
      rendererI18n.off('languageChanged', scheduleReport);
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, [router]);

  return null;
};
NotificationsCoordinator.displayName = 'NotificationsCoordinator';
