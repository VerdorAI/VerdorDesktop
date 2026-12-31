/**
 * `[Main]` 原生 Electron 穿透式四层向内光学景深光幕、虚拟 AI 指针与截图海浪扫屏控制器（`design/0061`、`incidents/0018`）。
 *
 * @remarks
 * Electron 原生 `WebContentsView` 位于 React 渲染层之上，且网页内部 `position: fixed; inset: 0` 会被
 * Chromium 经典滚动条槽位截断（导致右侧拖拽条落在光幕之外）。
 * 本模块在主进程维护透明、不可聚焦、完全鼠标穿透（`setIgnoreMouseEvents(true)`）的独立覆盖窗口，
 * 隐藏前先暂停动画与定时器并在 15s 宽限期后销毁释放辅助渲染进程（遵循 `incidents/0018`），
 * 通过 `BaseDofOverlayManager` 与 `DofOverlayHostAdapter` 复用同一套 `OVERLAY_SHELL_HTML` 与 `PALETTES`，
 * 同时驱动两套彼此完全隔离的覆盖层管理器：
 * - `NativeDofOverlayManager`：Linux 在页面内合成，其他平台绑定父 `BrowserWindow`；
 * - `ExternalWindowDofOverlayManager`：按屏幕绝对 DIP 坐标追踪外部应用窗口，不挂父窗口、支持能力开关与自定义圆角。
 */

import { BrowserWindow } from 'electron';
import type { BrowserSurfaceKey, BrowserViewportBounds } from '../../shared/types/browser';

// ==============================
// 导出内向景深光幕类型与共享宿主内核
// ==============================

/** 内向光学景深光幕视觉模式。 */
export type InwardDofOverlayMode =
  | 'idle'
  | 'agent_controlled'
  | 'agent_standby'
  | 'paused_by_human'
  | 'paused_by_devtools'
  | 'annotating';

/** 外部应用窗口满足“完全展开”门控的最小逻辑宽度（DIP）。 */
export const MIN_EXPANDED_EXTERNAL_WINDOW_WIDTH = 120;

/** 外部应用窗口满足“完全展开”门控的最小逻辑高度（DIP）。 */
export const MIN_EXPANDED_EXTERNAL_WINDOW_HEIGHT = 80;

/** 外部应用窗口覆盖层的屏幕绝对 DIP 矩形与可选圆角。 */
export interface ExternalWindowOverlayRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cornerRadius?: number;
}

/** 校验目标外部窗口是否处于完全展开、可见且非遮挡态，满足后才允许触发光幕动效或发送消息。 */
export function isExternalWindowFullyExpanded(
  bounds: ExternalWindowOverlayRect | null | undefined,
  state?: { visible?: boolean; minimized?: boolean; occluded?: boolean },
): boolean {
  if (!bounds) return false;
  if (state?.visible === false || state?.minimized === true || state?.occluded === true) {
    return false;
  }
  return (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= MIN_EXPANDED_EXTERNAL_WINDOW_WIDTH &&
    bounds.height >= MIN_EXPANDED_EXTERNAL_WINDOW_HEIGHT
  );
}

interface BaseOverlaySlot<TContext, K extends string = string> {
  key: K;
  context: TContext;
  mode: InwardDofOverlayMode;
  occluded: boolean;
  cornerRadius: number;
  window: BrowserWindow | null;
  ready: boolean;
  creating: boolean;
  lastAppliedMode: InwardDofOverlayMode | null;
  lastAppliedCornerRadius: number | null;
  cursorPos: { x: number; y: number } | null;
  pendingScripts: string[];
  readyWaiters: Array<(ready: boolean) => void>;
  idleDestroyTimer: ReturnType<typeof setTimeout> | null;
}

interface DofOverlayHostAdapter<K extends string, TContext> {
  embedded?(context: TContext): EmbeddedDofOverlay | undefined;
  canCreateOverlay(context: TContext): boolean;
  isHostVisible(context: TContext): boolean;
  resolveScreenRect(context: TContext): Electron.Rectangle | null;
  resolveViewportSize(context: TContext): { width: number; height: number };
  buildWindowOptions(
    context: TContext,
    initialRect: Electron.Rectangle,
  ): Electron.BrowserWindowConstructorOptions;
  afterWindowCreated?(overlay: BrowserWindow, context: TContext): void;
  onBeforeShow?(overlay: BrowserWindow, context: TContext): void;
  onSlotDisposed?(key: K, context: TContext): void;
  onDisposeAll?(): void;
}

const DEFAULT_OVERLAY_CORNER_RADIUS_PX = 8;
/** 透明景深浮层进入 idle 后保留短暂复用宽限，超时立即销毁释放渲染进程与合成表面（BUG 0201）。 */
const OVERLAY_IDLE_DESTROY_GRACE_MS = 15_000;

function markOverlayAuxiliaryWindow(overlay: BrowserWindow): void {
  try {
    (overlay as unknown as { __verdorAuxiliary?: boolean }).__verdorAuxiliary = true;
  } catch {
    // 忽略只读模拟对象
  }
}

function normalizeCornerRadiusPx(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_OVERLAY_CORNER_RADIUS_PX;
  }
  return Math.max(0, Math.min(48, Math.round(value)));
}

/**
 * 共享的四层景深光幕、虚拟指针与扫屏海浪管理内核。
 * 每个实例持有独立的 `slots` 容器与窗口生命周期，互不串扰。
 */
class BaseDofOverlayManager<K extends string, TContext> {
  private readonly slots = new Map<K, BaseOverlaySlot<TContext, K>>();

  public constructor(private readonly adapter: DofOverlayHostAdapter<K, TContext>) {}

  public getSlot(key: K): BaseOverlaySlot<TContext, K> | undefined {
    return this.slots.get(key);
  }

  public getSlots(): IterableIterator<[K, BaseOverlaySlot<TContext, K>]> {
    return this.slots.entries();
  }

  /** 将已存在的覆盖层槽位原地重绑定至新键，保留窗口与挂起脚本队列（`design/0102`）。 */
  public rebindKey(oldKey: K, newKey: K): boolean {
    if (oldKey === newKey) return false;
    const slot = this.slots.get(oldKey);
    if (!slot) return false;
    if (this.slots.has(newKey)) {
      this.dispose(newKey);
    }
    this.slots.delete(oldKey);
    slot.key = newKey;
    this.slots.set(newKey, slot);
    return true;
  }

  public setSlotState(
    key: K,
    context: TContext,
    mode: InwardDofOverlayMode,
    occluded: boolean,
    cornerRadius?: number,
  ): void {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = {
        key,
        context,
        mode: 'idle',
        occluded,
        cornerRadius: normalizeCornerRadiusPx(cornerRadius),
        window: null,
        ready: false,
        creating: false,
        lastAppliedMode: null,
        lastAppliedCornerRadius: null,
        cursorPos: null,
        pendingScripts: [],
        readyWaiters: [],
        idleDestroyTimer: null,
      };
      this.slots.set(key, slot);
    } else {
      slot.context = context;
      if (cornerRadius !== undefined) {
        slot.cornerRadius = normalizeCornerRadiusPx(cornerRadius);
      }
    }

