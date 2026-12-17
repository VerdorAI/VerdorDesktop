/**
 * `[Shared]` 本地电脑控制（Computer Use）单窗口授权、状态机、独立浮窗与手写动作确认共享契约。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义，零 Node / Electron / DOM 依赖，供 `main`、`preload` 与 `renderer`
 * 安全复用。严格避免向前端或模型暴露系统进程 ID、无授权全局截屏句柄等敏感宿主机标识。
 */

import type { SubmitTurnCommand } from '../gen/verdor/core/v1/SubmitTurnCommand';

// ==============================
// 电脑控制状态枚举与控制意图类型
// ==============================

/** 电脑控制租约状态机枚举。 */
export type ComputerControlState =
  | 'idle'
  | 'active'
  | 'awaiting_confirmation'
  | 'paused_by_human'
  | 'stopped'
  | 'unknown';

/** 独立非激活控制浮窗或主界面发出的用户控制意图。 */
export type ComputerControlIntent = 'takeover' | 'handback' | 'stop';

/** 首次软件授权或显式确认的本地裁决结果。 */
export type ComputerConfirmDecision = 'allow_once' | 'deny';

/** 将应用标识归一化为稳定小写键（用于本机已授权软件白名单匹配，与 Daemon `NormalizeComputerAppID` 对齐）。 */
export function normalizeComputerAppId(raw?: string | null): string {
  const trimmed = String(raw ?? '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 160) return '';
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return '';
  }
  return trimmed;
}

/** 宿主机单项权限状态。 */
export type ComputerPermissionStatus = 'granted' | 'missing' | 'unsupported' | 'unknown';

/** 引导系统权限设置页时指定的权限类别。 */
export type ComputerPermissionKind = 'accessibility' | 'screen_recording';

// ==============================
// 本机能力快照与可选目标窗口类型
// ==============================

/** 本机电脑控制助手能力与系统权限就绪快照。 */
export interface ComputerCapabilitiesSnapshot {
  readonly semanticRead: boolean;
  readonly semanticWrite: boolean;
  readonly singleWindowImage: boolean;
  readonly overlayPositioning: boolean;
  readonly independentStopReady: boolean;
  readonly humanInputDetection: boolean;
  readonly accessibilityPermission: ComputerPermissionStatus;
  readonly screenRecordingPermission: ComputerPermissionStatus;
  readonly missingRequirements: readonly string[];
  readonly platform?: string;
  readonly sessionType?: string;
}

/** 窗口屏幕绝对 DIP 几何信息与圆角提示。 */
export interface ComputerWindowBoundsDip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cornerRadius?: number;
}

/** 当前可由智能体选择或授权的单个应用窗口摘要。 */
export interface ComputerEligibleWindow {
  /** 本机主进程与辅助程序间的不透明目标索引键（不暴露进程号）。 */
  readonly targetId: string;
  /** 本次连接期内稳定的可读脱敏目标别名。 */
  readonly alias: string;
  /** 目标窗口身份指纹（用于校验窗口归属与防偷梁换柱）。 */
  readonly fingerprint: string;
  /** 归一化后的软件稳定标识（如 macOS Bundle ID、Linux `.desktop` ID、Windows 应用标识）。 */
  readonly appId?: string;
  /** 应用显示名称（如“备忘录”“表格”）。 */
  readonly appName: string;
  /** 窗口标题。 */
  readonly windowTitle: string;
  /** 同应用多开时的脱敏区分标签（如“工作区窗口 #1”）。 */
  readonly disambiguatorLabel: string;
  readonly isMinimized?: boolean;
  readonly bounds?: ComputerWindowBoundsDip;
}

/** 用户在输入框中为下一轮预先锁定的单个应用窗口。 */
export interface ComputerArmedWindowSelection {
  readonly sessionId: string;
  readonly targetId: string;
  readonly alias: string;
  readonly fingerprint: string;
  readonly appName: string;
  readonly windowTitle: string;
  readonly disambiguatorLabel: string;
  readonly armedAt: number;
}

// ==============================
// 活跃租约、120 秒交还提醒与本地确认请求
// ==============================

/** 当前活跃的电脑控制租约快照。 */
export interface ComputerLeaseStatus {
  readonly leaseId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly controlEpoch: number;
  readonly state: ComputerControlState;
  readonly targetAlias: string;
  readonly appId?: string;
  readonly appName: string;
  readonly windowTitle?: string;
  readonly targetAlive: boolean;
  readonly reason?: string;
  readonly startedAt?: number;
}

