/**
 * `[Shared]` 跨平台系统通知与 macOS 刘海灵动岛偏好、运行态状态与上下文契约（`design/0073`）。
 *
 * @remarks
 * 本模块严禁引入 Node、Electron 或 DOM 依赖，可供 `main`、`preload`、`renderer` 与单测同构复用。
 */

// ==============================
// 导出偏好类型与默认值常量
// ==============================

/** macOS 桌面端可选的主提醒方式：系统原生通知中心或顶部刘海灵动岛。 */
export type MacosNotificationStyle = 'system' | 'notch';

/** 可独立开关的 7 类用户通知事件键名。 */
export type NotificationCategoryKey =
  | 'approvalPending'
  | 'turnCompleted'
  | 'turnFailed'
  | 'backgroundTask'
  | 'automation'
  | 'quotaThreshold'
  | 'appUpdate';

/** 7 类通知内容的独立布尔开关表。 */
export interface NotificationCategoryPreferences {
  /** 智能体申请执行操作或需要补充信息时提醒（默认 `true`）。 */
  readonly approvalPending: boolean;
  /** 后台对话生成完整回复后提醒（默认 `true`）。 */
  readonly turnCompleted: boolean;
  /** 对话运行中断或出现异常时提醒（默认 `true`）。 */
  readonly turnFailed: boolean;
  /** 长时间运行的后台终端任务结束或失败时提醒（默认 `true`）。 */
  readonly backgroundTask: boolean;
  /** 自动化计划运行结束或失败时提醒（默认 `true`）。 */
  readonly automation: boolean;
  /** 已登录智能体的剩余额度达到预警阈值时提醒（默认 `true`）。 */
  readonly quotaThreshold: boolean;
  /** 检测到应用或本机服务新版本时提醒（默认 `false`）。 */
  readonly appUpdate: boolean;
}

/** macOS 刘海灵动岛专属行为偏好。 */
export interface MacosNotchPreferences {
  /** 有后台智能体或任务运行时，在刘海/顶沿展示精简实况微标并允许悬停展开（默认 `true`）。 */
  readonly showLiveActivity: boolean;
  /** 物理刘海屏收起态宽度严格锁定于物理刘海内、从刘海正下方轻垂展示，绝不遮挡右侧托盘图标（默认 `false`）。 */
  readonly avoidMenuBarSides: boolean;
  /** 全屏观看视频或演示时自动暂停灵动岛显示（默认 `true`）。 */
  readonly pauseInFullscreen: boolean;
  /** 录屏或共享屏幕时通过 `sharingType = .none` 自动隐藏灵动岛内容（默认 `true`）。 */
  readonly hideDuringScreenShare: boolean;
  /** 高优先级审批超时未读时同步补发一条系统通知（默认 `false`）。 */
  readonly mirrorCriticalToSystem: boolean;
}

/** 持久化于 `DesktopPreferences.notifications` 的非密通知总配置。 */
export interface NotificationPreferences {
  /** 通知总开关（默认 `true`）。 */
  readonly enabled: boolean;
  /** macOS 主提醒载体（默认 `'system'`，仅 macOS 生效）。 */
  readonly macosStyle: MacosNotificationStyle;
  /** 是否播放系统默认提示音（默认 `true`）。 */
  readonly soundEnabled: boolean;
  /** 未锁屏时是否展示回复首句或操作摘要预览（默认 `true`）。 */
  readonly showMessagePreview: boolean;
  /** 锁屏状态下是否自动隐藏对话标题与操作正文（默认 `true`）。 */
  readonly hideContentWhenLocked: boolean;
  /** 主窗口在前台但正在浏览其他对话时是否仍推送后台完成提醒（默认 `false`）。 */
  readonly notifyWhenInOtherSession: boolean;
  /** 存在待确认操作时是否在应用图标上显示未读角标（默认 `true`）。 */
  readonly badgeEnabled: boolean;
  /** 各类事件细分开关。 */
  readonly categories: NotificationCategoryPreferences;
  /** macOS 刘海灵动岛细分选项。 */
  readonly notch: MacosNotchPreferences;
}

/** 局部更新通知偏好时允许深度缺省的补丁类型。 */
export interface NotificationPreferencesPatch {
  readonly enabled?: boolean;
  readonly macosStyle?: MacosNotificationStyle;
  readonly soundEnabled?: boolean;
  readonly showMessagePreview?: boolean;
  readonly hideContentWhenLocked?: boolean;
  readonly notifyWhenInOtherSession?: boolean;
  readonly badgeEnabled?: boolean;
  readonly categories?: Partial<NotificationCategoryPreferences>;
  readonly notch?: Partial<MacosNotchPreferences>;
}

/** 跨平台安全的默认通知偏好。 */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = Object.freeze({
  enabled: true,
  macosStyle: 'system',
  soundEnabled: true,
  showMessagePreview: true,
  hideContentWhenLocked: true,
  notifyWhenInOtherSession: false,
  badgeEnabled: true,
  categories: Object.freeze({
    approvalPending: true,
    turnCompleted: true,
    turnFailed: true,
    backgroundTask: true,
    automation: true,
    quotaThreshold: true,
    appUpdate: false,
  }),
  notch: Object.freeze({
    showLiveActivity: true,
    avoidMenuBarSides: false,
    pauseInFullscreen: true,
    hideDuringScreenShare: true,
    mirrorCriticalToSystem: false,
  }),
});

/**
 * 按严格白名单清洗并合并通知偏好配置，过滤任意非法字段或错误类型值。
 */
