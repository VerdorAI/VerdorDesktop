/**
 * `[Main]` 插件独立窗口主进程指针拖拽与 Windows 混合 DPI 防漂移控制器（`design/0091 §4.3`）。
 *
 * @remarks
 * 弃用 Chromium `-webkit-app-region: drag`（无法回传速度且在无边框透明窗跨屏混合 DPI 时频繁尺寸漂移）：
 * - 由主进程按 `~60Hz`（`16ms`）读取 `screen.getCursorScreenPoint()` 并严格调用
 *   `win.setPosition(Math.round(x), Math.round(y), false)` 移动窗口；
 * - 拖拽期间持续锁定起始逻辑宽高 `(lockedWidth, lockedHeight)`，一旦跨屏或 `scaleFactor` 变更，
 *   立即调用 `win.setContentSize(lockedWidth, lockedHeight)` 钉死逻辑尺寸；
 * - 实时计算并向插件回传 `{ phase, dx, dy, vx, vy, dockedEdge }`，松手时按 `snapToEdge` 执行贴边吸附。
 *
 * @packageDocumentation
 */

import { screen as electronScreen, type BrowserWindow } from 'electron';
import type {
  PluginWindowDragStatePayload,
  PluginWindowPresetDto,
} from '../../shared/types/plugin';
import {
  clampBoundsToDisplays,
  pickBestDisplayForRect,
  type DisplayLike,
  type WindowRect,
} from './placement-store';

// ==============================
// 导出可测试屏幕抽象与拖拽会话配置
// ==============================

/** 最小可测试的拖拽窗口接口切片。 */
export interface DraggableWindowLike {
  isDestroyed(): boolean;
  getBounds(): WindowRect;
  getContentSize?(): number[];
  setPosition(x: number, y: number, animate?: boolean): void;
  setContentSize?(width: number, height: number, animate?: boolean): void;
}

/** 最小可测试的屏幕光标与显示器查询接口切片。 */
export interface DragScreenLike {
  getCursorScreenPoint(): { readonly x: number; readonly y: number };
  getAllDisplays(): readonly DisplayLike[];
  getPrimaryDisplay(): DisplayLike;
  getDisplayNearestPoint?(point: { readonly x: number; readonly y: number }): DisplayLike;
}

/** 单次拖拽会话配置。 */
export interface StartDragOptions {
  readonly win: BrowserWindow | DraggableWindowLike;
  readonly preset: PluginWindowPresetDto;
  readonly snapToEdge: boolean;
  /** 可选覆盖吸附边缘距离阈值（默认 `24` CSS px）。 */
  readonly snapThresholdPx?: number;
  /** 可选拖拽移动心跳超时（ms，默认禁用；启用后若光标持续移动超过该时长且无渲染层心跳确认则自动结束拖拽，根治丢 `pointerup` 粘鼠）。 */
  readonly movementHeartbeatTimeoutMs?: number;
  /** 每次拖拽状态变更回调（`start` / `move` / `end`）。 */
  readonly onDragState?: (payload: PluginWindowDragStatePayload) => void;
  /** 拖拽结束后的最终矩形与吸附边缘回调（用于落盘记忆）。 */
  readonly onDragFinished?: (result: {
    readonly bounds: WindowRect;
    readonly display: DisplayLike;
    readonly dockedEdge: 'left' | 'right' | null;
  }) => void;
}

/** 默认拖拽采样周期（约 `60Hz`）。 */
export const DEFAULT_DRAG_POLL_INTERVAL_MS = 16;

/** 默认松手贴边吸附阈值（CSS px）。 */
export const DEFAULT_SNAP_EDGE_THRESHOLD_PX = 24;

// ==============================
// 导出主进程指针拖拽控制器类
// ==============================

interface ActiveDragSession {
  readonly key: string;
  readonly win: DraggableWindowLike;
  readonly preset: PluginWindowPresetDto;
  readonly snapToEdge: boolean;
  readonly snapThresholdPx: number;
  readonly movementHeartbeatTimeoutMs: number;
  readonly lockedWidth: number;
  readonly lockedHeight: number;
  readonly startCursorX: number;
  readonly startCursorY: number;
  readonly startWinX: number;
  readonly startWinY: number;
  lastX: number;
  lastY: number;
  lastTimestampMs: number;
  lastHeartbeatMs: number;
  lastHeartbeatCursorX: number;
  lastHeartbeatCursorY: number;
  lastDisplayId: string;
  lastScaleFactor: number;
  timer: ReturnType<typeof setInterval> | null;
  readonly onDragState?: (payload: PluginWindowDragStatePayload) => void;
  readonly onDragFinished?: StartDragOptions['onDragFinished'];
}

/**
 * `[Main]` 管理多个插件独立窗口的指针拖拽会话与跨屏混合 DPI 逻辑尺寸重锁。
 */
export class PluginWindowDragController {
  private readonly screenApi: DragScreenLike;
  private readonly pollIntervalMs: number;
  private readonly now: () => number;
  private readonly sessions = new Map<string, ActiveDragSession>();

