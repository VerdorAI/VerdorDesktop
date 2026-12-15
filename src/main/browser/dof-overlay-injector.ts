/**
 * `[Main]` 原生 Electron 穿透式四层向内光学景深光幕、虚拟 AI 指针与截图海浪扫屏控制器（`design/0061`）。
 *
 * @remarks
 * Electron 原生 `WebContentsView` 位于 React 渲染层之上，且网页内部 `position: fixed; inset: 0` 会被
 * Chromium 经典滚动条槽位截断（导致右侧拖拽条落在光幕之外）。
 * 本模块在主进程维护与父 `BrowserWindow` 硬件锁步的透明、不可聚焦、完全鼠标穿透（`setIgnoreMouseEvents(true)`）
 * 子覆盖窗口，直接覆盖在 `WebContentsView` 完整物理矩形之上：
 * - 四层向内光学景深光幕（滚动条完整包裹在光幕内，点击/拖拽滚动条/选字 100% 穿透）；
 * - 虚拟 AI 指针：平滑曲线滑行到位后再执行点击，并伴随竹青点击水波涟漪；
 * - 截图海浪扫屏：AI 截图检视页面时，触发液态双层海浪光幕扫过整个视口并联动边框高光浪涌；
 * - 零网页 DOM 注入、零导航闪烁、零 AI `Page.captureScreenshot` 画面污染、零视口缩小。
 */

import { BrowserWindow } from 'electron';
import type { BrowserSurfaceKey, BrowserViewportBounds } from '../../shared/types/browser';

// ==============================
// 导出内向景深光幕类型与原生窗口控制器
// ==============================

/** 内向光学景深光幕视觉模式。 */
export type InwardDofOverlayMode =
  | 'idle'
  | 'agent_controlled'
  | 'paused_by_human'
  | 'paused_by_devtools'
  | 'annotating';

interface OverlaySlot {
  readonly parent: BrowserWindow;
  mode: InwardDofOverlayMode;
  bounds?: BrowserViewportBounds;
  occluded: boolean;
  window: BrowserWindow | null;
  ready: boolean;
  creating: boolean;
  lastAppliedMode: InwardDofOverlayMode | null;
  cursorPos: { x: number; y: number } | null;
  pendingScripts: string[];
}

/**
 * `[Main]` 管理每个浏览器表面对应的透明穿透式景深光幕、虚拟鼠标与截图海浪覆盖层。
 */
export class NativeDofOverlayManager {
  private readonly slots = new Map<BrowserSurfaceKey, OverlaySlot>();
  private readonly boundParents = new Map<BrowserWindow, () => void>();

  /** 登记或更新某个表面的景深模式（进入非 `idle` 且可见时按需创建透明覆盖层）。 */
  public setMode(
    paneKey: BrowserSurfaceKey,
    parent: BrowserWindow,
    mode: InwardDofOverlayMode,
    bounds: BrowserViewportBounds | undefined,
    occluded: boolean,
  ): void {
    const slot = this.ensureSlot(paneKey, parent, bounds, occluded);
    const prevMode = slot.mode;
    slot.mode = mode;
    if (bounds) slot.bounds = bounds;
    slot.occluded = occluded;
    if (prevMode === 'agent_controlled' && mode !== 'agent_controlled') {
      slot.cursorPos = null;
      this.runOverlayScript(slot, 'window.__verdorHideCursor && window.__verdorHideCursor();');
    }
    this.syncSlot(paneKey, slot);
  }

  /** 判断指定表面当前是否具备原生可见覆盖层（用于区分实机视觉节律与无头单测模式）。 */
  public isVisualPacingActive(paneKey: BrowserSurfaceKey): boolean {
    const slot = this.slots.get(paneKey);
    if (!slot || slot.occluded || slot.mode !== 'agent_controlled') return false;
    return this.canCreateNativeOverlay(slot.parent);
  }

