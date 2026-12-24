/**
 * `[Main]` 幽篁桌面端跨平台通知与 macOS 刘海灵动岛统一编排中枢（`design/0073`）。
 *
 * @remarks
 * 单点订阅主进程常驻的 `NoticeFrame`、更新状态、锁屏事件与渲染层上下文摘要：
 * - 前后台防骚扰门控与 3 秒防洪合并 / 10 秒突发折叠；
 * - 常规工具审批快捷批准安全二次校验（并发已决静默撤回不弹窗报错）；
 * - 收到 `ApprovalResolvedNotice` 或切回对应会话时自动跨载体撤回通知与更新角标；
 * - macOS 灵动岛模式下异常或锁屏自动无感降级至系统通知，确保高优提醒零丢失。
 */

import { nativeTheme, shell } from 'electron';
import { getMainLocale, tMain } from '../i18n';
import type { NoticeFrame__Output } from '../../shared/gen/verdor/core/v1/NoticeFrame';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotchThemeColors,
  sanitizeNotificationPreferences,
  type NotchThemeColors,
  type NotificationFocusContext,
  type NotificationLiveActivityItem,
  type NotificationNavigateEvent,
  type NotificationPreferences,
  type NotificationRuntimeStatus,
  type SendTestNotificationInput,
  type SendTestNotificationResult,
} from '../../shared/types/notifications';
import {
  DEFAULT_COLOR_PALETTE,
  isColorPalette,
  type ColorPalette,
  type DesktopPreferences,
} from '../../shared/types/preferences';
import type { DesktopUpdaterSnapshot } from '../../shared/contracts/apis/updater';
import {
  buildNotificationFromNotice,
  NotificationFloodGuard,
  shouldSuppressByFocus,
} from './policy';
import type { NotchIslandChannel } from './notch-channel';
import type { SystemNotificationChannel } from './system-channel';
import type {
  NormalizedNotificationPayload,
  NotchHelperPreferencesPayload,
  NotificationInteractionEvent,
} from './types';

// ==============================
// 导出编排中枢依赖接口与主类
// ==============================

export interface NotificationOrchestratorOptions {
  readonly platform?: NodeJS.Platform;
  readonly loadPreferences: () => DesktopPreferences;
  readonly isMainWindowForeground: () => boolean;
  readonly focusMainWindow: () => void;
  readonly getActiveNodeId: () => string | null;
  readonly systemChannel: SystemNotificationChannel;
  readonly notchChannel?: NotchIslandChannel | null;
  readonly submitQuickApproval: (input: {
    readonly sessionId: string;
    readonly approvalId: string;
    readonly allowOnce: boolean;
    readonly nodeId?: string;
  }) => Promise<void>;
  readonly onNavigate: (event: NotificationNavigateEvent) => void;
  readonly onStatusChanged: (status: NotificationRuntimeStatus) => void;
  readonly onMuteStateChanged?: (mutedUntilUnixMs: number | null) => void;
  readonly nowFn?: () => number;
}

interface TrackedPendingApproval {
  readonly approvalId: string;
  readonly sessionId: string;
  readonly nodeId?: string;
  readonly notificationKey: string;
  readonly title: string;
  readonly subtitle: string;
  readonly canQuickApprove: boolean;
  readonly createdUnixMs: number;
}

const EMPTY_FOCUS_CONTEXT: NotificationFocusContext = {
  activeNodeId: null,
  activeSessionId: null,
  activeRoute: '/',
  runningItems: [],
  pendingApprovalCount: 0,
};

/**
 * `[Main]` 跨平台通知与 macOS 刘海灵动岛统一调度器。
 */
export class NotificationOrchestrator {
  private readonly platform: NodeJS.Platform;
  private readonly nowFn: () => number;
  private readonly floodGuard = new NotificationFloodGuard();
  private readonly pendingApprovals = new Map<string, TrackedPendingApproval>();
  private readonly backgroundTaskStartedAt = new Map<string, number>();

  private focusContext: NotificationFocusContext = EMPTY_FOCUS_CONTEXT;
  private liveThemeColors: NotchThemeColors | null = null;
  private liveThemeColorsKey = '';
  private isLocked = false;
  private mutedUntilUnixMs: number | null = null;
  private muteTimer: ReturnType<typeof setTimeout> | null = null;
  private lastNotifiedDesktopUpdateVersion = '';
  private disposed = false;