  constructor(
    options: {
      readonly screenApi?: DragScreenLike;
      readonly pollIntervalMs?: number;
      readonly now?: () => number;
    } = {},
  ) {
    this.screenApi = options.screenApi ?? (electronScreen as unknown as DragScreenLike);
    this.pollIntervalMs = Math.max(8, Math.floor(options.pollIntervalMs ?? DEFAULT_DRAG_POLL_INTERVAL_MS));
    this.now = options.now ?? (() => Date.now());
  }

  /** 判断指定窗口键是否正处于拖拽中。 */
  public isDragging(key: string): boolean {
    return this.sessions.has(key);
  }

  /** 开始一次主进程指针拖拽会话。 */
  public startDrag(key: string, options: StartDragOptions): void {
    this.endDrag(key);
    const win = options.win;
    if (!win || win.isDestroyed()) return;

    const cursor = this.screenApi.getCursorScreenPoint();
    const bounds = win.getBounds();
    const contentSize =
      typeof win.getContentSize === 'function' ? win.getContentSize() : [bounds.width, bounds.height];
    const lockedWidth = Math.max(1, Math.round(contentSize[0] || bounds.width));
    const lockedHeight = Math.max(1, Math.round(contentSize[1] || bounds.height));
    const displays = this.safeGetDisplays();
    const primary = this.safeGetPrimaryDisplay(displays);
    const initialDisplay = pickBestDisplayForRect(bounds, displays, primary);
    const ts = this.now();

    const session: ActiveDragSession = {
      key,
      win,
      preset: options.preset,
      snapToEdge: Boolean(options.snapToEdge),
      snapThresholdPx: Math.max(0, Math.round(options.snapThresholdPx ?? DEFAULT_SNAP_EDGE_THRESHOLD_PX)),
      movementHeartbeatTimeoutMs: Math.max(0, Math.round(options.movementHeartbeatTimeoutMs ?? 0)),
      lockedWidth,
      lockedHeight,
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      startWinX: bounds.x,
      startWinY: bounds.y,
      lastX: bounds.x,
      lastY: bounds.y,
      lastTimestampMs: ts,
      lastHeartbeatMs: ts,
      lastHeartbeatCursorX: cursor.x,
      lastHeartbeatCursorY: cursor.y,
      lastDisplayId: String(initialDisplay.id),
      lastScaleFactor: initialDisplay.scaleFactor ?? 1,
      timer: null,
      onDragState: options.onDragState,
      onDragFinished: options.onDragFinished,
    };

    session.timer = setInterval(() => {
      this.stepDrag(key);
    }, this.pollIntervalMs);

    this.sessions.set(key, session);
    options.onDragState?.({
      phase: 'start',
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      dockedEdge: null,
    });
  }

  /** 续期当前拖拽会话的按键存活心跳（由渲染层确认 `(e.buttons & 1) === 1` 时发送）。 */
  public heartbeatDrag(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    const cursor = this.screenApi.getCursorScreenPoint();
    session.lastHeartbeatMs = this.now();
    session.lastHeartbeatCursorX = cursor.x;
    session.lastHeartbeatCursorY = cursor.y;
  }

  /** 单步推进拖拽采样（支持单元测试确定性手工驱动）。 */
  public stepDrag(key: string): PluginWindowDragStatePayload | null {
    const session = this.sessions.get(key);
    if (!session) return null;
    if (session.win.isDestroyed()) {
      this.cancelDrag(key);
      return null;
    }

    const cursor = this.screenApi.getCursorScreenPoint();
    const ts = this.now();
    // 失联保护：若光标已相对上次心跳移动 >= 8px 且超过 movementHeartbeatTimeoutMs 仍未收到渲染层按键存活确认，
    // 说明底层窗口丢失 pointerup/mouseup（或光标已松开进入其他应用），立即自动释放拖拽根治粘鼠！
    if (session.movementHeartbeatTimeoutMs > 0) {
      const movedSinceHeartbeat = Math.hypot(
        cursor.x - session.lastHeartbeatCursorX,
        cursor.y - session.lastHeartbeatCursorY,
      );
      if (movedSinceHeartbeat >= 8 && ts - session.lastHeartbeatMs >= session.movementHeartbeatTimeoutMs) {
        return this.endDrag(key);
      }
    }

    const displays = this.safeGetDisplays();
    const primary = this.safeGetPrimaryDisplay(displays);

    const rawNextX = session.startWinX + (cursor.x - session.startCursorX);
    const rawNextY = session.startWinY + (cursor.y - session.startCursorY);

    // 按当前光标所在屏或最近屏钳位，避免跨多屏时卡死在单屏边界
    const cursorDisplay =
      typeof this.screenApi.getDisplayNearestPoint === 'function'
        ? this.screenApi.getDisplayNearestPoint(cursor)
        : pickBestDisplayForRect(
            { x: rawNextX, y: rawNextY, width: session.lockedWidth, height: session.lockedHeight },
            displays,
            primary,
          );
    const clamped = clampBoundsToDisplays(
      { x: rawNextX, y: rawNextY, width: session.lockedWidth, height: session.lockedHeight },
      [cursorDisplay],
      session.preset,
      cursorDisplay,
    );

    const nextX = Math.round(clamped.x);
    const nextY = Math.round(clamped.y);
    const dtSec = Math.max(0.001, (ts - session.lastTimestampMs) / 1000);
    const dx = nextX - session.lastX;
    const dy = nextY - session.lastY;
    const vx = Math.round(dx / dtSec);
    const vy = Math.round(dy / dtSec);

    const nextDisplayId = String(cursorDisplay.id);
    const nextScale = cursorDisplay.scaleFactor ?? 1;
    const crossedDpiOrDisplay =
      nextDisplayId !== session.lastDisplayId || nextScale !== session.lastScaleFactor;

    session.win.setPosition(nextX, nextY, false);
    // 跨屏或混合 DPI 缩放变化时立即重锁逻辑宽高，根治 Windows 无边框透明窗尺寸漂移
    if (crossedDpiOrDisplay) {
      session.win.setContentSize?.(session.lockedWidth, session.lockedHeight, false);
      session.lastDisplayId = nextDisplayId;
      session.lastScaleFactor = nextScale;
    }

    session.lastX = nextX;
    session.lastY = nextY;
    session.lastTimestampMs = ts;

    const payload: PluginWindowDragStatePayload = {
      phase: 'move',
      dx,
      dy,
      vx,
      vy,
      dockedEdge: null,
    };
    session.onDragState?.(payload);
    return payload;
  }

