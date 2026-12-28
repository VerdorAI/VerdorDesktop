/**
 * `[Main]` 独立非激活电脑控制浮窗管理器与辅助窗口标记注册表（`design/0062`、`design/0080`、`incidents/0018`）。
 *
 * @remarks
 * 本模块提供两个核心能力：
 * 1. `markAuxiliaryComputerWindow` / `isAuxiliaryComputerWindow`：标记所有电脑控制覆盖层与浮窗，
 *    使主窗口枚举、Dock 唤醒与 IPC 广播自动跳过这些辅助窗口；
 * 2. `ComputerControlWindowManager`：维护独立、无父窗口、默认不可聚焦（`focusable: false`）的
 *    常驻顶层控制浮窗，在人工确认卡片出现时临时恢复聚焦并在结束后立即归还无干扰浮窗态；
 *    进入隐藏态 30s 后自动 `destroyWindowOnly()` 释放独立渲染进程并按需重建（遵循 `incidents/0018`）。
 */

import path from 'node:path';
import {
  BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  type IpcMainEvent,
} from 'electron';
import { IPC_COMPUTER_CONTROL } from '../../shared/contracts/channels';
import type { SupportedLocale } from '../../shared/i18n/index';
import type {
  ComputerConfirmDecision,
  ComputerControlIntent,
  ComputerControlWindowState,
} from '../../shared/types/computer';
import { getMainLocale, tMain } from '../i18n';
import {
  getAuxiliaryWindowKind,
  markAuxiliaryWindow,
} from '../app/auxiliary-window';

// ==============================
// 辅助窗口标记与安全载荷校验工具
// ==============================

const VALID_INTENTS: ReadonlySet<ComputerControlIntent> = new Set([
  'takeover',
  'handback',
  'stop',
]);

const VALID_DECISIONS: ReadonlySet<ComputerConfirmDecision> = new Set([
  'allow_once',
  'deny',
]);

const SAFE_PREVIEW_IMAGE_RE =
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * 将指定窗口标记为电脑控制辅助窗口（透明景深光幕或独立控制浮窗）。
 *
 * @remarks
 * 薄转发至 {@link markAuxiliaryWindow}（`kind: 'computer'`），保持历史调用与单测零回归。
 *
 * @param win - 需要标记的 Electron `BrowserWindow` 实例。
 */
export function markAuxiliaryComputerWindow(win: BrowserWindow): void {
  markAuxiliaryWindow(win, 'computer');
}

/**
 * 判断指定窗口是否为电脑控制辅助窗口（非主应用界面窗口）。
 *
 * @remarks
 * 薄转发至 {@link getAuxiliaryWindowKind}，仅对 `'computer'` 类别辅助窗口返回 `true`。
 *
 * @param win - 待检测的窗口对象。
 * @returns 若为电脑控制辅助覆盖层或控制浮窗则返回 `true`。
 */
export function isAuxiliaryComputerWindow(
  win: BrowserWindow | null | undefined,
): boolean {
  return getAuxiliaryWindowKind(win) === 'computer';
}

/** 仅放行严格校验的 base64 单帧图像 Data URL，拦截任意 SVG / HTML 脚本载荷。 */
export function sanitizeComputerPreviewDataUrl(
  rawUrl: string | undefined,
): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2_000_000) return undefined;
  return SAFE_PREVIEW_IMAGE_RE.test(trimmed) ? trimmed : undefined;
}

// ==============================
// 独立非激活控制浮窗生命周期管理器
// ==============================

/** 独立控制浮窗的回调契约。 */
export interface ComputerControlWindowCallbacks {
  readonly onIntent?: (intent: ComputerControlIntent) => void;
  readonly onConfirmDecision?: (
    confirmId: string,
    decision: ComputerConfirmDecision,
  ) => void;
}

/** `updateState` 的可选窗口行为提示。 */
export interface ComputerControlWindowUpdateOptions {
  /** 在确认阶段或焦点冻结往返期间临时启用窗口可聚焦。 */
  readonly focusOnConfirm?: boolean;
}

