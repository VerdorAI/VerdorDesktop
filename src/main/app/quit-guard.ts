/**
 * `[Main]` 桌面端键盘退出快捷键（`⌘Q` / `Ctrl+Q`）防误触状态机与原生输入拦截模块。
 *
 * @remarks
 * 对应规范与设计见 `spec/0004`、`design/0001` 与 `design/0007`。
 * 支持双模式安全确认退出，避免编码/切换标签页时误按 `⌘Q` 导致工作台瞬时关闭：
 * - **连按两次（Double-Tap）**：在确认窗口（默认 `1800ms`）内再次按下 `⌘Q` / `Ctrl+Q` 立即确认退出；
 * - **持续长按（Hold）**：单次持续按住 `⌘Q` / `Ctrl+Q` 满 `900ms` 自动蓄满确认退出；中途松手则回落至
 *   连按确认窗口，期间再按一次即可退出，超时自动取消。
 *
 * ## 平台边界与 macOS 特殊处理
 *
 * - 仅拦截键盘快捷键触发的退出；鼠标点击顶部菜单栏、系统托盘「退出」、Dock 右键及自动更新
 *   `quitAndInstall` 均直接走标准优雅退出链路，不受本模块阻塞；
 * - 当没有任何可见主窗口时（例如 macOS 关闭全部窗口后驻留 Dock），按 `⌘Q` 直接执行退出；
 * - 针对 macOS AppKit 在按住 `Command (⌘)` 时可能不派发普通字母键 `keyUp` 或 `isAutoRepeat`
 *   的系统特性：
 *   - 只要持续按住 `⌘Q` 满 `900ms` 且未松开 `Q`/`⌘`、未失焦或按 `Esc`，无论系统是否派发
 *     `isAutoRepeat` 均稳定蓄满确认退出；
 *   - 若系统派发了 `isAutoRepeat` 心跳，则在心跳断流超过 `240ms` 时主动判定已松开 `Q` 并回落
 *     至待二次确认态；
 *   - 若用户按住 `⌘` 连续轻点两次 `Q`，第二次非重复 `keyDown` 会被精确识别为 `'double-tap'`
 *     并立即确认退出。
 */

import { app, webContents as electronWebContents, type Input, type WebContents } from 'electron';
import type {
  QuitGuardConfirmReason,
  QuitGuardPhase,
  QuitGuardPlatform,
  QuitGuardState,
} from '../../shared/contracts/apis/quit-guard';
import { tMain } from '../i18n';

// ==============================
// 导出默认时序常量与配置接口
// ==============================

/** 默认长按蓄力满格所需时长（毫秒）。 */
export const DEFAULT_QUIT_HOLD_DURATION_MS = 900;

/** 默认连按两次退出的确认倒计时窗口（毫秒）。 */
export const DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS = 1800;

/** 默认确认退出后预留给渲染层收尾动效的延时（毫秒）。 */
export const DEFAULT_QUIT_CONFIRM_ANIMATION_MS = 160;

/** macOS 首次按下 `⌘Q` 后等待系统首个 `isAutoRepeat` 心跳的宽限时长（毫秒）。 */
export const DEFAULT_MAC_REPEAT_GRACE_MS = 650;

/** macOS 收到 `isAutoRepeat` 心跳后，判断用户已松开 `Q` 键的超时阈值（毫秒）。 */
export const DEFAULT_MAC_REPEAT_HEARTBEAT_TIMEOUT_MS = 240;

/** `before-input-event` 与原生菜单加速键回调之间的防重入去重窗口（毫秒）。 */
export const DEFAULT_MENU_ACCELERATOR_DEDUPE_MS = 80;

/** 同一蓄力阶段内区分硬件抖动与真实第二次物理按键的最小间隔（毫秒）。 */
export const DEFAULT_MIN_DOUBLE_TAP_GAP_MS = 60;

/**
 * 抽象的 `before-input-event` 输入片段（便于无 Electron 环境下执行纯单元测试）。
 */
export type QuitGuardInputLike = Pick<
  Input,
  'type' | 'key' | 'code' | 'isAutoRepeat' | 'meta' | 'control' | 'alt' | 'shift'
