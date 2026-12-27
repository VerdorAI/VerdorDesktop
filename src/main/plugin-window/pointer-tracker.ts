/**
 * `[Main]` 受权限门控的脱敏相对光标极角追踪器（`window:pointer_vector`，`design/0091 §2.1 & §4`）。
 *
 * @remarks
 * 安全与功耗约束：
 * - **严验 Default-Deny 权限**：仅当插件授权清单明确包含 `window:pointer_vector` 时才允许订阅；
 * - **频率节流 `<= 20Hz`**：采样间隔不低于 `50ms`；
 * - **`2.5s` 静止自动停表**：光标连续 `2500ms` 无位移后自动停止高频采样定时器，避免后台无谓耗电，
 *   并在窗口重新触发交互、唤醒或低频巡检检测到移动时无缝恢复；
 * - **绝对零坐标泄露**：仅计算并单向推送 `{ angleDeg, normalizedDistance, inDeadzone }`，
 *   绝不向插件或渲染层暴露任何屏幕绝对像素坐标 `(screenX, screenY)` 或显示器分辨率。
 *
 * @packageDocumentation
 */

import { screen as electronScreen } from 'electron';
import type { PluginWindowPointerVectorPayload } from '../../shared/types/plugin';
import type { WindowRect } from './placement-store';

// ==============================
// 导出常量、纯极角计算函数与订阅接口
// ==============================

/** 最高推送频率对应最小间隔（`50ms` = `20Hz`）。 */
export const MIN_POINTER_TRACK_INTERVAL_MS = 50;

/** 光标静止后自动停表的空闲超时阈值（`2500ms` = `2.5s`）。 */
export const POINTER_IDLE_STOP_MS = 2_500;

/** 停表后极轻量光标位移唤醒巡检周期（`450ms`，仅比对整数坐标、零 IPC 推送）。 */
export const POINTER_WAKE_CHECK_INTERVAL_MS = 450;

/** 死区半径阈值（`<= 1 CSS px`）。 */
export const POINTER_DEADZONE_PX = 1;

/** 归一化距离参考半径（CSS px）。 */
export const DEFAULT_POINTER_REFERENCE_RADIUS_PX = 360;

/** 最小可测试光标坐标源接口。 */
export interface PointerCursorSourceLike {
  getCursorScreenPoint(): { readonly x: number; readonly y: number };
}

/** 单个活跃极角追踪订阅项。 */
export interface PointerTrackerTarget {
  readonly key: string;
  readonly getBounds: () => WindowRect | null;
  readonly isVisible: () => boolean;
  readonly onVector: (payload: PluginWindowPointerVectorPayload) => void;
}

/**
 * 依据光标点与浮窗矩形计算脱敏相对极角、归一化距离与中心死区标记。
 *
 * @remarks
 * 角度定义严格对齐 `design/0091`：12 点钟正上方为 `0°`，顺时针递增至 `[0, 360)`；
 * 返回值绝不包含原始屏幕绝对坐标或窗口位置。
 */
export function computeRelativePointerVector(
  cursor: { readonly x: number; readonly y: number },
  bounds: WindowRect,
  referenceRadiusPx: number = DEFAULT_POINTER_REFERENCE_RADIUS_PX,
): PluginWindowPointerVectorPayload {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const dx = cursor.x - centerX;
  const dy = cursor.y - centerY;
  const dist = Math.hypot(dx, dy);

  if (dist <= POINTER_DEADZONE_PX) {
    return {
      angleDeg: 0,
      normalizedDistance: 0,
      inDeadzone: true,
    };
  }

  // 12 点钟正上方 (dx=0, dy<0) 对应 0°，3 点钟 (dx>0, dy=0) 对应 90°，顺时针递增
  const rawDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const normalizedAngle = ((rawDeg % 360) + 360) % 360;
  const angleDeg = Math.round(normalizedAngle * 100) / 100;
  const radius = Math.max(1, referenceRadiusPx);
  const normalizedDistance = Math.min(1, Math.round((dist / radius) * 1000) / 1000);

  return {
    angleDeg: angleDeg >= 360 ? 0 : angleDeg,
    normalizedDistance,
    inDeadzone: false,
  };
}

// ==============================
// 导出权限受控光标极角追踪器类
// ==============================

/**
 * `[Main]` 管理所有获批 `window:pointer_vector` 权限的 `overlay` 窗口相对光标极角推送。
 */
export class PluginWindowPointerTracker {
  private readonly cursorSource: PointerCursorSourceLike;
  private readonly intervalMs: number;
  private readonly idleStopMs: number;
  private readonly now: () => number;
  private readonly targets = new Map<string, PointerTrackerTarget>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private wakeTimer: ReturnType<typeof setInterval> | null = null;
  private paused = false;
  private idleNotified = false;
  private lastCursorX: number | null = null;
  private lastCursorY: number | null = null;
  private lastMovedAtMs = 0;