    const prevMode = slot.mode;
    slot.mode = mode;
    slot.occluded = occluded;
    if (prevMode === 'agent_controlled' && mode !== 'agent_controlled') {
      slot.cursorPos = null;
      this.runOverlayScript(slot, 'window.__verdorHideCursor && window.__verdorHideCursor();');
    }
    this.syncSlot(key, slot);
  }

  public isVisualPacingActive(key: K): boolean {
    const slot = this.slots.get(key);
    if (!slot || slot.occluded || slot.mode !== 'agent_controlled') return false;
    return this.adapter.embedded?.(slot.context)?.ready ?? this.adapter.canCreateOverlay(slot.context);
  }

  public getVirtualCursorPosition(key: K): { x: number; y: number } | null {
    const pos = this.slots.get(key)?.cursorPos;
    return pos ? { x: pos.x, y: pos.y } : null;
  }

  public moveVirtualCursor(
    key: K,
    targetX: number,
    targetY: number,
  ): { fromX: number; fromY: number; durationMs: number } {
    const slot = this.slots.get(key);
    if (!slot || !this.isVisualPacingActive(key)) {
      return { fromX: targetX, fromY: targetY, durationMs: 0 };
    }
    const { width, height } = this.adapter.resolveViewportSize(slot.context);
    const clampedX = Math.max(4, Math.min(width - 4, targetX));
    const clampedY = Math.max(4, Math.min(height - 4, targetY));

    const prev = slot.cursorPos ?? {
      x: Math.round(width * 0.72),
      y: Math.round(height * 0.78),
    };
    const dist = Math.hypot(clampedX - prev.x, clampedY - prev.y);
    const durationMs =
      dist < 4
        ? 110
        : Math.round(Math.max(260, Math.min(680, 210 + dist * 0.52)));

    slot.cursorPos = { x: clampedX, y: clampedY };
    this.runOverlayScript(
      slot,
      `window.__verdorMoveCursor && window.__verdorMoveCursor(${JSON.stringify(prev.x)}, ${JSON.stringify(prev.y)}, ${JSON.stringify(clampedX)}, ${JSON.stringify(clampedY)}, ${JSON.stringify(durationMs)});`,
    );
    return { fromX: prev.x, fromY: prev.y, durationMs };
  }

  public pulseVirtualCursorClick(key: K, x: number, y: number): void {
    const slot = this.slots.get(key);
    if (!slot || !this.isVisualPacingActive(key)) return;
    slot.cursorPos = { x, y };
    this.runOverlayScript(
      slot,
      `window.__verdorClickCursor && window.__verdorClickCursor(${JSON.stringify(x)}, ${JSON.stringify(y)});`,
    );
  }

  public pulseVirtualCursorScroll(
    key: K,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): void {
    const slot = this.slots.get(key);
    if (!slot || !this.isVisualPacingActive(key)) return;
    slot.cursorPos = { x, y };
    this.runOverlayScript(
      slot,
      `window.__verdorScrollCursor && window.__verdorScrollCursor(${JSON.stringify(x)}, ${JSON.stringify(y)}, ${JSON.stringify(deltaX)}, ${JSON.stringify(deltaY)});`,
    );
  }

  public hideVirtualCursor(key: K): void {
    const slot = this.slots.get(key);
    if (!slot) return;
    slot.cursorPos = null;
    this.runOverlayScript(slot, 'window.__verdorHideCursor && window.__verdorHideCursor();');
  }

  public triggerScanWave(key: K): void {
    const slot = this.slots.get(key);
    if (!slot || !this.isVisualPacingActive(key)) return;
    this.runOverlayScript(slot, 'window.__verdorScanWave && window.__verdorScanWave();');
  }

  /** 在受控窗口透明光幕上短暂浮现非侵入轻提示气泡（Browser Use 与 Computer Use 共用）。 */
  public showTakeoverHint(key: K, message: string, x?: number, y?: number): void {
    const slot = this.slots.get(key);
    if (
      !slot ||
      slot.occluded ||
      (slot.mode !== 'agent_controlled' && slot.mode !== 'agent_standby')
    ) {
      return;
    }
    const { width, height } = this.adapter.resolveViewportSize(slot.context);
    const hasCoords =
      typeof x === 'number' &&
      Number.isFinite(x) &&
      typeof y === 'number' &&
      Number.isFinite(y);
    const clampedX = hasCoords ? Math.max(24, Math.min(width - 24, x!)) : null;
    const clampedY = hasCoords ? Math.max(28, Math.min(height - 28, y!)) : null;
    this.runOverlayScript(
      slot,
      `window.__verdorShowTakeoverHint && window.__verdorShowTakeoverHint(${JSON.stringify(message)}, ${JSON.stringify(clampedX)}, ${JSON.stringify(clampedY)});`,
    );
  }

  public syncAll(): void {
    for (const [key, slot] of [...this.slots.entries()]) {
      this.syncSlot(key, slot);
    }
  }

  public waitForSlotReady(key: K, timeoutMs = 1500): Promise<boolean> {
    const slot = this.slots.get(key);
    if (!slot || slot.occluded || slot.mode === 'idle' || !this.adapter.canCreateOverlay(slot.context)) {
      return Promise.resolve(false);
    }
    if (slot.ready && slot.window && !slot.window.isDestroyed()) {
      return Promise.resolve(true);
    }
    const clampedMs = Math.max(50, Math.round(timeoutMs));
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const idx = slot.readyWaiters.indexOf(done);
        if (idx >= 0) slot.readyWaiters.splice(idx, 1);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), clampedMs);
      slot.readyWaiters.push(done);
    });
  }

  public destroySlotWindow(slot: BaseOverlaySlot<TContext, K>): void {
    if (slot.idleDestroyTimer !== null) {
      clearTimeout(slot.idleDestroyTimer);
      slot.idleDestroyTimer = null;
    }
    slot.creating = false;
    slot.ready = false;
    slot.lastAppliedMode = null;
    slot.lastAppliedCornerRadius = null;
    this.resolveReadyWaiters(slot, false);
    if (slot.window && !slot.window.isDestroyed()) {
      slot.window.destroy();
    }
    slot.window = null;
  }

  private resolveReadyWaiters(slot: BaseOverlaySlot<TContext, K>, ready: boolean): void {
    if (slot.readyWaiters.length === 0) return;
    const waiters = slot.readyWaiters.splice(0, slot.readyWaiters.length);
    for (const cb of waiters) {
      cb(ready);
    }
  }

  public syncSlot(key: K, slot: BaseOverlaySlot<TContext, K>): void {
    const embedded = this.adapter.embedded?.(slot.context);
    if (embedded) {
      embedded.sync(slot.occluded ? 'idle' : slot.mode);
      return;
    }
    if (!this.adapter.canCreateOverlay(slot.context)) {
      if (slot.window) {
        this.destroySlotWindow(slot);
      }
      return;
    }

    const hostVisible = this.adapter.isHostVisible(slot.context);
    const screenRect = this.adapter.resolveScreenRect(slot.context);
    const shouldShow = slot.mode !== 'idle' && !slot.occluded && hostVisible && screenRect !== null;

    if (!shouldShow) {
      this.resolveReadyWaiters(slot, false);
      if (slot.window && !slot.window.isDestroyed()) {
        // 隐藏期间先暂停内部无限循环 WAAPI 呼吸动效、波浪 rAF、提示定时器并隐藏虚拟指针，再隐藏窗口（BUG 0201）。
        if (slot.ready && slot.lastAppliedMode !== null) {
          slot.lastAppliedMode = null;
          void slot.window.webContents
            .executeJavaScript('window.__verdorPauseDof && window.__verdorPauseDof();')
            .catch(() => {});
        }
        if (slot.window.isVisible()) slot.window.hide();
        // 进入 idle 后排期宽限销毁，超时彻底回收独立透明 BrowserWindow 进程。
        if (slot.mode === 'idle' && slot.idleDestroyTimer === null) {
          const timer = setTimeout(() => {
            slot.idleDestroyTimer = null;
            if (slot.mode === 'idle') {
              this.destroySlotWindow(slot);
            }
          }, OVERLAY_IDLE_DESTROY_GRACE_MS);
          if (typeof timer.unref === 'function') {
            timer.unref();
          }
          slot.idleDestroyTimer = timer;
        }
      }
      return;
    }

    if (slot.idleDestroyTimer !== null) {
      clearTimeout(slot.idleDestroyTimer);
      slot.idleDestroyTimer = null;
    }

    if (!slot.window || slot.window.isDestroyed()) {
      if (slot.creating) return;
      this.createOverlayWindow(key, slot, screenRect);
      return;
    }

    slot.window.setBounds(screenRect, false);
    if (slot.ready) {
      this.applyCornerRadiusToWindow(slot);
      this.applyModeToWindow(slot);
      this.flushPendingScripts(slot);
      this.adapter.onBeforeShow?.(slot.window, slot.context);
      if (!slot.window.isVisible()) {
        slot.window.showInactive();
      }
    }
  }

  public dispose(key: K): void {
    const slot = this.slots.get(key);
    if (!slot) return;
    this.slots.delete(key);
    slot.pendingScripts.length = 0;
    this.destroySlotWindow(slot);
    this.adapter.embedded?.(slot.context)?.dispose();
    this.adapter.onSlotDisposed?.(key, slot.context);
  }

  public disposeAll(): void {
    for (const key of [...this.slots.keys()]) {
      this.dispose(key);
    }
    this.adapter.onDisposeAll?.();
  }

  private runOverlayScript(slot: BaseOverlaySlot<TContext, K>, script: string): void {
    const embedded = this.adapter.embedded?.(slot.context);
    if (embedded) {
      embedded.run(script);
      return;
    }
    if (slot.ready && slot.window && !slot.window.isDestroyed()) {
      void slot.window.webContents.executeJavaScript(script).catch(() => {});
      return;
    }
    if (slot.pendingScripts.length >= 12) {
      slot.pendingScripts.shift();
    }
    slot.pendingScripts.push(script);
  }

  private flushPendingScripts(slot: BaseOverlaySlot<TContext, K>): void {
    if (!slot.ready || !slot.window || slot.window.isDestroyed()) return;
    if (slot.pendingScripts.length === 0) return;
    const batch = slot.pendingScripts.splice(0, slot.pendingScripts.length);
    for (const script of batch) {
      void slot.window.webContents.executeJavaScript(script).catch(() => {});
    }
  }

  private createOverlayWindow(
    key: K,
    slot: BaseOverlaySlot<TContext, K>,
    initialRect: Electron.Rectangle,
  ): void {
    slot.creating = true;
    slot.ready = false;
    slot.lastAppliedMode = null;
    slot.lastAppliedCornerRadius = null;

    let overlay: BrowserWindow;
    try {
      overlay = new BrowserWindow(this.adapter.buildWindowOptions(slot.context, initialRect));
    } catch {
      slot.creating = false;
      return;
    }

    markOverlayAuxiliaryWindow(overlay);
    overlay.setIgnoreMouseEvents(true);
    this.adapter.afterWindowCreated?.(overlay, slot.context);
    slot.window = overlay;

    const htmlUrl = `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_SHELL_HTML)}`;
    void overlay
      .loadURL(htmlUrl)
      .then(() => {
        if (this.slots.get(slot.key) !== slot || slot.window !== overlay) {
          if (!overlay.isDestroyed()) overlay.destroy();
          return;
        }
        slot.creating = false;
        if (overlay.isDestroyed()) {
          slot.window = null;
          this.resolveReadyWaiters(slot, false);
          return;
        }
        slot.ready = true;
        this.syncSlot(slot.key, slot);
        this.resolveReadyWaiters(
          slot,
          !slot.occluded && slot.mode !== 'idle' && this.adapter.canCreateOverlay(slot.context),
        );
      })
      .catch(() => {
        if (this.slots.get(slot.key) !== slot || slot.window !== overlay) {
          if (!overlay.isDestroyed()) overlay.destroy();
          return;
        }
        slot.creating = false;
        slot.window = null;
        this.resolveReadyWaiters(slot, false);
        if (!overlay.isDestroyed()) overlay.destroy();
      });
  }

  private applyCornerRadiusToWindow(slot: BaseOverlaySlot<TContext, K>): void {
    const overlay = slot.window;
    if (!overlay || overlay.isDestroyed()) return;
    if (slot.lastAppliedCornerRadius === slot.cornerRadius) return;
    slot.lastAppliedCornerRadius = slot.cornerRadius;
    void overlay.webContents
      .executeJavaScript(
        `window.__verdorSetCornerRadius && window.__verdorSetCornerRadius(${JSON.stringify(slot.cornerRadius)});`,
      )
      .catch(() => {});
  }

  private applyModeToWindow(slot: BaseOverlaySlot<TContext, K>): void {
    const overlay = slot.window;
    if (!overlay || overlay.isDestroyed() || slot.mode === 'idle') return;
    if (slot.lastAppliedMode === slot.mode) return;
    slot.lastAppliedMode = slot.mode;
    const paletteJson = JSON.stringify(PALETTES[slot.mode]);
    void overlay.webContents
      .executeJavaScript(`window.__verdorSetDof && window.__verdorSetDof(${paletteJson});`)
      .catch(() => {});
  }
}

// ==============================
// 导出内置浏览器与外部窗口覆盖层管理器
// ==============================

interface NativeOverlayContext {
  readonly embedded?: EmbeddedDofOverlay;
  readonly parent: BrowserWindow;
  bounds?: BrowserViewportBounds;
}

/**
 * `[Main]` 管理每个内置浏览器表面对应的透明穿透式景深光幕、虚拟鼠标与截图海浪覆盖层。
 */
export class NativeDofOverlayManager {
  private readonly boundParents = new Map<BrowserWindow, () => void>();
  private readonly core: BaseDofOverlayManager<BrowserSurfaceKey, NativeOverlayContext>;

  // Wayland 不保证全局定位；X11 的 transient 关系也不保证几何跟随（尤其平铺 WM）。
  private readonly useEmbedded = process.platform === 'linux';