>;

/**
 * `[Main]` {@link QuitGuardController} 构造配置项。
 */
export interface QuitGuardControllerOptions {
  /** 运行平台标识；默认自动映射 `process.platform`。 */
  platform?: QuitGuardPlatform;
  /** 长按蓄力满格时长（毫秒），默认 `900`。 */
  holdDurationMs?: number;
  /** 连按两次确认窗口时长（毫秒），默认 `1800`。 */
  doubleTapWindowMs?: number;
  /** 确认退出后预留给渲染层播放收尾动画的延迟（毫秒），默认 `160`。 */
  confirmAnimationMs?: number;
  /** macOS 等待首个 `isAutoRepeat` 心跳的宽限时长（毫秒），默认 `650`。 */
  macRepeatGraceMs?: number;
  /** macOS 连续 `isAutoRepeat` 心跳断流超时阈值（毫秒），默认 `240`。 */
  macRepeatHeartbeatTimeoutMs?: number;
  /** `before-input-event` 与菜单加速键防重入窗口（毫秒），默认 `80`。 */
  menuDedupeMs?: number;
  /** 连续两次非重复物理按键的最小有效间隔（毫秒），默认 `60`。 */
  minDoubleTapGapMs?: number;
  /** 判断当前是否存在可见且未最小化的主工作台窗口；返回 `false` 时快捷键直接退出。 */
  hasVisibleWindow: () => boolean;
  /** 每次状态迁移时向渲染窗口广播最新状态快照。 */
  onStateChange: (state: QuitGuardState) => void;
  /** 确认退出（且收尾动效延时结束）后真正触发 `app.quit()` 的回调。 */
  onConfirmQuit: () => void;
  /** 可选时钟源，默认 `Date.now`（用于确定性单测）。 */
  now?: () => number;
}

// ==============================
// 导出纯键盘输入判定辅助函数
// ==============================

/**
 * 将 `NodeJS.Platform` 规整为退出防误触支持的平台枚举。
 */
export function normalizeQuitGuardPlatform(platform: string = process.platform): QuitGuardPlatform {
  if (platform === 'darwin') return 'darwin';
  if (platform === 'win32') return 'win32';
  return 'linux';
}

/**
 * 判断原生键盘输入事件是否为当前平台的退出快捷键（macOS 为 `⌘Q`，Win/Linux 为 `Ctrl+Q`）。
 */
export function isQuitShortcutInput(
  input: QuitGuardInputLike,
  platform: QuitGuardPlatform,
): boolean {
  const isQKey = input.code === 'KeyQ' || input.key.toLowerCase() === 'q';
  if (!isQKey || input.alt || input.shift) {
    return false;
  }
  if (platform === 'darwin') {
    return input.meta && !input.control;
  }
  return input.control && !input.meta;
}

/**
 * 判断 `keyUp` 事件是否释放了退出组合键的任意关键按键（`Q` 或对应平台的修饰键）。
 */
export function isQuitReleaseInput(
  input: QuitGuardInputLike,
  platform: QuitGuardPlatform,
): boolean {
  if (input.code === 'KeyQ' || input.key.toLowerCase() === 'q') {
    return true;
  }
  if (platform === 'darwin') {
    return input.key === 'Meta' || input.code === 'MetaLeft' || input.code === 'MetaRight';
  }
  return (
    input.key === 'Control' || input.code === 'ControlLeft' || input.code === 'ControlRight'
  );
}

/**
 * 按当前主进程语言渲染退出防误触各阶段的提示文案（供原生提示或双语测试复用）。
 */
export function formatQuitGuardPrompt(
  phase: QuitGuardPhase,
  platform: QuitGuardPlatform = normalizeQuitGuardPlatform(),
): string {
  const shortcut = platform === 'darwin' ? '⌘Q' : 'Ctrl+Q';
  if (phase === 'holding') {
    return tMain('notifications:shell.quitPromptHold', { shortcut });
  }
  if (phase === 'armed') {
    return tMain('notifications:shell.quitPromptArmed', { shortcut });
  }
  if (phase === 'quitting') {
    return tMain('notifications:shell.quitPromptQuitting');
  }
  return '';
}

