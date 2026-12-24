import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: true },
  shell: { openExternal: vi.fn(async () => {}) },
}));

import type { NoticeFrame__Output } from '../../../src/shared/gen/verdor/core/v1/NoticeFrame';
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
    dismissAll: vi.fn(),
    setBadgeCount: vi.fn(),
    clearWindowFlash: vi.fn(),
    dispose: vi.fn(),
  } as unknown as SystemNotificationChannel & {
    show: ReturnType<typeof vi.fn>;
    dismiss: ReturnType<typeof vi.fn>;
    dismissAll: ReturnType<typeof vi.fn>;
    setBadgeCount: ReturnType<typeof vi.fn>;
    clearWindowFlash: ReturnType<typeof vi.fn>;
  };
}

function createFakeNotchTransport() {
  const actionListeners = new Set<(e: NotchHelperActionEvent) => void>();
  const geoListeners = new Set<(e: NotchScreenGeometryEvent) => void>();
  const hoverListeners = new Set<(e: NotchHoverStateEvent) => void>();
  const exitListeners = new Set<(e: { code: number | null; signal: string | null }) => void>();

  const transport: NotchHelperTransport & {
    emitAction: (e: NotchHelperActionEvent) => void;
    emitExit: (code: number | null) => void;
    handshake: ReturnType<typeof vi.fn>;
    setPreferences: ReturnType<typeof vi.fn>;
    presentToast: ReturnType<typeof vi.fn>;
    dismissToast: ReturnType<typeof vi.fn>;
    syncLiveActivities: ReturnType<typeof vi.fn>;
    shutdown: ReturnType<typeof vi.fn>;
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
    emitExit: (code) => {
      for (const l of exitListeners) l({ code, signal: null });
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

function makeApprovalNotice(
  approvalId: string,
  expandsParentScope = false,
): NoticeFrame__Output {
  return {
    noticeId: `notice-${approvalId}`,
    timestampUnixMs: '1700000000000',
    payload: 'approvalPending',
    approvalPending: {
      approvalId,
      sessionId: 'sess-bg',
      toolCallId: `tc-${approvalId}`,
      toolName: 'edit_file',
      summary: '修改 main.ts',
      expandsParentScope,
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

describe('NotificationOrchestrator · 跨平台路由、自动撤回与安全回退', () => {
  it('macOS 灵动岛模式投递至 NotchIslandChannel，锁屏时自动回退系统通知且脱敏', async () => {
    const systemChannel = createFakeSystemChannel();
    const transport = createFakeNotchTransport();
    let prefs = makePrefs({ macosStyle: 'notch' });
    const submitQuickApproval = vi.fn(async () => {});
    const onNavigate = vi.fn();

    let orchestrator!: NotificationOrchestrator;
    const notchChannel = new NotchIslandChannel({
      desktopVersion: '0.2.2',
      transport,
      isAvailable: () => true,
      onAction: (ev) => {
        void orchestrator.handleInteraction({
          actionId: ev.actionId,
          notificationKey: ev.notificationKey,
          sessionId: ev.sessionId,
          approvalId: ev.approvalId,
        });
      },
      onStateChanged: () => {},
      restartDelaysMs: [5, 5, 5],
    });

    orchestrator = new NotificationOrchestrator({
      platform: 'darwin',
      loadPreferences: () => prefs,
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'node-1',
      systemChannel,
      notchChannel,
      submitQuickApproval,
      onNavigate,
      onStatusChanged: vi.fn(),
    });

    await orchestrator.init();
    expect(orchestrator.getStatus().notchActive).toBe(true);

    // 1. 常规审批走灵动岛投递并更新未读角标
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-1'));
    expect(transport.presentToast).toHaveBeenCalledTimes(1);
    expect(systemChannel.show).not.toHaveBeenCalled();
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(1);

    // 2. 收到 ApprovalResolvedNotice 后双通道自动撤回并清零角标
    await orchestrator.handleNoticeFrame({
      noticeId: 'n-res-1',
      timestampUnixMs: '1700000001000',
      payload: 'approvalResolved',
      approvalResolved: {
        approvalId: 'apr-1',
        sessionId: 'sess-bg',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
      } as NonNullable<NoticeFrame__Output['approvalResolved']>,
    });
    expect(systemChannel.dismiss).toHaveBeenCalledWith('approval:apr-1');
    expect(transport.dismissToast).toHaveBeenCalledWith({ notificationKey: 'approval:apr-1' });
    expect(systemChannel.setBadgeCount).toHaveBeenLastCalledWith(0);

    // 3. 锁屏态下强制走系统通知并脱敏内容（绝不发往灵动岛）
    orchestrator.handleScreenLockChanged(true);
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-locked'));
    expect(systemChannel.show).toHaveBeenCalledTimes(1);
    const shownPayload = systemChannel.show.mock.calls[0]?.[0];
    expect(shownPayload.maskedForLockScreen).toBe(true);
    expect(shownPayload.title).toBe('有一项操作等待确认');

    await orchestrator.dispose();
  });

  it('快捷审批执行主进程二次安全校验：常规放行、扩权阻断并转跳查看详情，并发已决静默不报错', async () => {
    const systemChannel = createFakeSystemChannel();
    const submitQuickApproval = vi.fn(async ({ approvalId }: { approvalId: string }) => {
      if (approvalId === 'apr-already-resolved') {
        throw new Error('NOT_FOUND: approval already resolved');
      }
    });
    const onNavigate = vi.fn();
    const focusMainWindow = vi.fn();

    const orchestrator = new NotificationOrchestrator({
      platform: 'win32',
      loadPreferences: () => makePrefs({ macosStyle: 'system' }),
      isMainWindowForeground: () => false,
      focusMainWindow,
      getActiveNodeId: () => 'node-1',
      systemChannel,
      notchChannel: null,
      submitQuickApproval,
      onNavigate,
      onStatusChanged: vi.fn(),
    });

    // 1. 常规审批支持快捷批准
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-ok', false));
    await orchestrator.handleInteraction({
      actionId: 'approve_once',
      approvalId: 'apr-ok',
      sessionId: 'sess-bg',
    });
    expect(submitQuickApproval).toHaveBeenCalledWith({
      sessionId: 'sess-bg',
      approvalId: 'apr-ok',
      allowOnce: true,
      nodeId: 'node-1',
    });

    // 2. 扩权审批被二次拦阻，禁止直接批准并改为唤醒主窗查看详情
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-expand', true));
    await orchestrator.handleInteraction({
      actionId: 'approve_once',
      approvalId: 'apr-expand',
      sessionId: 'sess-bg',
    });
    expect(submitQuickApproval).toHaveBeenCalledTimes(1);
    expect(focusMainWindow).toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'sess-bg', approvalId: 'apr-expand' }),
    );

    // 3. 并发已在手机端处理完成时，静默吞并错误并撤回通知
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-already-resolved', false));
    await expect(
      orchestrator.handleInteraction({
        actionId: 'approve_once',
        approvalId: 'apr-already-resolved',
        sessionId: 'sess-bg',
      }),
    ).resolves.toBeUndefined();
    expect(systemChannel.dismiss).toHaveBeenCalledWith('approval:apr-already-resolved');

    await orchestrator.dispose();
  });

  it('NotchIslandChannel 连续异常退出超过 3 次后自动降级，Orchestrator 无缝回落系统通知', async () => {
    const systemChannel = createFakeSystemChannel();
    const transport = createFakeNotchTransport();
    const onStateChanged = vi.fn();

    const notchChannel = new NotchIslandChannel({
      desktopVersion: '0.2.2',
      transport,
      isAvailable: () => true,
      onAction: () => {},
      onStateChanged,
      restartDelaysMs: [1, 1, 1],
    });

    const orchestrator = new NotificationOrchestrator({
      platform: 'darwin',
      loadPreferences: () => makePrefs({ macosStyle: 'notch' }),
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'node-1',
      systemChannel,
      notchChannel,
      submitQuickApproval: vi.fn(async () => {}),
      onNavigate: vi.fn(),
      onStatusChanged: vi.fn(),
    });

    await orchestrator.init();
    // 连续触发 4 次异常退出（超过 3 次重启预算后进入降级）
    transport.emitExit(42);
    transport.emitExit(42);
    transport.emitExit(42);
    transport.emitExit(42);

    expect(notchChannel.getSnapshot().degraded).toBe(true);
    expect(notchChannel.getSnapshot().available).toBe(false);

    // 降级后的新通知自动通过系统通知投递，确保提醒零丢失
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-after-crash'));
    expect(systemChannel.show).toHaveBeenCalledTimes(1);

    await orchestrator.dispose();
  });

  it('临时静音期间抑制通知，取消静音后立即恢复', async () => {
    const systemChannel = createFakeSystemChannel();
    let now = 1_000_000;

    const orchestrator = new NotificationOrchestrator({
      platform: 'linux',
      loadPreferences: () => makePrefs(),
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'node-1',
      systemChannel,
      notchChannel: null,
      submitQuickApproval: vi.fn(async () => {}),
      onNavigate: vi.fn(),
      onStatusChanged: vi.fn(),
      nowFn: () => now,
    });

    orchestrator.setMuteUntil(now + 3_600_000);
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-muted'));
    expect(systemChannel.show).not.toHaveBeenCalled();

    orchestrator.setMuteUntil(null);
    await orchestrator.handleNoticeFrame(makeApprovalNotice('apr-active'));
    expect(systemChannel.show).toHaveBeenCalledTimes(1);

    await orchestrator.dispose();
  });

  it('切换配色方案（qinqi / moon）时立即向 macOS 灵动岛热同步 colorPalette', async () => {
    const systemChannel = createFakeSystemChannel();
    const transport = createFakeNotchTransport();
    let prefs: DesktopPreferences = {
      ...makePrefs({ macosStyle: 'notch' }),
      colorPalette: 'qinqi',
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
      loadPreferences: () => prefs,
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'node-1',
      systemChannel,
      notchChannel,
      submitQuickApproval: vi.fn(async () => {}),
      onNavigate: vi.fn(),
      onStatusChanged: vi.fn(),
    });

    await orchestrator.init();
    expect(transport.setPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ colorPalette: 'qinqi', themePolarity: 'dark' }),
    );

    prefs = { ...prefs, colorPalette: 'moon', theme: 'light' };
    await orchestrator.handlePreferencesUpdated();
    expect(transport.setPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ colorPalette: 'moon', themePolarity: 'light' }),
    );

    // 渲染层动态上报插件自定义主题色板时，无需改动偏好枚举即可实时热推送至灵动岛
    const pluginColors = {
      primary: '#f29cb8',
      primaryForeground: '#1a1014',
      amber: '#e5b454',
      destructive: '#e46c6c',
      destructiveForeground: '#f0a3a3',
      done: '#56c46b',
      foreground: '#f0ecee',
      mutedForeground: '#9e9398',
      surfaceTint: '#f29cb8',
    };
    const callsBefore = transport.setPreferences.mock.calls.length;
    orchestrator.reportFocusContext({
      activeNodeId: 'node-1',
      activeSessionId: null,
      activeRoute: '/',
      runningItems: [],
      pendingApprovalCount: 0,
      themeColors: pluginColors,
    });
    expect(transport.setPreferences).toHaveBeenCalledTimes(callsBefore + 1);
    expect(transport.setPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ themeColors: pluginColors }),
    );

    // 重复上报完全一致的色板不会产生冗余 RPC
    orchestrator.reportFocusContext({
      activeNodeId: 'node-1',
      activeSessionId: null,
      activeRoute: '/',
      runningItems: [],
      pendingApprovalCount: 0,
      themeColors: { ...pluginColors },
    });
    expect(transport.setPreferences).toHaveBeenCalledTimes(callsBefore + 1);

    await orchestrator.dispose();
  });
});