  public constructor() {
    this.core = new BaseDofOverlayManager<BrowserSurfaceKey, NativeOverlayContext>({
      embedded: (context) => context.embedded,
      canCreateOverlay: (context) =>
        !this.useEmbedded &&
        typeof BrowserWindow === 'function' &&
        !context.parent.isDestroyed() &&
        typeof context.parent.getContentBounds === 'function',
      isHostVisible: (context) =>
        (typeof context.parent.isVisible !== 'function' || context.parent.isVisible()) &&
        (typeof context.parent.isMinimized !== 'function' || !context.parent.isMinimized()),
      resolveScreenRect: (context) =>
        context.bounds ? this.computeScreenRect(context.parent, context.bounds) : null,
      resolveViewportSize: (context) => ({
        width: Math.max(100, context.bounds?.width ?? 800),
        height: Math.max(100, context.bounds?.height ?? 600),
      }),
      buildWindowOptions: (context, initialRect) => ({
        x: initialRect.x,
        y: initialRect.y,
        width: initialRect.width,
        height: initialRect.height,
        minWidth: 1,
        minHeight: 1,
        useContentSize: true,
        parent: context.parent,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        focusable: false,
        skipTaskbar: true,
        roundedCorners: false,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      }),
      onBeforeShow: (overlay, context) => {
        if (overlay.getParentWindow() !== context.parent) {
          overlay.setParentWindow(context.parent);
        }
      },
      onSlotDisposed: () => {
        this.cleanupUnusedParents();
      },
      onDisposeAll: () => {
        for (const [, cleanup] of this.boundParents) {
          cleanup();
        }
        this.boundParents.clear();
      },
    });
  }

  /** 登记或更新某个表面的景深模式（进入非 `idle` 且可见时按需创建透明覆盖层）。 */
  public setMode(
    paneKey: BrowserSurfaceKey,
    parent: BrowserWindow,
    mode: InwardDofOverlayMode,
    bounds: BrowserViewportBounds | undefined,
    occluded: boolean,
    contents?: Electron.WebContents,
    cornerRadiusPx?: number,
  ): void {
    const existing = this.core.getSlot(paneKey);
    const resolvedRadius = cornerRadiusPx ?? bounds?.cornerRadiusPx ?? DEFAULT_OVERLAY_CORNER_RADIUS_PX;
    if (this.useEmbedded) {
      if (!contents || contents.isDestroyed() || mode === 'idle') {
        this.dispose(paneKey);
        return;
      }
      let embedded = existing?.context.embedded;
      if (embedded?.contents !== contents) {
        this.dispose(paneKey);
        embedded = new EmbeddedDofOverlay(contents);
      }
      this.core.setSlotState(paneKey, { parent, bounds, embedded }, mode, occluded, resolvedRadius);
      return;
    }
    if (existing && existing.context.parent !== parent) {
      this.core.dispose(paneKey);
    }
    this.bindParentWindow(parent);
    const nextContext: NativeOverlayContext = {
      parent,
      bounds: bounds ?? existing?.context.bounds,
    };
    this.core.setSlotState(paneKey, nextContext, mode, occluded, resolvedRadius);
  }

  /** 判断指定表面当前是否具备原生可见覆盖层（用于区分实机视觉节律与无头单测模式）。 */
  public isVisualPacingActive(paneKey: BrowserSurfaceKey): boolean {
    return this.core.isVisualPacingActive(paneKey);
  }

  /** 返回指定表面虚拟鼠标的当前坐标（若尚未出现则返回 `null`）。 */
  public getVirtualCursorPosition(paneKey: BrowserSurfaceKey): { x: number; y: number } | null {
    return this.core.getVirtualCursorPosition(paneKey);
  }

  /**
   * 驱动虚拟 AI 鼠标沿平滑弧线飞向 `(targetX, targetY)`，并返回对应的自然飞行时长（毫秒）。
   *
   * @remarks 调用方须等待返回的飞行时长后再下发真实点击事件，确保“鼠标到了才能点击”。
   */
  public moveVirtualCursor(
    paneKey: BrowserSurfaceKey,
    targetX: number,
    targetY: number,
  ): { fromX: number; fromY: number; durationMs: number } {
    return this.core.moveVirtualCursor(paneKey, targetX, targetY);
  }

  /** 在虚拟鼠标落点播放按下弹起与黛蓝水波涟漪动效。 */
  public pulseVirtualCursorClick(paneKey: BrowserSurfaceKey, x: number, y: number): void {
    this.core.pulseVirtualCursorClick(paneKey, x, y);
  }

  /** 在虚拟鼠标落点播放顺应滚动方向的弹性脉冲与流光波纹动效。 */
  public pulseVirtualCursorScroll(
    paneKey: BrowserSurfaceKey,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): void {
    this.core.pulseVirtualCursorScroll(paneKey, x, y, deltaX, deltaY);
  }

  /** 柔和隐藏虚拟 AI 指针（人工接管、收回标签或关闭页面时调用）。 */
  public hideVirtualCursor(paneKey: BrowserSurfaceKey): void {
    this.core.hideVirtualCursor(paneKey);
  }

  /** 在截图检视时触发液态海浪光幕扫过整个浏览器窗口，并联动四边景深边框高亮浪涌。 */
  public triggerScanWave(paneKey: BrowserSurfaceKey): void {
    this.core.triggerScanWave(paneKey);
  }

  /** 在浏览器受控窗口内首次单击时短暂弹出“再点一次接管控制”轻提示气泡。 */
  public showTakeoverHint(paneKey: BrowserSurfaceKey, message: string, x?: number, y?: number): void {
    this.core.showTakeoverHint(paneKey, message, x, y);
  }

  /** 同步表面最新几何矩形（与 `WebContentsView.setBounds` 同拍更新）。 */
  public syncBounds(paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds): void {
    const slot = this.core.getSlot(paneKey);
    if (!slot) return;
    slot.context.bounds = bounds;
    if (bounds.cornerRadiusPx !== undefined) {
      slot.cornerRadius = normalizeCornerRadiusPx(bounds.cornerRadiusPx);
    }
    this.core.syncSlot(paneKey, slot);
  }

  /** 同步表面遮挡/隐藏态（与 `WebContentsView.setVisible` 同拍隐藏或恢复）。 */
  public setOccluded(paneKey: BrowserSurfaceKey, occluded: boolean): void {
    const slot = this.core.getSlot(paneKey);
    if (!slot) return;
    slot.occluded = occluded;
    this.core.syncSlot(paneKey, slot);
  }

  /** 销毁单个表面的覆盖层资源。 */
  public dispose(paneKey: BrowserSurfaceKey): void {
    this.core.dispose(paneKey);
  }

  /** 将指定表面的景深覆盖层原地重绑定至新表面键（`design/0102`）。 */
  public rebindKey(oldKey: BrowserSurfaceKey, newKey: BrowserSurfaceKey): boolean {
    return this.core.rebindKey(oldKey, newKey);
  }

  /** 销毁全部覆盖层并注销主窗口监听器。 */
  public disposeAll(): void {
    this.core.disposeAll();
  }

  private bindParentWindow(parent: BrowserWindow): void {
    if (this.boundParents.has(parent)) return;
    if (typeof parent.on !== 'function' || typeof parent.removeListener !== 'function') return;

    const syncAllForParent = () => {
      for (const [key, slot] of [...this.core.getSlots()]) {
        if (slot.context.parent === parent) this.core.syncSlot(key, slot);
      }
    };
    const hideAllForParent = () => {
      for (const [key, slot] of [...this.core.getSlots()]) {
        if (slot.context.parent === parent) {
          this.core.syncSlot(key, slot);
        }
      }
    };
    const handleClosed = () => {
      for (const [key, slot] of [...this.core.getSlots()]) {
        if (slot.context.parent === parent) this.dispose(key);
      }
    };

    parent.on('move', syncAllForParent);
    parent.on('moved', syncAllForParent);
    parent.on('resize', syncAllForParent);
    parent.on('resized', syncAllForParent);
    parent.on('show', syncAllForParent);
    parent.on('restore', syncAllForParent);
    parent.on('enter-full-screen', syncAllForParent);
    parent.on('leave-full-screen', syncAllForParent);
    parent.on('hide', hideAllForParent);
    parent.on('minimize', hideAllForParent);
    parent.on('closed', handleClosed);

    this.boundParents.set(parent, () => {
      if (!parent.isDestroyed()) {
        parent.removeListener('move', syncAllForParent);
        parent.removeListener('moved', syncAllForParent);
        parent.removeListener('resize', syncAllForParent);
        parent.removeListener('resized', syncAllForParent);
        parent.removeListener('show', syncAllForParent);
        parent.removeListener('restore', syncAllForParent);
        parent.removeListener('enter-full-screen', syncAllForParent);
        parent.removeListener('leave-full-screen', syncAllForParent);
        parent.removeListener('hide', hideAllForParent);
        parent.removeListener('minimize', hideAllForParent);
        parent.removeListener('closed', handleClosed);
      }
    });
  }

  private cleanupUnusedParents(): void {
    const activeParents = new Set<BrowserWindow>();
    for (const [, slot] of this.core.getSlots()) {
      activeParents.add(slot.context.parent);
    }
    for (const [parent, cleanup] of [...this.boundParents.entries()]) {
      if (!activeParents.has(parent)) {
        cleanup();
        this.boundParents.delete(parent);
      }
    }
  }

  private computeScreenRect(
    parent: BrowserWindow,
    bounds: BrowserViewportBounds,
  ): Electron.Rectangle | null {
    if (parent.isDestroyed() || typeof parent.getContentBounds !== 'function') return null;
    const width = Math.round(bounds.width);
    const height = Math.round(bounds.height);
    if (width <= 1 || height <= 1) return null;
    const cb = parent.getContentBounds();
    return {
      x: Math.round(cb.x + bounds.x),
      y: Math.round(cb.y + bounds.y),
      width,
      height,
    };
  }
}

interface ExternalOverlayContext {
  screenRect?: ExternalWindowOverlayRect;
}

/**
 * `[Main]` 面向受控外部应用窗口的独立透明景深光幕管理器。
 *
 * @remarks
 * 与内置浏览器 `NativeDofOverlayManager` 完全隔离，复用同一套 `OVERLAY_SHELL_HTML` 与 `PALETTES`；
 * 使用 `${leaseId}:${controlEpoch}` 字符串槽位键与屏幕绝对 DIP 坐标，不绑定父窗口，并在宿主平台不支持透明叠加定位时自动降级静默。
 */
