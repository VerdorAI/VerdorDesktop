/**
 * `[Shared]` VerdorDesktop 快捷键退出防误触（双击或长按确认）跨进程状态契约（零 Node/Electron/DOM 依赖）。
 */

// ==============================
// 导出退出防误触状态快照与订阅桥接接口
// ==============================

/** 快捷键退出防误触状态机的当前阶段。 */
export type QuitGuardPhase = 'idle' | 'holding' | 'armed' | 'quitting';

/** 最终确认退出时的手势来源。 */
export type QuitGuardConfirmReason = 'double-tap' | 'hold' | null;

/** 宿主桌面操作系统键位平台标识。 */
export type QuitGuardPlatform = 'darwin' | 'win32' | 'linux';

/**
 * `[Shared]` 主进程广播至渲染层的退出防误触实时状态快照。
 *
 * @remarks
 * 由主进程 {@link QuitGuardController} 单点维护状态机并经 `IPC_EVENTS.quitGuardState` 推送，
 * 渲染层据此驱动顶部居中灵动胶囊 HUD 的入离场、键帽按压、长按蓄力与连按倒计时动画。
 */
export interface QuitGuardState {
  /** 当前状态机阶段。 */
  readonly phase: QuitGuardPhase;
  /** 单调递增的事件序号，用于区分连续多次按键触发并驱动键帽微按压反馈。 */
  readonly sequence: number;
  /** 长按蓄力满格所需总时长（毫秒）。 */
  readonly holdDurationMs: number;
  /** 连按两次退出确认窗口时长（毫秒）。 */
  readonly doubleTapWindowMs: number;
  /** 当前阶段起算时间（`Date.now()` 毫秒时间戳）。 */
  readonly startedAt: number;
  /** 仅在 `'armed'` 阶段有意义：确认窗口自动取消的截止时间戳（`Date.now()`）。 */
  readonly expiresAt: number;
  /** 状态切换瞬间的蓄力进度基准（`0..1`）；进入 `'quitting'` 时固定为 `1`。 */
  readonly holdProgress: number;
  /** 宿主平台键位标识，用于显示 `⌘ Q` 或 `Ctrl Q`。 */
  readonly platform: QuitGuardPlatform;
  /** 确认退出时的触发手势；未退出时为 `null`。 */
  readonly confirmReason: QuitGuardConfirmReason;
}

/**
 * `[Shared]` Electron Preload 与平台适配器共同实现的退出防误触事件订阅接口。
 */
export interface DesktopQuitGuardBridge {
  /**
   * 订阅主进程广播的退出防误触状态快照变更，返回幂等注销函数。
   *
   * @remarks 对应通道 `IPC_EVENTS.quitGuardState`；纯 Web 静态部署下为无操作空订阅。
   */
  onQuitGuardState(cb: (state: QuitGuardState) => void): () => void;
}
