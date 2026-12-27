/**
 * `[Main]` 通用辅助窗口标记注册表（统一隔离电脑控制浮窗与插件独立窗口生命周期）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，用于替代原分散于 `control-window.ts` 的单一标记集合，
 * 使 `broadcastToWindows`、`registerAppLifecycle` 与 `QuitGuardController` 能精准识别以下四类辅助窗口：
 * - `'computer'`：本机电脑控制透明景深光幕与非激活控制浮窗（`design/0062`）；
 * - `'plugin-panel'`：开放插件独立可拉伸可聚焦面板窗口（`design/0091`）；
 * - `'plugin-overlay'`：开放插件无边框全透明悬浮挂件窗（`design/0091`）；
 * - `'plugin-popover'`：开放插件独立无头次级弹出卡窗口（`design/0057`、`design/0091`）。
 *
 * @packageDocumentation
 */

import { BrowserWindow } from 'electron';

// ==============================
// 导出辅助窗口分类与注册查询接口
// ==============================

/** 主进程受管辅助窗口的分类标识。 */
export type AuxiliaryWindowKind =
  | 'computer'
  | 'plugin-panel'
  | 'plugin-overlay'
  | 'plugin-popover';

const VALID_KINDS: ReadonlySet<AuxiliaryWindowKind> = new Set([
  'computer',
  'plugin-panel',
  'plugin-overlay',
  'plugin-popover',
]);

const auxiliaryWindowKinds = new WeakMap<BrowserWindow, AuxiliaryWindowKind>();

interface AuxiliaryMarkedWindow {
  __verdorAuxiliary?: boolean;
  __verdorAuxiliaryKind?: AuxiliaryWindowKind;
}

/**
 * 将指定 `BrowserWindow` 标记为指定类别的受管辅助窗口。
 *
 * @param win - 待标记的 Electron 窗口实例
 * @param kind - 辅助窗口类别
 */
export function markAuxiliaryWindow(win: BrowserWindow, kind: AuxiliaryWindowKind): void {
  auxiliaryWindowKinds.set(win, kind);
  try {
    const tagged = win as unknown as AuxiliaryMarkedWindow;
    tagged.__verdorAuxiliary = true;
    tagged.__verdorAuxiliaryKind = kind;
  } catch {
    // 忽略只读或冻结的模拟窗口对象
  }
}

/**
 * 查询指定窗口的辅助窗口类别；若为主工作台窗口或未知对象则返回 `null`。
 *
 * @param win - 待检测的窗口实例
 * @returns 对应的 {@link AuxiliaryWindowKind}，非辅助窗口返回 `null`
 */
export function getAuxiliaryWindowKind(
  win: BrowserWindow | null | undefined,
): AuxiliaryWindowKind | null {
  if (!win) return null;
  const fromMap = auxiliaryWindowKinds.get(win);
  if (fromMap) return fromMap;
  const tagged = win as unknown as AuxiliaryMarkedWindow;
  if (tagged.__verdorAuxiliaryKind && VALID_KINDS.has(tagged.__verdorAuxiliaryKind)) {
    return tagged.__verdorAuxiliaryKind;
  }
  if (tagged.__verdorAuxiliary === true) {
    // 向后兼容直接设置历史布尔标记 __verdorAuxiliary 的测试桩
    return 'computer';
  }
  return null;
}

/**
 * 判断指定窗口是否为任意类型的辅助窗口（跳过主窗口高频广播与主窗口计数）。
 */
export function isAuxiliaryWindow(win: BrowserWindow | null | undefined): boolean {
  return getAuxiliaryWindowKind(win) !== null;
}

/**
 * 判断指定窗口是否为某特定类别的辅助窗口。
 */
export function isAuxiliaryWindowOfKind(
  win: BrowserWindow | null | undefined,
  kind: AuxiliaryWindowKind,
): boolean {
  return getAuxiliaryWindowKind(win) === kind;
}

/**
 * 判断指定窗口是否属于插件独立窗口族（`plugin-panel` / `plugin-overlay` / `plugin-popover`）。
 */
export function isPluginAuxiliaryWindow(win: BrowserWindow | null | undefined): boolean {
  const kind = getAuxiliaryWindowKind(win);
  return kind === 'plugin-panel' || kind === 'plugin-overlay' || kind === 'plugin-popover';
}

/**
 * 查找当前处于可见、未最小化且持有输入焦点的 `plugin-panel` 辅助窗口。
 *
 * @remarks
 * 供 `QuitGuardController.hasVisibleWindow()` 与防误退提示单播使用：
 * 当主工作台已最小化或隐藏至托盘而用户在副屏独立插件面板中打字时，单次 `⌘Q` / `Ctrl+Q`
 * 仍会触发防误退保护并将提示推送至当前聚焦面板，杜绝意外秒退（`design/0091`）。
 */
export function getFocusedAuxiliaryPanelWindow(): BrowserWindow | null {
  if (typeof BrowserWindow?.getAllWindows !== 'function') {
    return null;
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (getAuxiliaryWindowKind(win) !== 'plugin-panel') continue;
    if (win.isDestroyed()) continue;
    const visible = typeof win.isVisible === 'function' ? win.isVisible() : true;
    const minimized = typeof win.isMinimized === 'function' ? win.isMinimized() : false;
    const focused = typeof win.isFocused === 'function' ? win.isFocused() : false;
    if (visible && !minimized && focused) {
      return win;
    }
  }
  return null;
}

/**
 * 判断当前是否存在可见且聚焦的 `plugin-panel` 独立插件面板窗口。
 */
export function hasFocusedAuxiliaryPanelWindow(): boolean {
  return getFocusedAuxiliaryPanelWindow() !== null;
}