export class ExternalWindowDofOverlayManager {
  private positioningSupported = true;
  private readonly core: BaseDofOverlayManager<string, ExternalOverlayContext>;

  public constructor(initialPositioningSupported = true) {
    this.positioningSupported = initialPositioningSupported;
    this.core = new BaseDofOverlayManager<string, ExternalOverlayContext>({
      canCreateOverlay: () => this.positioningSupported && typeof BrowserWindow === 'function',
      isHostVisible: () => true,
      resolveScreenRect: (context) => this.normalizeScreenRect(context.screenRect),
      resolveViewportSize: (context) => ({
        width: Math.max(100, context.screenRect?.width ?? 800),
        height: Math.max(100, context.screenRect?.height ?? 600),
      }),
      buildWindowOptions: (_context, initialRect) => ({
        x: initialRect.x,
        y: initialRect.y,
        width: initialRect.width,
        height: initialRect.height,
        minWidth: 1,
        minHeight: 1,
        useContentSize: true,
        frame: false,
        transparent: true,
        hasShadow: false,
        alwaysOnTop: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        focusable: false,
        skipTaskbar: true,
        roundedCorners: false,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      }),
      afterWindowCreated: (overlay) => {
        if (typeof overlay.setAlwaysOnTop === 'function') {
          overlay.setAlwaysOnTop(true, 'screen-saver');
        }
        if (process.platform === 'darwin' && typeof overlay.setVisibleOnAllWorkspaces === 'function') {
          overlay.setVisibleOnAllWorkspaces(true, {
            visibleOnFullScreen: true,
            skipTransformProcessType: true,
          });
        }
      },
      onBeforeShow: (overlay) => {
        if (typeof overlay.setAlwaysOnTop === 'function') {
          overlay.setAlwaysOnTop(true, 'screen-saver');
        }
      },
    });
  }

  /** 设置当前窗口系统是否支持精确的透明顶层定位（例如无合成器或坐标不可靠时设为 `false`）。 */
  public setOverlayPositioningSupported(supported: boolean): void {
    const next = Boolean(supported);
    if (this.positioningSupported === next) return;
    this.positioningSupported = next;
    if (!next) {
      for (const [, slot] of this.core.getSlots()) {
        this.core.destroySlotWindow(slot);
      }
      return;
    }
    this.core.syncAll();
  }

  /** 查询当前是否启用外部窗口透明景深光幕定位。 */
  public isOverlayPositioningSupported(): boolean {
    return this.positioningSupported;
  }

  /** 登记或更新受控外部窗口槽位（键格式建议为 `${leaseId}:${controlEpoch}`）。 */
  public setExternalMode(
    slotKey: string,
    mode: InwardDofOverlayMode,
    screenRect: ExternalWindowOverlayRect | undefined,
    occluded: boolean,
  ): void {
    const existing = this.core.getSlot(slotKey);
    const nextRect = screenRect ?? existing?.context.screenRect;
    this.core.setSlotState(
      slotKey,
      { screenRect: nextRect },
      mode,
      occluded,
      nextRect?.cornerRadius,
    );
  }

  /** 按最新屏幕绝对 DIP 矩形同步外部窗口光幕位置，可选同步遮挡状态。 */
  public syncExternalBounds(
    slotKey: string,
    screenRect: ExternalWindowOverlayRect,
    occluded?: boolean,
  ): void {
    const slot = this.core.getSlot(slotKey);
    if (!slot) return;
    slot.context.screenRect = screenRect;
    if (screenRect.cornerRadius !== undefined) {
      slot.cornerRadius = normalizeCornerRadiusPx(screenRect.cornerRadius);
    }
    if (occluded !== undefined) {
      slot.occluded = occluded;
    }
    this.core.syncSlot(slotKey, slot);
  }

  /** 同步外部窗口当前是否被遮挡或失活隐藏。 */
  public setExternalOccluded(slotKey: string, occluded: boolean): void {
    const slot = this.core.getSlot(slotKey);
    if (!slot) return;
    slot.occluded = occluded;
    this.core.syncSlot(slotKey, slot);
  }

  /** 判断指定外部窗口槽位当前是否处于可见视觉节律激活态。 */
  public isVisualPacingActive(slotKey: string): boolean {
    return this.core.isVisualPacingActive(slotKey);
  }

  /** 等待外部窗口透明光幕彻底加载并处于可显示展开就绪态，用于发送前门控。 */
  public waitForExpandedReady(slotKey: string, timeoutMs = 1500): Promise<boolean> {
    if (!this.positioningSupported) return Promise.resolve(false);
    const slot = this.core.getSlot(slotKey);
    if (
      !slot ||
      slot.occluded ||
      slot.mode === 'idle' ||
      !isExternalWindowFullyExpanded(slot.context.screenRect, { occluded: slot.occluded })
    ) {
      return Promise.resolve(false);
    }
    return this.core.waitForSlotReady(slotKey, timeoutMs);
  }

  /** 返回指定外部窗口虚拟鼠标当前相对窗口左上角的坐标。 */
  public getVirtualCursorPosition(slotKey: string): { x: number; y: number } | null {
    return this.core.getVirtualCursorPosition(slotKey);
  }

  /** 驱动虚拟 AI 指针沿平滑弧线飞向外部窗口内坐标，返回飞行时长（毫秒）。 */
  public moveVirtualCursor(
    slotKey: string,
    targetX: number,
    targetY: number,
  ): { fromX: number; fromY: number; durationMs: number } {
    return this.core.moveVirtualCursor(slotKey, targetX, targetY);
  }

  /** 在外部窗口虚拟指针落点触发点击水波纹。 */
  public pulseVirtualCursorClick(slotKey: string, x: number, y: number): void {
    this.core.pulseVirtualCursorClick(slotKey, x, y);
  }

  /** 在外部窗口虚拟指针落点触发滚动方向流光波纹。 */
  public pulseVirtualCursorScroll(
    slotKey: string,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): void {
    this.core.pulseVirtualCursorScroll(slotKey, x, y, deltaX, deltaY);
  }

  /** 柔和隐藏外部窗口虚拟 AI 指针。 */
  public hideVirtualCursor(slotKey: string): void {
    this.core.hideVirtualCursor(slotKey);
  }

  /** 在截图观察外部窗口时触发一次斜向炫彩海浪扫屏动效。 */
  public triggerScanWave(slotKey: string): void {
    this.core.triggerScanWave(slotKey);
  }

  /** 在外部受控窗口内首次单击时短暂弹出“再点一次接管控制”轻提示气泡。 */
  public showTakeoverHint(slotKey: string, message: string, x?: number, y?: number): void {
    this.core.showTakeoverHint(slotKey, message, x, y);
  }

  /** 销毁单个外部窗口槽位对应的覆盖层资源。 */
  public dispose(slotKey: string): void {
    this.core.dispose(slotKey);
  }

  /** 销毁全部外部窗口覆盖层资源（不影响内置浏览器覆盖层）。 */
  public disposeAll(): void {
    this.core.disposeAll();
  }

  private normalizeScreenRect(
    rect: ExternalWindowOverlayRect | undefined,
  ): Electron.Rectangle | null {
    if (!rect) return null;
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      return null;
    }
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width <= 1 || height <= 1) return null;
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width,
      height,
    };
  }
}

// ==============================
// 导出页内光幕截图隔离与壳体常量
// ==============================

/**
 * 在 Linux 页内光幕模式下，临时以引用计数隐藏受控页面的内嵌光幕并等待一帧合成提交后执行截图，
 * 结束后幂等恢复光幕显示（非 Linux 平台零开销直通执行）。
 *
 * @param contents - 目标内置浏览器 `WebContents`
 * @param capture - 实际执行截图的异步回调
 * @returns 原样透传 `capture` 的返回值
 */
export async function captureWithoutEmbeddedDof<T>(
  contents: Electron.WebContents,
  capture: () => Promise<T>,
): Promise<T> {
  if (process.platform !== 'linux') return capture();
  const canScript = () =>
    !contents.isDestroyed() &&
    typeof contents.executeJavaScriptInIsolatedWorld === 'function' &&
    typeof contents.getURL === 'function' &&
    /^https?:\/\//i.test(contents.getURL());
  const hideScript = `(() => {
    window.__verdorDofHideDepth = (window.__verdorDofHideDepth || 0) + 1;
    const host = window.__verdorDof?.host;
    const needsFlush = Boolean(host || window.__verdorDofNeedsFrameFlush);
    window.__verdorDofNeedsFrameFlush = false;
    if (host) {
      host.style.setProperty('opacity', '0', 'important');
    }
    if (!needsFlush) return false;
    if (typeof requestAnimationFrame === 'function') {
      return new Promise((resolve) => requestAnimationFrame(() => resolve(true)));
    }
    return true;
  })()`;
  const restoreScript = `(() => {
    window.__verdorDofHideDepth = Math.max(0, (window.__verdorDofHideDepth || 1) - 1);
    if (window.__verdorDofHideDepth === 0) {
      window.__verdorDof?.host?.style.setProperty('opacity', '1', 'important');
    }
    return true;
  })()`;

  let hiddenRequested = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (canScript()) {
      hiddenRequested = true;
      const hidePromise = contents
        .executeJavaScriptInIsolatedWorld(DOF_WORLD_ID, [{ code: hideScript }])
        .catch(() => false);
      await Promise.race([
        hidePromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 80);
        }),
      ]);
    }
    return await capture();
  } finally {
    clearTimeout(timer);
    if (hiddenRequested && canScript()) {
      void contents
        .executeJavaScriptInIsolatedWorld(DOF_WORLD_ID, [{ code: restoreScript }])
        .catch(() => {});
    }
  }
}

/** 原生透明覆盖窗使用的静态光学壳体 HTML（在私有视觉常量初始化后导出，见文件底部导出区）。 */
// （captureWithoutEmbeddedDof 位于此公开导出区）

// ==============================
// 私有光学调色板与覆盖层骨架 HTML
// ==============================

// 状态色对齐月下竹影：智能体操控 = 黛蓝（呼吸脉冲）、待命 = 石灰、人工接管 = 柿漆、
// DevTools 暂停 = 朱砂、圈选批注 = 竹黄；全体系不再使用绿色状态光（DESIGN_PHILOSOPHY §三）。

