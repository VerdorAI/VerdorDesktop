/**
 * `[Renderer]` 右侧协作面板纯计算辅助模块（自适应宽度、分栏几何、Keep-Alive 键值、瞬态模糊判定与页签拖放落区）。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0063` 与 `spec/0008`；保持无 DOM / 无 React 状态的纯函数实现，
 * 供 {@link RightSideStack}、{@link RightSideCard} 与单元测试直接复用。
 */

import type { RightSideFsViewMode } from '@shared/types/index';
import {
  RIGHT_MIN_WIDTH,
  computePluginDefaultSheetWidth,
  computeSheetMaxWidth,
  resolveEffectiveRightBaseWidth,
  type RightPaneState,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';

// ==============================
// 导出常量与公共类型定义
// ==============================

/**
 * 触发“点击外部自动收起 Sheet”（`mousedown`）时的豁免选择器列表。
 *
 * @remarks
 * 避免拖拽调宽手柄、跨栏触发打开 Diff/文件、命令面板、弹窗、弹出菜单、
 * 链接悬浮预览卡、右键菜单、Base UI Portal 或 Toast 提示框在交互时意外收起当前 Sheet。
 */
export const OUTSIDE_COLLAPSE_EXEMPT_SELECTORS = [
  '[data-pane-resize]',                // 卡片左缘双模式宽度拖拽手柄
  '[data-open-diff]',                  // 跨栏打开 Git Diff 的触发器
  '[data-open-file]',                  // 跨栏打开文件预览的触发器
  '[data-open-browser]',               // 跨栏在右侧浏览器打开网页的触发器
  '.thread-link',                      // 对话流内嵌链接触发器
  '[data-slot="command-palette"]',     // 全局命令面板浮层
  '[role="dialog"]',                   // 对话框与模态弹窗
  '[role="menu"]',                     // 上下文或下拉菜单
  '[data-radix-popper-content-wrapper]', // Radix Popover 浮层包装节点
  '[data-toast-viewport]',             // 全局 Toast 通知队列容器
  '[data-link-hover-card]',            // 链接悬停预览卡
  '[data-link-context-menu]',          // 链接上下文菜单
  '[data-base-ui-portal]',             // Base UI Portal 挂载容器
] as const;

/**
 * 右侧卡片用于判断是否触发分层瞬时高斯模糊的状态快照。
 */
export interface RightBlurTransitionSnapshot {
  /** Sheet 详情浮层是否处于展开状态。 */
  readonly sheetOpen: boolean;

  /** 是否处于大屏拖拽加宽后的内嵌直显双栏态。 */
  readonly inlineDetail?: boolean;

  /** 当前有效激活标签页标识（含内置模块、插件标签或 `null` 启动台）。 */
  readonly activeTab: RightSideTabId | null;

  /** 文件系统模块的当前查看模式（源码 / Diff / 渲染，兼容旧值 `'content'`）。 */
  readonly fsViewMode: RightSideFsViewMode;

  /** 当前选中的工作区相对路径或插件视图标识；未选中时为 `null`。 */
  readonly selectedItemPath: string | null;
}

/**
 * 计算右侧卡片实时像素宽度与自适应上限所需的输入参数。
 */
export interface ComputeRightCardWidthParams {
  /** 当前浏览器或桌面窗口视口总宽度（像素）。 */
  readonly viewportWidth: number;

  /** 左侧导航栏是否处于展开状态。 */
  readonly sidebarOpen: boolean;

  /** 左侧导航栏当前宽度（像素）。 */
  readonly sidebarWidth: number;

  /** 右侧面板基础状态下的用户设定宽度（像素）。 */
  readonly rightBaseWidth: number;

  /** 当前面板是否已展开详情 Sheet。 */
  readonly sheetOpen: boolean;

  /** 用户手动拖拽左缘记录的自定义 Sheet 宽度；未拖拽自定义时为 `null`。 */
  readonly customSheetWidth: number | null;

  /** 当激活标签页为 `ui.right_side@v1` 插件槽位时传入其注册元信息。 */
  readonly activePluginSlot?: RightSidePluginSlot | null;
}

/**
 * 单个右侧卡片在分栏或全高态下的纵向定位与层级几何信息。
 */
export interface PaneVerticalGeometry {
  /** CSS `top` 定位值（如 `'0px'` 或 `'calc(52% + 5px)'`）。 */
  readonly top: string;

  /** CSS `height` 计算表达式（如 `'100%'` 或 `'calc(52% - 5px)'`）。 */
  readonly height: string;

  /** 卡片堆叠层级（Sheet 展开态提升至 `25`，常规态为 `20`）。 */
  readonly zIndex: number;
}

/**
 * 右侧面板页签拖拽时的目标落区判定结果。
 *
 * @internal
 */
export type RightTabDropTarget =
  | { readonly kind: 'split-bottom' }
  | { readonly kind: 'move-pane'; readonly targetPaneIdx: 0 | 1; readonly insertIndex?: number }
  | { readonly kind: 'reorder'; readonly paneIdx: 0 | 1; readonly insertIndex: number };

/**
 * 单个页签元素的横向边界快照，用于计算同栏拖拽重排插入位置。
 *
 * @internal
 */
export interface RightTabRectSnapshot {
  readonly index: number;
  readonly left: number;
  readonly right: number;
  readonly tabId: RightSideTabId;
}

/**
 * 矩形几何快照，用于无 DOM 依赖地测试拖拽命中逻辑。
 *
 * @internal
 */
export interface RightBoxRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/**
 * {@link resolveRightTabDropTarget} 的输入几何上下文。
 *
 * @internal
 */
export interface ResolveRightTabDropTargetParams {
  readonly clientX: number;
  readonly clientY: number;
  readonly fromPaneIdx: 0 | 1;
  readonly sourceTabCount: number;
  readonly rightSplit: boolean;
  readonly stackRect: RightBoxRect | null;
  readonly paneRects: readonly [RightBoxRect | null, RightBoxRect | null];
  readonly tablistRects: readonly [RightBoxRect | null, RightBoxRect | null];
  readonly tabsByPane: readonly [readonly RightTabRectSnapshot[], readonly RightTabRectSnapshot[]];
}

// ==============================
// 私有类型与内部辅助结构
// ==============================

// 兼容 DOM Element 与文本节点父级查找的最小事件目标结构
interface ClosestCapableTarget {
  closest?: (selector: string) => unknown; // 向上匹配指定 CSS 选择器
  parentElement?: ClosestCapableTarget | null; // 文本节点回溯父元素引用
}

// ==============================
// 导出纯函数工具
// ==============================

/**
 * 判断指针事件目标是否属于“外部点击收起 Sheet”的豁免交互区域。
 *
 * @param target - 原始 `MouseEvent.target`，允许为 `null` 或非元素节点
 * @returns 命中任一 {@link OUTSIDE_COLLAPSE_EXEMPT_SELECTORS} 选择器时返回 `true`
 */
export function isOutsideCollapseExemptTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const candidate = target as ClosestCapableTarget;
  const element =
    typeof candidate.closest === 'function'
      ? candidate
      : candidate.parentElement && typeof candidate.parentElement.closest === 'function'
        ? candidate.parentElement
        : null;

  if (!element || typeof element.closest !== 'function') {
    return false;
  }

  for (const selector of OUTSIDE_COLLAPSE_EXEMPT_SELECTORS) {
    if (element.closest(selector)) {
      return true;
    }
  }
  return false;
}