/** 人工暂停接管后主窗口输入框上方的 120 秒交还控制权提醒。 */
export interface ComputerHandbackHint {
  readonly leaseId: string;
  readonly sessionId: string;
  readonly controlEpoch: number;
  readonly appName: string;
  readonly windowTitle?: string;
  /** 旧执行轮次仍在安全收敛收尾中时为 `true`，“交还并重新读取”按钮必须禁用。 */
  readonly settling: boolean;
  readonly expiresAtMs: number;
  readonly remainingSeconds: number;
  readonly reason?: string;
}

/** 本地首次软件授权或显式确认卡片数据。 */
export interface ComputerConfirmRequest {
  readonly confirmId: string;
  readonly leaseId: string;
  /** 首次授权可能先于窗口租约建立，需独立标识发起会话。 */
  readonly sessionId?: string;
  readonly controlEpoch: number;
  readonly appId?: string;
  readonly appName: string;
  readonly windowTitle?: string;
  readonly controlLabel: string;
  readonly actionLabel: string;
  readonly actionKind:
    | 'authorize_app'
    | 'press'
    | 'set_value'
    | 'click'
    | 'type'
    | 'key'
    | 'scroll'
    | 'send_image';
  readonly proposedValue?: string;
  /** 仅允许经严格校验的 `data:image/...;base64,...` 单帧窗口缩略图。 */
  readonly previewImageDataUrl?: string;
}

/** 主界面同步的电脑控制总览状态快照。 */
export interface ComputerControlStatusSnapshot {
  readonly computerUseEnabled: boolean;
  readonly imagesEnabled: boolean;
  readonly localTransportReady: boolean;
  readonly capabilities: ComputerCapabilitiesSnapshot;
  /** 已通过首次人工确认并记住的本机软件标识列表（随时可在设置中撤销）。 */
  readonly allowedApps: readonly string[];
  readonly activeLease: ComputerLeaseStatus | null;
  readonly handbackHint: ComputerHandbackHint | null;
  readonly pendingConfirm: ComputerConfirmRequest | null;
}

// ==============================
// 独立非激活控制浮窗状态与专用 Preload API
// ==============================

/** 主进程推送至独立电脑控制浮窗的精简视图模型。 */
export interface ComputerControlWindowState {
  readonly visible: boolean;
  readonly themePolarity: 'light' | 'dark';
  readonly reducedMotion: boolean;
  readonly state: ComputerControlState;
  readonly appName: string;
  readonly windowTitle?: string;
  readonly settling?: boolean;
  readonly statusText: string;
  readonly canTakeover: boolean;
  readonly canHandback: boolean;
  readonly canStop: boolean;
  readonly pendingConfirm: ComputerConfirmRequest | null;
}

/** 独立电脑控制浮窗 `window.verdorComputerControl` 极简受限接口。 */
export interface ComputerControlPreloadApi {
  readonly onState: (listener: (state: ComputerControlWindowState) => void) => () => void;
  readonly sendIntent: (intent: ComputerControlIntent) => void;
  readonly respondConfirmation: (confirmId: string, decision: ComputerConfirmDecision) => void;
}

// ==============================
// 主桥接调用入参与结果类型
// ==============================

/** 在当前会话中预锁定目标窗口的请求载荷。 */
export interface ComputerArmWindowInput {
  readonly sessionId: string;
  readonly targetId: string;
  readonly alias?: string;
  readonly fingerprint?: string;
}

/** 携带已授权窗口绑定与幂等键发起本轮电脑控制的请求载荷。 */
export interface ComputerStartTurnInput {
  readonly sessionId: string;
  readonly clientCmdId: string;
  readonly targetId: string;
  readonly targetAlias: string;
  readonly targetFingerprint: string;
  readonly submitTurn: SubmitTurnCommand;
}

/** 发起本轮电脑控制的同步回执。 */
export interface ComputerStartTurnResult {
  readonly ok: boolean;
  readonly leaseId?: string;
  readonly turnId?: string;
  readonly controlEpoch?: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

/** 控制动作或权限引导调用的通用回执。 */
export interface ComputerActionResult {
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}
