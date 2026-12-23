/**
 * `[Renderer]` 跨平台通知上下文同步与点击定位导航协调器（`design/0073`）。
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
import type {
  NotificationFocusContext,
  NotificationLiveActivityItem,
  NotificationNavigateEvent,
} from '@shared/types/notifications';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';

export interface NotificationsCoordinatorProps {
  readonly router: AnyRouter;
}

const CONTEXT_REPORT_DEBOUNCE_MS = 180;

function collectFocusContext(router: AnyRouter): NotificationFocusContext {
  const conn = useConnectionStore.getState();
  const sess = useSessionStore.getState();
  const term = useTerminalStore.getState();

  const activeNodeId = conn.activeNodeId || conn.connection.handshake?.daemonId || null;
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

  // 1. 优先采集带待审批或待回答（ask_question）的会话，确保灵动岛展开列表首位即可直达待处理项
  const includedSessionIds = new Set<string>();
  for (const s of sess.sessions) {
    if (s.spawnedBySessionId) continue;
    const pendingCount = sess.pendingApprovalBySession[s.sessionId] ?? 0;
    const waitingDecision =
      (sess.pendingDecisionBySession[s.sessionId] ?? 0) > 0 || Boolean(s.waitingForDecision);
    if (pendingCount > 0) {
      includedSessionIds.add(s.sessionId);
      const firstApprovalId = sess.pendingApprovalIdsBySession[s.sessionId]?.[0];
      items.push({
        id: `approval-session:${s.sessionId}`,
        kind: 'approval_pending',
        title: s.title || t('app.notifications.pendingApprovalTitle'),
        subtitle:
          pendingCount > 1
            ? t('app.notifications.pendingApprovalCount', { count: pendingCount })
            : t('app.notifications.waitingYourConfirmation'),
        sessionId: s.sessionId,
        approvalId: firstApprovalId,
      });
    } else if (waitingDecision) {
      includedSessionIds.add(s.sessionId);
      items.push({
        id: `decision-session:${s.sessionId}`,
        kind: 'approval_pending',
        title: s.title || t('app.notifications.waitingReplyTitle'),
        subtitle: t('app.notifications.waitingYourAnswer'),
        sessionId: s.sessionId,
      });
    }
  }

  // 2. 采集运行中的顶层对话
  for (const s of sess.sessions) {
    if (s.spawnedBySessionId || includedSessionIds.has(s.sessionId)) continue;
    const status = String(s.turnStatus ?? '');
    if (status === 'TURN_STATUS_RUNNING' || status === '1') {
      includedSessionIds.add(s.sessionId);
      items.push({
        id: `session:${s.sessionId}`,
        kind: 'session_running',
        title: s.title || t('app.notifications.runningSessionTitle'),
        subtitle: s.modelId
          ? t('app.notifications.modelReplying', { model: s.modelId })
          : t('app.notifications.replying'),
        sessionId: s.sessionId,
      });
    }
  }

  // 3. 采集运行中的后台任务（按需补充至最多 5 条）
  for (const task of term.tasks) {
    if (items.length >= 5) break;
    const status = String(task.status ?? '');
    if (status === 'TASK_STATUS_RUNNING' || status === '1') {
      items.push({
        id: `task:${task.taskId}`,
        kind: 'background_task',
        title: task.title || t('app.notifications.backgroundTaskTitle'),
        subtitle: t('app.notifications.runningInBackground'),
        sessionId: task.sessionId || undefined,
      });
    }
  }

  return {
    activeNodeId,
    activeSessionId,
    activeRoute,
    runningItems: items.slice(0, 5),
    pendingApprovalCount: totalPendingApprovals,
  };
}

export const NotificationsCoordinator: React.FC<NotificationsCoordinatorProps> = ({ router }) => {
  React.useEffect(() => {
    const client = getVerdorClient();
    const bridge = client.notifications;
    if (!bridge) return undefined;

    const handleNavigate = (event: NotificationNavigateEvent) => {
      const conn = useConnectionStore.getState();
      const targetNodeId =
        event.nodeId || conn.activeNodeId || conn.connection.handshake?.daemonId || null;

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
        useUiStore.getState().closeSettingsModal();
        if (targetNodeId) {
          void router.navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: targetNodeId, sessionId: event.sessionId },
          } as never);
        }
        void useSessionStore.getState().selectSession(event.sessionId).catch(() => {});
        return;
      }

      if (event.route && targetNodeId) {
        useUiStore.getState().closeSettingsModal();
        void router.navigate({ to: event.route } as never);
      }
    };

    const unsubNavigate = bridge.onNavigate(handleNavigate);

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

    // 首次立即同步一次当前上下文，随后监听三方 Store 与路由变更
    flushContext();
    const unsubConn = useConnectionStore.subscribe(scheduleReport);
    const unsubSess = useSessionStore.subscribe(scheduleReport);
    const unsubTerm = useTerminalStore.subscribe(scheduleReport);
    const unsubRouter = router.subscribe('onResolved', scheduleReport);
    rendererI18n.on('languageChanged', scheduleReport);

    return () => {
      unsubNavigate();
      unsubConn();
      unsubSess();
      unsubTerm();
      unsubRouter();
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