const DEFAULT_CONTROL_WINDOW_STATE: ComputerControlWindowState = {
  visible: false,
  themePolarity: 'light',
  reducedMotion: false,
  state: 'idle',
  appName: '',
  statusText: '',
  canTakeover: false,
  canHandback: false,
  canStop: false,
  pendingConfirm: null,
};

/** 推送至独立非激活电脑控制浮窗的本地化文案集合。 */
export interface ComputerControlWindowI18n {
  readonly btnTakeover: string;
  readonly btnHandback: string;
  readonly btnStop: string;
  readonly btnDeny: string;
  readonly btnAllowOnce: string;
  readonly btnAllowApp: string;
  readonly confirmTitleAuthorizeApp: string;
  readonly confirmTitleSendImage: string;
  readonly confirmTitleWindowAction: string;
  readonly confirmPreviewAlt: string;
  readonly operatingAppTemplate: string;
}

/** 独立非激活电脑控制浮窗实际接收的本地化渲染载荷。 */
export interface ComputerControlWindowPayload extends ComputerControlWindowState {
  readonly locale: SupportedLocale;
  readonly i18n: ComputerControlWindowI18n;
}

/** 按当前主进程语言构建独立电脑控制浮窗的全部界面文案。 */
export function buildComputerControlWindowI18n(): ComputerControlWindowI18n {
  return {
    btnTakeover: tMain('notifications:computer.btnTakeover'),
    btnHandback: tMain('notifications:computer.btnHandback'),
    btnStop: tMain('notifications:computer.btnStop'),
    btnDeny: tMain('notifications:computer.btnDeny'),
    btnAllowOnce: tMain('notifications:computer.btnAllowOnce'),
    btnAllowApp: tMain('notifications:computer.btnAllowApp'),
    confirmTitleAuthorizeApp: tMain('notifications:computer.confirmTitleAuthorizeApp'),
    confirmTitleSendImage: tMain('notifications:computer.confirmTitleSendImage'),
    confirmTitleWindowAction: tMain('notifications:computer.confirmTitleWindowAction'),
    confirmPreviewAlt: tMain('notifications:computer.confirmPreviewAlt'),
    operatingAppTemplate: tMain('notifications:computer.operatingAppFallback', {
      appName: '__APP__',
    }),
  };
}

/** Computer Use 独立控制浮窗隐藏后的空闲销毁宽限（30 秒，BUG 0201）。 */
const CONTROL_WINDOW_IDLE_DESTROY_GRACE_MS = 30_000;

/**
 * `[Main]` 管理独立、非激活态常驻顶层的电脑控制浮窗。
 */
export class ComputerControlWindowManager {
  private win: BrowserWindow | null = null;
  private ready = false;
  private creating = false;
  private focused = false;
  private currentFocusable = false;
  private topInsetOffsetPx = 0;
  private latestState: ComputerControlWindowState = DEFAULT_CONTROL_WINDOW_STATE;
  private ipcRegistered = false;
  private disposed = false;
  private idleDestroyTimer: ReturnType<typeof setTimeout> | null = null;

  public constructor(private readonly callbacks: ComputerControlWindowCallbacks = {}) {}

  /** 推送最新控制状态并同步浮窗显隐、位置与确认聚焦模式。 */
  public updateState(
    nextState: ComputerControlWindowState,
    options: ComputerControlWindowUpdateOptions = {},
  ): void {
    if (this.disposed) return;

    const sanitizedState: ComputerControlWindowState = {
      ...nextState,
      themePolarity: nextState.themePolarity ?? this.resolveSystemThemePolarity(),
      pendingConfirm: nextState.pendingConfirm
        ? {
            ...nextState.pendingConfirm,
            previewImageDataUrl: sanitizeComputerPreviewDataUrl(
              nextState.pendingConfirm.previewImageDataUrl,
            ),
          }
        : null,
    };
    this.latestState = sanitizedState;

    if (!sanitizedState.visible) {
      this.setWindowFocusable(false);
      if (this.win && !this.win.isDestroyed()) {
        this.pushStateToRenderer();
        if (this.win.isVisible()) {
          this.win.hide();
        }
        this.scheduleIdleWindowDestroy();
      }
      return;
    }

    this.clearIdleWindowDestroyTimer();

    if (typeof BrowserWindow !== 'function') {
      return;
    }

    this.ensureIpcListeners();

    if (!this.win || this.win.isDestroyed()) {
      if (!this.creating) {
        this.createControlWindow();
      }
      return;
    }

    // 严格保持非激活浮层（focusable: false），绝不因弹出确认卡片而抢夺用户正在使用软件的焦点。
    this.setWindowFocusable(false);
    this.syncBoundsForState();
    this.pushStateToRenderer();

    if (!this.win.isVisible() && typeof this.win.showInactive === 'function') {
      this.win.showInactive();
    }
  }