  /**
   * 响应操作系统 `display-metrics-changed` 事件，对正在拖拽的窗口重锁逻辑尺寸。
   */
  public handleDisplayMetricsChanged(): void {
    for (const session of this.sessions.values()) {
      if (session.win.isDestroyed()) continue;
      session.win.setContentSize?.(session.lockedWidth, session.lockedHeight, false);
    }
  }

  /** 结束指定拖拽会话并按配置执行贴边吸附与回调落盘。 */
  public endDrag(key: string): PluginWindowDragStatePayload | null {
    const session = this.sessions.get(key);
    if (!session) return null;
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = null;
    }
    this.sessions.delete(key);

    if (session.win.isDestroyed()) {
      return null;
    }

    const displays = this.safeGetDisplays();
    const primary = this.safeGetPrimaryDisplay(displays);
    const currentBounds: WindowRect = {
      x: session.lastX,
      y: session.lastY,
      width: session.lockedWidth,
      height: session.lockedHeight,
    };
    const display = pickBestDisplayForRect(currentBounds, displays, primary);
    const work = display.workArea;

    let finalX = currentBounds.x;
    const finalY = currentBounds.y;
    let dockedEdge: 'left' | 'right' | null = null;

    if (session.snapToEdge && session.snapThresholdPx > 0) {
      const distLeft = Math.abs(finalX - work.x);
      const rightEdgeX = work.x + work.width - session.lockedWidth;
      const distRight = Math.abs(finalX - rightEdgeX);
      if (distLeft <= session.snapThresholdPx && distLeft <= distRight) {
        finalX = work.x;
        dockedEdge = 'left';
      } else if (distRight <= session.snapThresholdPx) {
        finalX = rightEdgeX;
        dockedEdge = 'right';
      }
    }

    const finalBounds = clampBoundsToDisplays(
      { x: finalX, y: finalY, width: session.lockedWidth, height: session.lockedHeight },
      [display],
      session.preset,
      display,
    );
    session.win.setPosition(Math.round(finalBounds.x), Math.round(finalBounds.y), false);
    session.win.setContentSize?.(session.lockedWidth, session.lockedHeight, false);

    const payload: PluginWindowDragStatePayload = {
      phase: 'end',
      dx: Math.round(finalBounds.x - session.lastX),
      dy: Math.round(finalBounds.y - session.lastY),
      vx: 0,
      vy: 0,
      dockedEdge,
    };
    session.onDragState?.(payload);
    session.onDragFinished?.({
      bounds: finalBounds,
      display,
      dockedEdge,
    });
    return payload;
  }

  /** 无回调静默取消指定拖拽会话（窗口销毁时调用）。 */
  public cancelDrag(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = null;
    }
    this.sessions.delete(key);
  }

  /** 释放全部拖拽定时器。 */
  public dispose(): void {
    for (const key of Array.from(this.sessions.keys())) {
      this.cancelDrag(key);
    }
  }

  private safeGetDisplays(): readonly DisplayLike[] {
    try {
      const list = this.screenApi.getAllDisplays();
      if (Array.isArray(list) && list.length > 0) return list;
    } catch {
      // 忽略无头测试环境异常
    }
    return [{ id: 'primary', workArea: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 1 }];
  }

  private safeGetPrimaryDisplay(displays: readonly DisplayLike[]): DisplayLike {
    try {
      const primary = this.screenApi.getPrimaryDisplay();
      if (primary) return primary;
    } catch {
      // 回落首个显示器
    }
    return displays[0]!;
  }
}
