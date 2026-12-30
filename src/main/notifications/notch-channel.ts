/**
 * `[Main]` macOS 刘海灵动岛生命周期控制器：懒启动、3 次指数退避自愈、自动降级与顶部防叠压协调（`design/0073`）。
 */

import type {
  NotchDisplayMode,
  NotificationLiveActivityItem,
} from '../../shared/types/notifications';
import { tMain } from '../i18n';
import type {
  NormalizedNotificationPayload,
  NotchHelperActionEvent,
  NotchHelperPreferencesPayload,
  NotchHelperTransport,
} from './types';

// ==============================
// 导出常量与通道配置契约
// ==============================

const RESTART_BACKOFF_DELAYS_MS = [1_000, 3_000, 8_000] as const;

/** `[Main]` {@link NotchIslandChannel} 初始化选项与生命周期回调集合（`design/0073`）。 */
export interface NotchIslandChannelOptions {
  readonly desktopVersion: string;
  readonly transport: NotchHelperTransport;
  readonly isAvailable: () => boolean;
  readonly onAction: (event: NotchHelperActionEvent) => void;
  readonly onStateChanged: () => void;
  readonly onReservedBottomChanged?: (reservedBottomPt: number) => void;
  readonly restartDelaysMs?: readonly number[];
}

/** `[Main]` macOS 刘海灵动岛当前可用性、物理刘海形态与避让高度只读快照。 */
export interface NotchIslandSnapshot {
  readonly available: boolean;
  readonly active: boolean;
  readonly degraded: boolean;
  readonly hasPhysicalNotch: boolean;
  readonly displayMode: NotchDisplayMode;
  readonly lastFailureReason: string | null;
  readonly reservedBottomPt: number;
}

/**
 * `[Main]` 托管 macOS 原生 `verdor-notch-helper` 通道，异常时自动降级并通知上层退回系统通知。
 */
export class NotchIslandChannel {
  private readonly restartDelaysMs: readonly number[];
  private active = false;
  private starting: Promise<boolean> | null = null;
  private degraded = false;
  private crashCount = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  private hasPhysicalNotch = false;
  private displayMode: NotchDisplayMode = 'unavailable';
  private reservedBottomPt = 0;
  private lastFailureReason: string | null = null;
  private latestPreferences: NotchHelperPreferencesPayload | null = null;
  private latestLiveActivities: {
    readonly items: readonly NotificationLiveActivityItem[];
    readonly totalPendingApprovals: number;
    readonly totalRunning: number;
  } = { items: [], totalPendingApprovals: 0, totalRunning: 0 };

  private toastSeq = 0;
  private readonly unsubs: Array<() => void> = [];

  public constructor(private readonly options: NotchIslandChannelOptions) {
    this.restartDelaysMs = options.restartDelaysMs ?? RESTART_BACKOFF_DELAYS_MS;
    this.unsubs.push(
      options.transport.onAction((event) => {
        this.options.onAction(event);
      }),
      options.transport.onScreenGeometryChanged((ev) => {
        this.hasPhysicalNotch = ev.hasPhysicalNotch;
        this.displayMode = ev.displayMode;
        this.updateReservedBottom(ev.reservedBottomPt);
        this.options.onStateChanged();
      }),
      options.transport.onHoverStateChanged((ev) => {
        this.updateReservedBottom(ev.reservedBottomPt);
      }),
      options.transport.onUnexpectedExit((info) => {
        this.handleUnexpectedExit(info);
      }),
    );
  }

  /** 获取当前灵动岛辅助程序状态与几何快照。 */
  public getSnapshot(): NotchIslandSnapshot {
    const available = !this.degraded && this.options.isAvailable();
    return {
      available,
      active: this.active,
      degraded: this.degraded,
      hasPhysicalNotch: this.hasPhysicalNotch,
      displayMode: this.active ? this.displayMode : available ? this.displayMode : 'unavailable',
      lastFailureReason: this.lastFailureReason,
      reservedBottomPt: this.active ? this.reservedBottomPt : 0,
    };
  }

  /** 返回当前存活的 `verdor-notch-helper` 子进程 PID；未运行时返回 `null`（只读，`design/0101`）。 */
  public getHelperPid(): number | null {
    return this.options.transport.getHelperPid?.() ?? null;
  }

  /** 懒启动并同步最新偏好与后台实况；失败时自动返回 `false` 供上层降级至系统通知。 */
  public async ensureStarted(prefs: NotchHelperPreferencesPayload): Promise<boolean> {
    if (this.disposed) return false;
    this.latestPreferences = prefs;
    if (this.degraded || !this.options.isAvailable()) {
      return false;
    }
    if (this.active) {
      await this.pushPreferencesSafe(prefs);
      return true;
    }
    if (this.starting) {
      return this.starting;
    }

    this.starting = (async () => {
      try {
        const hs = await this.options.transport.handshake(this.options.desktopVersion);
        if (!hs.ok || this.disposed) {
          throw new Error(tMain('notifications:notch.handshakeFailed'));
        }
        this.active = true;
        this.degraded = false;
        this.crashCount = 0;
        this.lastFailureReason = null;
        this.hasPhysicalNotch = hs.hasPhysicalNotch;
        this.displayMode = hs.displayMode;
        this.updateReservedBottom(hs.hasPhysicalNotch ? hs.notchHeightPt : hs.menuBarHeightPt);

        if (this.latestPreferences) {
          await this.options.transport.setPreferences(this.latestPreferences);
        }
        await this.options.transport.syncLiveActivities(this.latestLiveActivities);
        this.options.onStateChanged();
        return true;
      } catch (err) {
        this.active = false;
        this.lastFailureReason =
          err instanceof Error && err.message ? err.message : tMain('notifications:notch.unavailable');
        this.degraded = true;
        this.updateReservedBottom(0);
        this.options.onStateChanged();
        return false;
      } finally {
        this.starting = null;
      }
    })();

    return this.starting;
  }