interface DofPalette {
  readonly rimStroke: string;
  readonly rimHalo: string;
  readonly glowNear: string;
  readonly glowMid: string;
  readonly glowFar: string;
  readonly recessShadow: string;
  readonly cornerMid: string;
  readonly cornerEdge: string;
  readonly specPeak: string;
  readonly specSoft: string;
  readonly cursorFill: string;
  readonly cursorRing: string;
  readonly wavePeak: string;
  readonly waveBody: string;
  readonly waveTail: string;
  readonly pulse: boolean;
}

const PALETTES: Record<Exclude<InwardDofOverlayMode, 'idle'>, DofPalette> = {
  agent_controlled: {
    rimStroke: 'rgba(92, 128, 186, 0.90)',
    rimHalo: 'rgba(92, 128, 186, 0.30)',
    glowNear: 'rgba(86, 122, 182, 0.46)',
    glowMid: 'rgba(68, 102, 160, 0.32)',
    glowFar: 'rgba(48, 80, 134, 0.22)',
    recessShadow: 'rgba(16, 30, 56, 0.30)',
    cornerMid: 'rgba(30, 52, 92, 0.12)',
    cornerEdge: 'rgba(18, 34, 64, 0.34)',
    specPeak: 'rgba(214, 226, 246, 0.96)',
    specSoft: 'rgba(163, 184, 218, 0.58)',
    cursorFill: '#3f6299',
    cursorRing: 'rgba(110, 146, 204, 0.72)',
    wavePeak: 'rgba(222, 232, 248, 0.94)',
    waveBody: 'rgba(96, 132, 192, 0.34)',
    waveTail: 'rgba(52, 84, 140, 0.08)',
    pulse: true,
  },
  agent_standby: {
    rimStroke: 'rgba(148, 163, 184, 0.78)',
    rimHalo: 'rgba(148, 163, 184, 0.24)',
    glowNear: 'rgba(148, 163, 184, 0.34)',
    glowMid: 'rgba(116, 130, 150, 0.22)',
    glowFar: 'rgba(88, 100, 118, 0.14)',
    recessShadow: 'rgba(30, 41, 59, 0.22)',
    cornerMid: 'rgba(71, 85, 105, 0.10)',
    cornerEdge: 'rgba(51, 65, 85, 0.26)',
    specPeak: 'rgba(226, 232, 240, 0.90)',
    specSoft: 'rgba(176, 190, 208, 0.48)',
    cursorFill: '#7b8798',
    cursorRing: 'rgba(148, 163, 184, 0.64)',
    wavePeak: 'rgba(226, 232, 240, 0.88)',
    waveBody: 'rgba(148, 163, 184, 0.24)',
    waveTail: 'rgba(100, 116, 139, 0.06)',
    pulse: false,
  },
  paused_by_human: {
    rimStroke: 'rgba(227, 136, 86, 0.92)',
    rimHalo: 'rgba(227, 136, 86, 0.30)',
    glowNear: 'rgba(228, 138, 88, 0.44)',
    glowMid: 'rgba(204, 112, 64, 0.30)',
    glowFar: 'rgba(176, 88, 44, 0.20)',
    recessShadow: 'rgba(96, 42, 14, 0.24)',
    cornerMid: 'rgba(140, 62, 22, 0.11)',
    cornerEdge: 'rgba(106, 46, 16, 0.30)',
    specPeak: 'rgba(255, 218, 190, 0.96)',
    specSoft: 'rgba(242, 170, 126, 0.56)',
    cursorFill: '#c9683a',
    cursorRing: 'rgba(230, 140, 90, 0.72)',
    wavePeak: 'rgba(255, 224, 200, 0.92)',
    waveBody: 'rgba(228, 138, 88, 0.30)',
    waveTail: 'rgba(184, 92, 46, 0.08)',
    pulse: false,
  },
  paused_by_devtools: {
    rimStroke: 'rgba(226, 94, 94, 0.90)',
    rimHalo: 'rgba(226, 94, 94, 0.30)',
    glowNear: 'rgba(226, 94, 94, 0.44)',
    glowMid: 'rgba(198, 68, 68, 0.30)',
    glowFar: 'rgba(168, 48, 48, 0.20)',
    recessShadow: 'rgba(84, 18, 18, 0.28)',
    cornerMid: 'rgba(116, 26, 26, 0.12)',
    cornerEdge: 'rgba(88, 18, 18, 0.32)',
    specPeak: 'rgba(255, 196, 196, 0.94)',
    specSoft: 'rgba(246, 140, 140, 0.54)',
    cursorFill: '#d04c4c',
    cursorRing: 'rgba(226, 94, 94, 0.72)',
    wavePeak: 'rgba(255, 206, 206, 0.90)',
    waveBody: 'rgba(226, 94, 94, 0.28)',
    waveTail: 'rgba(176, 54, 54, 0.08)',
    pulse: false,
  },
  annotating: {
    rimStroke: 'rgba(212, 172, 98, 0.92)',
    rimHalo: 'rgba(212, 172, 98, 0.30)',
    glowNear: 'rgba(212, 172, 98, 0.46)',
    glowMid: 'rgba(184, 142, 70, 0.32)',
    glowFar: 'rgba(150, 110, 46, 0.22)',
    recessShadow: 'rgba(72, 50, 14, 0.26)',
    cornerMid: 'rgba(110, 78, 24, 0.12)',
    cornerEdge: 'rgba(84, 58, 16, 0.32)',
    specPeak: 'rgba(250, 234, 196, 0.96)',
    specSoft: 'rgba(232, 200, 138, 0.56)',
    cursorFill: '#b8893a',
    cursorRing: 'rgba(212, 172, 98, 0.72)',
    wavePeak: 'rgba(252, 238, 204, 0.94)',
    waveBody: 'rgba(212, 172, 98, 0.32)',
    waveTail: 'rgba(150, 110, 46, 0.08)',
    pulse: false,
  },
};

const OVERLAY_CSS = `
  :root, :host {
    --verdor-overlay-radius: 8px;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    pointer-events: none;
    user-select: none;
  }
  .layer {
    position: fixed;
    inset: 0;
    border-radius: var(--verdor-overlay-radius, 8px);
    box-sizing: border-box;
    pointer-events: none;
  }
  #recess {
    transition: box-shadow 260ms cubic-bezier(0.22, 1, 0.36, 1), background 260ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  #glow {
    transition: box-shadow 260ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  #rim {
    transition: box-shadow 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  #border-surge {
    opacity: 0;
  }
  #spec-top {
    position: fixed;
    top: 0;
    left: 14px;
    right: 14px;
    height: 2px;
    border-radius: 9999px;
    pointer-events: none;
  }
  #spec-bottom {
    position: fixed;
    bottom: 0;
    left: 24px;
    right: 24px;
    height: 1.5px;
    border-radius: 9999px;
    pointer-events: none;
  }

  /* 截图斜向炫彩液态海浪扫屏层（Canvas 120fps 实时波峰演算，零 SVG url(#) 依赖） */
  #scan-stage {
    position: fixed;
    inset: 0;
    border-radius: var(--verdor-overlay-radius, 8px);
    overflow: hidden;
    pointer-events: none;
    z-index: 6;
  }
  #scan-wave-canvas {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    display: block;
  }

  /* 虚拟 AI 指针与水波涟漪层 */
  #cursor-stage {
    position: fixed;
    inset: 0;
    border-radius: var(--verdor-overlay-radius, 8px);
    overflow: hidden;
    pointer-events: none;
    z-index: 10;
  }
  #ai-cursor {
    position: fixed;
    left: 0;
    top: 0;
    width: 24px;
    height: 24px;
    opacity: 0;
    transform: translate3d(-100px, -100px, 0);
    transform-origin: 4.5px 4px;
    filter: drop-shadow(0 3px 8px rgba(12, 22, 44, 0.22)) drop-shadow(0 0 6px rgba(110, 146, 204, 0.28));
    transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1);
    will-change: transform, opacity;
  }
  @keyframes verdorCursorIdleSway {
    0%, 100% { transform: rotate(-2.4deg) translateY(0px); }
    50% { transform: rotate(2.4deg) translateY(-0.6px); }
  }
  #ai-cursor-sway {
    width: 100%;
    height: 100%;
    transform-origin: 4.5px 4px;
    animation: verdorCursorIdleSway 2.8s ease-in-out infinite;
    will-change: transform;
  }
  #ai-cursor-inner {
    width: 100%;
    height: 100%;
    transform-origin: 4.5px 4px;
    will-change: transform;
  }
  .cursor-click-bloom {
    position: fixed;
    width: 18px;
    height: 18px;
    margin-left: -9px;
    margin-top: -9px;
    border-radius: 9999px;
    pointer-events: none;
    box-sizing: border-box;
    border: 1px solid rgba(110, 146, 204, 0.52);
    background: radial-gradient(circle, rgba(196, 214, 242, 0.36) 0%, rgba(110, 146, 204, 0.12) 56%, transparent 78%);
  }
  .cursor-click-core {
    position: fixed;
    width: 7px;
    height: 7px;
    margin-left: -3.5px;
    margin-top: -3.5px;
    border-radius: 9999px;
    pointer-events: none;
    background: rgba(232, 240, 252, 0.78);
    filter: blur(0.6px);
  }
  .cursor-trail-dot {
    position: fixed;
    width: 4px;
    height: 4px;
    margin-left: -2px;
    margin-top: -2px;
    border-radius: 9999px;
    pointer-events: none;
    background: rgba(150, 180, 232, 0.32);
    filter: blur(1px);
  }
  .cursor-scroll-pulse {
    position: fixed;
    width: 16px;
    height: 26px;
    margin-left: -8px;
    margin-top: -13px;
    border-radius: 9999px;
    pointer-events: none;
    box-sizing: border-box;
    border: 1.25px solid rgba(110, 146, 204, 0.58);
    background: radial-gradient(ellipse, rgba(196, 214, 242, 0.30) 0%, rgba(110, 146, 204, 0.08) 62%, transparent 82%);
  }

  /* 受控窗口内首次单击时的非侵入轻提示气泡（双击才真正接管） */
  #takeover-hint {
    position: fixed;
    left: 50%;
    top: 18px;
    transform: translate3d(-50%, -6px, 0) scale(0.96);
    opacity: 0;
    z-index: 20;
    pointer-events: none;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: min(320px, calc(100% - 28px));
    padding: 6px 12px;
    border-radius: 9999px;
    background: rgba(18, 20, 26, 0.88);
    border: 1px solid rgba(92, 128, 186, 0.45);
    box-shadow: 0 10px 26px -10px rgba(8, 12, 24, 0.56);
    color: #eef1f6;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    transition: opacity 160ms ease-out, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  #takeover-hint.is-visible {
    opacity: 1;
    transform: translate3d(-50%, 0, 0) scale(1);
  }
  #takeover-hint-dot {
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    flex-shrink: 0;
    background: #7f9cc4;
    box-shadow: 0 0 8px rgba(110, 146, 204, 0.8);
  }
  @media (prefers-reduced-motion: reduce) {
    #takeover-hint {
      transition: none;
    }
  }
`;

