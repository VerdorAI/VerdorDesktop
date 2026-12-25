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

export interface NotchScreenGeometryEvent {
  readonly hasPhysicalNotch: boolean;
  readonly displayMode: NotchDisplayMode;
  readonly notchWidthPt: number;
  readonly notchHeightPt: number;
  readonly menuBarHeightPt: number;
  readonly reservedBottomPt: number;
}

export interface NotchHoverStateEvent {
  readonly expanded: boolean;
  readonly reservedBottomPt: number;
}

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
}