/**
 * 判断右侧卡片主体是否需要播放 `<= 3.5px` 整卡瞬时高斯模糊过渡。
 *
 * @remarks
 * 仅在以下状态切换时返回 `true`：
 * - Sheet 展开或收起（`sheetOpen` 变化）；
 * - 标签页切换（`activeTab` 变化，含插件标签及进出启动台 `null`）；
 * - 文件系统预览模式切换（`fsViewMode` 在 `content` 与 `diff` 之间切换）。
 *
 * 当 Sheet 保持展开且仅 `selectedItemPath` 改变时严格返回 `false`，避免右侧列表产生视觉闪烁。
 *
 * @param prev - 上一次渲染状态快照；首次挂载时为 `null`
 * @param next - 当前渲染状态快照
 * @returns 是否触发整卡主体瞬时高斯模糊过渡
 */
export function shouldTriggerBlurTransition(
  prev: RightBlurTransitionSnapshot | null,
  next: RightBlurTransitionSnapshot,
): boolean {
  if (!prev) {
    return false;
  }
  if (prev.sheetOpen !== next.sheetOpen) {
    return true;
  }
  if (prev.activeTab !== next.activeTab) {
    return true;
  }
  if (prev.fsViewMode !== next.fsViewMode) {
    return true;
  }
  return false;
}

/**
 * 判断已展开的 Sheet 是否需要播放分层局部高斯模糊过渡（仅限标题栏与左侧详情区）。
 *
 * @remarks
 * 当 Sheet 维持展开且仅切换选中项（`selectedItemPath` 变化）时触发：
 * - 顶栏文件名/路径播放命令式瞬态模糊（自顶向下 `<= 2.5px`）；
 * - 左侧详情主体播放命令式瞬态模糊（`<= 3px`）；
 * - 右侧锚定列表保持完全静止，实现零闪烁切换体验。
 *
 * @param prev - 上一次渲染状态快照；首次挂载时为 `null`
 * @param next - 当前渲染状态快照
 * @returns 是否触发 Sheet 局部内容瞬时高斯模糊过渡
 */
