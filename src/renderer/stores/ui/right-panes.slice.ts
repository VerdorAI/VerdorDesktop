/**
 * `[Renderer]` 右侧浮动容器、1:2 分栏、内置/插件页签与全高互斥 Sheet 动作切片。
 */

import type { StateCreator } from 'zustand';
import type { PluginRegisteredViewDto } from '@shared/types/index';
import {
  deferRightSideActionIfBlocked,
  releaseConversationEntranceImmediately,
} from '@/app/layout/conversationEntranceGate';
import { activeBoardPane } from './boardVisibility';
import { normalizeBoardLimit, normalizeBoardOrder } from '@shared/board-preferences';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { getVerdorClient } from '@/platform/runtime';
import { EXTERNAL_WORKSPACE_ROOT, sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
import {
  getProjectPathContextSnapshot,
  isValidWorkspaceRelativePath,
  switchSessionActiveMount,
} from '@/stores/workspace/pathResolver';
import {
  MOBILE_BREAKPOINT_PX,
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './constants';
import { clamp, clampRatio, isRightBaseInlineDetail } from './geometry-helpers';
import {
  createDefaultPane,
  getEffectiveActiveTab,
  getRightSideTabPolicy,
  isBuiltInRightSideModule,
  isPluginTabId,
  isSheetAllowedTab,
  normalizeFsViewMode,
  normalizePluginSlot,
  toPersistedRightPanes,
  toPluginTabId,
} from './pane-helpers';
import type {
  PluginTabId,
  RightFileTabEntry,
  RightPaneState,
  RightPluginViewTabEntry,
  RightSidePluginSlot,
  RightSideTabId,
  UiStoreState,
} from './types';
import {
  normalizePluginViewTabIdentity,
  reorderPluginViewTabs,
  sanitizePluginViewTabTitle,
  upsertPluginViewTab,
} from './plugin-view-tabs';

// ==============================
// 文件标签离开前异步脏草稿保护守卫（W1B-TabGuard）
// ==============================

/** 文件标签离开守卫的触发原因：切换标签、关闭标签或未固定预览替换。 */
export type FileTabLeaveReason = 'switch' | 'close' | 'replace-preview';

/**
 * 文件标签关闭、切换或未固定预览替换前调用的守卫回调。
 * 无脏草稿时可同步返回 `true` 以实现零微任务延迟瞬切；有脏草稿时返回 `Promise<boolean>` 等待写盘或用户确认后裁决。
 */
export type FileTabLeaveGuard = (
  root: string,
  path: string,
  reason?: FileTabLeaveReason,
) => boolean | Promise<boolean>;

let fileTabLeaveGuard: FileTabLeaveGuard | null = null;
let activeSessionProbe: (() => boolean) | null = null;
let welcomeManagedProbe: (() => boolean) | null = null;
let rightBaseWidthDirtyDuringDrag = false;
let splitRatioDirtyDuringDrag = false;

/**
 * 清理拖拽期间累计的右侧栏几何脏标志（供 `ui.store.reset()` 复用）。
 */
export function resetRightDragDirtyFlags(): void {
  rightBaseWidthDirtyDuringDrag = false;
  splitRatioDirtyDuringDrag = false;
}

/**
 * 在右侧栏边缘/分栏拖拽松手后，将拖拽期间延迟的宽度或分栏比例合并为单次持久化落盘（BUG 0190）。
 */
export function flushRightDragPersistence(
  state: Pick<UiStoreState, 'rightBaseWidth' | 'splitRatio'>,
): void {
  if (!rightBaseWidthDirtyDuringDrag && !splitRatioDirtyDuringDrag) return;
  const patch: Record<string, unknown> = {};
  if (rightBaseWidthDirtyDuringDrag) {
    rightBaseWidthDirtyDuringDrag = false;
    patch.rightBaseWidth = state.rightBaseWidth;
    patch.inspectorWidth = state.rightBaseWidth;
  }
  if (splitRatioDirtyDuringDrag) {
    splitRatioDirtyDuringDrag = false;
    patch.splitRatio = state.splitRatio;
  }
  persistRightSideFallbackPreferences(patch);
}

/**
 * `openPluginInPane` 0ms 乐观展开时向 `plugin.store` 同步写入乐观头信息的零循环依赖回调契约。
 */
export type OptimisticPluginSheetSink = (
  pluginId: string,
  snapshot: {
    readonly viewId: string;
    readonly title: string;
    readonly subtitle?: string;
    readonly skeletonKind?: string;
  } | null,
) => void;

let optimisticPluginSheetSink: OptimisticPluginSheetSink | null = null;
let nextPluginNavigateNonce = 1;

/**
 * 注册或清除乐观插件 Sheet 快照接收器（由 `plugin.store` 初始化时注入，避免 Store 循环依赖）。
 */
export function registerOptimisticPluginSheetSink(
  sink: OptimisticPluginSheetSink | null,
): void {
  optimisticPluginSheetSink = sink;
}

/**
 * 按统一蓝图匹配规则（精确匹配 → 末尾 `*` 通配前缀 → `{param}` / `{{param}}` 模板 → 旧版分隔符前缀）
 * 校验并解析目标 `viewId` 对应的预注册视图蓝图（`design/0097`）。
 *
 * @remarks
 * 当清单未声明任何 `views[]` 但 `options.rightSideRegister === true` 时，仅放行 `'main'`。
 */
export function matchPluginRegisteredView(
  views: readonly PluginRegisteredViewDto[] | undefined,
  viewId: string,
  options?: { readonly rightSideRegister?: boolean },
): { readonly matched: boolean; readonly view?: PluginRegisteredViewDto } {
  const cleanId = viewId.trim();
  if (!cleanId) return { matched: false };
  const list = views ?? [];
  if (list.length === 0) {
    if (options?.rightSideRegister && cleanId === 'main') {
      return { matched: true };
    }
    return { matched: false };
  }

  // 1. 精确匹配优先
  const exact = list.find((v) => v.viewId.trim() === cleanId);
  if (exact) return { matched: true, view: exact };

  // 2. 末尾 `*` 通配前缀、{param}/{{param}} 模板及旧版分隔符前缀匹配
  for (const v of list) {
    const pattern = v.viewId.trim();
    if (!pattern) continue;
    if (pattern.endsWith('*')) {
      const prefix = pattern.slice(0, -1);
      if (prefix.length > 0 && cleanId.startsWith(prefix) && cleanId.length > prefix.length) {
        return { matched: true, view: v };
      }
      continue;
    }
    if (/\{\{?[^{}]+\}?\}/.test(pattern)) {
      const regexStr =
        '^' +
        pattern
          .split(/(\{\{[^{}]+\}\}|\{[^{}]+\})/)
          .map((seg, idx) =>
            idx % 2 === 1 ? '.+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          )
          .join('') +
        '$';
      try {
        if (new RegExp(regexStr).test(cleanId)) {
          return { matched: true, view: v };
        }
      } catch {
        // 忽略畸形模板模式
      }
      continue;
    }
    // 兼容历史清单中类似 `view_id: "pr-"`（无末尾 `*`）的 sheet 分隔符前缀蓝图
    if (
      v.slot === 'sheet' &&
      (pattern.endsWith('-') || pattern.endsWith(':') || pattern.endsWith('/')) &&
      cleanId.startsWith(pattern) &&
      cleanId.length > pattern.length
    ) {
      return { matched: true, view: v };
    }
  }

  return { matched: false };
}

/**
 * 注册用于判断当前是否处于活跃会话的只读探针（避免循环依赖 `session.store`）。
 *
 * @remarks
 * 当探针返回 `true` 时，右侧栏会话级状态（`rightOpen` / `rightBaseWidth` / `rightSplit` /
 * `splitRatio` / `rightPanes`）交由 `RightSideSessionCoordinator` 写入 Daemon `session_right_sides`，
 * 不再污染本机全局 `desktop-store` 偏好；仅无会话（欢迎页）或探针未注册时写入本机兜底偏好。
 */
export function setRightSideActiveSessionProbe(probe: (() => boolean) | null): void {
  activeSessionProbe = probe;
}

/**
 * 注册用于判断当前是否处于欢迎态协调器内存托管期的只读探针（`design/0102`）。
 *
 * @remarks
 * 欢迎态展开、分栏与标签变更仅驻留节点内存槽，严禁写入本机 `desktop-store` 的 `rightOpen`/`rightPanes`
 * 导致下次冷启动误展开。
 */
export function setRightSideWelcomeManagedProbe(probe: (() => boolean) | null): void {
  welcomeManagedProbe = probe;
}

/** 查询当前是否存在活跃会话（供 `hydrateFromPreferences` 冷启动阻断无会话恢复 `rightOpen: true`）。 */
export function hasActiveRightSideSession(): boolean {
  return Boolean(activeSessionProbe?.());
}

function persistRightSideFallbackPreferences(
  patch: Parameters<ReturnType<typeof getVerdorClient>['updatePreferences']>[0],
): void {
  if (activeSessionProbe?.()) {
    return;
  }
  if (welcomeManagedProbe?.()) {
    const filtered = { ...patch } as Record<string, unknown>;
    delete filtered.rightOpen;
    delete filtered.inspectorOpen;
    delete filtered.rightPanes;
    delete filtered.rightSplit;
    if (Object.keys(filtered).length === 0) {
      return;
    }
    void getVerdorClient()
      .updatePreferences?.(filtered as Parameters<ReturnType<typeof getVerdorClient>['updatePreferences']>[0])
      ?.catch(() => {});
    return;
  }
  void getVerdorClient().updatePreferences?.(patch)?.catch(() => {});
}

/**
 * 注册或清除文件标签离开前的脏草稿保存守卫（供 `workspace.store` 注入，避免循环依赖）。
 */
export function setFileTabLeaveGuard(guard: FileTabLeaveGuard | null): void {
  fileTabLeaveGuard = guard;
}

function checkFileTabLeaveGuard(
  root: string,
  path: string,
  reason: FileTabLeaveReason,
): boolean | Promise<boolean> {
  const cleanRoot = root.trim();
  const cleanPath = path.trim();
  if (!cleanPath || !cleanRoot || cleanRoot === EXTERNAL_WORKSPACE_ROOT) {
    return true;
  }
  if (!fileTabLeaveGuard) {
    return true;
  }
  try {
    const result = fileTabLeaveGuard(cleanRoot, cleanPath, reason);
    if (typeof result === 'boolean') return result;
    return result.catch(() => false);
  } catch {
    return false;
  }
}

function resolveCurrentActiveFileTab(pane: RightPaneState): { root: string; path: string } | null {
  if (pane.activeTab !== 'files' || pane.activePluginTabId || !pane.selectedItemPath) {
    return null;
  }
  const matched = pane.openFileTabs.find(
    (tab) =>
      tab.path === pane.selectedItemPath &&
      (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
  );
  if (matched) {
    if (matched.isExternal || matched.root === EXTERNAL_WORKSPACE_ROOT) return null;
    return { root: matched.root, path: matched.path };
  }
  if (pane.selectedItemRoot && pane.selectedItemRoot !== EXTERNAL_WORKSPACE_ROOT) {
    return { root: pane.selectedItemRoot, path: pane.selectedItemPath };
  }
  return null;
}

// ==============================
// 内部切片类型与构造工厂
// ==============================

// 右侧分栏容器、插件槽位、Sheet 控制及 v1 检查器兼容别名动作集合。
type RightPanesActions = Pick<
  UiStoreState,
  | 'setRightOpen'
  | 'toggleRight'
  | 'setRightBaseWidth'
  | 'setRightSplit'
  | 'toggleRightSplit'
  | 'moveTabToPane'
  | 'reorderTabInPane'
  | 'setSplitRatio'
  | 'setBoardPlacement'
  | 'setFloatingOverlayHeightPct'
  | 'setBoardCardOrder'
  | 'setBoardStatusLimit'
  | 'setFloatingBoardWidthPx'
  | 'setFloatingOverlayCompact'
  | 'toggleBoardVisibility'
  | 'applySessionStartBoard'
  | 'revealBoardForSubagent'
  | 'openModuleInPane'
  | 'closeTabInPane'
  | 'registerRightSidePluginSlot'
  | 'unregisterRightSidePluginSlot'
  | 'openPluginInPane'
  | 'executePluginNavigateTarget'
  | 'closePluginTabInPane'
  | 'requestPluginSheetOpen'
  | 'activatePluginViewTabInPane'
  | 'closePluginViewTabInPane'
  | 'reorderPluginViewTabInPane'
  | 'updatePluginViewTabMetaInPane'
  | 'selectItemForSheet'
  | 'selectFolderInFilesPane'
  | 'openFileTabInPane'
  | 'pinFileTabInPane'
  | 'activateFileTabInPane'
  | 'closeFileTabInPane'
  | 'openFileTabGuarded'
  | 'activateFileTabGuarded'
  | 'closeFileTabGuarded'
  | 'resolveExternalFileTabPath'
  | 'setPaneSheetWidth'
  | 'collapsePaneSheet'
  | 'collapseAllSheets'
  | 'enterFilePreviewMaximize'
  | 'exitFilePreviewMaximize'
  | 'toggleFilePreviewMaximize'
  | 'setPaneFsViewMode'
  | 'setPaneFsFilter'
  | 'setInspectorOpen'
  | 'toggleInspector'
  | 'setInspectorWidth'
>;

function isExternalSelectedItem(
  pane: Pick<RightPaneState, 'selectedItemPath' | 'openFileTabs'>,
): boolean {
  if (!pane.selectedItemPath) return false;
  return pane.openFileTabs.some(
    (tab) =>
      (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) &&
      tab.path === pane.selectedItemPath,
  );
}

/**
 * 判断跨右侧页签切换时是否可沿用当前 `selectedItemPath`。
 *
 * @remarks
 * 仅在同一页签内或同属工作区文件路径语义域（`git` ↔ `files`）切换时保留选中路径；
 * 若当前选中的是仓库外外部临时文件，或带有 `commit:` 前缀的提交历史选中标识，
 * 跨模块切出（尤其是切向 `'files'`）必须清空路径防污染。
 */
function preservesSelectedItemAcrossSwitch(
  prevTab: RightSideTabId | null,
  nextTab: RightSideTabId | null,
  pane?: Pick<RightPaneState, 'selectedItemPath' | 'openFileTabs'>,
): boolean {
  if (!prevTab || !nextTab) return false;
  if (prevTab === nextTab) return true;
  if (pane && isExternalSelectedItem(pane)) {
    return false;
  }
  if (pane?.selectedItemPath?.startsWith('commit:')) {
    return false;
  }
  const isFileDomain = (tab: RightSideTabId) => tab === 'git' || tab === 'files';
  return isFileDomain(prevTab) && isFileDomain(nextTab);
}

// 统一计算页签切换后的 Sheet 展开态与选中路径：
// - 切向 `files` 且未继承选区时，若已有打开文件标签则自动恢复最近/活跃文件，避免切回丢失预览；
// - 切向依赖选中条目的 `sheet-on-select` 模块（插件 / `artifacts` / 无文件 `files`）且无有效选中项时，自动归位 `sheetOpen: false` 防空壳遮罩死态；
// - `sheet-optional`（终端）与 `locked-compact`（看板）默认归位紧凑态；宽屏内嵌直显态恒保持 `sheetOpen: false`。
function resolveSheetStateOnTabSwitch(
  prevTab: RightSideTabId | null,
  nextTab: RightSideTabId | null,
  target: Pick<
    RightPaneState,
    | 'sheetOpen'
    | 'selectedItemPath'
    | 'selectedItemRoot'
    | 'openFileTabs'
    | 'openPluginViewTabs'
    | 'lastActivePluginViewByPlugin'
    | 'fsViewMode'
  >,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>>,
  inlineDetailActive = false,
): {
  sheetOpen: boolean;
  selectedItemPath: string | null;
  selectedItemRoot?: string | null;
  fsViewMode?: RightPaneState['fsViewMode'];
} {
  const allowSheet = isSheetAllowedTab(nextTab, pluginSlots);
  const policy = getRightSideTabPolicy(nextTab, pluginSlots);
  const keepsSelection = preservesSelectedItemAcrossSwitch(prevTab, nextTab, target);
  const leavingExternalFiles =
    prevTab === 'files' && nextTab !== 'files' && isExternalSelectedItem(target);

  const restoredFileTab =
    nextTab === 'files' && !keepsSelection && target.openFileTabs.length > 0
      ? ([...target.openFileTabs]
          .reverse()
          .find((tab) => target.selectedItemRoot && tab.root === target.selectedItemRoot) ??
        target.openFileTabs[target.openFileTabs.length - 1] ??
        null)
      : null;

  const restoredPluginViewId = (() => {
    if (!isPluginTabId(nextTab) || !allowSheet || keepsSelection) return null;
    const pid = nextTab.slice('plugin:'.length);
    const remembered = target.lastActivePluginViewByPlugin?.[pid]?.trim() ?? '';
    if (!remembered || remembered === 'main') return null;
    const openForPlugin = (target.openPluginViewTabs ?? []).filter((tab) => tab.pluginId === pid);
    const rememberedNorm = normalizePluginViewTabIdentity(remembered);
    const matched = openForPlugin.find(
      (tab) =>
        tab.viewId === remembered ||
        (rememberedNorm && tab.entityKey === rememberedNorm.entityKey),
    );
    return matched?.viewId ?? null;
  })();

  const selectedItemPath = allowSheet
    ? keepsSelection
      ? target.selectedItemPath
      : (restoredFileTab?.path ?? restoredPluginViewId ?? null)
    : null;

  const requiresSelectionForSheet =
    nextTab === 'files' ||
    nextTab === 'artifacts' ||
    (isPluginTabId(nextTab) && policy === 'sheet-on-select');

  const sheetOpen = inlineDetailActive
    ? false
    : policy === 'sheet-on-open'
      ? true
      : allowSheet &&
          policy !== 'sheet-optional' &&
          !leavingExternalFiles &&
          (!requiresSelectionForSheet || Boolean(selectedItemPath))
        ? target.sheetOpen
        : false;

  return {
    sheetOpen,
    selectedItemPath,
    ...(restoredFileTab
      ? {
          selectedItemRoot: restoredFileTab.root || null,
          fsViewMode: restoredFileTab.mode,
        }
      : {}),
  };
}

function shouldClearSelectionOnCollapse(pane: RightPaneState): boolean {
  return Boolean(pane.activePluginTabId || getEffectiveActiveTab(pane) === 'artifacts');
}

function clearOptimisticSheetForPane(pane: RightPaneState): void {
  if (!pane.activePluginTabId) return;
  const pluginId = pane.activePluginTabId.slice('plugin:'.length).trim();
  if (pluginId) {
    optimisticPluginSheetSink?.(pluginId, null);
  }
}

let nextTabTransferSeq = 1;

function inferDefaultFileTabMode(filePath: string): 'source' | 'render' {
  return /\.(?:mdx?|svg|png|jpe?g|gif|webp|ico)$/i.test(filePath) ? 'render' : 'source';
}

// 统计分栏内已打开页签总数（内置模块 + 插件槽位）。
function countPaneTabs(pane: RightPaneState): number {
  return pane.openTabs.length + pane.openPluginTabs.length;
}

// 检查指定页签是否存在于目标分栏。
function hasTabInPane(pane: RightPaneState, tabId: RightSideTabId): boolean {
  if (isPluginTabId(tabId)) {
    return pane.openPluginTabs.includes(tabId);
  }
  return pane.openTabs.includes(tabId);
}

// 从分栏中移除指定页签并回退计算下一个激活页签。
function removeTabFromPane(
  pane: RightPaneState,
  tabId: RightSideTabId,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>>,
): RightPaneState {
  const prevTab = getEffectiveActiveTab(pane);
  let openTabs = pane.openTabs;
  let openPluginTabs = pane.openPluginTabs;
  let activeTab = pane.activeTab;
  let activePluginTabId = pane.activePluginTabId;

  if (isPluginTabId(tabId)) {
    const idx = pane.openPluginTabs.indexOf(tabId);
    if (idx === -1) return pane;
    openPluginTabs = pane.openPluginTabs.filter((t) => t !== tabId);
    if (activePluginTabId === tabId) {
      activePluginTabId = openPluginTabs[Math.min(idx, openPluginTabs.length - 1)] ?? null;
      if (!activePluginTabId && activeTab === null) {
        activeTab = openTabs[0] ?? null;
      }
    }
  } else if (isBuiltInRightSideModule(tabId)) {
    const idx = pane.openTabs.indexOf(tabId);
    if (idx === -1) return pane;
    openTabs = pane.openTabs.filter((t) => t !== tabId);
    if (activeTab === tabId && !activePluginTabId) {
      activeTab = openTabs[Math.min(idx, openTabs.length - 1)] ?? null;
      if (activeTab === null && openPluginTabs.length > 0) {
        activePluginTabId = openPluginTabs[0] ?? null;
      }
    }
  }

  const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
  const sheetState = resolveSheetStateOnTabSwitch(prevTab, effectiveTab, pane, pluginSlots, false);
  return {
    ...pane,
    openTabs,
    openPluginTabs,
    activeTab,
    activePluginTabId,
    ...sheetState,
  };
}

// 当处于上下分栏态且关闭后某一面板已无任何页签时，自动结束分栏（若主卡清空则将副卡提升为主卡）。
function resolveCloseTabOutcome(
  prev: UiStoreState,
  paneIdx: 0 | 1,
  nextPane: RightPaneState,
): {
  readonly rightSplit: boolean;
  readonly panes: [RightPaneState, RightPaneState];
  readonly lastTabTransfer?: UiStoreState['lastTabTransfer'];
} {
  if (!prev.rightSplit || countPaneTabs(nextPane) > 0) {
    return {
      rightSplit: prev.rightSplit,
      panes: paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane],
    };
  }

  const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
  const otherPane = prev.panes[otherIdx];
  const collapsedPanes: [RightPaneState, RightPaneState] = [
    otherPane,
    createDefaultPane([], null, otherPane.fsViewMode),
  ];

  if (paneIdx === 0) {
    const seq = nextTabTransferSeq;
    nextTabTransferSeq += 1;
    return {
      rightSplit: false,
      panes: collapsedPanes,
      lastTabTransfer: {
        from: 1,
        to: 0,
        tabId: getEffectiveActiveTab(otherPane) ?? 'git',
        promotedFromSplit: true,
        kind: 'close-collapse',
        seq,
      },
    };
  }

  return {
    rightSplit: false,
    panes: collapsedPanes,
  };
}

// 向目标分栏插入或激活指定页签（迁移期间收敛 Sheet 避免双分栏相互遮挡）。
function insertTabIntoPane(
  pane: RightPaneState,
  tabId: RightSideTabId,
  targetIndex?: number,
): RightPaneState {
  if (isPluginTabId(tabId)) {
    let openPluginTabs = pane.openPluginTabs;
    if (!openPluginTabs.includes(tabId)) {
      const localIndex =
        targetIndex === undefined
          ? openPluginTabs.length
          : clamp(targetIndex - pane.openTabs.length, 0, openPluginTabs.length);
      openPluginTabs = [
        ...openPluginTabs.slice(0, localIndex),
        tabId,
        ...openPluginTabs.slice(localIndex),
      ];
    }
    return {
      ...pane,
      openPluginTabs,
      activePluginTabId: tabId,
      sheetOpen: false,
      selectedItemPath: null,
    };
  }

  let openTabs = pane.openTabs;
  if (!openTabs.includes(tabId)) {
    const insertAt =
      targetIndex === undefined ? openTabs.length : clamp(targetIndex, 0, openTabs.length);
    openTabs = [...openTabs.slice(0, insertAt), tabId, ...openTabs.slice(insertAt)];
  }
  return {
    ...pane,
    openTabs,
    activeTab: tabId,
    activePluginTabId: null,
    sheetOpen: false,
    selectedItemPath: null,
  };
}

/**
 * 构建右侧浮层分栏管理、插件槽位调度及 Sheet 展开互斥逻辑的动作切片。
 *
 * @internal
 */
export const createRightPanesSlice: StateCreator<
  UiStoreState,
  [],
  [],
  RightPanesActions
> = (set, get) => ({
  setRightOpen: (rightOpen) => {
    releaseConversationEntranceImmediately();
    set((prev) => ({
      rightOpen,
      inspectorOpen: rightOpen,
      ...(!rightOpen ? { filePreviewMaximizedPane: null } : {}),
      panes: rightOpen
        ? prev.panes
        : [
            { ...prev.panes[0], sheetOpen: false },
            { ...prev.panes[1], sheetOpen: false },
          ],
    }));
    persistRightSideFallbackPreferences({ rightOpen, inspectorOpen: rightOpen });
  },

  toggleRight: () => {
    releaseConversationEntranceImmediately();
    get().setRightOpen(!get().rightOpen);
  },

  setRightBaseWidth: (width) => {
    const rightBaseWidth = clamp(width, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
    const current = get();
    if (current.rightBaseWidth === rightBaseWidth && current.inspectorWidth === rightBaseWidth) {
      return;
    }
    set((prev) => {
      const inlineActive = isRightBaseInlineDetail({
        rightBaseWidth,
        sidebarOpen: prev.sidebarOpen,
        sidebarWidth: prev.sidebarWidth,
      });
      const shouldClearOverlaySheet =
        inlineActive && (prev.panes[0].sheetOpen || prev.panes[1].sheetOpen);
      return {
        rightBaseWidth,
        inspectorWidth: rightBaseWidth,
        ...(shouldClearOverlaySheet
          ? {
              panes: [
                { ...prev.panes[0], sheetOpen: false },
                { ...prev.panes[1], sheetOpen: false },
              ] as [RightPaneState, RightPaneState],
            }
          : {}),
      };
    });
    if (get().rightDragging) {
      rightBaseWidthDirtyDuringDrag = true;
      return;
    }
    rightBaseWidthDirtyDuringDrag = false;
    persistRightSideFallbackPreferences({ rightBaseWidth, inspectorWidth: rightBaseWidth });
  },

  setRightSplit: (rightSplit) => {
    releaseConversationEntranceImmediately();
    set((prev) => ({
      rightSplit,
      filePreviewMaximizedPane: null,
      panes: [
        { ...prev.panes[0], sheetOpen: false },
        { ...prev.panes[1], sheetOpen: false },
      ],
    }));
    persistRightSideFallbackPreferences({ rightSplit });
  },

  toggleRightSplit: () => {
    releaseConversationEntranceImmediately();
    get().setRightSplit(!get().rightSplit);
  },

  moveTabToPane: (fromPaneIdx, toPaneIdx, tabId, options) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const source = prev.panes[fromPaneIdx];
    if (!hasTabInPane(source, tabId)) {
      return false;
    }

    if (fromPaneIdx === toPaneIdx) {
      if (options?.targetIndex !== undefined) {
        get().reorderTabInPane(fromPaneIdx, tabId, options.targetIndex);
        return true;
      }
      return false;
    }

    const transferSeq = nextTabTransferSeq;
    nextTabTransferSeq += 1;

    // 单面板状态下仅允许在源面板至少有 2 个已打开页签时向下拖出分栏。
    if (!prev.rightSplit) {
      if (!options?.splitIfNeeded || fromPaneIdx !== 0 || toPaneIdx !== 1) {
        return false;
      }
      if (countPaneTabs(source) < 2) {
        return false;
      }
      const movedFileTabs = tabId === 'files' ? source.openFileTabs : [];
      const movedPluginId = isPluginTabId(tabId) ? tabId.slice('plugin:'.length) : '';
      const sourcePluginViewTabs = source.openPluginViewTabs ?? [];
      const movedPluginViewTabs = movedPluginId
        ? sourcePluginViewTabs.filter((item) => item.pluginId === movedPluginId)
        : [];
      const nextSource: RightPaneState = {
        ...removeTabFromPane(source, tabId, prev.rightSidePluginSlots),
        ...(tabId === 'files' ? { openFileTabs: [] } : {}),
        ...(movedPluginId
          ? { openPluginViewTabs: sourcePluginViewTabs.filter((item) => item.pluginId !== movedPluginId) }
          : {}),
        sheetOpen: false,
      };
      const freshTarget: RightPaneState = {
        ...insertTabIntoPane(
          createDefaultPane([], null, source.fsViewMode),
          tabId,
          options.targetIndex,
        ),
        ...(tabId === 'files' ? { openFileTabs: movedFileTabs } : {}),
        ...(movedPluginViewTabs.length > 0 ? { openPluginViewTabs: movedPluginViewTabs } : {}),
      };
      const nextPanes: [RightPaneState, RightPaneState] = [nextSource, freshTarget];

      set({
        rightOpen: true,
        inspectorOpen: true,
        rightSplit: true,
        filePreviewMaximizedPane: null,
        panes: nextPanes,
        lastTabTransfer: {
          from: 0,
          to: 1,
          tabId,
          promotedFromSplit: false,
          seq: transferSeq,
        },
      });
      persistRightSideFallbackPreferences({
        rightOpen: true,
        inspectorOpen: true,
        rightSplit: true,
        rightPanes: toPersistedRightPanes(nextPanes),
      });
      return true;
    }

    const target = prev.panes[toPaneIdx];
    const movedFileTabs = tabId === 'files' ? source.openFileTabs : [];
    const movedPluginId = isPluginTabId(tabId) ? tabId.slice('plugin:'.length) : '';
    const sourcePluginViewTabs = source.openPluginViewTabs ?? [];
    const movedPluginViewTabs = movedPluginId
      ? sourcePluginViewTabs.filter((item) => item.pluginId === movedPluginId)
      : [];
    const nextSource: RightPaneState = {
      ...removeTabFromPane(source, tabId, prev.rightSidePluginSlots),
      ...(tabId === 'files' ? { openFileTabs: [] } : {}),
      ...(movedPluginId
        ? { openPluginViewTabs: sourcePluginViewTabs.filter((item) => item.pluginId !== movedPluginId) }
        : {}),
      sheetOpen: false,
    };
    const insertedTarget = insertTabIntoPane(target, tabId, options?.targetIndex);
    const targetPluginViewTabs = insertedTarget.openPluginViewTabs ?? [];
    const nextTarget: RightPaneState =
      tabId === 'files' && movedFileTabs.length > 0
        ? {
            ...insertedTarget,
            openFileTabs: [
              ...insertedTarget.openFileTabs,
              ...movedFileTabs.filter(
                (item) =>
                  !insertedTarget.openFileTabs.some(
                    (existing) => existing.root === item.root && existing.path === item.path,
                  ),
              ),
            ],
          }
        : movedPluginViewTabs.length > 0
          ? {
              ...insertedTarget,
              openPluginViewTabs: [
                ...targetPluginViewTabs,
                ...movedPluginViewTabs.filter(
                  (item) =>
                    !targetPluginViewTabs.some(
                      (existing) =>
                        existing.pluginId === item.pluginId &&
                        existing.entityKey === item.entityKey,
                    ),
                ),
              ],
            }
          : insertedTarget;

    let nextRightSplit = true;
    let promotedFromSplit = false;
    let nextPanes: [RightPaneState, RightPaneState];

    if (countPaneTabs(nextSource) === 0) {
      nextRightSplit = false;
      promotedFromSplit = fromPaneIdx === 0;
      nextPanes = [nextTarget, createDefaultPane([], null, nextTarget.fsViewMode)];
    } else {
      nextPanes = fromPaneIdx === 0 ? [nextSource, nextTarget] : [nextTarget, nextSource];
    }

    set({
      rightOpen: true,
      inspectorOpen: true,
      rightSplit: nextRightSplit,
      filePreviewMaximizedPane: null,
      panes: nextPanes,
      lastTabTransfer: {
        from: fromPaneIdx,
        to: toPaneIdx,
        tabId,
        promotedFromSplit,
        seq: transferSeq,
      },
    });
    persistRightSideFallbackPreferences({
      rightOpen: true,
      inspectorOpen: true,
      rightSplit: nextRightSplit,
      rightPanes: toPersistedRightPanes(nextPanes),
    });
    return true;
  },

  reorderTabInPane: (paneIdx, tabId, targetIndex) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    let nextPane: RightPaneState | null = null;

    if (isPluginTabId(tabId)) {
      const currentIdx = target.openPluginTabs.indexOf(tabId);
      if (currentIdx === -1 || target.openPluginTabs.length <= 1) return;
      const localTarget = clamp(
        targetIndex - target.openTabs.length,
        0,
        target.openPluginTabs.length - 1,
      );
      if (localTarget === currentIdx) return;
      const reordered = [...target.openPluginTabs];
      reordered.splice(currentIdx, 1);
      reordered.splice(localTarget, 0, tabId);
      nextPane = { ...target, openPluginTabs: reordered };
    } else if (isBuiltInRightSideModule(tabId)) {
      const currentIdx = target.openTabs.indexOf(tabId);
      if (currentIdx === -1 || target.openTabs.length <= 1) return;
      const clampedTarget = clamp(targetIndex, 0, target.openTabs.length - 1);
      if (clampedTarget === currentIdx) return;
      const reordered = [...target.openTabs];
      reordered.splice(currentIdx, 1);
      reordered.splice(clampedTarget, 0, tabId);
      nextPane = { ...target, openTabs: reordered };
    }

    if (!nextPane) return;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
    set({ panes: nextPanes });
    persistRightSideFallbackPreferences({ rightPanes: toPersistedRightPanes(nextPanes) });
  },

  setSplitRatio: (ratio) => {
    const splitRatio = clampRatio(ratio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX);
    if (get().splitRatio === splitRatio) return;
    set({ splitRatio });
    if (get().rightDragging) {
      splitRatioDirtyDuringDrag = true;
      return;
    }
    splitRatioDirtyDuringDrag = false;
    persistRightSideFallbackPreferences({ splitRatio });
  },

  setBoardPlacement: (boardPlacement) => {
    set({ boardPlacement, floatingBoardVisible: true, floatingOverlayCompact: false });
    void getVerdorClient()
      .updatePreferences({ boardPlacement })
      .catch(() => {});
  },

  setFloatingOverlayHeightPct: (pct) => {
    const floatingOverlayHeightPct = clamp(pct, 20, 85);
    set({ floatingOverlayHeightPct });
    void getVerdorClient()
      .updatePreferences({ floatingOverlayHeightPct })
      .catch(() => {});
  },

  setBoardCardOrder: (order) => {
    const boardCardOrder = normalizeBoardOrder(order);
    set({ boardCardOrder });
    void getVerdorClient().updatePreferences({ boardCardOrder }).catch(() => {});
  },

  setBoardStatusLimit: (limit) => {
    const boardStatusLimit = normalizeBoardLimit(limit);
    set({ boardStatusLimit });
    void getVerdorClient().updatePreferences({ boardStatusLimit }).catch(() => {});
  },

  setFloatingBoardWidthPx: (widthPx) => {
    const floatingBoardWidthPx = Math.round(clamp(widthPx, 300, 520));
    set({ floatingBoardWidthPx });
    void getVerdorClient()
      .updatePreferences({ floatingBoardWidthPx })
      .catch(() => {});
  },

  setFloatingOverlayCompact: (floatingOverlayCompact) => {
    set({ floatingOverlayCompact });
  },

  toggleBoardVisibility: (floating) => {
    releaseConversationEntranceImmediately();
    const ui = get();
    if (floating) {
      set({ floatingBoardVisible: !ui.floatingBoardVisible });
    } else if (activeBoardPane(ui) !== null) {
      ui.setRightOpen(!ui.rightOpen);
    } else {
      ui.openModuleInPane(0, 'board');
    }
  },

  applySessionStartBoard: () => {
    const prev = get();
    set((state) => ({
      floatingBoardVisible: true,
      floatingOverlayCompact: false,
      sessionBoardRevealSeq: state.sessionBoardRevealSeq + 1,
    }));
    if (prev.boardPlacement === 'floating') {
      // 悬浮看板由 FloatingBoardOverlay 独立呈现，收起右侧面板避免旧的「文件系统/Git」在会话启动后自动弹出。
      if (prev.rightOpen) {
        prev.setRightOpen(false);
      }
      return;
    }

    const isMobile =
      typeof window !== 'undefined' &&
      window.innerWidth > 0 &&
      window.innerWidth < MOBILE_BREAKPOINT_PX;
    if (isMobile) {
      return;
    }

    prev.openModuleInPane(activeBoardPane(prev) ?? 0, 'board');
  },

  revealBoardForSubagent: () => {
    // 非用户显式点击的被动自动弹板：严禁击穿对话优先入场门禁，若门禁活跃则顺延至对话动画落稳后执行（P0-6）。
    deferRightSideActionIfBlocked('reveal-subagent-board', () => {
      const prev = get();
      set((state) => ({ subagentRevealSeq: state.subagentRevealSeq + 1 }));

      const isMobile =
        typeof window !== 'undefined' &&
        window.innerWidth > 0 &&
        window.innerWidth < MOBILE_BREAKPOINT_PX;
      if (isMobile) {
        return;
      }

      // 悬浮模式下桌面宽屏由 FloatingBoardOverlay 实时呈现，靠 subagentRevealSeq 展开「智能体」卡即可。
      if (prev.boardPlacement === 'floating') {
        set({ floatingBoardVisible: true, floatingOverlayCompact: false });
        return;
      }

      const pane = activeBoardPane(prev);
      if (!prev.rightOpen || pane === null) prev.openModuleInPane(pane ?? 0, 'board');
    });
  },

  openModuleInPane: (paneIdx, moduleId) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    const openTabs = target.openTabs.includes(moduleId)
      ? target.openTabs
      : [...target.openTabs, moduleId];
    const prevTab = getEffectiveActiveTab(target);
    const sheetState = resolveSheetStateOnTabSwitch(
      prevTab,
      moduleId,
      target,
      prev.rightSidePluginSlots,
      isRightBaseInlineDetail(prev),
    );
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab: moduleId,
      activePluginTabId: null,
      ...sheetState,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({
      rightOpen: true,
      inspectorOpen: true,
      ...(prev.filePreviewMaximizedPane === paneIdx && moduleId !== 'files'
        ? { filePreviewMaximizedPane: null }
        : {}),
      panes: nextPanes,
    });
    persistRightSideFallbackPreferences({
      rightOpen: true,
      inspectorOpen: true,
      rightPanes: toPersistedRightPanes(nextPanes),
    });
  },

  closeTabInPane: (paneIdx, moduleId) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    const idx = target.openTabs.indexOf(moduleId);
    if (idx === -1) return;

    const openTabs = target.openTabs.filter((tab) => tab !== moduleId);
    let activeTab = target.activeTab;
    let activePluginTabId = target.activePluginTabId;
    if (activeTab === moduleId && !activePluginTabId) {
      activeTab = openTabs[Math.min(idx, openTabs.length - 1)] ?? null;
      if (activeTab === null && target.openPluginTabs.length > 0) {
        activePluginTabId = target.openPluginTabs[0] ?? null;
      }
    }
    const prevTab = getEffectiveActiveTab(target);
    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const sheetState = resolveSheetStateOnTabSwitch(
      prevTab,
      effectiveTab,
      target,
      prev.rightSidePluginSlots,
      isRightBaseInlineDetail(prev),
    );
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab,
      activePluginTabId,
      ...(moduleId === 'files' ? { openFileTabs: [] } : {}),
      ...sheetState,
    };
    const outcome = resolveCloseTabOutcome(prev, paneIdx, nextPane);
    const keepMaximize =
      prev.filePreviewMaximizedPane !== null &&
      (prev.filePreviewMaximizedPane === 0 || outcome.rightSplit) &&
      getEffectiveActiveTab(outcome.panes[prev.filePreviewMaximizedPane]) === 'files' &&
      Boolean(outcome.panes[prev.filePreviewMaximizedPane].selectedItemPath);

    set({
      rightSplit: outcome.rightSplit,
      filePreviewMaximizedPane: keepMaximize ? prev.filePreviewMaximizedPane : null,
      panes: outcome.panes,
      ...(outcome.lastTabTransfer ? { lastTabTransfer: outcome.lastTabTransfer } : {}),
    });
    persistRightSideFallbackPreferences({
      rightSplit: outcome.rightSplit,
      rightPanes: toPersistedRightPanes(outcome.panes),
    });
  },

  registerRightSidePluginSlot: (input) => {
    const normalized = normalizePluginSlot(input);
    set((prev) => {
      if (!normalized.register) {
        // 当插件声明 register=false 时，若此前曾注册过则立即从双分栏卸载并回收 Sheet。
        const nextSlots = { ...prev.rightSidePluginSlots };
        delete nextSlots[normalized.tabId];
        return {
          rightSidePluginSlots: nextSlots,
          panes: [
            cleanPluginTabFromPane(prev.panes[0], normalized.tabId),
            cleanPluginTabFromPane(prev.panes[1], normalized.tabId),
          ],
        };
      }
      return {
        rightSidePluginSlots: {
          ...prev.rightSidePluginSlots,
          [normalized.tabId]: normalized,
        },
      };
    });
    return normalized;
  },

  unregisterRightSidePluginSlot: (pluginIdOrTabId) => {
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    set((prev) => {
      if (!(tabId in prev.rightSidePluginSlots)) return prev;
      const nextSlots = { ...prev.rightSidePluginSlots };
      delete nextSlots[tabId];
      return {
        rightSidePluginSlots: nextSlots,
        panes: [
          cleanPluginTabFromPane(prev.panes[0], tabId),
          cleanPluginTabFromPane(prev.panes[1], tabId),
        ],
      };
    });
  },

  openPluginInPane: (paneIdx, pluginIdOrTabId, options) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    const slot = prev.rightSidePluginSlots[tabId];
    if (!slot || !slot.register) {
      return false;
    }

    const target = prev.panes[paneIdx];
    const openPluginTabs = target.openPluginTabs.includes(tabId)
      ? target.openPluginTabs
      : [...target.openPluginTabs, tabId];

    const prevTab = getEffectiveActiveTab(target);
    const inlineActive = isRightBaseInlineDetail(prev);
    const allowPluginSheet = slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
    const baseSheetState = resolveSheetStateOnTabSwitch(
      prevTab,
      tabId,
      target,
      prev.rightSidePluginSlots,
      inlineActive,
    );

    const explicitViewId = options?.viewId?.trim() ?? '';
    const currentActiveEntityKey =
      target.activePluginTabId === tabId && target.selectedItemPath
        ? (normalizePluginViewTabIdentity(target.selectedItemPath)?.entityKey ?? null)
        : null;
    const upsertedViewTab =
      explicitViewId && allowPluginSheet
        ? upsertPluginViewTab(target.openPluginViewTabs ?? [], {
            pluginId: slot.pluginId,
            viewId: explicitViewId,
            title: options?.optimisticTitle,
            subtitle: options?.optimisticSubtitle,
            entityKind: options?.entityKind,
            entityState: options?.entityState,
            canonicalUrl: options?.canonicalUrl,
            targetKey: options?.targetKey,
            slotTitle: slot.title,
            activeEntityKey: currentActiveEntityKey,
          })
        : null;
    const effectiveExplicitViewId = upsertedViewTab?.entityKey
      ? upsertedViewTab.resolvedViewId
      : explicitViewId;
    const nextOpenPluginViewTabs = upsertedViewTab?.entityKey
      ? upsertedViewTab.tabs
      : (target.openPluginViewTabs ?? []);

    const requestedOpenSheet =
      options?.openSheet === true
        ? allowPluginSheet && !inlineActive
        : options?.openSheet === false
          ? false
          : baseSheetState.sheetOpen;
    const resolvedSelectedPath = effectiveExplicitViewId
      ? effectiveExplicitViewId
      : options?.openSheet === false
        ? null
        : options?.openSheet === true && allowPluginSheet
          ? target.selectedItemPath || 'main'
          : baseSheetState.selectedItemPath;

    const nextLastActivePluginView = { ...(target.lastActivePluginViewByPlugin ?? {}) };
    if (options?.openSheet === false) {
      delete nextLastActivePluginView[slot.pluginId];
    } else if (resolvedSelectedPath && resolvedSelectedPath !== 'main') {
      nextLastActivePluginView[slot.pluginId] = resolvedSelectedPath;
    }

    if (options?.openSheet === false) {
      optimisticPluginSheetSink?.(slot.pluginId, null);
    } else if (
      effectiveExplicitViewId ||
      options?.openSheet === true ||
      options?.optimisticTitle !== undefined ||
      options?.optimisticSubtitle !== undefined ||
      options?.skeletonKind !== undefined
    ) {
      const targetViewId = effectiveExplicitViewId || resolvedSelectedPath || 'main';
      const matchedBlueprint = matchPluginRegisteredView(
        slot.registeredViews,
        targetViewId,
        { rightSideRegister: slot.register },
      ).view;
      const title =
        options?.optimisticTitle?.trim() || matchedBlueprint?.title || slot.title;
      const subtitle = options?.optimisticSubtitle?.trim();
      const skeletonKind =
        options?.skeletonKind?.trim() || matchedBlueprint?.skeletonKind || undefined;
      optimisticPluginSheetSink?.(slot.pluginId, {
        viewId: targetViewId,
        title,
        ...(subtitle ? { subtitle } : {}),
        ...(skeletonKind ? { skeletonKind } : {}),
      });
    }

    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      openPluginViewTabs: nextOpenPluginViewTabs,
      lastActivePluginViewByPlugin: nextLastActivePluginView,
      sheetOpen: requestedOpenSheet,
      selectedItemPath: resolvedSelectedPath,
    };

    const shouldCloseOtherSheet =
      requestedOpenSheet ||
      (!inlineActive && slot.sheet.enabled && slot.sheet.policy === 'sheet-on-open');
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      shouldCloseOtherSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;

    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      ...(prev.filePreviewMaximizedPane === paneIdx ? { filePreviewMaximizedPane: null } : {}),
      panes: nextPanes,
    });
    return true;
  },

  executePluginNavigateTarget: (target, paneIdx = 0) => {
    if (!target || (target.module !== 'files' && target.module !== 'git')) {
      return false;
    }
    releaseConversationEntranceImmediately();
    const cleanMountId = (target.mountId ?? '').trim();
    const cleanRelPath = (target.relativePath ?? '').trim();
    if (cleanRelPath !== '' && !isValidWorkspaceRelativePath(cleanRelPath)) {
      return false;
    }

    const projectCtx = getProjectPathContextSnapshot(undefined);
    let resolvedRoot = projectCtx.focusWorkspaceRoot || '';
    if (cleanMountId) {
      const matchedMount = projectCtx.mounts.find(
        (m) => m.mountId === cleanMountId && m.status !== 'detached',
      );
      if (!matchedMount) {
        return false;
      }
      resolvedRoot = sanitizeWorkspaceRpcRoot(
        matchedMount.activeTargetPath || matchedMount.originRootPath,
      );
    }

    const line =
      typeof target.line === 'number' && Number.isFinite(target.line) && target.line > 0
        ? Math.floor(target.line)
        : 0;
    const staged = Boolean(target.staged);
    const nonce = nextPluginNavigateNonce;
    nextPluginNavigateNonce += 1;

    if (target.module === 'files') {
      if (cleanRelPath) {
        get().openFileTabInPane(paneIdx, resolvedRoot, cleanRelPath, {
          ...(line > 0 ? { mode: 'source' } : {}),
        });
      } else {
        get().openModuleInPane(paneIdx, 'files');
      }
    } else {
      get().openModuleInPane(paneIdx, 'git');
      if (cleanRelPath) {
        get().selectItemForSheet(paneIdx, cleanRelPath);
        set((state) => {
          const current = state.panes[paneIdx];
          const updatedPane: RightPaneState = {
            ...current,
            selectedItemRoot: resolvedRoot || null,
          };
          const panes: [RightPaneState, RightPaneState] =
            paneIdx === 0 ? [updatedPane, state.panes[1]] : [state.panes[0], updatedPane];
          return { panes };
        });
      }
    }

    set({
      lastPluginNavigateTarget: {
        module: target.module,
        mountId: cleanMountId,
        relativePath: cleanRelPath,
        line,
        staged,
        resolvedRoot,
        nonce,
      },
    });

    // 异步联动工作区与会话 Store（行号滚动定位、Git staged/changes 筛选与挂载切换），保持零静态循环依赖。
    void Promise.all([
      import('../workspace.store'),
      import('../session.store'),
    ])
      .then(([{ useWorkspaceStore }, { useSessionStore }]) => {
        const wsState = useWorkspaceStore.getState();
        const activeSid = useSessionStore.getState().activeSessionId ?? '';
        if (cleanMountId && activeSid) {
          switchSessionActiveMount(activeSid, cleanMountId);
        }
        const effectiveRoot = resolvedRoot || wsState.workspaceRoot || '';
        if (target.module === 'files') {
          if (cleanRelPath) {
            if (!resolvedRoot && effectiveRoot) {
              get().openFileTabInPane(paneIdx, effectiveRoot, cleanRelPath, {
                ...(line > 0 ? { mode: 'source' } : {}),
              });
            }
            useWorkspaceStore.setState({ selectedFilePath: cleanRelPath });
            if (line >= 1) {
              wsState.requestRevealSourceLine({
                workspaceRoot: effectiveRoot,
                filePath: cleanRelPath,
                line,
              });
            }
          }
        } else {
          useWorkspaceStore.setState({
            gitSubView: 'changes',
            inspectorTab: 'diff',
            selectedDiffStaged: staged,
            diffFilter: staged ? 'staged' : 'all',
            ...(cleanRelPath ? { selectedFilePath: cleanRelPath } : {}),
          });
          if (line >= 1 && cleanRelPath) {
            wsState.requestRevealSourceLine({
              workspaceRoot: effectiveRoot,
              filePath: cleanRelPath,
              line,
            });
          }
        }
      })
      .catch(() => {});

    return true;
  },

  closePluginTabInPane: (paneIdx, pluginIdOrTabId) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    const target = prev.panes[paneIdx];
    const idx = target.openPluginTabs.indexOf(tabId);
    if (idx === -1) return;

    const openPluginTabs = target.openPluginTabs.filter((t) => t !== tabId);
    let activePluginTabId = target.activePluginTabId;
    let activeTab = target.activeTab;

    if (activePluginTabId === tabId) {
      activePluginTabId = openPluginTabs[Math.min(idx, openPluginTabs.length - 1)] ?? null;
      if (!activePluginTabId && activeTab === null) {
        activeTab = target.openTabs[0] ?? null;
      }
    }

    const prevTab = getEffectiveActiveTab(target);
    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const sheetState = resolveSheetStateOnTabSwitch(
      prevTab,
      effectiveTab,
      target,
      prev.rightSidePluginSlots,
      isRightBaseInlineDetail(prev),
    );
    const closedPluginId = tabId.slice('plugin:'.length);
    const nextLastActiveMap = { ...(target.lastActivePluginViewByPlugin ?? {}) };
    delete nextLastActiveMap[closedPluginId];
    const nextPane: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId,
      activeTab,
      openPluginViewTabs: (target.openPluginViewTabs ?? []).filter(
        (item) => item.pluginId !== closedPluginId,
      ),
      lastActivePluginViewByPlugin: nextLastActiveMap,
      ...sheetState,
    };
    const outcome = resolveCloseTabOutcome(prev, paneIdx, nextPane);
    const keepMaximize =
      prev.filePreviewMaximizedPane !== null &&
      (prev.filePreviewMaximizedPane === 0 || outcome.rightSplit) &&
      getEffectiveActiveTab(outcome.panes[prev.filePreviewMaximizedPane]) === 'files' &&
      Boolean(outcome.panes[prev.filePreviewMaximizedPane].selectedItemPath);

    set({
      rightSplit: outcome.rightSplit,
      filePreviewMaximizedPane: keepMaximize ? prev.filePreviewMaximizedPane : null,
      panes: outcome.panes,
      ...(outcome.lastTabTransfer ? { lastTabTransfer: outcome.lastTabTransfer } : {}),
    });
    if (outcome.rightSplit !== prev.rightSplit) {
      persistRightSideFallbackPreferences({
        rightSplit: outcome.rightSplit,
        rightPanes: toPersistedRightPanes(outcome.panes),
      });
    }
  },

  requestPluginSheetOpen: (paneIdx, pluginIdOrTabId, itemPath = null) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    const slot = prev.rightSidePluginSlots[tabId];
    // 遵守 spec/0005 红线：未注册、未启用 Sheet 或策略为 locked-compact 的插件禁止展开 Sheet。
    if (!slot || !slot.register || !slot.sheet.enabled || slot.sheet.policy === 'locked-compact') {
      return false;
    }

    const target = prev.panes[paneIdx];
    const openPluginTabs = target.openPluginTabs.includes(tabId)
      ? target.openPluginTabs
      : [...target.openPluginTabs, tabId];

    const explicitItemPath = itemPath?.trim() ?? '';
    const upsertedViewTab = explicitItemPath
      ? upsertPluginViewTab(target.openPluginViewTabs ?? [], {
          pluginId: slot.pluginId,
          viewId: explicitItemPath,
          slotTitle: slot.title,
        })
      : null;
    const resolvedItemPath = upsertedViewTab?.entityKey
      ? upsertedViewTab.resolvedViewId
      : (itemPath ?? target.selectedItemPath);
    const nextOpenPluginViewTabs = upsertedViewTab?.entityKey
      ? upsertedViewTab.tabs
      : (target.openPluginViewTabs ?? []);

    const openSheet = !isRightBaseInlineDetail(prev);
    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      openPluginViewTabs: nextOpenPluginViewTabs,
      lastActivePluginViewByPlugin:
        resolvedItemPath && resolvedItemPath !== 'main'
          ? { ...(target.lastActivePluginViewByPlugin ?? {}), [slot.pluginId]: resolvedItemPath }
          : target.lastActivePluginViewByPlugin,
      sheetOpen: openSheet,
      selectedItemPath: resolvedItemPath,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      openSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      ...(prev.filePreviewMaximizedPane === paneIdx ? { filePreviewMaximizedPane: null } : {}),
      panes: nextPanes,
    });
    return true;
  },

  activatePluginViewTabInPane: (paneIdx, pluginIdOrTabId, entityKey) => {
    releaseConversationEntranceImmediately();
    const cleanKey = entityKey.trim();
    if (!cleanKey) return false;
    const prev = get();
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    const slot = prev.rightSidePluginSlots[tabId];
    if (!slot || !slot.register || !slot.sheet.enabled || slot.sheet.policy === 'locked-compact') {
      return false;
    }

    const target = prev.panes[paneIdx];
    const found = (target.openPluginViewTabs ?? []).find(
      (item) => item.pluginId === slot.pluginId && item.entityKey === cleanKey,
    );
    if (!found) {
      return false;
    }

    const openPluginTabs = target.openPluginTabs.includes(tabId)
      ? target.openPluginTabs
      : [...target.openPluginTabs, tabId];
    const openSheet = !isRightBaseInlineDetail(prev);

    optimisticPluginSheetSink?.(slot.pluginId, {
      viewId: found.viewId,
      title: found.title || slot.title,
      ...(found.subtitle ? { subtitle: found.subtitle } : {}),
    });

    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      lastActivePluginViewByPlugin: {
        ...(target.lastActivePluginViewByPlugin ?? {}),
        [slot.pluginId]: found.viewId,
      },
      sheetOpen: openSheet,
      selectedItemPath: found.viewId,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      openSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      ...(prev.filePreviewMaximizedPane === paneIdx ? { filePreviewMaximizedPane: null } : {}),
      panes: nextPanes,
    });
    return true;
  },

  closePluginViewTabInPane: (paneIdx, pluginIdOrTabId, entityKey) => {
    releaseConversationEntranceImmediately();
    const cleanKey = entityKey.trim();
    const pluginId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId.slice('plugin:'.length)
      : pluginIdOrTabId.trim();
    if (!cleanKey || !pluginId) return;

    set((prev) => {
      const target = prev.panes[paneIdx];
      const currentTabs = target.openPluginViewTabs ?? [];
      const idx = currentTabs.findIndex(
        (item) => item.pluginId === pluginId && item.entityKey === cleanKey,
      );
      if (idx === -1) return prev;

      const closedTab = currentTabs[idx];
      const nextTabs = currentTabs.filter((_, i) => i !== idx);
      const remainingForPlugin = nextTabs.filter((item) => item.pluginId === pluginId);

      const activePluginId = target.activePluginTabId
        ? target.activePluginTabId.slice('plugin:'.length)
        : '';
      const selectedIdentity = normalizePluginViewTabIdentity(target.selectedItemPath);
      const isClosingSelected =
        activePluginId === pluginId &&
        Boolean(target.selectedItemPath) &&
        (selectedIdentity?.entityKey === cleanKey || target.selectedItemPath === closedTab.viewId);

      let selectedItemPath = target.selectedItemPath;
      let sheetOpen = target.sheetOpen;

      const nextLastActiveMap = { ...(target.lastActivePluginViewByPlugin ?? {}) };
      if (isClosingSelected) {
        if (remainingForPlugin.length > 0) {
          const priorCount = currentTabs
            .slice(0, idx)
            .filter((item) => item.pluginId === pluginId).length;
          const nextTab = remainingForPlugin[Math.min(priorCount, remainingForPlugin.length - 1)];
          selectedItemPath = nextTab.viewId;
          nextLastActiveMap[pluginId] = nextTab.viewId;
          sheetOpen = target.sheetOpen && !isRightBaseInlineDetail(prev);
          const slot = prev.rightSidePluginSlots[toPluginTabId(pluginId)];
          optimisticPluginSheetSink?.(pluginId, {
            viewId: nextTab.viewId,
            title: nextTab.title || slot?.title || pluginId,
            ...(nextTab.subtitle ? { subtitle: nextTab.subtitle } : {}),
          });
        } else {
          selectedItemPath = null;
          delete nextLastActiveMap[pluginId];
          sheetOpen = false;
          optimisticPluginSheetSink?.(pluginId, null);
        }
      } else {
        const remembered = nextLastActiveMap[pluginId];
        if (
          remembered &&
          (remembered === closedTab.viewId ||
            normalizePluginViewTabIdentity(remembered)?.entityKey === cleanKey)
        ) {
          delete nextLastActiveMap[pluginId];
        }
      }

      const nextPane: RightPaneState = {
        ...target,
        openPluginViewTabs: nextTabs,
        lastActivePluginViewByPlugin: nextLastActiveMap,
        selectedItemPath,
        sheetOpen,
      };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  reorderPluginViewTabInPane: (paneIdx, pluginIdOrTabId, entityKey, insertIndex) => {
    releaseConversationEntranceImmediately();
    const cleanKey = entityKey.trim();
    const pluginId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId.slice('plugin:'.length)
      : pluginIdOrTabId.trim();
    if (!cleanKey || !pluginId) return;

    set((prev) => {
      const target = prev.panes[paneIdx];
      const currentTabs = target.openPluginViewTabs ?? [];
      const nextTabs = reorderPluginViewTabs(currentTabs, pluginId, cleanKey, insertIndex);
      if (
        nextTabs.length === currentTabs.length &&
        nextTabs.every((item, idx) => item === currentTabs[idx])
      ) {
        return prev;
      }
      const nextPane: RightPaneState = {
        ...target,
        openPluginViewTabs: nextTabs,
      };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  updatePluginViewTabMetaInPane: (paneIdx, pluginIdOrTabId, viewId, patch) => {
    const pluginId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId.slice('plugin:'.length)
      : pluginIdOrTabId.trim();
    const norm = normalizePluginViewTabIdentity(viewId);
    if (!pluginId || !norm) return;

    set((prev) => {
      const target = prev.panes[paneIdx];
      const currentTabs = target.openPluginViewTabs ?? [];
      const idx = currentTabs.findIndex(
        (item) => item.pluginId === pluginId && item.entityKey === norm.entityKey,
      );
      if (idx === -1) return prev;

      const existing = currentTabs[idx];
      const slot = prev.rightSidePluginSlots[toPluginTabId(pluginId)];
      const cleanTitle =
        patch.title !== undefined
          ? sanitizePluginViewTabTitle(patch.title, norm.refLabel, slot?.title)
          : '';
      const cleanSubtitle = patch.subtitle !== undefined ? patch.subtitle.trim() : '';
      const cleanState =
        patch.entityState !== undefined ? patch.entityState.trim().toLowerCase() : '';
      const cleanKind =
        patch.entityKind !== undefined ? patch.entityKind.trim().toLowerCase() : '';
      const cleanCanonicalUrl = patch.canonicalUrl !== undefined ? patch.canonicalUrl.trim() : '';
      const cleanTargetKey = patch.targetKey !== undefined ? patch.targetKey.trim() : '';

      const nextEntry: RightPluginViewTabEntry = {
        ...existing,
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
        ...(cleanState ? { entityState: cleanState } : {}),
        ...(cleanKind ? { entityKind: cleanKind } : {}),
        ...(cleanCanonicalUrl ? { canonicalUrl: cleanCanonicalUrl } : {}),
        ...(cleanTargetKey ? { targetKey: cleanTargetKey } : {}),
      };
      if (
        nextEntry.title === existing.title &&
        nextEntry.subtitle === existing.subtitle &&
        nextEntry.entityState === existing.entityState &&
        nextEntry.entityKind === existing.entityKind &&
        nextEntry.canonicalUrl === existing.canonicalUrl &&
        nextEntry.targetKey === existing.targetKey
      ) {
        return prev;
      }

      const nextTabs = currentTabs.map((item, i) => (i === idx ? nextEntry : item));
      const nextPane: RightPaneState = {
        ...target,
        openPluginViewTabs: nextTabs,
      };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  selectItemForSheet: (paneIdx, itemPath) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    const effectiveTab = getEffectiveActiveTab(target);
    if (!isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots)) {
      return;
    }
    const openSheet = !isRightBaseInlineDetail(prev);
    const nextTarget: RightPaneState = {
      ...target,
      sheetOpen: openSheet,
      selectedItemPath: itemPath,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    // 1:2 分屏激活时，上下分栏的全高 Sheet 必须严格保持互斥；宽屏内嵌直显态不弹浮层，互不干扰。
    const nextOther: RightPaneState =
      openSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;

    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
  },

  selectFolderInFilesPane: (paneIdx, folderPath) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    const openTabs = target.openTabs.includes('files')
      ? target.openTabs
      : [...target.openTabs, 'files' as const];
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab: 'files',
      activePluginTabId: null,
      sheetOpen: false,
      selectedItemPath: folderPath || null,
      fsFilter: '',
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({
      rightOpen: true,
      inspectorOpen: true,
      ...(prev.filePreviewMaximizedPane === paneIdx ? { filePreviewMaximizedPane: null } : {}),
      panes: nextPanes,
    });
    persistRightSideFallbackPreferences({
      rightOpen: true,
      inspectorOpen: true,
      rightPanes: toPersistedRightPanes(nextPanes),
    });
  },

  openFileTabInPane: (paneIdx, root, path, options) => {
    releaseConversationEntranceImmediately();
    const isExternal = Boolean(options?.isExternal) || root.trim() === EXTERNAL_WORKSPACE_ROOT;
    const cleanRoot = isExternal ? EXTERNAL_WORKSPACE_ROOT : root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return;

    const prev = get();
    const target = prev.panes[paneIdx];
    const existingIdx = target.openFileTabs.findIndex(
      (tab) => tab.root === cleanRoot && tab.path === cleanPath,
    );
    const resolvedMode =
      options?.mode !== undefined
        ? normalizeFsViewMode(options.mode)
        : existingIdx !== -1
          ? target.openFileTabs[existingIdx].mode
          : inferDefaultFileTabMode(cleanPath);

    let nextFileTabs: RightFileTabEntry[];
    if (existingIdx !== -1) {
      nextFileTabs = target.openFileTabs.map((tab, idx) =>
        idx === existingIdx
          ? {
              ...tab,
              pinned: tab.pinned || Boolean(options?.pinned),
              mode: resolvedMode,
              ...(isExternal || tab.isExternal ? { isExternal: true } : {}),
            }
          : tab,
      );
    } else {
      const nextEntry: RightFileTabEntry = {
        root: cleanRoot,
        path: cleanPath,
        pinned: Boolean(options?.pinned),
        mode: resolvedMode,
        ...(isExternal ? { isExternal: true } : {}),
      };
      const previewIdx = target.openFileTabs.findIndex(
        (tab) => tab.root === cleanRoot && !tab.pinned,
      );
      if (previewIdx !== -1) {
        nextFileTabs = target.openFileTabs.map((tab, idx) =>
          idx === previewIdx ? nextEntry : tab,
        );
      } else {
        nextFileTabs = [...target.openFileTabs, nextEntry];
      }
    }

    const openSheet = !isRightBaseInlineDetail(prev);
    const openTabs = target.openTabs.includes('files')
      ? target.openTabs
      : [...target.openTabs, 'files' as const];
    const nextTarget: RightPaneState = {
      ...target,
      openTabs,
      activeTab: 'files',
      activePluginTabId: null,
      openFileTabs: nextFileTabs,
      sheetOpen: openSheet,
      selectedItemPath: cleanPath,
      selectedItemRoot: cleanRoot || null,
      fsViewMode: resolvedMode,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      openSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    const needsPersist =
      !prev.rightOpen ||
      !target.openTabs.includes('files') ||
      target.activeTab !== 'files' ||
      target.activePluginTabId !== null ||
      target.fsViewMode !== resolvedMode;

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
    if (needsPersist) {
      persistRightSideFallbackPreferences({
        rightOpen: true,
        inspectorOpen: true,
        rightPanes: toPersistedRightPanes(nextPanes),
      });
    }
  },

  pinFileTabInPane: (paneIdx, root, path) => {
    releaseConversationEntranceImmediately();
    const cleanRoot = root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return;
    set((prev) => {
      const target = prev.panes[paneIdx];
      let changed = false;
      const openFileTabs = target.openFileTabs.map((tab) => {
        if (tab.root === cleanRoot && tab.path === cleanPath && !tab.pinned) {
          changed = true;
          return { ...tab, pinned: true };
        }
        return tab;
      });
      if (!changed) return prev;
      const nextPane: RightPaneState = { ...target, openFileTabs };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  activateFileTabInPane: (paneIdx, root, path) => {
    releaseConversationEntranceImmediately();
    const cleanRoot = root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return;
    const prev = get();
    const target = prev.panes[paneIdx];
    const found = target.openFileTabs.find(
      (tab) => tab.root === cleanRoot && tab.path === cleanPath,
    );
    if (!found) {
      get().openFileTabInPane(paneIdx, cleanRoot, cleanPath);
      return;
    }
    const openSheet = !isRightBaseInlineDetail(prev);
    const openTabs = target.openTabs.includes('files')
      ? target.openTabs
      : [...target.openTabs, 'files' as const];
    const nextTarget: RightPaneState = {
      ...target,
      openTabs,
      activeTab: 'files',
      activePluginTabId: null,
      sheetOpen: openSheet,
      selectedItemPath: found.path,
      selectedItemRoot: found.root || null,
      fsViewMode: found.mode,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      openSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
  },

  closeFileTabInPane: (paneIdx, root, path, options) => {
    releaseConversationEntranceImmediately();
    const cleanRoot = root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return;
    set((prev) => {
      const target = prev.panes[paneIdx];
      const idx = target.openFileTabs.findIndex(
        (tab) => tab.root === cleanRoot && tab.path === cleanPath,
      );
      if (idx === -1) return prev;

      const isVisibleTab = (tab: RightFileTabEntry): boolean => {
        if (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) return true;
        if (options?.activeRoot !== undefined) {
          return options.activeRoot ? tab.root === options.activeRoot : false;
        }
        if (cleanRoot !== EXTERNAL_WORKSPACE_ROOT) {
          return tab.root === cleanRoot;
        }
        // 未传入 activeRoot 时（单测直接调 Store），仅在工作区仅剩唯一根目录时回退该根，避免误切至非活跃挂载旧标签
        const distinctRoots = new Set(
          target.openFileTabs
            .filter((entry) => !entry.isExternal && entry.root !== EXTERNAL_WORKSPACE_ROOT)
            .map((entry) => entry.root),
        );
        return distinctRoots.size <= 1;
      };

      const openFileTabs = target.openFileTabs.filter((_, i) => i !== idx);
      const remainingInRoot = openFileTabs.filter((tab) => tab.root === cleanRoot);
      const remainingVisible =
        remainingInRoot.length > 0 ? remainingInRoot : openFileTabs.filter(isVisibleTab);

      let selectedItemPath = target.selectedItemPath;
      let selectedItemRoot = target.selectedItemRoot ?? null;
      let fsViewMode = target.fsViewMode;
      let sheetOpen = target.sheetOpen;

      const isClosingSelected =
        target.selectedItemPath === cleanPath &&
        (!target.selectedItemRoot || target.selectedItemRoot === cleanRoot);

      if (isClosingSelected) {
        if (remainingVisible.length > 0) {
          const priorCount =
            remainingInRoot.length > 0
              ? target.openFileTabs.slice(0, idx).filter((tab) => tab.root === cleanRoot).length
              : target.openFileTabs.slice(0, idx).filter(isVisibleTab).length;
          const nextTab = remainingVisible[Math.min(priorCount, remainingVisible.length - 1)];
          selectedItemPath = nextTab.path;
          selectedItemRoot = nextTab.root || null;
          fsViewMode = nextTab.mode;
          sheetOpen = !isRightBaseInlineDetail(prev);
        } else {
          selectedItemPath = null;
          selectedItemRoot = null;
          sheetOpen = false;
        }
      }

      const nextPane: RightPaneState = {
        ...target,
        openFileTabs,
        selectedItemPath,
        selectedItemRoot,
        fsViewMode,
        sheetOpen,
      };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      const shouldExitMax = prev.filePreviewMaximizedPane === paneIdx && !selectedItemPath;
      return {
        panes,
        ...(shouldExitMax ? { filePreviewMaximizedPane: null } : {}),
      };
    });
  },

  openFileTabGuarded: (paneIdx, root, path, options) => {
    const isExternal = Boolean(options?.isExternal) || root.trim() === EXTERNAL_WORKSPACE_ROOT;
    const cleanRoot = isExternal ? EXTERNAL_WORKSPACE_ROOT : root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return Promise.resolve(false);

    const pane = get().panes[paneIdx];
    const existingIdx = pane.openFileTabs.findIndex(
      (tab) => tab.root === cleanRoot && tab.path === cleanPath,
    );
    const outgoingTargets: Array<{ root: string; path: string; reason: FileTabLeaveReason }> = [];
    const enqueueTarget = (
      targetRoot: string,
      targetPath: string,
      reason: FileTabLeaveReason,
    ) => {
      if (!targetRoot || targetRoot === EXTERNAL_WORKSPACE_ROOT || !targetPath) return;
      if (targetRoot === cleanRoot && targetPath === cleanPath) return;
      if (outgoingTargets.some((item) => item.root === targetRoot && item.path === targetPath)) {
        return;
      }
      outgoingTargets.push({ root: targetRoot, path: targetPath, reason });
    };

    if (existingIdx === -1) {
      const outgoingPreview = pane.openFileTabs.find(
        (tab) => tab.root === cleanRoot && !tab.pinned,
      );
      if (outgoingPreview && !outgoingPreview.isExternal) {
        enqueueTarget(outgoingPreview.root, outgoingPreview.path, 'replace-preview');
      }
    }
    const currentActive = resolveCurrentActiveFileTab(pane);
    if (currentActive) {
      enqueueTarget(currentActive.root, currentActive.path, 'switch');
    }

    const pendingChecks: Array<{ index: number; firstResult: boolean | Promise<boolean> }> = [];
    for (let i = 0; i < outgoingTargets.length; i += 1) {
      const target = outgoingTargets[i]!;
      const res = checkFileTabLeaveGuard(target.root, target.path, target.reason);
      if (res === true) continue;
      pendingChecks.push({ index: i, firstResult: res });
      break;
    }

    if (pendingChecks.length === 0) {
      get().openFileTabInPane(paneIdx, root, path, options);
      return Promise.resolve(true);
    }

    return (async () => {
      const start = pendingChecks[0]!;
      const firstAllowed = await start.firstResult;
      if (!firstAllowed) {
        get().pushToast({
          message: String(
            rendererI18n.t('common:fileLeaveGuard.switchFile', {
              lng: getActiveRendererLocale(),
            }),
          ),
          level: 'warning',
          dedupeKey: 'unsaved-file-guard',
        });
        return false;
      }
      for (let i = start.index + 1; i < outgoingTargets.length; i += 1) {
        const target = outgoingTargets[i]!;
        const allowed = await checkFileTabLeaveGuard(target.root, target.path, target.reason);
        if (!allowed) {
          get().pushToast({
            message: String(
              rendererI18n.t('common:fileLeaveGuard.switchFile', {
                lng: getActiveRendererLocale(),
              }),
            ),
            level: 'warning',
            dedupeKey: 'unsaved-file-guard',
          });
          return false;
        }
      }
      get().openFileTabInPane(paneIdx, root, path, options);
      return true;
    })();
  },

  activateFileTabGuarded: (paneIdx, root, path) => {
    const cleanRoot = root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return Promise.resolve(false);

    const pane = get().panes[paneIdx];
    const currentActive = resolveCurrentActiveFileTab(pane);
    if (currentActive && (currentActive.root !== cleanRoot || currentActive.path !== cleanPath)) {
      const res = checkFileTabLeaveGuard(currentActive.root, currentActive.path, 'switch');
      if (res !== true) {
        return Promise.resolve(res).then((allowed) => {
          if (!allowed) {
            get().pushToast({
              message: String(
                rendererI18n.t('common:fileLeaveGuard.switchTab', {
                  lng: getActiveRendererLocale(),
                }),
              ),
              level: 'warning',
              dedupeKey: 'unsaved-file-guard',
            });
            return false;
          }
          get().activateFileTabInPane(paneIdx, cleanRoot, cleanPath);
          return true;
        });
      }
    }

    get().activateFileTabInPane(paneIdx, cleanRoot, cleanPath);
    return Promise.resolve(true);
  },

  closeFileTabGuarded: (paneIdx, root, path, options) => {
    const cleanRoot = root.trim();
    const cleanPath = path.trim();
    if (!cleanPath) return Promise.resolve(false);

    const pane = get().panes[paneIdx];
    const targetTab = pane.openFileTabs.find(
      (tab) => tab.root === cleanRoot && tab.path === cleanPath,
    );
    if (!targetTab) return Promise.resolve(true);

    if (!targetTab.isExternal && targetTab.root !== EXTERNAL_WORKSPACE_ROOT) {
      const res = checkFileTabLeaveGuard(targetTab.root, targetTab.path, 'close');
      if (res !== true) {
        return Promise.resolve(res).then((allowed) => {
          if (!allowed) {
            const isCurrentlyActive =
              pane.activeTab === 'files' &&
              !pane.activePluginTabId &&
              pane.selectedItemPath === targetTab.path &&
              (!pane.selectedItemRoot || pane.selectedItemRoot === targetTab.root);
            if (!isCurrentlyActive) {
              get().activateFileTabInPane(paneIdx, targetTab.root, targetTab.path);
            }
            get().pushToast({
              message: String(
                rendererI18n.t('common:fileLeaveGuard.closeTab', {
                  lng: getActiveRendererLocale(),
                }),
              ),
              level: 'warning',
              dedupeKey: 'unsaved-file-guard',
            });
            return false;
          }
          get().closeFileTabInPane(paneIdx, cleanRoot, cleanPath, options);
          return true;
        });
      }
    }

    get().closeFileTabInPane(paneIdx, cleanRoot, cleanPath, options);
    return Promise.resolve(true);
  },

  resolveExternalFileTabPath: (oldPath, canonicalPath) => {
    const cleanOld = oldPath.trim();
    const cleanCanonical = canonicalPath.trim();
    if (!cleanOld || !cleanCanonical || cleanOld === cleanCanonical) return;
    set((prev) => {
      let changed = false;
      const nextPanes = prev.panes.map((pane) => {
        const isExtTab = (tab: RightFileTabEntry) =>
          (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) && tab.root === EXTERNAL_WORKSPACE_ROOT;
        const oldIdx = pane.openFileTabs.findIndex((tab) => isExtTab(tab) && tab.path === cleanOld);
        const needSelectedUpdate = pane.selectedItemPath === cleanOld;
        if (oldIdx === -1 && !needSelectedUpdate) {
          return pane;
        }
        changed = true;
        let nextTabs = pane.openFileTabs;
        if (oldIdx !== -1) {
          const oldTab = pane.openFileTabs[oldIdx];
          const canonicalIdx = pane.openFileTabs.findIndex(
            (tab) => isExtTab(tab) && tab.path === cleanCanonical,
          );
          if (canonicalIdx !== -1) {
            nextTabs = pane.openFileTabs
              .map((tab, i) =>
                i === canonicalIdx
                  ? {
                      ...tab,
                      pinned: tab.pinned || oldTab.pinned,
                      mode: needSelectedUpdate ? oldTab.mode : tab.mode,
                      isExternal: true,
                    }
                  : tab,
              )
              .filter((_, i) => i !== oldIdx);
          } else {
            nextTabs = pane.openFileTabs.map((tab, i) =>
              i === oldIdx ? { ...tab, path: cleanCanonical, isExternal: true } : tab,
            );
          }
        }
        return {
          ...pane,
          openFileTabs: nextTabs,
          selectedItemPath: needSelectedUpdate ? cleanCanonical : pane.selectedItemPath,
        };
      }) as [RightPaneState, RightPaneState];
      return changed ? { panes: nextPanes } : prev;
    });
  },

  setPaneSheetWidth: (paneIdx, width) => {
    const customSheetWidth =
      width === null ? null : Math.max(RIGHT_MIN_WIDTH, Math.round(width));
    if (get().panes[paneIdx].customSheetWidth === customSheetWidth) return;
    set((prev) => {
      const target = prev.panes[paneIdx];
      const nextPane: RightPaneState = { ...target, customSheetWidth };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  collapsePaneSheet: (paneIdx) => {
    releaseConversationEntranceImmediately();
    clearOptimisticSheetForPane(get().panes[paneIdx]);
    set((prev) => {
      const target = prev.panes[paneIdx];
      const exitMax = prev.filePreviewMaximizedPane === paneIdx;
      const shouldClearSelection = shouldClearSelectionOnCollapse(target);
      const clearInlineDetail = Boolean(
        shouldClearSelection && target.selectedItemPath && !target.sheetOpen,
      );
      if (!target.sheetOpen && !exitMax && !clearInlineDetail) return prev;
      const nextLastActive =
        shouldClearSelection && target.activePluginTabId
          ? (() => {
              const pid = target.activePluginTabId.slice('plugin:'.length);
              const copy = { ...(target.lastActivePluginViewByPlugin ?? {}) };
              delete copy[pid];
              return copy;
            })()
          : target.lastActivePluginViewByPlugin;
      const nextPane: RightPaneState = {
        ...target,
        sheetOpen: false,
        ...(shouldClearSelection ? { selectedItemPath: null } : {}),
        ...(nextLastActive !== target.lastActivePluginViewByPlugin
          ? { lastActivePluginViewByPlugin: nextLastActive }
          : {}),
      };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return {
        panes,
        ...(exitMax ? { filePreviewMaximizedPane: null } : {}),
      };
    });
  },

  collapseAllSheets: () => {
    releaseConversationEntranceImmediately();
    const currentPanes = get().panes;
    clearOptimisticSheetForPane(currentPanes[0]);
    clearOptimisticSheetForPane(currentPanes[1]);
    set((prev) => {
      const clearSel0 = shouldClearSelectionOnCollapse(prev.panes[0]);
      const clearSel1 = shouldClearSelectionOnCollapse(prev.panes[1]);
      const needsClear0 = prev.panes[0].sheetOpen || (clearSel0 && Boolean(prev.panes[0].selectedItemPath));
      const needsClear1 = prev.panes[1].sheetOpen || (clearSel1 && Boolean(prev.panes[1].selectedItemPath));
      if (!needsClear0 && !needsClear1 && prev.filePreviewMaximizedPane === null) {
        return prev;
      }
      const clearPluginLastActive = (pane: RightPaneState, shouldClear: boolean) => {
        if (!shouldClear || !pane.activePluginTabId) return pane.lastActivePluginViewByPlugin;
        const pid = pane.activePluginTabId.slice('plugin:'.length);
        const copy = { ...(pane.lastActivePluginViewByPlugin ?? {}) };
        delete copy[pid];
        return copy;
      };
      return {
        filePreviewMaximizedPane: null,
        panes: [
          {
            ...prev.panes[0],
            sheetOpen: false,
            ...(clearSel0
              ? {
                  selectedItemPath: null,
                  lastActivePluginViewByPlugin: clearPluginLastActive(prev.panes[0], true),
                }
              : {}),
          },
          {
            ...prev.panes[1],
            sheetOpen: false,
            ...(clearSel1
              ? {
                  selectedItemPath: null,
                  lastActivePluginViewByPlugin: clearPluginLastActive(prev.panes[1], true),
                }
              : {}),
          },
        ],
      };
    });
  },

  enterFilePreviewMaximize: (paneIdx) => {
    const prev = get();
    if (!prev.rightOpen) return;
    if (paneIdx === 1 && !prev.rightSplit) return;
    const target = prev.panes[paneIdx];
    if (getEffectiveActiveTab(target) !== 'files' || !target.selectedItemPath) return;
    if (prev.filePreviewMaximizedPane === paneIdx) return;
    set({ filePreviewMaximizedPane: paneIdx });
  },

  exitFilePreviewMaximize: () => {
    if (get().filePreviewMaximizedPane === null) return;
    set({ filePreviewMaximizedPane: null });
  },

  toggleFilePreviewMaximize: (paneIdx) => {
    if (get().filePreviewMaximizedPane === paneIdx) {
      get().exitFilePreviewMaximize();
    } else {
      get().enterFilePreviewMaximize(paneIdx);
    }
  },

  setPaneFsViewMode: (paneIdx, mode) => {
    releaseConversationEntranceImmediately();
    const prev = get();
    const target = prev.panes[paneIdx];
    const normalizedMode = normalizeFsViewMode(mode);
    const activeTab = getEffectiveActiveTab(target);
    const openFileTabs =
      activeTab === 'files' && target.selectedItemPath
        ? target.openFileTabs.map((tab) =>
            tab.path === target.selectedItemPath ? { ...tab, mode: normalizedMode } : tab,
          )
        : target.openFileTabs;
    const nextPane: RightPaneState = {
      ...target,
      fsViewMode: normalizedMode,
      openFileTabs,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
    set({ panes: nextPanes });
    persistRightSideFallbackPreferences({ rightPanes: toPersistedRightPanes(nextPanes) });
  },

  setPaneFsFilter: (paneIdx, filter) => {
    releaseConversationEntranceImmediately();
    set((prev) => {
      const target = prev.panes[paneIdx];
      const nextPane: RightPaneState = { ...target, fsFilter: filter };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  setInspectorOpen: (open) => {
    get().setRightOpen(open);
  },

  toggleInspector: () => {
    get().toggleRight();
  },

  setInspectorWidth: (width) => {
    get().setRightBaseWidth(width);
  },
});

// ==============================
// 私有分栏清理辅助函数
// ==============================

// 从指定分栏移除已注销或取消注册的插件页签，并按索引安全回退激活态。
function cleanPluginTabFromPane(pane: RightPaneState, tabId: PluginTabId): RightPaneState {
  const openPluginTabs = pane.openPluginTabs.filter((t) => t !== tabId);
  const removedPluginId = tabId.slice('plugin:'.length);
  const wasActive = pane.activePluginTabId === tabId;
  const activePluginTabId = wasActive ? (openPluginTabs[0] ?? null) : pane.activePluginTabId;
  const activeTab =
    wasActive && !activePluginTabId ? (pane.openTabs[0] ?? null) : pane.activeTab;
  const nextLastActive = { ...(pane.lastActivePluginViewByPlugin ?? {}) };
  delete nextLastActive[removedPluginId];
  return {
    ...pane,
    openPluginTabs,
    activePluginTabId,
    activeTab,
    openPluginViewTabs: (pane.openPluginViewTabs ?? []).filter(
      (item) => item.pluginId !== removedPluginId,
    ),
    lastActivePluginViewByPlugin: nextLastActive,
    sheetOpen: wasActive ? false : pane.sheetOpen,
    selectedItemPath: wasActive ? null : pane.selectedItemPath,
  };
}