/**
 * 判断是否为无修饰键的 `Escape` 取消键。
 */
export function isQuitCancelEscapeInput(input: QuitGuardInputLike): boolean {
  return (
    (input.key === 'Escape' || input.code === 'Escape') &&
    !input.meta &&
    !input.control &&
    !input.alt &&
    !input.shift
  );
}

// ==============================
// 导出主进程退出防误触状态机控制器
// ==============================

/**
 * `[Main]` 键盘退出快捷键双模式（双击 / 长按）防误触状态机控制器。
 */
export class QuitGuardController {
  private readonly platform: QuitGuardPlatform;
  private readonly holdDurationMs: number;
  private readonly doubleTapWindowMs: number;
  private readonly confirmAnimationMs: number;
  private readonly macRepeatGraceMs: number;
  private readonly macRepeatHeartbeatTimeoutMs: number;
  private readonly menuDedupeMs: number;
  private readonly minDoubleTapGapMs: number;
  private readonly hasVisibleWindow: () => boolean;
  private readonly onStateChange: (state: QuitGuardState) => void;
  private readonly onConfirmQuit: () => void;
  private readonly now: () => number;

  private phase: QuitGuardPhase = 'idle';
  private sequence = 0;
  private holdStartedAt = 0;
  private lastRawInputDownAt = -Infinity;
  private receivedRepeat = false;
  private holdSource: 'input' | 'menu' = 'input';
  private disposed = false;

  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private repeatGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private repeatHeartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private armedTimer: ReturnType<typeof setTimeout> | null = null;
  private confirmQuitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: QuitGuardControllerOptions) {
    this.platform = options.platform ?? normalizeQuitGuardPlatform();
    this.holdDurationMs = options.holdDurationMs ?? DEFAULT_QUIT_HOLD_DURATION_MS;
    this.doubleTapWindowMs = options.doubleTapWindowMs ?? DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS;
    this.confirmAnimationMs = options.confirmAnimationMs ?? DEFAULT_QUIT_CONFIRM_ANIMATION_MS;
    this.macRepeatGraceMs = options.macRepeatGraceMs ?? DEFAULT_MAC_REPEAT_GRACE_MS;
    this.macRepeatHeartbeatTimeoutMs =
      options.macRepeatHeartbeatTimeoutMs ?? DEFAULT_MAC_REPEAT_HEARTBEAT_TIMEOUT_MS;
    this.menuDedupeMs = options.menuDedupeMs ?? DEFAULT_MENU_ACCELERATOR_DEDUPE_MS;
    this.minDoubleTapGapMs = options.minDoubleTapGapMs ?? DEFAULT_MIN_DOUBLE_TAP_GAP_MS;
    this.hasVisibleWindow = options.hasVisibleWindow;
    this.onStateChange = options.onStateChange;
    this.onConfirmQuit = options.onConfirmQuit;
    this.now = options.now ?? (() => Date.now());
  }

  /** 返回当前防误触所处阶段。 */
  public getPhase(): QuitGuardPhase {
    return this.phase;
  }

  /** 返回当前宿主平台标识。 */
  public getPlatform(): QuitGuardPlatform {
    return this.platform;
  }

  /**
   * 处理 `before-input-event` 捕获到的 `⌘Q` / `Ctrl+Q` 按下事件。
   *
   * @param isAutoRepeat - 是否由操作系统键盘长按自动重复派发
   */
  public handleKeyDown(isAutoRepeat: boolean): void {
    if (this.disposed || this.phase === 'quitting') {
      return;
    }

    const ts = this.now();
    this.lastRawInputDownAt = ts;

    if (!this.hasVisibleWindow()) {
      this.confirmQuitImmediately('double-tap');
      return;
    }

    if (this.phase === 'idle') {
      if (isAutoRepeat) {
        return;
      }
      this.enterHolding('input', ts);
      return;
    }

    if (this.phase === 'holding') {
      if (isAutoRepeat) {
        this.recordRepeatHeartbeat();
        return;
      }
      // 在同一蓄力周期内再次收到非重复物理 keyDown（典型场景：macOS 按住 ⌘ 快速连按两次 Q）
      if (ts - this.holdStartedAt >= this.minDoubleTapGapMs) {
        this.confirmQuitWithAnimation('double-tap');
      }
      return;
    }

    if (this.phase === 'armed') {
      if (isAutoRepeat) {
        return;
      }
      this.confirmQuitWithAnimation('double-tap');
    }
  }

  /**
   * 处理 `before-input-event` 捕获到的 `Q` 或修饰键松开事件。
   */
  public handleKeyUp(): void {
    if (this.disposed || this.phase !== 'holding') {
      return;
    }
    this.transitionToArmed();
  }

  /**
   * 处理原生应用菜单 `Command+Q` / `Ctrl+Q` 加速键触发回调（兜底路径）。
   *
   * @remarks
   * 正常窗口聚焦时按键会优先被 `before-input-event` 拦截并 `preventDefault()`；
   * 当无可见窗口或焦点位于原生非 WebContents 区域时，本方法负责无缝接管。
   */
  public handleMenuAccelerator(): void {
    if (this.disposed || this.phase === 'quitting') {
      return;
    }

    const ts = this.now();
    // 防止同一次按键刚被 before-input-event 消费后又落入菜单回调而被误判为双击
    if (ts - this.lastRawInputDownAt < this.menuDedupeMs) {
      return;
    }

    if (!this.hasVisibleWindow()) {
      this.confirmQuitImmediately('double-tap');
      return;
    }

    if (this.phase === 'idle') {
      this.enterHolding('menu', ts);
      return;
    }

    if (this.phase === 'holding') {
      // 菜单加速键兜底路径下，若短间隔持续到来则视作长按续命，否则视作第二次点击直接退出
      const elapsed = ts - this.holdStartedAt;
      if (this.holdSource === 'menu' && (this.receivedRepeat || elapsed >= this.minDoubleTapGapMs)) {
        // 若超过单次点击典型抖动但在长按窗口内，优先判定为确认退出或长按心跳：
        // 在 menu 兜底路径无法可靠区分系统 repeat 与二次点击时，若已进入 repeat 节拍则续命，
        // 否则在 180ms 以上的间隔下直接按二次按键确认退出，确保用户连按两次始终立刻响应。
        if (this.receivedRepeat && elapsed < this.holdDurationMs) {
          this.recordRepeatHeartbeat();
          return;
        }
        if (elapsed >= 180) {
          this.confirmQuitWithAnimation('double-tap');
          return;
        }
        this.recordRepeatHeartbeat();
      }
      return;
    }

    if (this.phase === 'armed') {
      this.confirmQuitWithAnimation('double-tap');
    }
  }

  /**
   * 处理主窗口失焦事件：立即取消尚未确认的蓄力或待命状态，防止后台误退或状态残留。
   */
  public handleWindowBlur(): void {
    if (this.disposed || this.phase === 'idle' || this.phase === 'quitting') {
      return;
    }
    this.resetToIdle();
  }

  /**
   * 手动取消当前激活中的防误触状态（如用户按下 `Escape`）。
   *
   * @returns 若本次确实消费了活跃防误触态则返回 `true`，否则返回 `false`
   */
  public cancel(): boolean {
    if (this.disposed || this.phase === 'idle' || this.phase === 'quitting') {
      return false;
    }
    this.resetToIdle();
    return true;
  }

  /**
   * 幂等释放全部内部定时器，在应用退出或测试清理时调用。
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearAllTimers();
  }

  // ==============================
  // 私有状态迁移与定时器管理
  // ==============================

  private enterHolding(source: 'input' | 'menu', ts: number): void {
    this.clearAllTimers();
    this.phase = 'holding';
    this.holdSource = source;
    this.holdStartedAt = ts;
    this.receivedRepeat = false;
    this.sequence += 1;

    this.emitState({
      phase: 'holding',
      startedAt: ts,
      expiresAt: ts + this.holdDurationMs,
      holdProgress: 0,
      confirmReason: null,
    });

    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      if (this.disposed || this.phase !== 'holding') {
        return;
      }
      // 仅当由原生菜单加速键兜底触发（无 keyUp 通道）且未收到连续触发时回落至待确认态；
      // 通过 WebContents before-input-event 触发时，持续按住满 holdDurationMs 无论系统是否派发
      // isAutoRepeat 均直接蓄满退出，保证 macOS 长按 ⌘Q 100% 可靠生效。
      if (this.holdSource === 'menu' && !this.receivedRepeat) {
        this.transitionToArmed();
        return;
      }
      this.confirmQuitWithAnimation('hold');
    }, this.holdDurationMs);

    // 菜单加速键兜底路径无 keyUp 通知，若宽限期内未收到连续触发则自动切入待二次确认态
    if (source === 'menu') {
      const graceMs = Math.min(this.macRepeatGraceMs, Math.max(120, this.holdDurationMs - 80));
      this.repeatGraceTimer = setTimeout(() => {
        this.repeatGraceTimer = null;
        if (this.disposed || this.phase !== 'holding' || this.receivedRepeat) {
          return;
        }
        this.transitionToArmed();
      }, graceMs);
    }
  }

  private recordRepeatHeartbeat(): void {
    this.receivedRepeat = true;
    if (this.repeatGraceTimer) {
      clearTimeout(this.repeatGraceTimer);
      this.repeatGraceTimer = null;
    }
    if (this.repeatHeartbeatTimer) {
      clearTimeout(this.repeatHeartbeatTimer);
    }
    this.repeatHeartbeatTimer = setTimeout(() => {
      this.repeatHeartbeatTimer = null;
      if (this.disposed || this.phase !== 'holding') {
        return;
      }
      this.transitionToArmed();
    }, this.macRepeatHeartbeatTimeoutMs);
  }

  private transitionToArmed(): void {
    const ts = this.now();
    const progress = clamp01((ts - this.holdStartedAt) / Math.max(1, this.holdDurationMs));
    this.clearHoldTimers();

    this.phase = 'armed';
    this.sequence += 1;
    const expiresAt = ts + this.doubleTapWindowMs;

    this.emitState({
      phase: 'armed',
      startedAt: ts,
      expiresAt,
      holdProgress: progress,
      confirmReason: null,
    });

    if (this.armedTimer) {
      clearTimeout(this.armedTimer);
    }
    this.armedTimer = setTimeout(() => {
      this.armedTimer = null;
      if (this.disposed || this.phase !== 'armed') {
        return;
      }
      this.resetToIdle();
    }, this.doubleTapWindowMs);
  }

  private resetToIdle(): void {
    const ts = this.now();
    this.clearAllTimers();
    this.phase = 'idle';
    this.lastRawInputDownAt = -Infinity;
    this.sequence += 1;

    this.emitState({
      phase: 'idle',
      startedAt: ts,
      expiresAt: ts,
      holdProgress: 0,
      confirmReason: null,
    });
  }

  private confirmQuitWithAnimation(reason: Exclude<QuitGuardConfirmReason, null>): void {
    const ts = this.now();
    this.clearAllTimers();
    this.phase = 'quitting';
    this.sequence += 1;

    this.emitState({
      phase: 'quitting',
      startedAt: ts,
      expiresAt: ts + this.confirmAnimationMs,
      holdProgress: 1,
      confirmReason: reason,
    });

    if (this.confirmAnimationMs <= 0) {
      this.onConfirmQuit();
      return;
    }

    this.confirmQuitTimer = setTimeout(() => {
      this.confirmQuitTimer = null;
      if (this.disposed) {
        return;
      }
      this.onConfirmQuit();
    }, this.confirmAnimationMs);
  }

  private confirmQuitImmediately(reason: Exclude<QuitGuardConfirmReason, null>): void {
    const ts = this.now();
    this.clearAllTimers();
    this.phase = 'quitting';
    this.sequence += 1;

    this.emitState({
      phase: 'quitting',
      startedAt: ts,
      expiresAt: ts,
      holdProgress: 1,
      confirmReason: reason,
    });

    this.onConfirmQuit();
  }

  private emitState(partial: {
    phase: QuitGuardPhase;
    startedAt: number;
    expiresAt: number;
    holdProgress: number;
    confirmReason: QuitGuardConfirmReason;
  }): void {
    this.onStateChange({
      phase: partial.phase,
      sequence: this.sequence,
      holdDurationMs: this.holdDurationMs,
      doubleTapWindowMs: this.doubleTapWindowMs,
      startedAt: partial.startedAt,
      expiresAt: partial.expiresAt,
      holdProgress: partial.holdProgress,
      platform: this.platform,
      confirmReason: partial.confirmReason,
    });
  }

  private clearHoldTimers(): void {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    if (this.repeatGraceTimer) {
      clearTimeout(this.repeatGraceTimer);
      this.repeatGraceTimer = null;
    }
    if (this.repeatHeartbeatTimer) {
      clearTimeout(this.repeatHeartbeatTimer);
      this.repeatHeartbeatTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearHoldTimers();
    if (this.armedTimer) {
      clearTimeout(this.armedTimer);
      this.armedTimer = null;
    }
    if (this.confirmQuitTimer) {
      clearTimeout(this.confirmQuitTimer);
      this.confirmQuitTimer = null;
    }
  }
}

// ==============================
// 导出 Electron 应用级输入钩子安装器
// ==============================

/**
 * `[Main]` 将 {@link QuitGuardController} 绑定至全部受管 `WebContents` 与窗口失焦事件。
 *
 * @remarks
 * 通过 `app.on('web-contents-created')` 自动覆盖主窗口与内嵌原生浏览器 `WebContentsView`，
 * 并在返回幂等注销函数时彻底解绑全部监听器与内部定时器。
 *
 * @param controller - 已创建的退出防误触状态机控制器
 * @returns 幂等清理函数
 */