  constructor(
    options: {
      readonly cursorSource?: PointerCursorSourceLike;
      readonly intervalMs?: number;
      readonly idleStopMs?: number;
      readonly now?: () => number;
    } = {},
  ) {
    this.cursorSource =
      options.cursorSource ?? (electronScreen as unknown as PointerCursorSourceLike);
    this.intervalMs = Math.max(
      MIN_POINTER_TRACK_INTERVAL_MS,
      Math.floor(options.intervalMs ?? MIN_POINTER_TRACK_INTERVAL_MS),
    );
    this.idleStopMs = Math.max(500, Math.floor(options.idleStopMs ?? POINTER_IDLE_STOP_MS));
    this.now = options.now ?? (() => Date.now());
  }

  /** 查询高频采样定时器当前是否正在运行（供功耗单测校验 `2.5s` 静止自动停表）。 */
  public isTimerRunning(): boolean {
    return this.pollTimer !== null;
  }

  /** 查询当前是否存在活跃订阅目标。 */
  public hasSubscribers(): boolean {
    return this.targets.size > 0;
  }

  /**
   * 为指定窗口注册相对极角订阅（调用方须先完成 `window:pointer_vector` 授权校验）。
   */
  public subscribe(target: PointerTrackerTarget, permissionGranted: boolean): boolean {
    if (!permissionGranted) {
      this.unsubscribe(target.key);
      return false;
    }
    this.targets.set(target.key, target);
    this.lastMovedAtMs = this.now();
    this.idleNotified = false;
    if (!this.paused) {
      this.stopWakeTimer();
      this.ensureTimerStarted();
    }
    return true;
  }

  /** 取消指定窗口的极角订阅；无剩余订阅者时立即停表。 */
  public unsubscribe(key: string): void {
    this.targets.delete(key);
    if (this.targets.size === 0) {
      this.stopTimer();
      this.stopWakeTimer();
    }
  }

  /** 外部唤醒（如用户交互或锁屏恢复）时重启采样定时器。 */
  public wake(): void {
    if (this.paused || this.targets.size === 0) return;
    this.lastMovedAtMs = this.now();
    this.idleNotified = false;
    this.stopWakeTimer();
    this.ensureTimerStarted();
  }

  /** 锁屏或全部浮窗隐藏时暂停采样并立即停表。 */
  public setPaused(paused: boolean): void {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.stopTimer();
      this.stopWakeTimer();
      this.emitDeadzoneReset();
      return;
    }
    if (this.targets.size > 0) {
      this.lastMovedAtMs = this.now();
      this.idleNotified = false;
      this.stopWakeTimer();
      this.ensureTimerStarted();
    }
  }

  /** 单步执行采样与静止超时停表检测（支持单测同步驱动）。 */
  public tick(): void {
    if (this.paused || this.targets.size === 0) {
      this.stopTimer();
      this.stopWakeTimer();
      return;
    }

    let cursor: { readonly x: number; readonly y: number };
    try {
      cursor = this.cursorSource.getCursorScreenPoint();
    } catch {
      return;
    }

    const ts = this.now();
    const moved = this.lastCursorX !== cursor.x || this.lastCursorY !== cursor.y;
    if (moved) {
      this.lastCursorX = cursor.x;
      this.lastCursorY = cursor.y;
      this.lastMovedAtMs = ts;
      this.idleNotified = false;
    } else if (ts - this.lastMovedAtMs >= this.idleStopMs) {
      // 光标连续静止超时：先发送一次回正信号让宠物平滑回到静息呼吸，随后停掉高频表转入极轻量唤醒探测
      if (!this.idleNotified) {
        this.idleNotified = true;
        this.emitDeadzoneReset();
      }
      this.stopTimer();
      this.ensureWakeTimerStarted();
      return;
    }

    for (const target of this.targets.values()) {
      if (!target.isVisible()) continue;
      const bounds = target.getBounds();
      if (!bounds) continue;
      const vector = computeRelativePointerVector(cursor, bounds);
      target.onVector(vector);
    }
  }

  /** 销毁追踪器并清空全部订阅与定时器。 */
  public dispose(): void {
    this.stopTimer();
    this.stopWakeTimer();
    this.targets.clear();
  }

  private emitDeadzoneReset(): void {
    const resetVec: PluginWindowPointerVectorPayload = {
      angleDeg: 0,
      normalizedDistance: 1,
      inDeadzone: true,
    };
    for (const target of this.targets.values()) {
      if (!target.isVisible()) continue;
      target.onVector(resetVec);
    }
  }

  private ensureTimerStarted(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = setInterval(() => {
      this.tick();
    }, this.intervalMs);
  }

  private stopTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private ensureWakeTimerStarted(): void {
    if (this.wakeTimer !== null || this.paused || this.targets.size === 0) return;
    this.wakeTimer = setInterval(() => {
      if (this.paused || this.targets.size === 0) {
        this.stopWakeTimer();
        return;
      }
      try {
        const cursor = this.cursorSource.getCursorScreenPoint();
        if (this.lastCursorX !== cursor.x || this.lastCursorY !== cursor.y) {
          this.lastCursorX = cursor.x;
          this.lastCursorY = cursor.y;
          this.wake();
          this.tick();
        }
      } catch {
        // 忽略无头异常
      }
    }, POINTER_WAKE_CHECK_INTERVAL_MS);
  }

  private stopWakeTimer(): void {
    if (this.wakeTimer !== null) {
      clearInterval(this.wakeTimer);
      this.wakeTimer = null;
    }
  }
}
