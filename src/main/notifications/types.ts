/**
 * `[Main]` 跨平台系统通知与 macOS 刘海灵动岛主进程内部类型契约（`design/0073`）。
 */

import type { ColorPalette } from '../../shared/types/preferences';
import type {
  NotchDisplayMode,
  NotchThemeColors,
  NotificationCategoryKey,
  NotificationLiveActivityItem,
} from '../../shared/types/notifications';
import type {
  NormalizedNotificationPayload,
  NotificationActionButton,
  NotificationPriority,
  NotificationVisualLevel,
} from '../../shared/notifications-policy';

// ==============================
// 导出归一化通知与动作事件类型
// ==============================

export type {
  NormalizedNotificationPayload,
  NotificationActionButton,
  NotificationPriority,
  NotificationVisualLevel,
};

/** 用户在系统通知或 macOS 灵动岛上触发的交互事件。 */
export interface NotificationInteractionEvent {
  readonly actionId: 'open' | 'approve_once' | 'deny' | 'mute_1h' | 'open_app';
  readonly notificationKey?: string;
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
  readonly route?: string;
}

// ==============================
// 导出 macOS 灵动岛 Helper 通信协议类型
// ==============================

/** `[Main]` macOS 刘海辅助进程握手返回的硬件刘海几何与版本信息。 */
export interface NotchHelperHandshakeResult {
  readonly ok: boolean;
  readonly helperVersion: string;
  readonly macosVersion: string;
  readonly hasPhysicalNotch: boolean;
  readonly notchWidthPt: number;
  readonly notchHeightPt: number;
  readonly menuBarHeightPt: number;
  readonly displayMode: NotchDisplayMode;
}

/** `[Main]` 下发给 macOS 刘海辅助进程的外观、动效与防打扰运行偏好载荷。 */
export interface NotchHelperPreferencesPayload {
  readonly themePolarity: 'light' | 'dark';
  readonly colorPalette: ColorPalette;
  /** 渲染层动态采样的当前主题（含插件主题）9 项语义色；缺省时 Helper 回退内置色板。 */
  readonly themeColors?: NotchThemeColors;
  readonly motionMode: 'full' | 'reduced' | 'off';
  readonly showLiveActivity: boolean;
  readonly avoidMenuBarSides: boolean;
  readonly pauseInFullscreen: boolean;
  readonly hideDuringScreenShare: boolean;
  readonly soundEnabled: boolean;
}

/** `[Main]` 通过刘海灵动岛呈现单条 Toast 提醒的 RPC 请求参数。 */
export interface NotchHelperPresentToastParams {
  readonly toastId: string;
  readonly notificationKey: string;
  readonly level: NotificationVisualLevel;
  readonly category: NotificationCategoryKey;
  readonly title: string;
  readonly body: string;
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
  readonly autoDismissMs: number;
  readonly actions: readonly NotificationActionButton[];
}

/** `[Main]` 刘海辅助进程在屏幕切屏或分辨率变更时上报的几何事件载荷。 */
export interface NotchScreenGeometryEvent {
  readonly hasPhysicalNotch: boolean;
  readonly displayMode: NotchDisplayMode;
  readonly notchWidthPt: number;
  readonly notchHeightPt: number;
  readonly menuBarHeightPt: number;
  readonly reservedBottomPt: number;
}

/** `[Main]` 刘海辅助进程在指针悬停展开或收起时上报的状态变化事件。 */
export interface NotchHoverStateEvent {
  readonly expanded: boolean;
  readonly reservedBottomPt: number;
}

/** `[Main]` 用户在刘海灵动岛点击动作按钮时由辅助进程回传的交互事件。 */
export interface NotchHelperActionEvent {
  readonly toastId?: string;
  readonly notificationKey?: string;
  readonly actionId: 'open' | 'approve_once' | 'deny' | 'mute_1h' | 'open_app';
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
}

/**
 * `NotchIslandChannel` 消费的辅助程序传输抽象（生产态为 `NotchHelperClient`，单测可注入替身）。
 */
export interface NotchHelperTransport {
  handshake(desktopVersion: string): Promise<NotchHelperHandshakeResult>;
  setPreferences(prefs: NotchHelperPreferencesPayload): Promise<void>;
  syncLiveActivities(payload: {
    readonly items: readonly NotificationLiveActivityItem[];
    readonly totalPendingApprovals: number;
    readonly totalRunning: number;
  }): Promise<void>;
  presentToast(params: NotchHelperPresentToastParams): Promise<void>;
  dismissToast(params: {
    readonly notificationKey?: string;
    readonly toastId?: string;
    readonly clearAll?: boolean;
  }): Promise<void>;
  shutdown(reason?: string): Promise<void>;
  onAction(listener: (event: NotchHelperActionEvent) => void): () => void;
  onScreenGeometryChanged(listener: (event: NotchScreenGeometryEvent) => void): () => void;
  onHoverStateChanged(listener: (event: NotchHoverStateEvent) => void): () => void;
  onUnexpectedExit(listener: (info: { code: number | null; signal: string | null }) => void): () => void;
  /** 返回当前存活辅助子进程的操作系统 PID；未运行或已退出时返回 `null`（只读，`design/0101`）。 */
  getHelperPid?(): number | null;
}
