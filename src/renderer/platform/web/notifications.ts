/**
 * `[Renderer]` 纯 Web SPA 浏览器原生 `Notification` 桥接实现（`design/0073`）。
 *
 * @remarks
 * - **严禁首屏自动弹窗索权**：绝不在构造函数或组件挂载时调用 `Notification.requestPermission()`，
 *   仅在用户点击设置页「开启浏览器通知」按钮触发 {@link WebNotificationsBridge.requestWebPermission} 时申请权限；
 * - **同源门控与防洪**：直接复用 `@shared/notifications-policy` 纯函数引擎，确保事件归一化、
 *   前后台聚焦门控与突发折叠行为与桌面端一致；
 * - **自动关闭**：审批已处理或浏览器标签页恢复前台可见时，自动关闭对应已展示通知。
 */

import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { DesktopNotificationsBridge } from '@shared/contracts/apis/notifications';
import {
  NotificationFloodGuard,
  buildNotificationFromNotice,
  shouldSuppressByFocus,
  type NormalizedNotificationPayload,
} from '@shared/notifications-policy';
import type { NoticeFrame__Output } from '@shared/types/index';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
  type NotificationFocusContext,
  type NotificationNavigateEvent,
  type NotificationPreferences,
  type NotificationRuntimeStatus,
  type SendTestNotificationInput,
  type SendTestNotificationResult,
} from '@shared/types/notifications';

/** `[Renderer]` {@link WebNotificationsBridge} 初始化选项。 */
export interface WebNotificationsBridgeOptions {
  readonly readPreferences: () => NotificationPreferences;
  readonly now?: () => number;
}

type BrowserNotificationCtor = typeof Notification;

function getBrowserNotificationCtor(): BrowserNotificationCtor | null {
  if (typeof globalThis === 'undefined') return null;
  const candidate = (globalThis as { Notification?: BrowserNotificationCtor }).Notification;
  return typeof candidate === 'function' ? candidate : null;
}

function readWebPermission(): 'default' | 'granted' | 'denied' | 'unsupported' {
  const ctor = getBrowserNotificationCtor();
  if (!ctor) return 'unsupported';
  const perm = ctor.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'default';
}

function isDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState === 'visible';
}

/**
 * `[Renderer]` 基于浏览器原生 `Notification` API 实现的纯 Web 通知桥接（`design/0073`）。
 *
 * @remarks
 * 复用 `@shared/notifications-policy` 策略引擎与防洪折叠器；严禁自动弹窗申请通知权限，
 * 并在页面恢复可见或销毁时及时清理已展示通知与窗口监听。
 */
export class WebNotificationsBridge implements DesktopNotificationsBridge {
  private readonly readPreferences: () => NotificationPreferences;
  private readonly now: () => number;
  private readonly floodGuard = new NotificationFloodGuard();
  private readonly activeNotifications = new Map<string, Notification>();
  private readonly backgroundTaskStartedMs = new Map<string, number>();
  private readonly statusListeners = new Set<(status: NotificationRuntimeStatus) => void>();
  private readonly navigateListeners = new Set<(event: NotificationNavigateEvent) => void>();