export function shouldTriggerSheetItemContentBlur(
  prev: RightBlurTransitionSnapshot | null,
  next: RightBlurTransitionSnapshot,
): boolean {
  if (!prev) {
    return false;
  }
  const staysOverlayOpen = prev.sheetOpen && next.sheetOpen;
  const staysInlineDetail = Boolean(prev.inlineDetail) && Boolean(next.inlineDetail);
  return (
    (staysOverlayOpen || staysInlineDetail) &&
    prev.activeTab === next.activeTab &&
    prev.fsViewMode === next.fsViewMode &&
    prev.selectedItemPath !== next.selectedItemPath
  );
}

/**
 * 将工作区相对路径或项目条目标识拆分为文件名与父级目录路径，用于分层 Sheet 顶栏展示。
 *
 * @remarks
 * 自动将 Windows 反斜杠 `\` 规范化为 `/`，并剥离末尾多余斜杠。
 *
 * @param itemPath - 选中条目的路径字符串；为空或 `null` 时返回空字段
 * @returns 包含 `fileName`（末段名称）与 `dirPath`（父目录路径，无目录时为空字符串）的对象
 */
export function splitSheetItemPath(itemPath: string | null): {
  fileName: string;
  dirPath: string;
} {
  if (!itemPath) {
    return { fileName: '', dirPath: '' };
  }
  const normalized = itemPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash < 0) {
    return { fileName: normalized, dirPath: '' };
  }
  return {
    fileName: normalized.slice(lastSlash + 1),
    dirPath: normalized.slice(0, lastSlash),
  };
}

/**
 * 计算右侧卡片当前实际渲染宽度及 3/4 屏自适应最大 Sheet 宽度上限（`sheetMax`）。
 *
 * @remarks
 * 宽度优先级策略如下：
 * - 基础收起态（`!sheetOpen`）：取 `Math.max(RIGHT_MIN_WIDTH, rightBaseWidth)`；
 * - Sheet 展开态（`sheetOpen`）：
 *   1. 用户手动拖拽记录的 `customSheetWidth` 优先级最高（钳制在 `[RIGHT_MIN_WIDTH, sheetMax]`）；
 *   2. 其次为已注册插件槽位的默认比例宽度（区间 `[0.45, 0.80]` 且不超出 `sheetMax`）；
 *   3. 内置模块（`git` / `files`）直接取自适应 `sheetMax`（约 3/4 视口宽度，左侧预留 1/4 安全区）。
 *
 * @param params - 宽度计算所需的视口、侧栏与面板状态参数
 * @returns 包含实际卡片宽度 `cardWidth` 与当前视口 Sheet 上限 `sheetMax`（像素）的对象
 */
export function computeRightCardWidth(params: ComputeRightCardWidthParams): {
  cardWidth: number;
  sheetMax: number;
} {
  const sheetMax = computeSheetMaxWidth(
    params.viewportWidth,
    params.sidebarOpen,
    params.sidebarWidth,
  );
  if (!params.sheetOpen) {
    return {
      cardWidth: resolveEffectiveRightBaseWidth({
        rightBaseWidth: params.rightBaseWidth,
        viewportWidth: params.viewportWidth,
        sidebarOpen: params.sidebarOpen,
        sidebarWidth: params.sidebarWidth,
      }),
      sheetMax,
    };
  }
  if (params.customSheetWidth !== null) {
    return {
      cardWidth: Math.max(
        RIGHT_MIN_WIDTH,
        Math.min(sheetMax, Math.round(params.customSheetWidth)),
      ),
      sheetMax,
    };
  }
  if (params.activePluginSlot) {
    return {
      cardWidth: computePluginDefaultSheetWidth(
        params.viewportWidth,
        params.activePluginSlot.sheet.defaultWidthRatio,
      ),
      sheetMax,
    };
  }
  return { cardWidth: sheetMax, sheetMax };
}

/**
 * 计算两个右侧面板中需要离屏 Keep-Alive 挂载的稳定槽位键列表。
 *
 * @remarks
 * 仅覆盖需要长连接或本地运行时保活的 `terminal` 标签与已打开的 `plugin:*` 标签，
 * 保证在用户切换内置模块标签时不会销毁终端 PTY 或插件宿位实例。
 *
 * @param panes - 上下两个右侧面板的当前状态元组
 * @returns 去重且顺序稳定的 Keep-Alive 槽位键数组（形如 `pane:0:terminal`）
 */