const OVERLAY_BODY = `
  <div id="recess" class="layer"></div>
  <div id="glow" class="layer"></div>
  <div id="border-surge" class="layer"></div>
  <div id="rim" class="layer"></div>
  <div id="spec-top"></div>
  <div id="spec-bottom"></div>

  <div id="scan-stage">
    <canvas id="scan-wave-canvas"></canvas>
  </div>

  <div id="cursor-stage">
    <div id="ai-cursor">
      <div id="ai-cursor-sway">
        <div id="ai-cursor-inner">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
              id="cursor-shape"
              d="M4.2 5.4 C3.7 3.7 5.4 2.4 7.0 3.2 L19.4 9.5 C21.1 10.4 20.9 12.9 19.0 13.5 L14.4 14.9 C13.8 15.1 13.3 15.5 13.0 16.1 L10.9 19.9 C9.9 21.6 7.4 21.2 6.9 19.3 L4.2 5.4 Z"
              fill="rgba(63, 98, 153, 0.72)"
              stroke="rgba(255,255,255,0.88)"
              stroke-width="1.35"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </div>
      </div>
    </div>
  </div>

  <div id="takeover-hint" aria-hidden="true">
    <span id="takeover-hint-dot"></span>
    <span id="takeover-hint-text"></span>
  </div>

`;