  private focusContext: NotificationFocusContext = {
    activeNodeId: null,
    activeSessionId: null,
    activeRoute: '/',
    runningItems: [],
    pendingApprovalCount: 0,
  };
  private mutedUntilUnixMs: number | null = null;
  private lastFailureReason: string | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(options: WebNotificationsBridgeOptions) {
    this.readPreferences = options.readPreferences;
    this.now = options.now ?? (() => Date.now());

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.visibilityListener = () => {
        if (document.visibilityState === 'visible') {
          this.closeAllActive();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  async getStatus(): Promise<NotificationRuntimeStatus> {
    return this.buildStatusSnapshot();
  }

  async requestWebPermission(): Promise<NotificationRuntimeStatus> {
    const ctor = getBrowserNotificationCtor();
    if (!ctor || typeof ctor.requestPermission !== 'function') {
      this.lastFailureReason = '当前浏览器不支持网页系统通知';
      const snap = this.buildStatusSnapshot();
      this.emitStatus(snap);
      return snap;
    }

    try {
      const result = await ctor.requestPermission();
      this.lastFailureReason =
        result === 'denied' ? '浏览器已拒绝通知权限，请在地址栏站点设置中重新允许' : null;
    } catch {
      this.lastFailureReason = '未能请求浏览器通知权限';
    }
    const snap = this.buildStatusSnapshot();
    this.emitStatus(snap);
    return snap;
  }

  async sendTest(input?: SendTestNotificationInput): Promise<SendTestNotificationResult> {
    const ctor = getBrowserNotificationCtor();
    if (!ctor) {
      return {
        ok: false,
        deliveredVia: 'none',
        reason: '当前浏览器不支持网页通知',
      };
    }
    const perm = readWebPermission();
    if (perm !== 'granted') {
      return {
        ok: false,
        deliveredVia: 'none',
        reason:
          perm === 'denied'
            ? '浏览器已禁止当前站点的通知权限，请在浏览器站点设置中开启'
            : '请先点击「开启浏览器通知」授予权限',
      };
    }

    const prefs = sanitizeNotificationPreferences(
      this.readPreferences(),
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
    const isApproval = input?.kind === 'approval';
    const ok = this.showBrowserNotification(
      {
        notificationKey: `test:${this.now()}`,
        category: isApproval ? 'approvalPending' : 'turnCompleted',
        priority: isApproval ? 'high' : 'normal',
        level: isApproval ? 'warning' : 'success',
        title: isApproval ? '测试审批提醒 · 幽篁' : '幽篁通知已就绪',
        body: isApproval
          ? '这是浏览器审批提醒测试，点击可回到当前页面。'
          : '这是一条来自幽篁的测试提醒，切换至其他标签页后也能及时收到进度。',
        groupId: 'verdor:test',
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: false,
      },
      prefs,
    );

    return ok
      ? { ok: true, deliveredVia: 'web' }
      : {
          ok: false,
          deliveredVia: 'none',
          reason: this.lastFailureReason ?? '未能发送浏览器测试通知',
        };
  }

  async openOsSettings(): Promise<boolean> {
    return false;
  }

  async setMuteUntil(mutedUntilUnixMs: number | null): Promise<NotificationRuntimeStatus> {
    this.mutedUntilUnixMs =
      typeof mutedUntilUnixMs === 'number' && mutedUntilUnixMs > this.now()
        ? Math.floor(mutedUntilUnixMs)
        : null;
    const snap = this.buildStatusSnapshot();
    this.emitStatus(snap);
    return snap;
  }

  async reportContext(context: NotificationFocusContext): Promise<void> {
    this.focusContext = {
      activeNodeId: context.activeNodeId ?? null,
      activeSessionId: context.activeSessionId ?? null,
      activeRoute: context.activeRoute || '/',
      runningItems: Array.isArray(context.runningItems) ? [...context.runningItems] : [],
      pendingApprovalCount: Math.max(0, Math.floor(context.pendingApprovalCount || 0)),
    };
  }

  onStatusChanged(cb: (status: NotificationRuntimeStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  onNavigate(cb: (event: NotificationNavigateEvent) => void): () => void {
    this.navigateListeners.add(cb);
    return () => {
      this.navigateListeners.delete(cb);
    };
  }

  /**
   * 消费来自守护进程下行流的 `NoticeFrame`，按权限、静音、前后台与防洪规则决定是否弹出浏览器通知。
   */
  handleNoticeFrame(frame: NoticeFrame__Output, nodeId?: string): void {
    if (!frame) return;

    if (frame.payload === 'approvalResolved' && frame.approvalResolved?.approvalId) {
      this.closeByKey(`approval:${frame.approvalResolved.approvalId}`);
      this.floodGuard.clearKey(`approval:${frame.approvalResolved.approvalId}`);
      return;
    }

    if (frame.payload === 'backgroundTask' && frame.backgroundTask) {
      const status = String(frame.backgroundTask.status ?? '');
      if (status === 'TASK_STATUS_RUNNING' || status === '1') {
        this.backgroundTaskStartedMs.set(frame.backgroundTask.taskId, this.now());
        return;
      }
    }

    if (readWebPermission() !== 'granted') return;

    const nowMs = this.now();
    if (this.mutedUntilUnixMs !== null) {
      if (nowMs < this.mutedUntilUnixMs) return;
      this.mutedUntilUnixMs = null;
      this.emitStatus(this.buildStatusSnapshot());
    }

    const prefs = sanitizeNotificationPreferences(
      this.readPreferences(),
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
    const activeLocale = getActiveRendererLocale();
    const translatePolicy = (
      key: string,
      params?: Record<string, string | number>,
    ) =>
      String(
        rendererI18n.t(`notifications:policy.${key}`, {
          lng: activeLocale,
          ...(params ?? {}),
        }),
      );
    const payload = buildNotificationFromNotice(frame, {
      nodeId,
      prefs,
      isLocked: false,
      locale: activeLocale,
      translate: translatePolicy,
      getBackgroundTaskStartedMs: (taskId) => this.backgroundTaskStartedMs.get(taskId),
      nowMs,
    });
    if (!payload) return;

    if (shouldSuppressByFocus(payload, isDocumentVisible(), this.focusContext, prefs)) {
      return;
    }

    const decision = this.floodGuard.evaluate(payload, nowMs, {
      locale: activeLocale,
      translate: translatePolicy,
    });
    this.showBrowserNotification(decision.payload, prefs);
  }

  dispose(): void {
    this.closeAllActive();
    this.floodGuard.reset();
    this.backgroundTaskStartedMs.clear();
    this.statusListeners.clear();
    this.navigateListeners.clear();
    if (
      this.visibilityListener &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  private showBrowserNotification(
    payload: NormalizedNotificationPayload,
    prefs: NotificationPreferences,
  ): boolean {
    const Ctor = getBrowserNotificationCtor();
    if (!Ctor || readWebPermission() !== 'granted') return false;

    this.closeByKey(payload.notificationKey);
    try {
      const instance = new Ctor(payload.title, {
        body: payload.body,
        tag: payload.notificationKey,
        silent: !prefs.soundEnabled,
      });
      instance.onclick = () => {
        try {
          if (typeof window !== 'undefined' && typeof window.focus === 'function') {
            window.focus();
          }
        } catch {
          // 忽略受限浏览器环境的聚焦限制
        }
        instance.close();
        this.activeNotifications.delete(payload.notificationKey);
        this.emitNavigate({
          nodeId: payload.nodeId,
          sessionId: payload.sessionId,
          approvalId: payload.approvalId,
          route: payload.route,
        });
      };
      instance.onclose = () => {
        if (this.activeNotifications.get(payload.notificationKey) === instance) {
          this.activeNotifications.delete(payload.notificationKey);
        }
      };
      this.activeNotifications.set(payload.notificationKey, instance);
      this.lastFailureReason = null;
      return true;
    } catch (err) {
      this.lastFailureReason = err instanceof Error ? err.message : '浏览器通知创建失败';
      this.emitStatus(this.buildStatusSnapshot());
      return false;
    }
  }

  private closeByKey(key: string): void {
    const existing = this.activeNotifications.get(key);
    if (!existing) return;
    this.activeNotifications.delete(key);
    try {
      existing.close();
    } catch {
      // 忽略关闭已销毁通知的异常
    }
  }

  private closeAllActive(): void {
    for (const key of Array.from(this.activeNotifications.keys())) {
      this.closeByKey(key);
    }
  }

  private buildStatusSnapshot(): NotificationRuntimeStatus {
    const webPermission = readWebPermission();
    const nowMs = this.now();
    if (this.mutedUntilUnixMs !== null && nowMs >= this.mutedUntilUnixMs) {
      this.mutedUntilUnixMs = null;
    }
    return {
      platform: 'web',
      osSupported: webPermission !== 'unsupported',
      webPermission,
      notchAvailable: false,
      hasPhysicalNotch: false,
      notchDisplayMode: 'unavailable',
      notchActive: false,
      lastSystemFailureReason: this.lastFailureReason,
      lastNotchFailureReason: null,
      mutedUntilUnixMs: this.mutedUntilUnixMs,
    };
  }

  private emitStatus(status: NotificationRuntimeStatus): void {
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch {
        // 单订阅者异常不影响其他监听者
      }
    }
  }

  private emitNavigate(event: NotificationNavigateEvent): void {
    for (const listener of this.navigateListeners) {
      try {
        listener(event);
      } catch {
        // 单订阅者异常不影响其他监听者
      }
    }
  }
}