  /** 允许用户主动重新尝试启动（例如重新切换至灵动岛或点击预览按钮）。 */
  public resetDegraded(): void {
    this.degraded = false;
    this.crashCount = 0;
    this.lastFailureReason = null;
  }

  /** 同步最新主题、动效与灵动岛显示偏好。 */
  public async updatePreferences(prefs: NotchHelperPreferencesPayload): Promise<void> {
    this.latestPreferences = prefs;
    if (!this.active) return;
    await this.pushPreferencesSafe(prefs);
  }

  /** 同步后台运行实况列表（空列表且无通知时 Helper 自动归隐 `dormant`）。 */
  public async syncLiveActivities(payload: {
    readonly items: readonly NotificationLiveActivityItem[];
    readonly totalPendingApprovals: number;
    readonly totalRunning: number;
  }): Promise<void> {
    this.latestLiveActivities = payload;
    if (!this.active) return;
    try {
      await this.options.transport.syncLiveActivities(payload);
    } catch {
      // 管道异常交由 onUnexpectedExit 处理自愈或降级
    }
  }

  /** 在灵动岛上展开一条瞬态通知；返回 `false` 表示需降级回系统通知。 */
  public async presentToast(
    payload: NormalizedNotificationPayload,
    prefs: NotchHelperPreferencesPayload,
  ): Promise<boolean> {
    const ready = await this.ensureStarted(prefs);
    if (!ready) return false;
    const toastId = `toast-${++this.toastSeq}`;
    try {
      await this.options.transport.presentToast({
        toastId,
        notificationKey: payload.notificationKey,
        level: payload.level,
        category: payload.category,
        title: payload.title,
        body: payload.body,
        sessionId: payload.sessionId,
        approvalId: payload.approvalId,
        autoDismissMs: payload.category === 'approvalPending' ? 8_000 : 4_500,
        actions: payload.actions,
      });
      return true;
    } catch (err) {
      this.lastFailureReason =
        err instanceof Error && err.message ? err.message : tMain('notifications:notch.deliveryFailed');
      this.options.onStateChanged();
      return false;
    }
  }

  /** 撤回指定去重键对应的灵动岛卡片。 */
  public async dismissToast(notificationKey: string): Promise<void> {
    if (!this.active) return;
    try {
      await this.options.transport.dismissToast({ notificationKey });
    } catch {
      // 忽略撤回非致命异常
    }
  }

  /** 停用并回收灵动岛子进程（如切回系统通知模式、关闭总开关或应用退出）。 */
  public async stop(reason = 'disabled'): Promise<void> {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.active = false;
    this.updateReservedBottom(0);
    try {
      await this.options.transport.shutdown(reason);
    } catch {
      // 忽略退出异常
    }
    this.options.onStateChanged();
  }

  /** 彻底销毁通道与全部监听。 */
  public async dispose(): Promise<void> {
    this.disposed = true;
    for (const unsub of this.unsubs.splice(0)) {
      try {
        unsub();
      } catch {
        // 忽略清理异常
      }
    }
    await this.stop('app_shutdown');
  }

  private async pushPreferencesSafe(prefs: NotchHelperPreferencesPayload): Promise<void> {
    try {
      await this.options.transport.setPreferences(prefs);
    } catch {
      // 忽略瞬时写入异常
    }
  }

  private updateReservedBottom(next: number): void {
    const safe = Math.max(0, Math.round(next));
    if (this.reservedBottomPt !== safe) {
      this.reservedBottomPt = safe;
      this.options.onReservedBottomChanged?.(safe);
    }
  }

  private handleUnexpectedExit(info: { code: number | null; signal: string | null }): void {
    this.active = false;
    this.updateReservedBottom(0);
    if (this.disposed) return;

    this.crashCount += 1;
    if (this.crashCount > this.restartDelaysMs.length) {
      this.degraded = true;
      this.lastFailureReason = tMain('notifications:notch.degradedAfterCrashes');
      this.options.onStateChanged();
      return;
    }

    const delayMs = this.restartDelaysMs[this.crashCount - 1] ?? 1_000;
    this.lastFailureReason = tMain('notifications:notch.unexpectedExitRecovering', {
      code: String(info.code),
    });
    this.options.onStateChanged();

    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.disposed || !this.latestPreferences) return;
      void this.ensureStarted(this.latestPreferences);
    }, delayMs);
  }
}