const OVERLAY_SCRIPT = `
    let currentBreathAnim = null;
    let cursorRafId = null;
    let waveRafId = null;
    let takeoverHintTimer = null;
    let currentPalette = null;
    let cursorX = -100;
    let cursorY = -100;

    window.__verdorShowTakeoverHint = (message, x, y) => {
      const box = document.getElementById('takeover-hint');
      const text = document.getElementById('takeover-hint-text');
      if (!box || !text) return;
      text.textContent = String(message || '再点一次以接管控制');
      const w = Math.max(120, window.innerWidth || 800);
      const h = Math.max(120, window.innerHeight || 600);
      if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
        const clampedX = Math.max(120, Math.min(w - 120, x));
        const clampedY = y > 68 ? Math.max(18, y - 42) : Math.min(h - 46, y + 22);
        box.style.left = clampedX + 'px';
        box.style.top = clampedY + 'px';
      } else {
        box.style.left = '50%';
        box.style.top = '18px';
      }
      box.classList.add('is-visible');
      if (takeoverHintTimer !== null) {
        clearTimeout(takeoverHintTimer);
      }
      takeoverHintTimer = setTimeout(() => {
        box.classList.remove('is-visible');
        takeoverHintTimer = null;
      }, 1550);
    };

    function applyPaletteToCursor(p) {
      const shape = document.getElementById('cursor-shape');
      if (shape) {
        shape.setAttribute('fill', p.cursorFill);
        shape.setAttribute('fill-opacity', '0.72');
      }
      const hintBox = document.getElementById('takeover-hint');
      if (hintBox && p.rimHalo) {
        hintBox.style.borderColor = p.rimHalo;
      }
      const hintDot = document.getElementById('takeover-hint-dot');
      if (hintDot && p.cursorFill) {
        hintDot.style.background = p.cursorFill;
        hintDot.style.boxShadow = '0 0 8px ' + (p.cursorRing || p.cursorFill);
      }
    }

    window.__verdorSetCornerRadius = (px) => {
      const numeric = Number(px);
      const safe = Number.isFinite(numeric) ? Math.max(0, Math.min(48, Math.round(numeric))) : 8;
      document.documentElement.style.setProperty('--verdor-overlay-radius', safe + 'px');
    };

    window.__verdorSetDof = (p) => {
      currentPalette = p;
      const recess = document.getElementById('recess');
      const glow = document.getElementById('glow');
      const surge = document.getElementById('border-surge');
      const rim = document.getElementById('rim');
      const specTop = document.getElementById('spec-top');
      const specBottom = document.getElementById('spec-bottom');
      if (!recess || !glow || !rim || !specTop || !specBottom) return;

      applyPaletteToCursor(p);

      recess.style.background =
        'radial-gradient(ellipse 84% 82% at 50% 50%, transparent 62%, ' +
        p.cornerMid + ' 86%, ' + p.cornerEdge + ' 100%)';
      recess.style.boxShadow = [
        'inset 0 24px 44px -16px ' + p.recessShadow,
        'inset 0 -28px 48px -16px ' + p.recessShadow,
        'inset 20px 0 36px -16px ' + p.recessShadow,
        'inset -20px 0 36px -16px ' + p.recessShadow,
      ].join(',');

      glow.style.boxShadow = [
        'inset 0 0 12px 1px ' + p.glowNear,
        'inset 0 0 34px 4px ' + p.glowMid,
        'inset 0 0 64px -6px ' + p.glowFar,
      ].join(',');

      if (surge) {
        surge.style.boxShadow = [
          'inset 0 0 0 2.5px ' + p.wavePeak,
          'inset 0 0 26px 6px ' + p.glowNear,
          'inset 0 0 58px 10px ' + p.waveBody,
        ].join(',');
      }

      rim.style.boxShadow = [
        'inset 0 0 0 1.5px ' + p.rimStroke,
        'inset 0 0 0 3.5px ' + p.rimHalo,
      ].join(',');

      specTop.style.background =
        'linear-gradient(90deg, transparent 4%, ' + p.specPeak + ' 50%, transparent 96%)';
      specBottom.style.background =
        'linear-gradient(90deg, transparent 14%, ' + p.specSoft + ' 50%, transparent 86%)';

      if (currentBreathAnim) {
        try { currentBreathAnim.cancel(); } catch {}
        currentBreathAnim = null;
      }
      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (p.pulse && !reducedMotion && typeof glow.animate === 'function') {
        glow.style.opacity = '1';
        currentBreathAnim = glow.animate(
          [{ opacity: 0.78 }, { opacity: 1 }, { opacity: 0.78 }],
          { duration: 3800, iterations: Infinity, easing: 'ease-in-out' },
        );
      } else {
        glow.style.opacity = '0.96';
      }
    };

    window.__verdorPauseDof = () => {
      if (currentBreathAnim) {
        try { currentBreathAnim.cancel(); } catch {}
        currentBreathAnim = null;
      }
      if (waveRafId !== null) {
        cancelAnimationFrame(waveRafId);
        waveRafId = null;
      }
      if (takeoverHintTimer !== null) {
        clearTimeout(takeoverHintTimer);
        takeoverHintTimer = null;
      }
      if (typeof window.__verdorHideCursor === 'function') {
        try { window.__verdorHideCursor(); } catch {}
      }
    };

    function spawnTrailDot(x, y) {
      const stage = document.getElementById('cursor-stage');
      if (!stage) return;
      const dot = document.createElement('div');
      dot.className = 'cursor-trail-dot';
      dot.style.left = x + 'px';
      dot.style.top = y + 'px';
      if (currentPalette) dot.style.background = currentPalette.cursorRing;
      stage.appendChild(dot);
      const anim = dot.animate(
        [
          { opacity: 0.28, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(0.3)' },
        ],
        { duration: 240, easing: 'ease-out', fill: 'forwards' },
      );
      anim.onfinish = () => dot.remove();
    }

    window.__verdorMoveCursor = (fromX, fromY, toX, toY, durationMs) => {
      const el = document.getElementById('ai-cursor');
      if (!el) return;
      if (cursorRafId !== null) {
        cancelAnimationFrame(cursorRafId);
        cursorRafId = null;
      }

      const startX = cursorX >= 0 ? cursorX : fromX;
      const startY = cursorY >= 0 ? cursorY : fromY;
      el.style.opacity = '0.84';

      if (durationMs <= 16) {
        cursorX = toX;
        cursorY = toY;
        el.style.transform = 'translate3d(' + (toX - 4.5) + 'px, ' + (toY - 4) + 'px, 0)';
        return;
      }

      // 构造柔和二次贝塞尔弧线控制点，让鼠标轨迹自然而非机械直线。
      const dx = toX - startX;
      const dy = toY - startY;
      const dist = Math.hypot(dx, dy);
      const curveOffset = Math.min(44, dist * 0.14) * (dx >= 0 ? -1 : 1);
      const nx = dist > 1 ? -dy / dist : 0;
      const ny = dist > 1 ? dx / dist : 0;
      const ctrlX = (startX + toX) * 0.5 + nx * curveOffset;
      const ctrlY = (startY + toY) * 0.5 + ny * curveOffset;

      const t0 = performance.now();
      let lastTrailTime = 0;

      const tick = (now) => {
        const raw = Math.min(1, (now - t0) / durationMs);
        // smooth cubic-out + gentle ease-in-out feel
        const t = raw < 0.5
          ? 4 * raw * raw * raw
          : 1 - Math.pow(-2 * raw + 2, 3) / 2;
        const inv = 1 - t;
        const x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * toX;
        const y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * toY;

        cursorX = x;
        cursorY = y;
        el.style.transform = 'translate3d(' + (x - 4.5) + 'px, ' + (y - 4) + 'px, 0)';

        if (raw > 0.08 && raw < 0.94 && now - lastTrailTime > 38) {
          lastTrailTime = now;
          spawnTrailDot(x + 2, y + 2);
        }

        if (raw < 1) {
          cursorRafId = requestAnimationFrame(tick);
        } else {
          cursorRafId = null;
        }
      };

      cursorRafId = requestAnimationFrame(tick);
    };

    window.__verdorClickCursor = (x, y) => {
      const el = document.getElementById('ai-cursor');
      const inner = document.getElementById('ai-cursor-inner');
      const stage = document.getElementById('cursor-stage');
      if (el) {
        cursorX = x;
        cursorY = y;
        el.style.opacity = '0.90';
        el.style.transform = 'translate3d(' + (x - 4.5) + 'px, ' + (y - 4) + 'px, 0)';
      }
      if (inner && typeof inner.animate === 'function') {
        inner.getAnimations().forEach((a) => a.cancel());
        inner.animate(
          [
            { transform: 'rotate(0deg) scale(1)' },
            { transform: 'rotate(-16deg) scale(0.86) translate3d(-1px, 2px, 0)', offset: 0.22 },
            { transform: 'rotate(10deg) scale(1.04) translate3d(0.5px, -0.5px, 0)', offset: 0.56 },
            { transform: 'rotate(-3deg) scale(0.99)', offset: 0.80 },
            { transform: 'rotate(0deg) scale(1)' },
          ],
          { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
      if (stage) {
        const bloom = document.createElement('div');
        bloom.className = 'cursor-click-bloom';
        bloom.style.left = x + 'px';
        bloom.style.top = y + 'px';
        if (currentPalette) {
          bloom.style.borderColor = currentPalette.cursorRing;
        }
        stage.appendChild(bloom);
        const bloomAnim = bloom.animate(
          [
            { opacity: 0.72, transform: 'scale(0.45)' },
            { opacity: 0, transform: 'scale(2.15)' },
          ],
          { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
        );
        bloomAnim.onfinish = () => bloom.remove();

        const core = document.createElement('div');
        core.className = 'cursor-click-core';
        core.style.left = x + 'px';
        core.style.top = y + 'px';
        stage.appendChild(core);
        const coreAnim = core.animate(
          [
            { opacity: 0.82, transform: 'scale(0.6)' },
            { opacity: 0, transform: 'scale(1.9)' },
          ],
          { duration: 220, easing: 'ease-out', fill: 'forwards' },
        );
        coreAnim.onfinish = () => core.remove();
      }
    };

    window.__verdorScrollCursor = (x, y, deltaX, deltaY) => {
      const el = document.getElementById('ai-cursor');
      const inner = document.getElementById('ai-cursor-inner');
      const stage = document.getElementById('cursor-stage');
      if (el) {
        cursorX = x;
        cursorY = y;
        el.style.opacity = '0.90';
        el.style.transform = 'translate3d(' + (x - 4.5) + 'px, ' + (y - 4) + 'px, 0)';
      }
      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) return;

      const shiftX = Math.max(-7, Math.min(7, -(Number(deltaX) || 0) * 0.025));
      const shiftY = Math.max(-9, Math.min(9, -(Number(deltaY) || 0) * 0.028));
      if (inner && typeof inner.animate === 'function') {
        inner.getAnimations().forEach((a) => a.cancel());
        inner.animate(
          [
            { transform: 'translate3d(0, 0, 0) scale(1)' },
            { transform: 'translate3d(' + shiftX + 'px, ' + shiftY + 'px, 0) scale(0.94)', offset: 0.38 },
            { transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
      if (stage) {
        const ring = document.createElement('div');
        ring.className = 'cursor-scroll-pulse';
        ring.style.left = x + 'px';
        ring.style.top = y + 'px';
        const horizontal = Math.abs(Number(deltaX) || 0) > Math.abs(Number(deltaY) || 0);
        if (horizontal) {
          ring.style.width = '26px';
          ring.style.height = '16px';
          ring.style.marginLeft = '-13px';
          ring.style.marginTop = '-8px';
        }
        if (currentPalette) {
          ring.style.borderColor = currentPalette.cursorRing;
        }
        stage.appendChild(ring);
        const driftX = Math.max(-18, Math.min(18, -(Number(deltaX) || 0) * 0.05));
        const driftY = Math.max(-22, Math.min(22, -(Number(deltaY) || 0) * 0.06));
        const ringAnim = ring.animate(
          [
            { opacity: 0.76, transform: 'translate3d(0, 0, 0) scale(0.65)' },
            { opacity: 0, transform: 'translate3d(' + driftX + 'px, ' + driftY + 'px, 0) scale(1.65)' },
          ],
          { duration: 360, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' },
        );
        ringAnim.onfinish = () => ring.remove();
      }
    };

    window.__verdorHideCursor = () => {
      if (cursorRafId !== null) {
        cancelAnimationFrame(cursorRafId);
        cursorRafId = null;
      }
      const el = document.getElementById('ai-cursor');
      if (el) el.style.opacity = '0';
      cursorX = -100;
      cursorY = -100;
    };

    window.__verdorScanWave = () => {
      const canvas = document.getElementById('scan-wave-canvas');
      const surge = document.getElementById('border-surge');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (waveRafId !== null) {
        cancelAnimationFrame(waveRafId);
        waveRafId = null;
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(120, window.innerWidth || 800);
      const h = Math.max(120, window.innerHeight || 600);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);

      if (surge) {
        surge.style.boxShadow = [
          'inset 0 0 0 2.5px rgba(176, 202, 246, 0.92)',
          'inset 0 0 26px 5px rgba(98, 132, 196, 0.54)',
          'inset 0 0 56px 10px rgba(128, 146, 255, 0.34)',
        ].join(',');
        surge.getAnimations().forEach((a) => a.cancel());
        surge.animate(
          [
            { opacity: 0 },
            { opacity: 1, offset: 0.22 },
            { opacity: 0.85, offset: 0.68 },
            { opacity: 0 },
          ],
          { duration: 1120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
      }

      // 斜向炫彩液态海浪参数：沿 -32° 对角线从左上向右下流畅扫过整个视口。
      const durationMs = 1280;
      const angle = (-32 * Math.PI) / 180;
      const diag = Math.hypot(w, h);
      const spanX = diag * 0.82;
      const waveDepth = Math.max(240, diag * 0.32);
      const startY = -diag * 0.55;
      const endY = diag * 0.58 + waveDepth;
      const t0 = performance.now();

      // 复用离屏缓冲以 destination-in 柔和羽化尾缘，彻底消除任何硬直边切线。
      const buf = document.createElement('canvas');
      buf.width = canvas.width;
      buf.height = canvas.height;
      const bctx = buf.getContext('2d');
      if (!bctx) return;

      const drawWaveRibbon = (frontY, phase, amp1, amp2, alpha, isFront) => {
        const steps = 96;
        const pts = [];
        for (let i = 0; i <= steps; i++) {
          const u = -spanX + (2 * spanX * i) / steps;
          const ripple =
            Math.sin(u * 0.0105 + phase) * amp1 +
            Math.sin(u * 0.0225 - phase * 1.45) * amp2 +
            Math.cos(u * 0.0055 + phase * 0.65) * (amp2 * 0.7);
          pts.push([u, frontY + ripple]);
        }

        bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        bctx.clearRect(0, 0, w, h);
        bctx.save();
        bctx.translate(w * 0.5, h * 0.5);
        bctx.rotate(angle);

        // 1. 构建丝滑液态波浪封闭路径并填入横向极光炫彩渐变
        bctx.beginPath();
        bctx.moveTo(pts[0][0], frontY - waveDepth);
        for (let i = 0; i < pts.length; i++) {
          bctx.lineTo(pts[i][0], pts[i][1]);
        }
        bctx.lineTo(pts[pts.length - 1][0], frontY - waveDepth);
        bctx.closePath();

        const prismGrad = bctx.createLinearGradient(-spanX * 0.62, frontY - waveDepth * 0.3, spanX * 0.62, frontY);
        if (isFront) {
          prismGrad.addColorStop(0.0, 'rgba(120, 156, 214, 0.84)');
          prismGrad.addColorStop(0.24, 'rgba(42, 224, 255, 0.88)');
          prismGrad.addColorStop(0.48, 'rgba(98, 146, 255, 0.84)');
          prismGrad.addColorStop(0.72, 'rgba(182, 122, 255, 0.80)');
          prismGrad.addColorStop(0.88, 'rgba(248, 146, 224, 0.76)');
          prismGrad.addColorStop(1.0, 'rgba(120, 156, 214, 0.84)');
        } else {
          prismGrad.addColorStop(0.0, 'rgba(56, 212, 248, 0.58)');
          prismGrad.addColorStop(0.38, 'rgba(134, 128, 255, 0.56)');
          prismGrad.addColorStop(0.72, 'rgba(110, 146, 204, 0.58)');
          prismGrad.addColorStop(1.0, 'rgba(188, 134, 255, 0.54)');
        }
        bctx.fillStyle = prismGrad;
        bctx.fill();

        // 2. 用 destination-in 纵向羽化遮罩让浪尾 100% 丝滑消融于透明，浪峰自然凝亮
        bctx.globalCompositeOperation = 'destination-in';
        const fadeGrad = bctx.createLinearGradient(0, frontY - waveDepth, 0, frontY + amp1 + amp2 + 12);
        fadeGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
        fadeGrad.addColorStop(0.28, 'rgba(0, 0, 0, 0.08)');
        fadeGrad.addColorStop(0.62, 'rgba(0, 0, 0, 0.34)');
        fadeGrad.addColorStop(0.86, 'rgba(0, 0, 0, 0.66)');
        fadeGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.82)');
        bctx.fillStyle = fadeGrad;
        bctx.fillRect(-spanX - 20, frontY - waveDepth - 10, spanX * 2 + 40, waveDepth + amp1 + amp2 + 40);
        bctx.restore();

        // 合成到主画布
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = alpha * (isFront ? 0.84 : 0.56);
        ctx.drawImage(buf, 0, 0);
        ctx.restore();

        // 3. 前锋炫彩波峰高光丝线（带柔和珠光外发光）
        if (isFront) {
          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.translate(w * 0.5, h * 0.5);
          ctx.rotate(angle);
          ctx.beginPath();
          for (let i = 0; i < pts.length; i++) {
            if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
            else ctx.lineTo(pts[i][0], pts[i][1]);
          }
          const crestGrad = ctx.createLinearGradient(-spanX * 0.58, frontY, spanX * 0.58, frontY);
          crestGrad.addColorStop(0.0, 'rgba(186, 206, 242, 0.96)');
          crestGrad.addColorStop(0.28, 'rgba(176, 202, 246, 0.98)');
          crestGrad.addColorStop(0.55, 'rgba(198, 196, 255, 0.96)');
          crestGrad.addColorStop(0.80, 'rgba(255, 194, 242, 0.95)');
          crestGrad.addColorStop(1.0, 'rgba(186, 206, 242, 0.96)');
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = crestGrad;
          ctx.lineWidth = 2.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.shadowColor = 'rgba(150, 180, 235, 0.92)';
          ctx.shadowBlur = 14;
          ctx.stroke();
          ctx.restore();
        }
      };

      const render = (now) => {
        const raw = Math.min(1, (now - t0) / durationMs);
        const quad = raw < 0.5
          ? 2 * raw * raw
          : 1 - Math.pow(-2 * raw + 2, 2) / 2;
        const eased = raw * 0.55 + quad * 0.45;
        const env = raw < 0.12
          ? raw / 0.12
          : raw > 0.82
            ? (1 - raw) / 0.18
            : 1;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const frontY = startY + (endY - startY) * eased;
        const phase = raw * 7.8;

        // 后层副浪（相位交错、反向翻涌）
        drawWaveRibbon(frontY - 34, -phase * 0.85 + 1.5, 20, 10, env * 0.82, false);
        // 主层斜向炫彩海浪 + 发光波峰
        drawWaveRibbon(frontY, phase, 24, 11, env, true);

        if (raw < 1) {
          waveRafId = requestAnimationFrame(render);
        } else {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);
          waveRafId = null;
        }
      };

      waveRafId = requestAnimationFrame(render);
    };
`;

