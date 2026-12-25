import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: true },
  shell: { openExternal: vi.fn(async () => {}) },
}));

import type { NoticeFrame__Output } from '../../../src/shared/gen/verdor/core/v1/NoticeFrame';
import type { WithNodeId } from '../../../src/shared/types/connection';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from '../../../src/shared/types/notifications';
import type { DesktopPreferences } from '../../../src/shared/types/preferences';
import { NotchIslandChannel } from '../../../src/main/notifications/notch-channel';
import { NotificationOrchestrator } from '../../../src/main/notifications/orchestrator';
import type { SystemNotificationChannel } from '../../../src/main/notifications/system-channel';
import type {
  NotchHelperActionEvent,
  NotchHelperTransport,
  NotchHoverStateEvent,
  NotchScreenGeometryEvent,
} from '../../../src/main/notifications/types';

function createFakeSystemChannel() {
  return {
    isSupported: vi.fn(() => true),
    getLastFailureReason: vi.fn(() => null as string | null),
    show: vi.fn(() => true),
    dismiss: vi.fn(),
    dismissBySession: vi.fn(),
    dismissAll: vi.fn(),
    setBadgeCount: vi.fn(),
    clearWindowFlash: vi.fn(),
  } as unknown as SystemNotificationChannel & {
    show: ReturnType<typeof vi.fn>;
    dismiss: ReturnType<typeof vi.fn>;
    dismissAll: ReturnType<typeof vi.fn>;
    setBadgeCount: ReturnType<typeof vi.fn>;
  };
}

function createFakeNotchTransport() {
  const actionListeners = new Set<(e: NotchHelperActionEvent) => void>();
  const geoListeners = new Set<(e: NotchScreenGeometryEvent) => void>();
  const hoverListeners = new Set<(e: NotchHoverStateEvent) => void>();
  const exitListeners = new Set<(e: { code: number | null; signal: string | null }) => void>();

  const transport: NotchHelperTransport & {
    emitAction: (e: NotchHelperActionEvent) => void;
    presentToast: ReturnType<typeof vi.fn>;
    dismissToast: ReturnType<typeof vi.fn>;
    syncLiveActivities: ReturnType<typeof vi.fn>;
  } = {
    handshake: vi.fn(async () => ({
      ok: true,
      helperVersion: '0.1.0',
      macosVersion: '26.0.0',
      hasPhysicalNotch: true,
      notchWidthPt: 220,
      notchHeightPt: 38,
      menuBarHeightPt: 38,
      displayMode: 'physical_notch' as const,
    })),
    setPreferences: vi.fn(async () => {}),
    syncLiveActivities: vi.fn(async () => {}),
    presentToast: vi.fn(async () => {}),
    dismissToast: vi.fn(async () => {}),
    shutdown: vi.fn(async () => {}),
    onAction: (cb) => {
      actionListeners.add(cb);
      return () => actionListeners.delete(cb);
    },
    onScreenGeometryChanged: (cb) => {
      geoListeners.add(cb);
      return () => geoListeners.delete(cb);
    },
    onHoverStateChanged: (cb) => {
      hoverListeners.add(cb);
      return () => hoverListeners.delete(cb);
    },
    onUnexpectedExit: (cb) => {
      exitListeners.add(cb);
      return () => exitListeners.delete(cb);
    },
    emitAction: (e) => {
      for (const l of actionListeners) l(e);
    },
  };
  return transport;
}

function makePrefs(notifications: Partial<NotificationPreferences> = {}): DesktopPreferences {
  return {
    lastMode: 'ephemeral',
    onboardingCompleted: true,
    localLaunchMode: 'ephemeral',
    lastWorkspaceRoot: '',
    sidebarWidth: 240,
    terminalHeight: 240,
    terminalOpen: false,
    clientId: 'client-test',
    theme: 'dark',
    motionMode: 'full',
    notifications: {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      ...notifications,
    },
  };
}

