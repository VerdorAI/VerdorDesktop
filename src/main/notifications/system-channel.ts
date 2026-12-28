/**
 * `[Main]` 跨平台操作系统原生通知通道（Electron 45 内置 `Notification` · macOS / Windows / Linux）。
 *
 * @remarks
 * 严格遵循 `design/0073` 与 `spec/0009` 零第三方依赖原则：
 * - macOS：支持 `id`、`groupId`、`actions` 按钮、`Notification.remove(id)` 撤回、Dock 角标与单次柔和弹跳；
 * - Windows：配合 `app.setAppUserModelId('dev.verdor.desktop')`、`Notification.handleActivation()`、
 *   分组头 `groupTitle` 与窗口最小化柔和闪光；
 * - Linux：探测 `Notification.isSupported()`、使用本地解压 `nativeImage` 图标、映射 `urgency`。
 */

import {
  app,
  nativeImage,
  Notification,
  type BrowserWindow,
  type NativeImage,
  type NotificationAction,
  type NotificationConstructorOptions,
} from 'electron';
import { resolveAppResourceIconPath } from '../app/resource-icons';
import { tMain } from '../i18n';
import type {
  NormalizedNotificationPayload,
  NotificationInteractionEvent,
} from './types';

// ==============================
// 导出系统通知通道配置与管理器
// ==============================

/** `[Main]` {@link SystemNotificationChannel} 初始化依赖与交互事件回调配置。 */
export interface SystemNotificationChannelOptions {
  readonly getMainWindow: () => BrowserWindow | null;
  readonly onInteraction: (event: NotificationInteractionEvent) => void;
  readonly onFailure?: (reason: string) => void;
}

interface DeliveredEntry {
  readonly notification: Notification;
  readonly payload: NormalizedNotificationPayload;
}

/**
 * `[Main]` 统一封装 macOS / Windows / Linux 三端原生通知投递、撤回与角标反馈。
 */
export class SystemNotificationChannel {
  private readonly activeByKey = new Map<string, DeliveredEntry>();
  private cachedIcon: NativeImage | null | undefined = undefined;
  private activationHookInstalled = false;
  private lastFailureReason: string | null = null;

  public constructor(private readonly options: SystemNotificationChannelOptions) {
    this.installWindowsActivationHandler();
  }

  /** 查询当前操作系统环境是否支持 Electron 原生系统通知。 */
  public isSupported(): boolean {
    try {
      return typeof Notification?.isSupported === 'function' ? Notification.isSupported() : false;
    } catch {
      return false;
    }
  }

  /** 获取最近一次原生投递失败诊断文本（成功投递后清空）。 */
  public getLastFailureReason(): string | null {
    return this.lastFailureReason;
  }

  /** 投递或原位替换一条跨平台原生系统通知。 */
  public show(
    payload: NormalizedNotificationPayload,
    opts: { readonly silent: boolean; readonly isMainForeground: boolean },
  ): boolean {
    if (!this.isSupported()) {
      this.recordFailure(tMain('notifications:system.unsupported'));
      return false;
    }

    // 同一 notificationKey 先清理旧实例，确保不重复堆叠
    this.dismiss(payload.notificationKey);

    const isMac = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    const isLinux = process.platform === 'linux';

    const actions: NotificationAction[] =
      !payload.maskedForLockScreen && payload.actions.length > 0
        ? payload.actions.map((act) => ({
            type: 'button',
            text: act.label,
          }))
        : [];

    const icon = !isMac ? this.resolveNotificationIcon() : undefined;
    const urgency: 'low' | 'normal' | 'critical' =
      payload.priority === 'high'
        ? 'critical'
        : payload.priority === 'low'
          ? 'low'
          : 'normal';

    const ctorOpts: NotificationConstructorOptions = {
      id: payload.notificationKey,
      groupId: payload.groupId,
      title: payload.title,
      body: payload.body,
      silent: opts.silent,
      ...(icon ? { icon } : {}),
      ...(isWin ? { groupTitle: tMain('notifications:system.groupTitle') } : {}),
      ...(isWin || isLinux ? { urgency } : {}),
      ...(actions.length > 0 ? { actions } : {}),
    };

    try {
      const n = new Notification(ctorOpts);
      this.activeByKey.set(payload.notificationKey, { notification: n, payload });

      n.on('show', () => {
        if (this.lastFailureReason !== null) {
          this.lastFailureReason = null;
        }
      });

      n.on('failed', (_event, error) => {
        this.activeByKey.delete(payload.notificationKey);
        const message =
          typeof error === 'string' && error.trim()
            ? error.trim()
            : tMain('notifications:system.deliveryBlocked');
        this.recordFailure(message);
      });

      n.on('click', () => {
        this.activeByKey.delete(payload.notificationKey);
        this.options.onInteraction({
          actionId: 'open',
          notificationKey: payload.notificationKey,
          nodeId: payload.nodeId,
          sessionId: payload.sessionId,
          approvalId: payload.approvalId,
          route: payload.route,
        });
      });

      n.on('action', (_details, actionIndex) => {
        this.activeByKey.delete(payload.notificationKey);
        const picked = payload.actions[actionIndex];
        this.options.onInteraction({
          actionId: picked?.id ?? 'open',
          notificationKey: payload.notificationKey,
          nodeId: payload.nodeId,
          sessionId: payload.sessionId,
          approvalId: payload.approvalId,
          route: payload.route,
        });
      });

      n.on('close', () => {
        const current = this.activeByKey.get(payload.notificationKey);
        if (current?.notification === n) {
          this.activeByKey.delete(payload.notificationKey);
        }
      });

      n.show();

      // 柔和的平台图标辅助提示（仅在后台时触发）
      if (!opts.isMainForeground) {
        if (isMac && payload.priority === 'high') {
          try {
            app.dock?.bounce('informational');
          } catch {
            // 忽略无 Dock 或测试环境异常
          }
        } else if (isWin) {
          const win = this.options.getMainWindow();
          if (win && !win.isDestroyed() && typeof win.flashFrame === 'function') {
            win.flashFrame(true);
          }
        }
      }

      return true;
    } catch (err) {
      this.activeByKey.delete(payload.notificationKey);
      this.recordFailure(
        err instanceof Error && err.message
          ? err.message
          : tMain('notifications:system.createFailed'),
      );
      return false;
    }
  }