export function sanitizeNotificationPreferences(
  input: Partial<NotificationPreferencesPatch> | NotificationPreferences | null | undefined,
  fallback: NotificationPreferences = DEFAULT_NOTIFICATION_PREFERENCES,
): NotificationPreferences {
  const src = input && typeof input === 'object' ? input : {};
  const rawCats =
    src.categories && typeof src.categories === 'object' ? src.categories : {};
  const rawNotch =
    src.notch && typeof src.notch === 'object' ? src.notch : {};

  const bool = (value: unknown, fb: boolean): boolean =>
    typeof value === 'boolean' ? value : fb;

  const macosStyle: MacosNotificationStyle =
    src.macosStyle === 'notch' || src.macosStyle === 'system'
      ? src.macosStyle
      : fallback.macosStyle;

  return {
    enabled: bool(src.enabled, fallback.enabled),
    macosStyle,
    soundEnabled: bool(src.soundEnabled, fallback.soundEnabled),
    showMessagePreview: bool(src.showMessagePreview, fallback.showMessagePreview),
    hideContentWhenLocked: bool(src.hideContentWhenLocked, fallback.hideContentWhenLocked),
    notifyWhenInOtherSession: bool(src.notifyWhenInOtherSession, fallback.notifyWhenInOtherSession),
    badgeEnabled: bool(src.badgeEnabled, fallback.badgeEnabled),
    categories: {
      approvalPending: bool(rawCats.approvalPending, fallback.categories.approvalPending),
      turnCompleted: bool(rawCats.turnCompleted, fallback.categories.turnCompleted),
      turnFailed: bool(rawCats.turnFailed, fallback.categories.turnFailed),
      backgroundTask: bool(rawCats.backgroundTask, fallback.categories.backgroundTask),
      automation: bool(rawCats.automation, fallback.categories.automation),
      quotaThreshold: bool(rawCats.quotaThreshold, fallback.categories.quotaThreshold),
      appUpdate: bool(rawCats.appUpdate, fallback.categories.appUpdate),
    },
    notch: {
      showLiveActivity: bool(rawNotch.showLiveActivity, fallback.notch.showLiveActivity),
      avoidMenuBarSides: bool(rawNotch.avoidMenuBarSides, fallback.notch.avoidMenuBarSides),
      pauseInFullscreen: bool(rawNotch.pauseInFullscreen, fallback.notch.pauseInFullscreen),
      hideDuringScreenShare: bool(
        rawNotch.hideDuringScreenShare,
        fallback.notch.hideDuringScreenShare,
      ),
      mirrorCriticalToSystem: bool(
        rawNotch.mirrorCriticalToSystem,
        fallback.notch.mirrorCriticalToSystem,
      ),
    },
  };
}

// ==============================
// 导出运行态状态、上下文与导航载荷契约
// ==============================

/** macOS 灵动岛当前探测到的屏幕显示形态。 */
export type NotchDisplayMode = 'physical_notch' | 'virtual_top_notch' | 'unavailable';

/** 桌面通知系统运行态状态快照（供设置页可视化反馈与状态诊断）。 */
export interface NotificationRuntimeStatus {
  /** 当前平台标识（`'darwin' | 'win32' | 'linux' | 'web'`）。 */
  readonly platform: 'darwin' | 'win32' | 'linux' | 'web';
  /** 当前操作系统/浏览器是否支持原生系统通知。 */
  readonly osSupported: boolean;
  /** 仅纯 Web 端有效：浏览器 `Notification.permission` 实时状态。 */
  readonly webPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  /** macOS 原生 `verdor-notch-helper` 是否可用（打包/本地存在且校验通过）。 */
  readonly notchAvailable: boolean;
  /** 当前主屏幕/锚点屏幕是否存在硬件物理刘海。 */
  readonly hasPhysicalNotch: boolean;
  /** 当前灵动岛实际呈现形态。 */
  readonly notchDisplayMode: NotchDisplayMode;
  /** 灵动岛辅助进程当前是否正活跃运行。 */
  readonly notchActive: boolean;
  /** 最近一次系统通知投递失败原因（如 macOS 权限未开启或未签名）。 */
  readonly lastSystemFailureReason: string | null;
  /** 最近一次灵动岛辅助程序异常降级原因（恢复后清空）。 */
  readonly lastNotchFailureReason: string | null;
  /** 临时静音截止时间戳（毫秒）；`null` 表示未静音。 */
  readonly mutedUntilUnixMs: number | null;
}

/** 渲染层上报至主进程的后台实况单条摘要（供 macOS 灵动岛实时展示）。 */
export interface NotificationLiveActivityItem {
  readonly id: string;
  readonly kind: 'session_running' | 'approval_pending' | 'background_task';
  readonly title: string;
  readonly subtitle: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
  readonly startedUnixMs?: number;
}

/** 渲染层定期/事件驱动上报至主进程的当前焦点与运行态摘要。 */
export interface NotificationFocusContext {
  readonly activeNodeId: string | null;
  readonly activeSessionId: string | null;
  readonly activeRoute: string;
  readonly runningItems: readonly NotificationLiveActivityItem[];
  readonly pendingApprovalCount: number;
}

/** 用户点击系统通知或灵动岛条目后主进程派发给渲染层的定位事件。 */
export interface NotificationNavigateEvent {
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
  readonly route?: string;
}

/** 测试通知请求参数。 */
export interface SendTestNotificationInput {
  readonly channel?: 'auto' | 'system' | 'notch';
  readonly kind?: 'completed' | 'approval';
}

/** 测试通知执行回执。 */
export interface SendTestNotificationResult {
  readonly ok: boolean;
  readonly deliveredVia: 'system' | 'notch' | 'web' | 'none';
  readonly reason?: string;
}
