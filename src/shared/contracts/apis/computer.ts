/**
 * `[Shared]` 本地电脑控制（Computer Use）跨进程桥接接口契约。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Electron / Node / DOM 运行时。
 * Electron 预加载脚本仅在 `window.verdor.computer` 暴露该接口；纯静态 Web 运行时省略此属性。
 */

import type {
  ComputerActionResult,
  ComputerArmWindowInput,
  ComputerArmedWindowSelection,
  ComputerConfirmDecision,
  ComputerControlStatusSnapshot,
  ComputerEligibleWindow,
  ComputerHandbackHint,
  ComputerPermissionKind,
  ComputerStartTurnInput,
  ComputerStartTurnResult,
} from '../../types/computer';

// ==============================
// 本地电脑控制桥接接口契约
// ==============================

/**
 * Electron 主进程电脑控制协调器暴露给主窗口渲染层的白名单桥接接口。
 */
export interface DesktopComputerBridge {
  /** 读取当前电脑控制开启状态、宿主机权限能力与活跃租约状态。 */
  getStatus(sessionId?: string): Promise<ComputerControlStatusSnapshot>;

  /** 列举当前可在本轮手动授权读取/操作的本机非最小化应用窗口列表。 */
  listWindows(): Promise<ComputerEligibleWindow[]>;

  /** 为指定会话的下一轮执行预锁定并校验单个应用窗口。 */
  armWindowForTurn(input: ComputerArmWindowInput): Promise<ComputerArmedWindowSelection>;

  /** 取消当前会话已预锁定的应用窗口选择。 */
  clearArmedWindow(sessionId: string): Promise<void>;

  /** 携带已授权窗口绑定与幂等 `clientCmdId` 发起本轮电脑控制执行。 */
  startTurnWithWindow(input: ComputerStartTurnInput): Promise<ComputerStartTurnResult>;

  /** 人工接管后确认交还控制权，触发主进程与辅助程序重新抓取窗口当前状态。 */
  confirmHandback(leaseId: string): Promise<ComputerActionResult>;

  /** 忽略交还提醒或终止当前交还等待状态。 */
  dismissHandback(leaseId: string): Promise<ComputerActionResult>;

  /** 立即暂停智能体操作并夺回本机焦点操作权。 */
  takeover(leaseId?: string): Promise<ComputerActionResult>;

  /** 立即停止当前电脑控制租约并清理全部视觉指示与窗口锁。 */
  stop(leaseId?: string): Promise<ComputerActionResult>;

  /** 打开操作系统对应权限设置页（辅助功能或录屏权限）。 */
  openSystemPermissionSettings(kind: ComputerPermissionKind): Promise<ComputerActionResult>;

  /** 在主窗口输入舱 DockedRim 提交本地一次一确认动作或单帧画面的裁决结果。 */
  respondConfirmation(
    confirmId: string,
    decision: ComputerConfirmDecision,
  ): Promise<ComputerActionResult>;

  /** 订阅主进程推送的电脑控制状态变更，返回幂等注销函数。 */
  onStateChanged(cb: (snapshot: ComputerControlStatusSnapshot) => void): () => void;

  /** 订阅人工接管后 120 秒交还控制权横幅提示变化，返回幂等注销函数。 */
  onHandbackHintChanged(cb: (hint: ComputerHandbackHint | null) => void): () => void;
}