  public constructor(private readonly options: NotificationOrchestratorOptions) {
    this.platform = options.platform ?? process.platform;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  /** 初始化时按持久化偏好同步灵动岛生命周期（仅 macOS + 灵动岛模式懒拉起）。 */
  public async init(): Promise<void> {
    await this.syncNotchLifecycle();
    this.emitStatusChanged();
  }

  /** 查询面向前端设置页与托盘的完整运行态状态快照。 */
  public getStatus(): NotificationRuntimeStatus {
    const notchSnap = this.options.notchChannel?.getSnapshot();
    const mappedPlatform: NotificationRuntimeStatus['platform'] =
      this.platform === 'darwin'
        ? 'darwin'
        : this.platform === 'win32'
          ? 'win32'
          : 'linux';
    return {
      platform: mappedPlatform,
      osSupported: this.options.systemChannel.isSupported(),
      notchAvailable: Boolean(this.platform === 'darwin' && notchSnap?.available),
      hasPhysicalNotch: Boolean(notchSnap?.hasPhysicalNotch),
      notchDisplayMode: notchSnap?.displayMode ?? 'unavailable',
      notchActive: Boolean(notchSnap?.active),
      lastSystemFailureReason: this.options.systemChannel.getLastFailureReason(),
      lastNotchFailureReason: notchSnap?.lastFailureReason ?? null,
      mutedUntilUnixMs: this.getEffectiveMutedUntil(),
    };
  }

  /** 桌面偏好发生变更（如切换主题、动效档位、通知总开关或灵动岛选项）时即时热更新。 */
  public async handlePreferencesUpdated(): Promise<void> {
    const prefs = this.getNotificationPrefs();
    if (!prefs.enabled) {
      this.options.systemChannel.dismissAll();
      await this.options.notchChannel?.stop('notifications_disabled');
      this.emitStatusChanged();
      return;
    }
    if (this.platform === 'darwin' && prefs.macosStyle === 'notch') {
      this.options.notchChannel?.resetDegraded();
    }
    this.syncBadgeCount();
    await this.syncNotchLifecycle();
    await this.pushLiveActivitiesToNotch();
    this.emitStatusChanged();
  }

  /** 响应主窗口前后台焦点变更：回前台清除 Windows 闪光并撤回当前会话已读通知。 */
  public handleMainWindowForegroundChanged(foreground: boolean): void {
    if (!foreground) return;
    this.options.systemChannel.clearWindowFlash();
    if (this.focusContext.activeSessionId) {
      this.dismissSessionNotifications(this.focusContext.activeSessionId);
    }
  }

  /** 响应操作系统锁屏/解锁状态切换（保护锁屏隐私并暂停锁屏态灵动岛）。 */
  public handleScreenLockChanged(locked: boolean): void {
    this.isLocked = locked;
    if (locked) {
      void this.options.notchChannel?.dismissToast('');
    }
  }

  /** 响应与守护服务连接状态变化：断连时立即清零后台实况避免展示过期幽灵任务。 */
  public handleConnectionStatusChanged(status: string): void {
    if (status === 'disconnected' || status === 'error') {
      this.pendingApprovals.clear();
      this.backgroundTaskStartedAt.clear();
      this.focusContext = { ...this.focusContext, runningItems: [], pendingApprovalCount: 0 };
      this.floodGuard.reset();
      this.syncBadgeCount();
      void this.pushLiveActivitiesToNotch();
    }
  }

  /** 接收渲染层上报的焦点会话、活跃运行任务摘要与当前主题动态色板。 */
  public reportFocusContext(context: NotificationFocusContext): void {
    const prevSession = this.focusContext.activeSessionId;
    this.focusContext = context;
    if (
      this.options.isMainWindowForeground() &&
      context.activeSessionId &&
      context.activeSessionId !== prevSession
    ) {
      this.dismissSessionNotifications(context.activeSessionId);
    }

    const sanitizedColors = sanitizeNotchThemeColors(context.themeColors);
    if (sanitizedColors) {
      const nextKey = JSON.stringify(sanitizedColors);
      if (nextKey !== this.liveThemeColorsKey) {
        this.liveThemeColors = sanitizedColors;
        this.liveThemeColorsKey = nextKey;
        if (this.platform === 'darwin' && this.options.notchChannel) {
          const prefs = this.getNotificationPrefs();
          if (prefs.enabled && prefs.macosStyle === 'notch') {
            void this.options.notchChannel.updatePreferences(this.buildNotchPrefsPayload());
          }
        }
      }
    }

    this.syncBadgeCount();
    void this.pushLiveActivitiesToNotch();
  }

  /** 设置或取消临时勿扰截止时间（如「暂停提醒 1 小时」）。 */
  public setMuteUntil(mutedUntilUnixMs: number | null): NotificationRuntimeStatus {
    if (this.muteTimer) {
      clearTimeout(this.muteTimer);
      this.muteTimer = null;
    }
    const now = this.nowFn();
    if (typeof mutedUntilUnixMs === 'number' && Number.isFinite(mutedUntilUnixMs) && mutedUntilUnixMs > now) {
      this.mutedUntilUnixMs = Math.floor(mutedUntilUnixMs);
      const waitMs = Math.min(24 * 60 * 60 * 1000, this.mutedUntilUnixMs - now);
      this.muteTimer = setTimeout(() => {
        this.muteTimer = null;
        this.mutedUntilUnixMs = null;
        this.options.onMuteStateChanged?.(null);
        this.emitStatusChanged();
      }, waitMs);
    } else {
      this.mutedUntilUnixMs = null;
    }
    this.options.onMuteStateChanged?.(this.mutedUntilUnixMs);
    const status = this.getStatus();
    this.emitStatusChanged();
    return status;
  }

  /** 消费来自 `VerdorDaemon` `NoticeService.WatchNotices` 的原始通知帧。 */
  public async handleNoticeFrame(frame: NoticeFrame__Output): Promise<void> {
    if (this.disposed) return;

    // 1. 记录后台任务启动时刻，用于过滤 `< 5s` 瞬时命令正常退出
    if (frame.payload === 'backgroundTask' && frame.backgroundTask) {
      const st = String(frame.backgroundTask.status ?? '');
      if (st === 'TASK_STATUS_RUNNING' || st === '1') {
        this.backgroundTaskStartedAt.set(frame.backgroundTask.taskId, this.nowFn());
        return;
      }
    }

    // 2. 多端自动撤回：任意客户端完成审批裁决后，立刻撤回本机通知中心与灵动岛卡片
    if (frame.payload === 'approvalResolved' && frame.approvalResolved?.approvalId) {
      const approvalId = frame.approvalResolved.approvalId;
      const key = `approval:${approvalId}`;
      this.pendingApprovals.delete(approvalId);
      this.floodGuard.clearKey(key);
      this.options.systemChannel.dismiss(key);
      await this.options.notchChannel?.dismissToast(key);
      this.syncBadgeCount();
      await this.pushLiveActivitiesToNotch();
      return;
    }

    // 3. 会话删除或归档时清理该会话滞留通知
    if (
      frame.payload === 'sessionChanged' &&
      frame.sessionChanged &&
      (frame.sessionChanged.action === 'deleted' || frame.sessionChanged.action === 'archived')
    ) {
      this.dismissSessionNotifications(frame.sessionChanged.sessionId);
      return;
    }

    const prefs = this.getNotificationPrefs();
    const nodeId = this.options.getActiveNodeId() ?? undefined;
    const activeLocale = getMainLocale();
    const translatePolicy = (
      key: string,
      params?: Record<string, string | number>,
    ) => tMain(`notifications:policy.${key}`, params);
    const payload = buildNotificationFromNotice(frame, {
      nodeId,
      prefs,
      isLocked: this.isLocked,
      locale: activeLocale,
      translate: translatePolicy,
      getBackgroundTaskStartedMs: (taskId) => {
        const started = this.backgroundTaskStartedAt.get(taskId);
        this.backgroundTaskStartedAt.delete(taskId);
        return started;
      },
      nowMs: this.nowFn(),
    });

    if (!payload) return;

    // 记录待审批集合以驱动角标与灵动岛置顶实况（即便前台抑制弹窗，角标/实况仍保持精准）
    if (payload.approvalId) {
      this.pendingApprovals.set(payload.approvalId, {
        approvalId: payload.approvalId,
        sessionId: payload.sessionId ?? '',
        nodeId: payload.nodeId,
        notificationKey: payload.notificationKey,
        title: payload.title,
        subtitle: payload.body,
        canQuickApprove: payload.canQuickApprove,
        createdUnixMs: this.nowFn(),
      });
      this.syncBadgeCount();
      await this.pushLiveActivitiesToNotch();
    }

    if (this.isMutedNow()) return;

    const isForeground = this.options.isMainWindowForeground();
    if (shouldSuppressByFocus(payload, isForeground, this.focusContext, prefs)) {
      return;
    }

    const flood = this.floodGuard.evaluate(payload, this.nowFn(), {
      locale: activeLocale,
      translate: translatePolicy,
    });
    await this.deliverPayload(flood.payload, prefs, isForeground);
  }

  /** 响应应用/服务更新快照，按需发出低干扰「发现新版本」提醒。 */
  public async handleUpdaterSnapshot(snapshot: DesktopUpdaterSnapshot): Promise<void> {
    if (this.disposed) return;
    const prefs = this.getNotificationPrefs();
    if (!prefs.enabled || !prefs.categories.appUpdate || this.isMutedNow()) return;

    const desktopInfo = snapshot.desktop;
    if (
      desktopInfo.status !== 'available' &&
      desktopInfo.status !== 'downloaded'
    ) {
      return;
    }
    const latest = (desktopInfo.latestVersion ?? '').trim();
    if (!latest || latest === this.lastNotifiedDesktopUpdateVersion) return;
    this.lastNotifiedDesktopUpdateVersion = latest;

    const isReady = desktopInfo.status === 'downloaded';
    const payload: NormalizedNotificationPayload = {
      notificationKey: `appUpdate:desktop:${latest}`,
      category: 'appUpdate',
      priority: 'low',
      level: 'info',
      title: isReady
        ? tMain('notifications:system.updateReadyTitle', { version: latest })
        : tMain('notifications:system.updateAvailableTitle', { version: latest }),
      body: isReady
        ? tMain('notifications:system.updateReadyBody')
        : tMain('notifications:system.updateAvailableBody'),
      groupId: 'verdor:updates',
      route: 'settings:about',
      canQuickApprove: false,
      actions: [
        { id: 'open', label: tMain('notifications:system.updateActionView'), style: 'primary' },
      ],
      maskedForLockScreen: false,
    };
    await this.deliverPayload(payload, prefs, this.options.isMainWindowForeground());
  }

  /** 发送一条本地无副作用测试提醒（供设置页可视化即时验证）。 */
  public async sendTest(
    input: SendTestNotificationInput = {},
  ): Promise<SendTestNotificationResult> {
    const prefs = this.getNotificationPrefs();
    const wantNotch =
      this.platform === 'darwin' &&
      (input.channel === 'notch' ||
        (input.channel !== 'system' && prefs.macosStyle === 'notch'));

    const isApprovalSample = input.kind === 'approval';
    const testPayload: NormalizedNotificationPayload = {
      notificationKey: `test:${this.nowFn()}`,
      category: isApprovalSample ? 'approvalPending' : 'turnCompleted',
      priority: isApprovalSample ? 'high' : 'normal',
      level: isApprovalSample ? 'warning' : 'success',
      title: isApprovalSample
        ? tMain('notifications:system.testApprovalTitle')
        : tMain('notifications:system.testReadyTitle'),
      body: wantNotch
        ? tMain('notifications:system.testNotchBody')
        : tMain('notifications:system.testSystemBody'),
      groupId: 'verdor:test',
      canQuickApprove: false,
      actions: [
        { id: 'open', label: tMain('notifications:system.testActionOk'), style: 'primary' },
      ],
      maskedForLockScreen: false,
    };

    if (wantNotch && this.options.notchChannel) {
      this.options.notchChannel.resetDegraded();
      const delivered = await this.options.notchChannel.presentToast(
        testPayload,
        this.buildNotchPrefsPayload(),
      );
      this.emitStatusChanged();
      if (delivered) {
        return { ok: true, deliveredVia: 'notch' };
      }
      // 灵动岛不可用时清晰自动降级至系统通知
      const fallbackOk = this.options.systemChannel.show(testPayload, {
        silent: !prefs.soundEnabled,
        isMainForeground: false,
      });
      this.emitStatusChanged();
      return {
        ok: fallbackOk,
        deliveredVia: fallbackOk ? 'system' : 'none',
        reason: this.options.notchChannel.getSnapshot().lastFailureReason ?? undefined,
      };
    }

    const ok = this.options.systemChannel.show(testPayload, {
      silent: !prefs.soundEnabled,
      isMainForeground: false,
    });
    this.emitStatusChanged();
    return {
      ok,
      deliveredVia: ok ? 'system' : 'none',
      reason: ok ? undefined : (this.options.systemChannel.getLastFailureReason() ?? undefined),
    };
  }

  /** 引导打开系统通知权限设置页。 */
  public async openOsSettings(): Promise<boolean> {
    try {
      if (this.platform === 'darwin') {
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
        );
        return true;
      }
      if (this.platform === 'win32') {
        await shell.openExternal('ms-settings:notifications');
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /** 统一消费来自系统通知或 macOS 灵动岛的用户交互回执。 */
  public async handleInteraction(event: NotificationInteractionEvent): Promise<void> {
    if (event.actionId === 'mute_1h') {
      this.setMuteUntil(this.nowFn() + 60 * 60 * 1000);
      return;
    }

    if (event.actionId === 'approve_once' || event.actionId === 'deny') {
      const approvalId = event.approvalId?.trim();
      if (!approvalId) {
        this.focusAndNavigate(event);
        return;
      }
      const tracked = this.pendingApprovals.get(approvalId);
      // 并发已由其他设备处理或不在快捷白名单内时：静默撤回或回跳主窗，绝不盲点误提交
      if (!tracked) {
        this.options.systemChannel.dismiss(`approval:${approvalId}`);
        await this.options.notchChannel?.dismissToast(`approval:${approvalId}`);
        return;
      }
      if (!tracked.canQuickApprove && event.actionId === 'approve_once') {
        this.focusAndNavigate(event);
        return;
      }
      this.pendingApprovals.delete(approvalId);
      this.options.systemChannel.dismiss(tracked.notificationKey);
      await this.options.notchChannel?.dismissToast(tracked.notificationKey);
      this.syncBadgeCount();
      await this.pushLiveActivitiesToNotch();

      try {
        await this.options.submitQuickApproval({
          sessionId: tracked.sessionId,
          approvalId: tracked.approvalId,
          allowOnce: event.actionId === 'approve_once',
          nodeId: tracked.nodeId,
        });
      } catch {
        // 另一端抢先裁决引发的并发冲突静默收口，不打扰用户
      }
      return;
    }

    this.focusAndNavigate(event);
  }

  /** 退出应用时释放所有定时器、角标与灵动岛辅助进程。 */
  public async dispose(): Promise<void> {
    this.disposed = true;
    if (this.muteTimer) {
      clearTimeout(this.muteTimer);
      this.muteTimer = null;
    }
    this.options.systemChannel.dismissAll();
    await this.options.notchChannel?.dispose();
  }

  // ==============================
  // 私有路由分发、角标与灵动岛同步辅助
  // ==============================

  private getNotificationPrefs(): NotificationPreferences {
    const full = this.options.loadPreferences();
    return sanitizeNotificationPreferences(full.notifications, DEFAULT_NOTIFICATION_PREFERENCES);
  }

  private buildNotchPrefsPayload(): NotchHelperPreferencesPayload {
    const full = this.options.loadPreferences();
    const notif = sanitizeNotificationPreferences(
      full.notifications,
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
    const themePolarity: 'light' | 'dark' =
      full.theme === 'light'
        ? 'light'
        : full.theme === 'dark'
          ? 'dark'
          : nativeTheme?.shouldUseDarkColors
            ? 'dark'
            : 'light';
    const colorPalette: ColorPalette = isColorPalette(full.colorPalette)
      ? full.colorPalette
      : DEFAULT_COLOR_PALETTE;
    const motionMode: 'full' | 'reduced' | 'off' =
      full.motionMode === 'off'
        ? 'off'
        : full.motionMode === 'reduced'
          ? 'reduced'
          : 'full';
    return {
      themePolarity,
      colorPalette,
      ...(this.liveThemeColors ? { themeColors: this.liveThemeColors } : {}),
      motionMode,
      showLiveActivity: notif.notch.showLiveActivity,
      avoidMenuBarSides: notif.notch.avoidMenuBarSides,
      pauseInFullscreen: notif.notch.pauseInFullscreen,
      hideDuringScreenShare: notif.notch.hideDuringScreenShare,
      soundEnabled: notif.soundEnabled,
    };
  }

  private isMutedNow(): boolean {
    return this.getEffectiveMutedUntil() !== null;
  }

  private getEffectiveMutedUntil(): number | null {
    if (this.mutedUntilUnixMs !== null && this.mutedUntilUnixMs <= this.nowFn()) {
      this.mutedUntilUnixMs = null;
    }
    return this.mutedUntilUnixMs;
  }

  private async deliverPayload(
    payload: NormalizedNotificationPayload,
    prefs: NotificationPreferences,
    isForeground: boolean,
  ): Promise<void> {
    // macOS 灵动岛模式（锁屏态暂停灵动岛，按规则回落系统通知）
    const shouldUseNotch =
      this.platform === 'darwin' &&
      prefs.macosStyle === 'notch' &&
      !this.isLocked &&
      Boolean(this.options.notchChannel);

    if (shouldUseNotch && this.options.notchChannel) {
      const ok = await this.options.notchChannel.presentToast(
        payload,
        this.buildNotchPrefsPayload(),
      );
      if (ok) {
        if (prefs.notch.mirrorCriticalToSystem && payload.category === 'approvalPending') {
          this.options.systemChannel.show(payload, {
            silent: true,
            isMainForeground: isForeground,
          });
        }
        return;
      }
      // 灵动岛异常不可用 → 无缝降级回系统通知保证零丢失
    }

    this.options.systemChannel.show(payload, {
      silent: !prefs.soundEnabled,
      isMainForeground: isForeground,
    });
  }

  private async syncNotchLifecycle(): Promise<void> {
    if (this.platform !== 'darwin' || !this.options.notchChannel) return;
    const prefs = this.getNotificationPrefs();
    if (!prefs.enabled || prefs.macosStyle !== 'notch') {
      await this.options.notchChannel.stop('switched_to_system');
      return;
    }
    await this.options.notchChannel.ensureStarted(this.buildNotchPrefsPayload());
  }

  private async pushLiveActivitiesToNotch(): Promise<void> {
    if (this.platform !== 'darwin' || !this.options.notchChannel) return;
    const prefs = this.getNotificationPrefs();
    if (!prefs.enabled || prefs.macosStyle !== 'notch') return;

    const merged: NotificationLiveActivityItem[] = [];
    for (const ap of this.pendingApprovals.values()) {
      merged.push({
        id: `ap:${ap.approvalId}`,
        kind: 'approval_pending',
        title: ap.title,
        subtitle: ap.subtitle,
        sessionId: ap.sessionId,
        approvalId: ap.approvalId,
        startedUnixMs: ap.createdUnixMs,
      });
    }
    for (const item of this.focusContext.runningItems) {
      merged.push(item);
    }

    await this.options.notchChannel.syncLiveActivities({
      items: merged.slice(0, 5),
      totalPendingApprovals: Math.max(
        this.pendingApprovals.size,
        this.focusContext.pendingApprovalCount,
      ),
      totalRunning: this.focusContext.runningItems.length,
    });
  }

  private dismissSessionNotifications(sessionId: string): void {
    if (!sessionId) return;
    this.options.systemChannel.dismissBySession(sessionId);
    for (const [apId, ap] of this.pendingApprovals.entries()) {
      if (ap.sessionId === sessionId) {
        void this.options.notchChannel?.dismissToast(ap.notificationKey);
        this.pendingApprovals.delete(apId);
      }
    }
    void this.options.notchChannel?.dismissToast(
      `turnCompleted:${this.options.getActiveNodeId() ?? 'local'}:${sessionId}`,
    );
    void this.options.notchChannel?.dismissToast(
      `turnFailed:${this.options.getActiveNodeId() ?? 'local'}:${sessionId}`,
    );
    this.syncBadgeCount();
    void this.pushLiveActivitiesToNotch();
  }

  private syncBadgeCount(): void {
    const prefs = this.getNotificationPrefs();
    if (!prefs.enabled || !prefs.badgeEnabled) {
      this.options.systemChannel.setBadgeCount(0);
      return;
    }
    const count = Math.max(this.pendingApprovals.size, this.focusContext.pendingApprovalCount);
    this.options.systemChannel.setBadgeCount(count);
  }

  private focusAndNavigate(event: NotificationInteractionEvent): void {
    this.options.focusMainWindow();
    if (event.sessionId || event.approvalId || event.route) {
      this.options.onNavigate({
        nodeId: event.nodeId,
        sessionId: event.sessionId,
        approvalId: event.approvalId,
        route: event.route,
      });
    }
  }

  private emitStatusChanged(): void {
    this.options.onStatusChanged(this.getStatus());
  }
}
