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
  readonly nodeId?: string;
  readonly deviceAlias?: string;
  readonly sessionId?: string;
  readonly approvalId?: string;
  readonly startedUnixMs?: number;
}

/**
 * 渲染层动态采样并同步至 macOS 灵动岛的 9 项语义色板（均为标准 `#rrggbb` 十六进制色）。
 *
 * @remarks
 * 采用动态色板下发而非仅靠固定枚举，确保未来任意插件主题只需覆盖标准 CSS 语义变量即可让灵动岛自动跟随换色，
 * 无需修改或重新编译原生 Swift 辅助程序。
 */
export interface NotchThemeColors {
  /** 运行中圆点 / 数字 / 状态胶囊、弹窗主按钮底色与 `info` 通知图标色。 */
  readonly primary: string;
  /** 弹窗主按钮文字前景色（与 `primary` 满足高对比度）。 */
  readonly primaryForeground: string;
  /** 待审批 / 等待确认语义色（`--verdor-amber`）。 */
  readonly amber: string;
  /** 错误 / 危险操作语义色（`--destructive`）。 */
  readonly destructive: string;
  /** 危险操作按钮前景色（`--diff-del-fg` 或提亮派生）。 */
  readonly destructiveForeground: string;
  /** 完成态图标色（`--verdor-done`，固定完成绿）。 */
  readonly done: string;
  /** 灵动岛主文字色（`--foreground`）。 */
  readonly foreground: string;
  /** 灵动岛次要文字色（`--muted-foreground`）。 */
  readonly mutedForeground: string;
  /** 壳体微光描边与列表微卡着色基色。 */
  readonly surfaceTint: string;
}

const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * 内置双配色的灵动岛暗底基准色板（与 `qinqi-seal-dark.css` / `moon-grove-dark.css` 1:1 对齐）。
 *
 * @remarks
 * 供渲染层无 DOM 环境或主进程首启尚未收到渲染层采样结果时作为安全兜底。
 */
export const BUILTIN_NOTCH_THEME_COLORS: Readonly<Record<'qinqi' | 'moon', NotchThemeColors>> =
  Object.freeze({
    qinqi: Object.freeze({
      primary: '#d4cfc4',
      primaryForeground: '#161513',
      amber: '#d9a24d',
      destructive: '#e26a7a',
      destructiveForeground: '#f0a5af',
      done: '#56c46b',
      foreground: '#eae8e3',
      mutedForeground: '#97948d',
      surfaceTint: '#eae8e3',
    }),
    moon: Object.freeze({
      primary: '#a3b8da',
      primaryForeground: '#10151f',
      amber: '#e3905f',
      destructive: '#e46c6c',
      destructiveForeground: '#f0a3a3',
      done: '#56c46b',
      foreground: '#e6e7ea',
      mutedForeground: '#8f939c',
      surfaceTint: '#a3b8da',
    }),
  });

/**
 * 严格按 `#rrggbb` 白名单清洗动态灵动岛色板；任意字段缺失或非法时返回 `null`。
 */
export function sanitizeNotchThemeColors(
  input: unknown,
): NotchThemeColors | null {
  if (!input || typeof input !== 'object') return null;
  const src = input as Record<string, unknown>;
  const readHex = (key: keyof NotchThemeColors): string | null => {
    const raw = src[key];
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return STRICT_HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
  };

  const primary = readHex('primary');
  const primaryForeground = readHex('primaryForeground');
  const amber = readHex('amber');
  const destructive = readHex('destructive');
  const destructiveForeground = readHex('destructiveForeground');
  const done = readHex('done');
  const foreground = readHex('foreground');
  const mutedForeground = readHex('mutedForeground');
  const surfaceTint = readHex('surfaceTint');

  if (
    !primary ||
    !primaryForeground ||
    !amber ||
    !destructive ||
    !destructiveForeground ||
    !done ||
    !foreground ||
    !mutedForeground ||
    !surfaceTint
  ) {
    return null;
  }

  return {
    primary,
    primaryForeground,
    amber,
    destructive,
    destructiveForeground,
    done,
    foreground,
    mutedForeground,
    surfaceTint,
  };
}

/** 渲染层定期/事件驱动上报至主进程的当前焦点与运行态摘要。 */
export interface NotificationFocusContext {
  readonly activeNodeId: string | null;
  readonly activeSessionId: string | null;
  readonly activeRoute: string;
  readonly runningItems: readonly NotificationLiveActivityItem[];
  readonly pendingApprovalCount: number;
  /** 渲染层从当前活跃主题（含内置配色与未来插件主题）动态采样的灵动岛暗底语义色板。 */
  readonly themeColors?: NotchThemeColors;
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