function makeNodeApprovalNotice(
  nodeId: string,
  approvalId: string,
  sessionId: string,
): WithNodeId<NoticeFrame__Output> {
  return {
    nodeId,
    noticeId: `notice-${nodeId}-${approvalId}`,
    timestampUnixMs: '1700000000000',
    payload: 'approvalPending',
    approvalPending: {
      approvalId,
      sessionId,
      toolCallId: `tc-${nodeId}-${approvalId}`,
      toolName: 'edit_file',
      summary: `修改 ${nodeId} 文件`,
      expandsParentScope: false,
      originTitle: '',
      originSessionId: '',
      parentSessionId: '',
      subagentId: '',
      subagentTitle: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      decisionContext: '',
      interactionKind: 'approval',
    },
  };
}

describe('NotificationOrchestrator 多设备隔离、定向审批与单机断连清理', () => {
  it('node-A 与 node-B 相同 approvalId 互不冲突、快捷审批精准路由且通知带设备别名', async () => {
    const systemChannel = createFakeSystemChannel();
    const transport = createFakeNotchTransport();
    const submitQuickApproval = vi.fn(async () => {});
    const onNavigate = vi.fn();
    const focusMainWindow = vi.fn();
    const aliases: Record<string, string> = {
      'node-A': 'MacBook Pro',
      'node-B': 'GPU Workstation',
    };

    const notchChannel = new NotchIslandChannel({
      desktopVersion: '0.2.3',
      transport,
      isAvailable: () => true,
      onAction: () => {},
      onStateChanged: () => {},
      restartDelaysMs: [5, 5, 5],
    });

    const orchestrator = new NotificationOrchestrator({
      platform: 'darwin',
      loadPreferences: () => makePrefs({ macosStyle: 'notch' }),
      isMainWindowForeground: () => false,
      focusMainWindow,
      getActiveNodeId: () => 'node-A',
      getDeviceAlias: (id) => aliases[id],
      getConnectedDeviceCount: () => 2,
      systemChannel,
      notchChannel,
      submitQuickApproval,
      onNavigate,
      onStatusChanged: vi.fn(),
    });

    await orchestrator.init();

    // 1. node-A 与 node-B 推送相同 approvalId="apr-shared"，不应互相覆盖
    await orchestrator.handleNoticeFrame(makeNodeApprovalNotice('node-A', 'apr-shared', 'sess-A'));
    await orchestrator.handleNoticeFrame(makeNodeApprovalNotice('node-B', 'apr-shared', 'sess-B'));

    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(2);
    expect(transport.presentToast).toHaveBeenCalledTimes(2);
    expect(transport.presentToast.mock.calls[0]?.[0]).toMatchObject({
      notificationKey: 'approval:node-A:apr-shared',
      title: expect.stringContaining('[MacBook Pro]'),
    });
    expect(transport.presentToast.mock.calls[1]?.[0]).toMatchObject({
      notificationKey: 'approval:node-B:apr-shared',
      title: expect.stringContaining('[GPU Workstation]'),
    });

    // 灵动岛实况条目完整保留 nodeId 与 deviceAlias
    const lastLiveCall = transport.syncLiveActivities.mock.calls.at(-1)?.[0];
    expect(lastLiveCall?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'node-A',
          deviceAlias: 'MacBook Pro',
          approvalId: 'apr-shared',
          sessionId: 'sess-A',
        }),
        expect.objectContaining({
          nodeId: 'node-B',
          deviceAlias: 'GPU Workstation',
          approvalId: 'apr-shared',
          sessionId: 'sess-B',
        }),
      ]),
    );

    // 2. 快捷审批 node-B：精准命中 node-B 且保留 node-A 待审批项
    await orchestrator.handleInteraction({
      actionId: 'approve_once',
      nodeId: 'node-B',
      approvalId: 'apr-shared',
      sessionId: 'sess-B',
      notificationKey: 'approval:node-B:apr-shared',
    });

    expect(submitQuickApproval).toHaveBeenCalledTimes(1);
    expect(submitQuickApproval).toHaveBeenCalledWith({
      sessionId: 'sess-B',
      approvalId: 'apr-shared',
      allowOnce: true,
      nodeId: 'node-B',
    });
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(1);

    // 3. 点击 node-A 通知触发导航，携带完整 { nodeId, sessionId, approvalId }
    await orchestrator.handleInteraction({
      actionId: 'open',
      notificationKey: 'approval:node-A:apr-shared',
      sessionId: 'sess-A',
      approvalId: 'apr-shared',
    });
    expect(focusMainWindow).toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith({
      nodeId: 'node-A',
      sessionId: 'sess-A',
      approvalId: 'apr-shared',
      route: undefined,
    });

    await orchestrator.dispose();
  });

  it('handleNodeDisconnected("node-A") 仅清除 node-A 审批与实况，node-B 完整保留', async () => {
    const systemChannel = createFakeSystemChannel();
    const transport = createFakeNotchTransport();
    let connectedDevices = 2;

    const notchChannel = new NotchIslandChannel({
      desktopVersion: '0.2.3',
      transport,
      isAvailable: () => true,
      onAction: () => {},
      onStateChanged: () => {},
      restartDelaysMs: [5, 5, 5],
    });

    const orchestrator = new NotificationOrchestrator({
      platform: 'darwin',
      loadPreferences: () => makePrefs({ macosStyle: 'notch' }),
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'node-A',
      getDeviceAlias: (id) => (id === 'node-A' ? 'Local' : 'Studio'),
      getConnectedDeviceCount: () => connectedDevices,
      systemChannel,
      notchChannel,
      submitQuickApproval: vi.fn(async () => {}),
      onNavigate: vi.fn(),
      onStatusChanged: vi.fn(),
    });

    await orchestrator.init();

    await orchestrator.handleNoticeFrame(makeNodeApprovalNotice('node-A', 'apr-1', 'sess-A'));
    await orchestrator.handleNoticeFrame(makeNodeApprovalNotice('node-B', 'apr-1', 'sess-B'));

    orchestrator.reportFocusContext({
      activeNodeId: 'node-A',
      activeSessionId: null,
      activeRoute: '/nodes/all',
      runningItems: [
        {
          id: 'run-a',
          kind: 'session_running',
          title: 'Task A',
          subtitle: 'running',
          nodeId: 'node-A',
          deviceAlias: 'Local',
          sessionId: 'sess-A',
        },
        {
          id: 'run-b',
          kind: 'session_running',
          title: 'Task B',
          subtitle: 'running',
          nodeId: 'node-B',
          deviceAlias: 'Studio',
          sessionId: 'sess-B',
        },
      ],
      pendingApprovalCount: 2,
    });

    // 单节点 node-A 断连：仅撤销 node-A 的待审批与 runningItems，node-B 保持完整
    connectedDevices = 1;
    orchestrator.handleNodeDisconnected('node-A');

    expect(systemChannel.dismiss).toHaveBeenCalledWith('approval:node-A:apr-1');
    expect(systemChannel.dismiss).not.toHaveBeenCalledWith('approval:node-B:apr-1');
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(1);

    const afterDisconnectLive = transport.syncLiveActivities.mock.calls.at(-1)?.[0] as
      | { items: Array<{ nodeId?: string }>; totalRunning: number }
      | undefined;
    expect(afterDisconnectLive?.totalRunning).toBe(1);
    expect(afterDisconnectLive?.items.some((item) => item.nodeId === 'node-A')).toBe(false);
    expect(afterDisconnectLive?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: 'node-B', approvalId: 'apr-1' }),
        expect.objectContaining({ id: 'run-b', nodeId: 'node-B', deviceAlias: 'Studio' }),
      ]),
    );

    // 仍有设备在线时，handleConnectionStatusChanged('disconnected') 不误清 node-B
    orchestrator.handleConnectionStatusChanged('disconnected');
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(1);

    // 全部设备断连后清零
    connectedDevices = 0;
    orchestrator.handleConnectionStatusChanged('disconnected');
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(0);

    await orchestrator.dispose();
  });
});