  /** 按去重键跨平台撤回已投递通知（覆盖 macOS 通知中心与 Windows 操作中心）。 */
  public dismiss(notificationKey: string): void {
    const entry = this.activeByKey.get(notificationKey);
    if (entry) {
      this.activeByKey.delete(notificationKey);
      try {
        entry.notification.close();
      } catch {
        // 忽略已过期通知关闭异常
      }
    }
    if (
      process.platform === 'darwin' &&
      typeof (Notification as unknown as { remove?: (id: string) => void }).remove === 'function'
    ) {
      try {
        (Notification as unknown as { remove: (id: string) => void }).remove(notificationKey);
      } catch {
        // 忽略移除异常
      }
    }
  }

  /** 按会话 ID 批量撤回该会话所有滞留通知。 */
  public dismissBySession(sessionId: string): void {
    if (!sessionId) return;
    for (const [key, entry] of this.activeByKey.entries()) {
      if (entry.payload.sessionId === sessionId) {
        this.dismiss(key);
      }
    }
    if (
      process.platform === 'darwin' &&
      typeof (Notification as unknown as { removeGroup?: (groupId: string) => void }).removeGroup ===
        'function'
    ) {
      try {
        (Notification as unknown as { removeGroup: (groupId: string) => void }).removeGroup(
          `session:${sessionId}`,
        );
      } catch {
        // 忽略分组移除异常
      }
    }
  }

  /** 撤回本应用全部已投递通知并清空角标与任务栏闪烁。 */
  public dismissAll(): void {
    for (const key of [...this.activeByKey.keys()]) {
      this.dismiss(key);
    }
    if (
      process.platform === 'darwin' &&
      typeof (Notification as unknown as { removeAll?: () => void }).removeAll === 'function'
    ) {
      try {
        (Notification as unknown as { removeAll: () => void }).removeAll();
      } catch {
        // 忽略清理异常
      }
    }
    this.setBadgeCount(0);
    this.clearWindowFlash();
  }

  /** 更新应用图标未读角标（macOS Dock / Linux Unity·Badge）。 */
  public setBadgeCount(count: number): void {
    const safeCount = Math.max(0, Math.floor(count));
    try {
      if (process.platform === 'darwin' && app.dock && typeof app.dock.setBadge === 'function') {
        app.dock.setBadge(safeCount > 0 ? String(safeCount) : '');
      } else if (typeof app.setBadgeCount === 'function') {
        app.setBadgeCount(safeCount);
      }
    } catch {
      // 无头测试或不支持角标的桌面环境静默跳过
    }
  }

  /** 窗口恢复前台时清除 Windows 任务栏闪烁。 */
  public clearWindowFlash(): void {
    if (process.platform !== 'win32') return;
    const win = this.options.getMainWindow();
    if (win && !win.isDestroyed() && typeof win.flashFrame === 'function') {
      try {
        win.flashFrame(false);
      } catch {
        // 忽略清理异常
      }
    }
  }

  private recordFailure(reason: string): void {
    this.lastFailureReason = reason;
    this.options.onFailure?.(reason);
  }

  private resolveNotificationIcon(): NativeImage | undefined {
    if (this.cachedIcon !== undefined) {
      return this.cachedIcon ?? undefined;
    }
    try {
      const iconPath = resolveAppResourceIconPath('icon.png');
      if (iconPath && typeof nativeImage?.createFromPath === 'function') {
        const img = nativeImage.createFromPath(iconPath);
        if (!img.isEmpty()) {
          this.cachedIcon = img;
          return img;
        }
      }
    } catch {
      // 忽略测试环境无 nativeImage
    }
    this.cachedIcon = null;
    return undefined;
  }

  private installWindowsActivationHandler(): void {
    if (this.activationHookInstalled || process.platform !== 'win32') return;
    const handleActivation = (
      Notification as unknown as {
        handleActivation?: (
          cb: (details: { id?: string; type?: string; actionIndex?: number }) => void,
        ) => void;
      }
    )?.handleActivation;
    if (typeof handleActivation !== 'function') return;

    this.activationHookInstalled = true;
    try {
      handleActivation((details) => {
        const key = details?.id;
        const entry = key ? this.activeByKey.get(key) : undefined;
        if (entry) {
          this.activeByKey.delete(key!);
          const picked =
            details?.type === 'action' && typeof details.actionIndex === 'number'
              ? entry.payload.actions[details.actionIndex]
              : undefined;
          this.options.onInteraction({
            actionId: picked?.id ?? 'open',
            notificationKey: entry.payload.notificationKey,
            nodeId: entry.payload.nodeId,
            sessionId: entry.payload.sessionId,
            approvalId: entry.payload.approvalId,
            route: entry.payload.route,
          });
          return;
        }
        // 冷启动或操作中心旧通知兜底唤起主窗
        this.options.onInteraction({
          actionId: 'open_app',
          notificationKey: key,
        });
      });
    } catch {
      // 忽略不支持环境的注册异常
    }
  }
}