export function computeKeepAliveKeys(
  panes: readonly [RightPaneState, RightPaneState],
): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();

  const pushKey = (key: string) => {
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  };

  for (let idx = 0; idx < panes.length; idx += 1) {
    const pane = panes[idx];
    if (!pane) continue;
    if (pane.openTabs.includes('terminal') || pane.activeTab === 'terminal') {
      pushKey(`pane:${idx}:terminal`);
    }
    if (pane.openTabs.includes('browser') || pane.activeTab === 'browser') {
      pushKey(`pane:${idx}:browser`);
    }
    for (const pluginTabId of pane.openPluginTabs) {
      pushKey(`pane:${idx}:${pluginTabId}`);
    }
    if (pane.activePluginTabId) {
      pushKey(`pane:${idx}:${pane.activePluginTabId}`);
    }
  }

  return keys;
}

/**
 * 计算单个右侧卡片在全高或「上下一分二」模式下的纵向几何定位信息。
 *
 * @remarks
 * 在上下一分二模式下，任一面板展开 Sheet 时均会平滑扩展为全高全浮层
 * （`top: 0px; height: 100%; zIndex: 25`）以覆盖同侧半高兄弟面板。
 *
 * @param params - 包含面板索引、分栏开关、纵向比例及 Sheet 展开态的参数对象
 * @returns 对应卡片的 CSS `top`、`height` 与 `zIndex` 配置
 */
export function computePaneVerticalGeometry(params: {
  readonly paneIdx: 0 | 1;
  readonly rightSplit: boolean;
  readonly splitRatio: number;
  readonly sheetOpen: boolean;
}): PaneVerticalGeometry {
  if (!params.rightSplit || params.sheetOpen) {
    return {
      top: '0px',
      height: '100%',
      zIndex: params.sheetOpen ? 25 : 20,
    };
  }

  const topPercent = Math.round(params.splitRatio * 1000) / 10;
  const bottomPercent = Math.round((1 - params.splitRatio) * 1000) / 10;
  if (params.paneIdx === 0) {
    return {
      top: '0px',
      height: `calc(${topPercent}% - 5px)`,
      zIndex: 20,
    };
  }
  return {
    top: `calc(${topPercent}% + 5px)`,
    height: `calc(${bottomPercent}% - 5px)`,
    zIndex: 20,
  };
}

function isPointInsideRect(
  x: number,
  y: number,
  rect: RightBoxRect | null,
  padX = 0,
  padY = 0,
): boolean {
  if (!rect) return false;
  return (
    x >= rect.left - padX &&
    x <= rect.right + padX &&
    y >= rect.top - padY &&
    y <= rect.bottom + padY
  );
}

function computeTabInsertIndex(
  clientX: number,
  tabs: readonly RightTabRectSnapshot[],
): number {
  for (let i = 0; i < tabs.length; i += 1) {
    const tab = tabs[i];
    const midX = (tab.left + tab.right) / 2;
    if (clientX < midX) {
      return i;
    }
  }
  return tabs.length;
}

/**
 * 根据指针坐标与当前分栏布局解析页签拖拽落区（下半区拆分为上下双栏、跨分栏迁移或同栏重排）。
 *
 * @internal
 */
export function resolveRightTabDropTarget(
  params: ResolveRightTabDropTargetParams,
): RightTabDropTarget | null {
  const {
    clientX,
    clientY,
    fromPaneIdx,
    sourceTabCount,
    rightSplit,
    stackRect,
    paneRects,
    tablistRects,
    tabsByPane,
  } = params;

  if (!stackRect || !isPointInsideRect(clientX, clientY, stackRect, 32, 32)) {
    return null;
  }

  const candidatePanes: ReadonlyArray<0 | 1> = rightSplit ? [0, 1] : [0];
  for (const paneIdx of candidatePanes) {
    const listRect = tablistRects[paneIdx];
    if (isPointInsideRect(clientX, clientY, listRect, 12, 10)) {
      const tabs = tabsByPane[paneIdx];
      const insertIndex = computeTabInsertIndex(clientX, tabs);
      if (paneIdx === fromPaneIdx) {
        return tabs.length > 1 ? { kind: 'reorder', paneIdx, insertIndex } : null;
      }
      return { kind: 'move-pane', targetPaneIdx: paneIdx, insertIndex };
    }
  }

  if (!rightSplit) {
    if (fromPaneIdx !== 0 || sourceTabCount < 2 || stackRect.height <= 0) {
      return null;
    }
    const splitThresholdY = stackRect.top + stackRect.height * 0.45;
    if (clientY >= splitThresholdY && clientY <= stackRect.bottom + 32) {
      return { kind: 'split-bottom' };
    }
    return null;
  }

  const otherPaneIdx: 0 | 1 = fromPaneIdx === 0 ? 1 : 0;
  if (isPointInsideRect(clientX, clientY, paneRects[otherPaneIdx], 16, 8)) {
    return { kind: 'move-pane', targetPaneIdx: otherPaneIdx };
  }

  return null;
}