  /** 设置顶部避让偏移量（例如 macOS 刘海灵动岛展开高度），防止双顶部浮窗叠压。 */
  public setTopInsetOffset(offsetPx: number): void {
    const safe = Number.isFinite(offsetPx) ? Math.max(0, Math.round(offsetPx)) : 0;
    if (this.topInsetOffsetPx === safe) return;
    this.topInsetOffsetPx = safe;
    if (this.win && !this.win.isDestroyed() && this.latestState.visible) {
      this.syncBoundsForState();
    }
  }

  /** 判断独立控制浮窗当前是否持有输入焦点。 */
  public isControlWindowFocused(): boolean {
    if (!this.win || this.win.isDestroyed()) return false;
    if (typeof this.win.isFocused === 'function') {
      return this.win.isFocused();
    }
    return this.focused;
  }

  /** 获取当前内部维护的最新浮窗视图状态（测试与状态协调可读）。 */
  public getState(): ComputerControlWindowState {
    return this.latestState;
  }

  /** 语言切换后按最新主进程语言刷新独立辅助浮窗标题并推送本地化文案载荷。 */
  public refreshLocale(): void {
    if (this.disposed) return;
    if (this.win && !this.win.isDestroyed()) {
      if (typeof this.win.setTitle === 'function') {
        this.win.setTitle(tMain('notifications:computer.windowTitle'));
      }
      this.pushStateToRenderer();
    }
  }

  /** 销毁独立控制浮窗并清理所有 IPC 监听器。 */
  public destroy(): void {
    this.disposed = true;
    this.clearIdleWindowDestroyTimer();
    this.unregisterIpcListeners();
    this.destroyWindowOnly();
    this.latestState = DEFAULT_CONTROL_WINDOW_STATE;
  }

  private clearIdleWindowDestroyTimer(): void {
    if (this.idleDestroyTimer !== null) {
      clearTimeout(this.idleDestroyTimer);
      this.idleDestroyTimer = null;
    }
  }