export function installQuitGuardHandlers(controller: QuitGuardController): () => void {
  const platform = controller.getPlatform();
  const attachedContents = new Map<
    WebContents,
    (event: Electron.Event, input: Input) => void
  >();

  const attachWebContents = (contents: WebContents): void => {
    if (contents.isDestroyed() || attachedContents.has(contents)) {
      return;
    }

    const onBeforeInput = (event: Electron.Event, input: Input): void => {
      if (input.type === 'keyDown') {
        if (isQuitShortcutInput(input, platform)) {
          event.preventDefault();
          controller.handleKeyDown(input.isAutoRepeat);
          return;
        }
        if (
          controller.getPhase() !== 'idle' &&
          controller.getPhase() !== 'quitting' &&
          isQuitCancelEscapeInput(input)
        ) {
          event.preventDefault();
          controller.cancel();
        }
        return;
      }

      if (input.type === 'keyUp' && controller.getPhase() === 'holding') {
        if (isQuitReleaseInput(input, platform)) {
          controller.handleKeyUp();
        }
      }
    };

    contents.on('before-input-event', onBeforeInput);
    attachedContents.set(contents, onBeforeInput);
    contents.once('destroyed', () => {
      attachedContents.delete(contents);
    });
  };

  for (const contents of electronWebContents.getAllWebContents()) {
    attachWebContents(contents);
  }

  const onWebContentsCreated = (_event: Electron.Event, contents: WebContents): void => {
    attachWebContents(contents);
  };
  const onBrowserWindowBlur = (): void => {
    controller.handleWindowBlur();
  };

  app.on('web-contents-created', onWebContentsCreated);
  app.on('browser-window-blur', onBrowserWindowBlur);

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    app.off('web-contents-created', onWebContentsCreated);
    app.off('browser-window-blur', onBrowserWindowBlur);
    for (const [contents, listener] of attachedContents.entries()) {
      if (!contents.isDestroyed()) {
        contents.off('before-input-event', listener);
      }
    }
    attachedContents.clear();
    controller.dispose();
  };
}

// ==============================
// 私有数值边界钳制辅助
// ==============================

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}