// ==============================
// 导出原生壳体 HTML 常量（供单测与原生覆盖窗复用）
// ==============================

/** 原生透明覆盖窗使用的静态光学壳体 HTML。 */
export const OVERLAY_SHELL_HTML = buildOverlayShellHtml();

function buildOverlayShellHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>${OVERLAY_CSS}</style>
</head>
<body>${OVERLAY_BODY}  <script>${OVERLAY_SCRIPT}  </script>
</body>
</html>`;
}

// 与标注器使用不同的隔离世界。仅共享 DOM，不向站点 window 发布控制函数或 ShadowRoot。
const DOF_WORLD_ID = 19_422;
const NAVIGATION_EVENTS = ['did-navigate', 'did-navigate-in-page', 'dom-ready', 'did-finish-load'] as const;
const REMOVE_EMBEDDED = 'if (window.__verdorDof) { window.__verdorDof.dispose(); window.__verdorDofNeedsFrameFlush = true; }';

/**
 * 原生光幕脚本：
 * - 纯 DOM API 组装节点（零 innerHTML / insertAdjacentHTML），彻底免疫 Trusted Types；
 * - 仅在本地 document 门面上查询 Shadow DOM 节点，避免与网页同名 id 串扰。
 */
const INSTALL_EMBEDDED = `((mode, palette) => {
  const previous = window.__verdorDof;
  if (!['http:', 'https:'].includes(location.protocol) || document.contentType !== 'text/html' ||
      !document.documentElement || document.querySelector('body > embed[type="application/pdf"]:only-child')) {
    previous?.dispose();
    return false;
  }
  if (previous?.host.isConnected) return previous.update(mode, palette);
  previous?.dispose();
  const host = document.createElement('div');
  host.setAttribute('data-verdor-internal-overlay', 'dof');
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;user-select:none!important;contain:strict!important;';
  if ((window.__verdorDofHideDepth || 0) > 0) {
    host.style.setProperty('opacity', '0', 'important');
  }
  const shadow = host.attachShadow({ mode: 'closed' });
  const cssText = ${JSON.stringify(OVERLAY_CSS)};
  let styled = false;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(cssText);
    shadow.adoptedStyleSheets = [sheet];
    styled = true;
  } catch {
    const styleEl = document.createElement('style');
    styleEl.textContent = cssText;
    shadow.appendChild(styleEl);
    styled = true;
  }
  if (!styled) return false;

  const mk = (tag, id, cls) => {
    const el = document.createElement(tag);
    if (id) el.setAttribute('id', id);
    if (cls) el.setAttribute('class', cls);
    return el;
  };
  shadow.appendChild(mk('div', 'recess', 'layer'));
  shadow.appendChild(mk('div', 'glow', 'layer'));
  shadow.appendChild(mk('div', 'border-surge', 'layer'));
  shadow.appendChild(mk('div', 'rim', 'layer'));
  shadow.appendChild(mk('div', 'spec-top'));
  shadow.appendChild(mk('div', 'spec-bottom'));

  const scanStage = mk('div', 'scan-stage');
  scanStage.appendChild(mk('canvas', 'scan-wave-canvas'));
  shadow.appendChild(scanStage);

  const cursorStage = mk('div', 'cursor-stage');
  const aiCursor = mk('div', 'ai-cursor');
  const aiCursorSway = mk('div', 'ai-cursor-sway');
  const aiCursorInner = mk('div', 'ai-cursor-inner');
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  const cursorPath = document.createElementNS(svgNS, 'path');
  cursorPath.setAttribute('id', 'cursor-shape');
  cursorPath.setAttribute('d', 'M4.2 5.4 C3.7 3.7 5.4 2.4 7.0 3.2 L19.4 9.5 C21.1 10.4 20.9 12.9 19.0 13.5 L14.4 14.9 C13.8 15.1 13.3 15.5 13.0 16.1 L10.9 19.9 C9.9 21.6 7.4 21.2 6.9 19.3 L4.2 5.4 Z');
  cursorPath.setAttribute('fill', 'rgba(63, 98, 153, 0.72)');
  cursorPath.setAttribute('stroke', 'rgba(255,255,255,0.88)');
  cursorPath.setAttribute('stroke-width', '1.35');
  cursorPath.setAttribute('stroke-linecap', 'round');
  cursorPath.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(cursorPath);
  aiCursorInner.appendChild(svg);
  aiCursorSway.appendChild(aiCursorInner);
  aiCursor.appendChild(aiCursorSway);
  cursorStage.appendChild(aiCursor);
  shadow.appendChild(cursorStage);

  const hintBox = mk('div', 'takeover-hint');
  hintBox.setAttribute('aria-hidden', 'true');
  hintBox.appendChild(mk('span', 'takeover-hint-dot'));
  hintBox.appendChild(mk('span', 'takeover-hint-text'));
  shadow.appendChild(hintBox);

  const api = {
    get innerWidth() { return window.innerWidth; },
    get innerHeight() { return window.innerHeight; },
    get devicePixelRatio() { return window.devicePixelRatio; },
    matchMedia: window.matchMedia?.bind(window),
  };
  const cancel = ((window, document) => {
    ${OVERLAY_SCRIPT}
    return () => {
      window.__verdorHideCursor();
      if (waveRafId !== null) cancelAnimationFrame(waveRafId);
      if (takeoverHintTimer !== null) clearTimeout(takeoverHintTimer);
      currentBreathAnim?.cancel();
    };
  })(api, {
    getElementById: shadow.getElementById.bind(shadow),
    createElement: document.createElement.bind(document),
    documentElement: host,
  });
  const dispose = () => {
    window.removeEventListener('pagehide', dispose);
    delete window.__verdorDof;
    host.remove();
    cancel();
    shadow.getAnimations?.().forEach(animation => animation.cancel());
  };
  let currentMode;
  const update = (next, colors) => {
    if (next !== currentMode) {
      shadow.getElementById('takeover-hint')?.classList.remove('is-visible');
      if (next !== 'agent_controlled') {
        api.__verdorHideCursor();
      }
      api.__verdorSetDof(colors);
      currentMode = next;
    }
    return true;
  };
  window.__verdorDof = { host, api, update, dispose };
  window.addEventListener('pagehide', dispose);
  document.documentElement.appendChild(host);
  return update(mode, palette);
})`;

/** 单个受控页面的视觉通道。注入永不加入自动化指令队列，迟到回执不得重新点亮旧模式。 */
class EmbeddedDofOverlay {
  public ready = false;
  private mode: InwardDofOverlayMode = 'idle';
  private revision = 0;
  private readonly pendingScripts: string[] = [];
  private readonly navHandlers = new Map<(typeof NAVIGATION_EVENTS)[number], () => void>();

  constructor(public readonly contents: Electron.WebContents) {
    const events: NodeJS.EventEmitter = contents;
    for (const event of NAVIGATION_EVENTS) {
      const handler = () => {
        if (event === 'did-navigate') {
          this.pendingScripts.length = 0;
          this.restore(true);
        } else {
          // did-navigate-in-page / dom-ready / did-finish-load 保持已有 ready 态避免 SPA 导航抖动丢脚本
          this.restore(false);
        }
      };
      this.navHandlers.set(event, handler);
      events.on(event, handler);
    }
    contents.once('destroyed', this.dispose);
  }

  public sync(mode: InwardDofOverlayMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'idle') {
      this.pendingScripts.length = 0;
    }
    this.restore(mode === 'idle');
  }

  public run(script: string): void {
    if (this.mode === 'idle') return;
    if (!this.ready) {
      if (this.pendingScripts.length >= 12) {
        this.pendingScripts.shift();
      }
      this.pendingScripts.push(script);
      return;
    }
    this.dispatchScript(script);
  }

  public readonly dispose = (): void => {
    const events: NodeJS.EventEmitter = this.contents;
    for (const [event, handler] of this.navHandlers) {
      events.removeListener(event, handler);
    }
    this.navHandlers.clear();
    this.contents.removeListener('destroyed', this.dispose);
    this.sync('idle');
  };

  private dispatchScript(script: string): void {
    const revision = this.revision;
    const code = `const dof = window.__verdorDof; if (!dof) return false; if (!dof.host.isConnected) { if (!document.documentElement) return false; document.documentElement.appendChild(dof.host); } ((window) => { ${script} })(dof.api); return true;`;
    void this.execute(code).then((ok) => {
      if (!ok && revision === this.revision) this.ready = false;
    });
  }

  private flushPendingScripts(): void {
    if (!this.ready || this.mode === 'idle' || this.pendingScripts.length === 0) return;
    const batch = this.pendingScripts.splice(0, this.pendingScripts.length);
    for (const script of batch) {
      this.dispatchScript(script);
    }
  }

  private restore(resetReady: boolean): void {
    const revision = ++this.revision;
    if (resetReady) {
      this.ready = false;
    }
    if (this.mode === 'idle') {
      this.ready = false;
      void this.execute(REMOVE_EMBEDDED);
      return;
    }
    const args = `${JSON.stringify(this.mode)}, ${JSON.stringify(PALETTES[this.mode])}`;
    void this.execute(`return ${INSTALL_EMBEDDED}(${args});`).then((ok) => {
      if (revision !== this.revision) return;
      this.ready = ok;
      if (ok) {
        this.flushPendingScripts();
      }
    });
  }

  private async execute(body: string): Promise<boolean> {
    try {
      if (
        this.contents.isDestroyed() ||
        typeof this.contents.executeJavaScriptInIsolatedWorld !== 'function' ||
        typeof this.contents.getURL !== 'function' ||
        !/^https?:\/\//i.test(this.contents.getURL())
      ) {
        return false;
      }
      const code = `(() => { try { ${body} } catch { ${REMOVE_EMBEDDED} return false; } })()`;
      const result = await this.contents.executeJavaScriptInIsolatedWorld(DOF_WORLD_ID, [{ code }]);
      return result === true;
    } catch {
      // 文档切换、CSP 或特殊页面不可注入：仅保留 BrowserDepthFrame，不回退独立窗口。
      return false;
    }
  }
}