  private scheduleIdleWindowDestroy(): void {
    if (this.idleDestroyTimer !== null) return;
    const timer = setTimeout(() => {
      this.idleDestroyTimer = null;
      if (!this.disposed && !this.latestState.visible) {
        this.destroyWindowOnly();
      }
    }, CONTROL_WINDOW_IDLE_DESTROY_GRACE_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.idleDestroyTimer = timer;
  }

  private destroyWindowOnly(): void {
    this.ready = false;
    this.creating = false;
    this.focused = false;
    this.currentFocusable = false;
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
  }

  // ==============================
  // 私有窗口创建、安全校验与布局同步
  // ==============================

  private resolveSystemThemePolarity(): 'light' | 'dark' {
    try {
      return nativeTheme?.shouldUseDarkColors ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  private ensureIpcListeners(): void {
    if (this.ipcRegistered) return;
    if (typeof ipcMain?.on !== 'function') return;
    ipcMain.on(IPC_COMPUTER_CONTROL.intent, this.handleIntentEvent);
    ipcMain.on(IPC_COMPUTER_CONTROL.confirmDecision, this.handleConfirmDecisionEvent);
    this.ipcRegistered = true;
  }

  private unregisterIpcListeners(): void {
    if (!this.ipcRegistered) return;
    if (typeof ipcMain?.removeListener === 'function') {
      ipcMain.removeListener(IPC_COMPUTER_CONTROL.intent, this.handleIntentEvent);
      ipcMain.removeListener(
        IPC_COMPUTER_CONTROL.confirmDecision,
        this.handleConfirmDecisionEvent,
      );
    }
    this.ipcRegistered = false;
  }

  private isTrustedSender(event: IpcMainEvent): boolean {
    if (!this.win || this.win.isDestroyed()) return false;
    if (event.sender !== this.win.webContents) return false;
    return event.senderFrame === this.win.webContents.mainFrame;
  }

  private readonly handleIntentEvent = (
    event: IpcMainEvent,
    payload: unknown,
  ): void => {
    if (!this.isTrustedSender(event)) return;
    if (!payload || typeof payload !== 'object') return;
    const intent = (payload as { intent?: unknown }).intent as ComputerControlIntent;
    if (!VALID_INTENTS.has(intent)) return;
    this.callbacks.onIntent?.(intent);
  };

  private readonly handleConfirmDecisionEvent = (
    event: IpcMainEvent,
    payload: unknown,
  ): void => {
    if (!this.isTrustedSender(event)) return;
    if (!payload || typeof payload !== 'object') return;
    const { confirmId, decision } = payload as {
      confirmId?: unknown;
      decision?: unknown;
    };
    if (typeof confirmId !== 'string' || !confirmId.trim()) return;
    if (!VALID_DECISIONS.has(decision as ComputerConfirmDecision)) return;
    this.callbacks.onConfirmDecision?.(
      confirmId.trim(),
      decision as ComputerConfirmDecision,
    );
  };

  private createControlWindow(): void {
    this.creating = true;
    this.ready = false;

    const initialBounds = this.computeBoundsForState();
    this.currentFocusable = false;

    let controlWin: BrowserWindow;
    try {
      controlWin = new BrowserWindow({
        x: initialBounds.x,
        y: initialBounds.y,
        width: initialBounds.width,
        height: initialBounds.height,
        title: tMain('notifications:computer.windowTitle'),
        frame: false,
        transparent: true,
        hasShadow: false,
        alwaysOnTop: true,
        resizable: false,
        movable: true,
        minimizable: false,
        maximizable: false,
        focusable: false,
        skipTaskbar: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: path.join(__dirname, '../preload/computer-control.cjs'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
    } catch {
      this.creating = false;
      return;
    }

    markAuxiliaryComputerWindow(controlWin);
    if (typeof controlWin.setAlwaysOnTop === 'function') {
      controlWin.setAlwaysOnTop(true, 'screen-saver');
    }
    if (
      process.platform === 'darwin' &&
      typeof controlWin.setVisibleOnAllWorkspaces === 'function'
    ) {
      controlWin.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    if (typeof controlWin.on === 'function') {
      controlWin.on('focus', () => {
        this.focused = true;
      });
      controlWin.on('blur', () => {
        this.focused = false;
      });
      controlWin.on('closed', () => {
        this.focused = false;
        this.ready = false;
        if (this.win === controlWin) {
          this.win = null;
        }
      });
    }

    this.win = controlWin;
    const htmlUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildControlWindowHtml())}`;

    void controlWin
      .loadURL(htmlUrl)
      .then(() => {
        if (this.disposed || this.win !== controlWin) {
          if (!controlWin.isDestroyed()) controlWin.destroy();
          return;
        }
        this.creating = false;
        if (controlWin.isDestroyed()) {
          this.win = null;
          return;
        }
        this.ready = true;
        if (!this.latestState.visible) {
          return;
        }
        this.setWindowFocusable(false);
        this.syncBoundsForState();
        this.pushStateToRenderer();
        controlWin.showInactive?.();
      })
      .catch(() => {
        if (this.disposed || this.win !== controlWin) {
          if (!controlWin.isDestroyed()) controlWin.destroy();
          return;
        }
        this.creating = false;
        this.win = null;
        if (!controlWin.isDestroyed()) controlWin.destroy();
      });
  }

  private setWindowFocusable(focusable: boolean): void {
    if (this.currentFocusable === focusable) return;
    this.currentFocusable = focusable;
    if (
      this.win &&
      !this.win.isDestroyed() &&
      typeof this.win.setFocusable === 'function'
    ) {
      this.win.setFocusable(focusable);
    }
  }

  private computeBoundsForState(): Electron.Rectangle {
    const workArea = this.getPrimaryWorkArea();
    const hasConfirm = Boolean(this.latestState.pendingConfirm);
    const hasPreviewImage = Boolean(
      this.latestState.pendingConfirm?.previewImageDataUrl,
    );
    const width = hasConfirm ? 448 : 420;
    const height = hasConfirm ? (hasPreviewImage ? 360 : 250) : 58;
    const clampedWidth = Math.min(width, Math.max(260, workArea.width - 24));
    const clampedHeight = Math.min(height, Math.max(58, workArea.height - 24));
    const baseTop = workArea.y + 18;
    const minTopForNotch = this.topInsetOffsetPx > 0 ? this.topInsetOffsetPx + 10 : 0;
    const clampedTop = Math.min(
      Math.max(baseTop, minTopForNotch),
      Math.max(baseTop, workArea.y + workArea.height - clampedHeight - 12),
    );
    return {
      x: Math.round(workArea.x + (workArea.width - clampedWidth) / 2),
      y: Math.round(clampedTop),
      width: clampedWidth,
      height: clampedHeight,
    };
  }

  private syncBoundsForState(): void {
    if (!this.win || this.win.isDestroyed()) return;
    if (typeof this.win.setBounds !== 'function') return;
    this.win.setBounds(this.computeBoundsForState(), false);
  }

  private getPrimaryWorkArea(): Electron.Rectangle {
    try {
      const area = screen?.getPrimaryDisplay?.().workArea;
      if (area && area.width > 0 && area.height > 0) {
        return area;
      }
    } catch {
      // 测试或无显示上下文回退默认安全尺寸
    }
    return { x: 0, y: 0, width: 1280, height: 800 };
  }

  private pushStateToRenderer(): void {
    if (!this.ready || !this.win || this.win.isDestroyed()) return;
    const payload: ComputerControlWindowPayload = {
      ...this.latestState,
      locale: getMainLocale(),
      i18n: buildComputerControlWindowI18n(),
    };
    this.win.webContents.send(IPC_COMPUTER_CONTROL.state, payload);
  }
}

// ==============================
// 独立非激活控制浮窗语义化 HTML 骨架
// ==============================

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildControlWindowHtml(): string {
  const locale = getMainLocale();
  const labels = buildComputerControlWindowI18n();
  return `<!doctype html>
<html lang="${escapeHtmlAttr(locale)}" data-theme="light">
<head>
<meta charset="utf-8" />
<style>
  :root {
    color-scheme: light;
    --surface: rgba(252, 251, 249, 0.94);
    --surface-sub: rgba(234, 232, 226, 0.92);
    --border: rgba(29, 30, 34, 0.14);
    --text: #1d1e22;
    --text-muted: #5d5e64;
    --shadow: 0 12px 32px -12px rgba(18, 20, 28, 0.28);
    --accent: #2d4a6b;
    --accent-soft: rgba(45, 74, 107, 0.12);
    --warn: #944a22;
    --warn-soft: rgba(148, 74, 34, 0.13);
    --danger: #ae3a3a;
    --danger-soft: rgba(174, 58, 58, 0.12);
  }
  html[data-theme="dark"] {
    color-scheme: dark;
    --surface: rgba(24, 26, 32, 0.94);
    --surface-sub: rgba(32, 35, 42, 0.94);
    --border: rgba(230, 231, 234, 0.14);
    --text: #e6e7ea;
    --text-muted: #8f939c;
    --shadow: 0 14px 36px -12px rgba(0, 0, 0, 0.56);
    --accent: #a3b8da;
    --accent-soft: rgba(163, 184, 218, 0.18);
    --warn: #e3905f;
    --warn-soft: rgba(227, 144, 95, 0.18);
    --danger: #e46c6c;
    --danger-soft: rgba(228, 108, 108, 0.18);
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
    color: var(--text);
    user-select: none;
  }
  .shell {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 4px 8px;
    gap: 8px;
    width: 100%;
  }
  .verdor-browser-dof-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    max-width: 100%;
    padding: 5px 8px 5px 12px;
    border-radius: 9999px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    backdrop-filter: blur(16px);
    -webkit-app-region: drag;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    flex-shrink: 0;
    background: var(--accent);
  }
  .dot.is-paused {
    background: var(--warn);
  }
  .dot.is-active {
    animation: verdorPulse 1.8s ease-in-out infinite;
  }
  @keyframes verdorPulse {
    0%, 100% { transform: scale(1); opacity: 0.92; }
    50% { transform: scale(1.22); opacity: 1; }
  }
  .label {
    font-size: 12px;
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 190px;
  }
  .actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    -webkit-app-region: no-drag;
  }
  button {
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    border-radius: 9999px;
    height: 26px;
    padding: 0 10px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 140ms ease-out, opacity 140ms ease-out;
  }
  button:hover:not(:disabled) {
    background: var(--surface-sub);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  button.primary {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }
  button.warn {
    background: var(--warn-soft);
    border-color: transparent;
    color: var(--warn);
  }
  button.danger {
    background: var(--danger-soft);
    border-color: transparent;
    color: var(--danger);
  }
  .confirm-card {
    width: 100%;
    padding: 12px 14px;
    border-radius: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    backdrop-filter: blur(18px);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .confirm-card[hidden] {
    display: none;
  }
  .confirm-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .confirm-meta {
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.45;
  }
  .confirm-value {
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--surface-sub);
    font-size: 11.5px;
    line-height: 1.45;
    max-height: 68px;
    overflow: auto;
    user-select: text;
    word-break: break-word;
  }
  .confirm-preview {
    width: 100%;
    max-height: 132px;
    object-fit: contain;
    border-radius: 8px;
    background: var(--surface-sub);
  }
  .confirm-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  @media (prefers-reduced-motion: reduce) {
    .dot.is-active {
      animation: none;
    }
    button {
      transition: none;
    }
  }
</style>
</head>
<body>
  <div class="shell">
    <div class="verdor-browser-dof-pill" role="status" aria-live="polite">
      <span id="status-dot" class="dot"></span>
      <span id="status-label" class="label"></span>
      <div class="actions">
        <button id="btn-takeover" class="warn" type="button" hidden>${escapeHtmlAttr(labels.btnTakeover)}</button>
        <button id="btn-handback" class="primary" type="button" hidden>${escapeHtmlAttr(labels.btnHandback)}</button>
        <button id="btn-stop" class="danger" type="button" hidden>${escapeHtmlAttr(labels.btnStop)}</button>
      </div>
    </div>

    <div id="confirm-card" class="confirm-card" hidden>
      <div class="confirm-header">
        <span id="confirm-title"></span>
        <span id="confirm-app" class="confirm-meta"></span>
      </div>
      <div id="confirm-detail" class="confirm-meta"></div>
      <div id="confirm-value" class="confirm-value" hidden></div>
      <img id="confirm-preview" class="confirm-preview" alt="${escapeHtmlAttr(labels.confirmPreviewAlt)}" hidden />
      <div class="confirm-footer">
        <button id="btn-deny" type="button">${escapeHtmlAttr(labels.btnDeny)}</button>
        <button id="btn-allow-once" class="primary" type="button">${escapeHtmlAttr(labels.btnAllowOnce)}</button>
      </div>
    </div>
  </div>

  <script>
    const api = window.verdorComputerControl;
    const dotEl = document.getElementById('status-dot');
    const labelEl = document.getElementById('status-label');
    const btnTakeover = document.getElementById('btn-takeover');
    const btnHandback = document.getElementById('btn-handback');
    const btnStop = document.getElementById('btn-stop');
    const confirmCard = document.getElementById('confirm-card');
    const confirmTitle = document.getElementById('confirm-title');
    const confirmApp = document.getElementById('confirm-app');
    const confirmDetail = document.getElementById('confirm-detail');
    const confirmValue = document.getElementById('confirm-value');
    const confirmPreview = document.getElementById('confirm-preview');
    const btnAllowOnce = document.getElementById('btn-allow-once');
    const btnDeny = document.getElementById('btn-deny');

    let currentConfirmId = null;

    btnTakeover.addEventListener('click', () => api && api.sendIntent('takeover'));
    btnHandback.addEventListener('click', () => api && api.sendIntent('handback'));
    btnStop.addEventListener('click', () => api && api.sendIntent('stop'));
    btnAllowOnce.addEventListener('click', () => {
      if (api && currentConfirmId) api.respondConfirmation(currentConfirmId, 'allow_once');
    });
    btnDeny.addEventListener('click', () => {
      if (api && currentConfirmId) api.respondConfirmation(currentConfirmId, 'deny');
    });

    if (api && typeof api.onState === 'function') {
      api.onState((s) => {
        if (s.locale) {
          document.documentElement.lang = s.locale;
        }
        document.documentElement.dataset.theme = s.themePolarity === 'dark' ? 'dark' : 'light';
        const dict = s.i18n || {};
        if (dict.btnTakeover) btnTakeover.textContent = dict.btnTakeover;
        if (dict.btnHandback) btnHandback.textContent = dict.btnHandback;
        if (dict.btnStop) btnStop.textContent = dict.btnStop;
        if (dict.btnDeny) btnDeny.textContent = dict.btnDeny;
        if (dict.confirmPreviewAlt) confirmPreview.alt = dict.confirmPreviewAlt;

        const isPaused = s.state === 'paused_by_human' || s.state === 'awaiting_confirmation';
        const isActive = s.state === 'active' && !s.reducedMotion;
        dotEl.className = 'dot' + (isPaused ? ' is-paused' : '') + (isActive ? ' is-active' : '');
        const fallbackLabel = s.appName
          ? (dict.operatingAppTemplate ? dict.operatingAppTemplate.replace('__APP__', s.appName) : s.appName)
          : '';
        labelEl.textContent = s.statusText || fallbackLabel;

        btnTakeover.hidden = !s.canTakeover;
        btnHandback.hidden = !s.canHandback;
        btnHandback.disabled = Boolean(s.settling);
        btnStop.hidden = !s.canStop;

        const c = s.pendingConfirm;
        if (!c) {
          currentConfirmId = null;
          confirmCard.hidden = true;
          confirmValue.hidden = true;
          confirmPreview.hidden = true;
          confirmPreview.removeAttribute('src');
          return;
        }
        currentConfirmId = c.confirmId;
        confirmCard.hidden = false;
        if (c.actionKind === 'authorize_app') {
          confirmTitle.textContent = dict.confirmTitleAuthorizeApp || '';
          btnAllowOnce.textContent = dict.btnAllowApp || '';
        } else if (c.actionKind === 'send_image') {
          confirmTitle.textContent = dict.confirmTitleSendImage || '';
          btnAllowOnce.textContent = dict.btnAllowOnce || '';
        } else {
          confirmTitle.textContent = dict.confirmTitleWindowAction || '';
          btnAllowOnce.textContent = dict.btnAllowOnce || '';
        }
        confirmApp.textContent = c.appName || '';
        confirmDetail.textContent = [c.controlLabel, c.actionLabel].filter(Boolean).join(' · ');

        if (c.proposedValue) {
          confirmValue.hidden = false;
          confirmValue.textContent = c.proposedValue;
        } else {
          confirmValue.hidden = true;
          confirmValue.textContent = '';
        }

        if (c.previewImageDataUrl && /^data:image\\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(c.previewImageDataUrl)) {
          confirmPreview.hidden = false;
          confirmPreview.src = c.previewImageDataUrl;
        } else {
          confirmPreview.hidden = true;
          confirmPreview.removeAttribute('src');
        }
      });
    }
  </script>
</body>
</html>`;
}