  /** 返回指定表面虚拟鼠标的当前坐标（若尚未出现则返回 `null`）。 */
  public getVirtualCursorPosition(paneKey: BrowserSurfaceKey): { x: number; y: number } | null {
    const pos = this.slots.get(paneKey)?.cursorPos;
    return pos ? { x: pos.x, y: pos.y } : null;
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
    const slot = this.slots.get(paneKey);
    if (!slot || !this.isVisualPacingActive(paneKey)) {
      return { fromX: targetX, fromY: targetY, durationMs: 0 };
    }
    const width = Math.max(100, slot.bounds?.width ?? 800);
    const height = Math.max(100, slot.bounds?.height ?? 600);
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

  /** 在虚拟鼠标落点播放按下弹起与竹青水波涟漪动效。 */
  public pulseVirtualCursorClick(paneKey: BrowserSurfaceKey, x: number, y: number): void {
    const slot = this.slots.get(paneKey);
    if (!slot || !this.isVisualPacingActive(paneKey)) return;
    slot.cursorPos = { x, y };
    this.runOverlayScript(
      slot,
      `window.__verdorClickCursor && window.__verdorClickCursor(${JSON.stringify(x)}, ${JSON.stringify(y)});`,
    );
  }

  /** 柔和隐藏虚拟 AI 指针（人工接管、收回标签或关闭页面时调用）。 */
  public hideVirtualCursor(paneKey: BrowserSurfaceKey): void {
    const slot = this.slots.get(paneKey);
    if (!slot) return;
    slot.cursorPos = null;
    this.runOverlayScript(slot, 'window.__verdorHideCursor && window.__verdorHideCursor();');
  }

  /** 在截图检视时触发液态海浪光幕扫过整个浏览器窗口，并联动四边景深边框高亮浪涌。 */
  public triggerScanWave(paneKey: BrowserSurfaceKey): void {
    const slot = this.slots.get(paneKey);
    if (!slot || !this.isVisualPacingActive(paneKey)) return;
    this.runOverlayScript(slot, 'window.__verdorScanWave && window.__verdorScanWave();');
  }

  /** 同步表面最新几何矩形（与 `WebContentsView.setBounds` 同拍更新）。 */
  public syncBounds(paneKey: BrowserSurfaceKey, bounds: BrowserViewportBounds): void {
    const slot = this.slots.get(paneKey);
    if (!slot) return;
    slot.bounds = bounds;
    this.syncSlot(paneKey, slot);
  }

  /** 同步表面遮挡/隐藏态（与 `WebContentsView.setVisible` 同拍隐藏或恢复）。 */
  public setOccluded(paneKey: BrowserSurfaceKey, occluded: boolean): void {
    const slot = this.slots.get(paneKey);
    if (!slot) return;
    slot.occluded = occluded;
    this.syncSlot(paneKey, slot);
  }

  /** 销毁单个表面的覆盖层资源。 */
  public dispose(paneKey: BrowserSurfaceKey): void {
    const slot = this.slots.get(paneKey);
    if (!slot) return;
    this.slots.delete(paneKey);
    slot.pendingScripts.length = 0;
    if (slot.window && !slot.window.isDestroyed()) {
      slot.window.destroy();
    }
    slot.window = null;
    this.cleanupUnusedParents();
  }

  /** 销毁全部覆盖层并注销主窗口监听器。 */
  public disposeAll(): void {
    for (const paneKey of [...this.slots.keys()]) {
      this.dispose(paneKey);
    }
    for (const [, cleanup] of this.boundParents) {
      cleanup();
    }
    this.boundParents.clear();
  }

  // ==============================
  // 私有窗口同步与光学样式注入
  // ==============================

  private ensureSlot(
    paneKey: BrowserSurfaceKey,
    parent: BrowserWindow,
    bounds: BrowserViewportBounds | undefined,
    occluded: boolean,
  ): OverlaySlot {
    let slot = this.slots.get(paneKey);
    if (slot && slot.parent === parent) {
      return slot;
    }
    if (slot) {
      this.dispose(paneKey);
    }
    this.bindParentWindow(parent);
    slot = {
      parent,
      mode: 'idle',
      bounds,
      occluded,
      window: null,
      ready: false,
      creating: false,
      lastAppliedMode: null,
      cursorPos: null,
      pendingScripts: [],
    };
    this.slots.set(paneKey, slot);
    return slot;
  }

  private bindParentWindow(parent: BrowserWindow): void {
    if (this.boundParents.has(parent)) return;
    if (typeof parent.on !== 'function' || typeof parent.removeListener !== 'function') return;

    const syncAllForParent = () => {
      for (const [key, slot] of this.slots.entries()) {
        if (slot.parent === parent) this.syncSlot(key, slot);
      }
    };
    const hideAllForParent = () => {
      for (const slot of this.slots.values()) {
        if (slot.parent === parent && slot.window && !slot.window.isDestroyed()) {
          slot.window.hide();
        }
      }
    };
    const handleClosed = () => {
      for (const [key, slot] of [...this.slots.entries()]) {
        if (slot.parent === parent) this.dispose(key);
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
    for (const slot of this.slots.values()) {
      activeParents.add(slot.parent);
    }
    for (const [parent, cleanup] of [...this.boundParents.entries()]) {
      if (!activeParents.has(parent)) {
        cleanup();
        this.boundParents.delete(parent);
      }
    }
  }

  private canCreateNativeOverlay(parent: BrowserWindow): boolean {
    return (
      typeof BrowserWindow === 'function' &&
      !parent.isDestroyed() &&
      typeof parent.getContentBounds === 'function'
    );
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

  private runOverlayScript(slot: OverlaySlot, script: string): void {
    if (slot.ready && slot.window && !slot.window.isDestroyed()) {
      void slot.window.webContents.executeJavaScript(script).catch(() => {});
      return;
    }
    if (slot.pendingScripts.length >= 12) {
      slot.pendingScripts.shift();
    }
    slot.pendingScripts.push(script);
  }

  private flushPendingScripts(slot: OverlaySlot): void {
    if (!slot.ready || !slot.window || slot.window.isDestroyed()) return;
    if (slot.pendingScripts.length === 0) return;
    const batch = slot.pendingScripts.splice(0, slot.pendingScripts.length);
    for (const script of batch) {
      void slot.window.webContents.executeJavaScript(script).catch(() => {});
    }
  }

  private syncSlot(paneKey: BrowserSurfaceKey, slot: OverlaySlot): void {
    const parent = slot.parent;
    if (!this.canCreateNativeOverlay(parent)) return;

    const parentVisible =
      (typeof parent.isVisible !== 'function' || parent.isVisible()) &&
      (typeof parent.isMinimized !== 'function' || !parent.isMinimized());
    const screenRect = slot.bounds ? this.computeScreenRect(parent, slot.bounds) : null;
    const shouldShow = slot.mode !== 'idle' && !slot.occluded && parentVisible && screenRect !== null;

    if (!shouldShow) {
      if (slot.window && !slot.window.isDestroyed()) {
        if (slot.window.isVisible()) slot.window.hide();
      }
      return;
    }

    if (!slot.window || slot.window.isDestroyed()) {
      if (slot.creating) return;
      this.createOverlayWindow(paneKey, slot, screenRect);
      return;
    }

    slot.window.setBounds(screenRect, false);
    if (slot.ready) {
      this.applyModeToWindow(slot);
      this.flushPendingScripts(slot);
      if (slot.window.getParentWindow() !== parent) {
        slot.window.setParentWindow(parent);
      }
      if (!slot.window.isVisible()) {
        slot.window.showInactive();
      }
    }
  }

  private createOverlayWindow(
    paneKey: BrowserSurfaceKey,
    slot: OverlaySlot,
    initialRect: Electron.Rectangle,
  ): void {
    slot.creating = true;
    slot.ready = false;
    slot.lastAppliedMode = null;

    let overlay: BrowserWindow;
    try {
      overlay = new BrowserWindow({
        x: initialRect.x,
        y: initialRect.y,
        width: initialRect.width,
        height: initialRect.height,
        minWidth: 1,
        minHeight: 1,
        useContentSize: true,
        parent: slot.parent,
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
      });
    } catch {
      slot.creating = false;
      return;
    }

    overlay.setIgnoreMouseEvents(true);
    slot.window = overlay;

    const htmlUrl = `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_SHELL_HTML)}`;
    void overlay
      .loadURL(htmlUrl)
      .then(() => {
        slot.creating = false;
        if (this.slots.get(paneKey) !== slot || overlay.isDestroyed()) {
          if (!overlay.isDestroyed()) overlay.destroy();
          return;
        }
        slot.ready = true;
        this.syncSlot(paneKey, slot);
      })
      .catch(() => {
        slot.creating = false;
        if (!overlay.isDestroyed()) overlay.destroy();
        if (slot.window === overlay) slot.window = null;
      });
  }

  private applyModeToWindow(slot: OverlaySlot): void {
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
// 私有光学调色板与覆盖层骨架 HTML
// ==============================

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
    rimStroke: 'rgba(54, 184, 134, 0.90)',
    rimHalo: 'rgba(54, 184, 134, 0.30)',
    glowNear: 'rgba(48, 178, 128, 0.46)',
    glowMid: 'rgba(38, 154, 110, 0.32)',
    glowFar: 'rgba(28, 126, 90, 0.22)',
    recessShadow: 'rgba(12, 60, 44, 0.30)',
    cornerMid: 'rgba(18, 86, 62, 0.12)',
    cornerEdge: 'rgba(12, 62, 46, 0.34)',
    specPeak: 'rgba(186, 252, 222, 0.96)',
    specSoft: 'rgba(120, 228, 182, 0.58)',
    cursorFill: '#24996c',
    cursorRing: 'rgba(54, 198, 144, 0.72)',
    wavePeak: 'rgba(204, 255, 234, 0.94)',
    waveBody: 'rgba(52, 196, 142, 0.34)',
    waveTail: 'rgba(28, 146, 104, 0.08)',
    pulse: true,
  },
  paused_by_human: {
    rimStroke: 'rgba(232, 164, 52, 0.92)',
    rimHalo: 'rgba(232, 164, 52, 0.30)',
    glowNear: 'rgba(234, 166, 54, 0.44)',
    glowMid: 'rgba(214, 140, 34, 0.30)',
    glowFar: 'rgba(190, 114, 22, 0.20)',
    recessShadow: 'rgba(104, 62, 10, 0.24)',
    cornerMid: 'rgba(146, 88, 16, 0.11)',
    cornerEdge: 'rgba(112, 66, 12, 0.30)',
    specPeak: 'rgba(255, 232, 168, 0.96)',
    specSoft: 'rgba(248, 196, 104, 0.56)',
    cursorFill: '#d99124',
    cursorRing: 'rgba(236, 170, 56, 0.72)',
    wavePeak: 'rgba(255, 236, 180, 0.92)',
    waveBody: 'rgba(234, 168, 56, 0.30)',
    waveTail: 'rgba(196, 126, 28, 0.08)',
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
    rimStroke: 'rgba(84, 146, 232, 0.92)',
    rimHalo: 'rgba(84, 146, 232, 0.30)',
    glowNear: 'rgba(84, 146, 232, 0.46)',
    glowMid: 'rgba(56, 118, 206, 0.32)',
    glowFar: 'rgba(38, 90, 174, 0.22)',
    recessShadow: 'rgba(18, 42, 86, 0.28)',
    cornerMid: 'rgba(28, 60, 122, 0.12)',
    cornerEdge: 'rgba(18, 44, 92, 0.34)',
    specPeak: 'rgba(196, 226, 255, 0.96)',
    specSoft: 'rgba(138, 188, 252, 0.56)',
    cursorFill: '#3b78d8',
    cursorRing: 'rgba(84, 146, 232, 0.72)',
    wavePeak: 'rgba(208, 232, 255, 0.94)',
    waveBody: 'rgba(84, 146, 232, 0.32)',
    waveTail: 'rgba(44, 96, 182, 0.08)',
    pulse: false,
  },
};

const OVERLAY_SHELL_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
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
    border-radius: 8px;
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
    border-radius: 8px;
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
    border-radius: 8px;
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
    filter: drop-shadow(0 3px 8px rgba(10, 42, 30, 0.22)) drop-shadow(0 0 6px rgba(54, 198, 144, 0.28));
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
    border: 1px solid rgba(54, 198, 144, 0.52);
    background: radial-gradient(circle, rgba(168, 250, 218, 0.36) 0%, rgba(54, 198, 144, 0.12) 56%, transparent 78%);
  }
  .cursor-click-core {
    position: fixed;
    width: 7px;
    height: 7px;
    margin-left: -3.5px;
    margin-top: -3.5px;
    border-radius: 9999px;
    pointer-events: none;
    background: rgba(226, 255, 244, 0.78);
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
    background: rgba(114, 236, 186, 0.32);
    filter: blur(1px);
  }
</style>
</head>
<body>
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
              fill="rgba(36, 166, 118, 0.72)"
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

  <script>
    let currentBreathAnim = null;
    let cursorRafId = null;
    let waveRafId = null;
    let currentPalette = null;
    let cursorX = -100;
    let cursorY = -100;

    function applyPaletteToCursor(p) {
      const shape = document.getElementById('cursor-shape');
      if (shape) {
        shape.setAttribute('fill', p.cursorFill);
        shape.setAttribute('fill-opacity', '0.72');
      }
    }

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
          'inset 0 0 0 2.5px rgba(154, 246, 255, 0.92)',
          'inset 0 0 26px 5px rgba(72, 212, 186, 0.54)',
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
          prismGrad.addColorStop(0.0, 'rgba(38, 232, 168, 0.84)');
          prismGrad.addColorStop(0.24, 'rgba(42, 224, 255, 0.88)');
          prismGrad.addColorStop(0.48, 'rgba(98, 146, 255, 0.84)');
          prismGrad.addColorStop(0.72, 'rgba(182, 122, 255, 0.80)');
          prismGrad.addColorStop(0.88, 'rgba(248, 146, 224, 0.76)');
          prismGrad.addColorStop(1.0, 'rgba(52, 236, 176, 0.84)');
        } else {
          prismGrad.addColorStop(0.0, 'rgba(56, 212, 248, 0.58)');
          prismGrad.addColorStop(0.38, 'rgba(134, 128, 255, 0.56)');
          prismGrad.addColorStop(0.72, 'rgba(48, 224, 186, 0.58)');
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
          crestGrad.addColorStop(0.0, 'rgba(148, 255, 220, 0.96)');
          crestGrad.addColorStop(0.28, 'rgba(154, 246, 255, 0.98)');
          crestGrad.addColorStop(0.55, 'rgba(198, 196, 255, 0.96)');
          crestGrad.addColorStop(0.80, 'rgba(255, 194, 242, 0.95)');
          crestGrad.addColorStop(1.0, 'rgba(164, 255, 226, 0.96)');
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = crestGrad;
          ctx.lineWidth = 2.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.shadowColor = 'rgba(126, 242, 255, 0.92)';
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
  </script>
</body>
</html>`;
