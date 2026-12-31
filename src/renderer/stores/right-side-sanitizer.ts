/**
 * `[Renderer]` 会话级 Right Side 默认模板生成与跨会话兼容净化引擎（`design/0063 §1–§2`）。
 *
 * @remarks
 * 本模块仅包含确定性纯函数，无任何 Store 写入、网络或 DOM 副作用：
 * - {@link createDefaultSessionRightSide}：为从未落盘的新对话、自由对话与历史存量会话按形态生成干净初始态；
 * - {@link sanitizeSessionRightSide}：在切会话、挂载拓扑变更、插件卸载或归档切换时执行 7 条确定性净化规则，
 *   剔除孤儿路径与失效引用，保证零报错弹窗、零白屏与跨会话零串味。
 */

import {
  MAX_PERSISTED_BROWSER_TABS_PER_PANE,
  MAX_PERSISTED_FILE_TABS_PER_PANE,
  MAX_PERSISTED_FS_FILTER_BYTES,
  isPersistableBrowserFaviconUrl,
  isPersistableBrowserUrl,
  type PersistedBrowserPaneState,
  type PersistedBrowserTabEntry,
  type PersistedRightFileTabEntry,
  type PersistedRightPluginViewTabEntry,
  type PersistedSessionRightPaneState,
  type SessionRightSideStatePayload,
} from '@shared/types/right-side';
import type { BrowserPaneKey, BrowserViewportPreset } from '@shared/types/browser';
import type { RightSideModuleId } from '@shared/types/preferences';
import { EXTERNAL_WORKSPACE_ROOT } from './workspace/helpers';
import {
  RIGHT_BASE_WIDTH_DEFAULT,
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './ui/constants';
import type { BoardPlacement } from './ui/types';

// ==============================
// 导出输入/输出契约
// ==============================

/**
 * 为无历史持久化记录的新会话生成默认 Right Side 载荷所需的最小上下文。
 */
export interface DefaultSessionRightSideContext {
  /** 当前会话是否绑定工作区或存在有效挂载仓（`false` 表示自由无项目对话）。 */
  readonly hasWorkspaceOrMounts: boolean;
  /** 全局实况看板承载形态（内嵌右侧 Tab 或外部悬浮）。 */
  readonly boardPlacement: BoardPlacement;
  /** 可选从本机历史偏好继承的基础宽度回退值（像素）。 */
  readonly fallbackBaseWidth?: number;
  /** 当前会话是否处于已归档只读态。 */
  readonly isArchived?: boolean;
}

/**
 * 执行跨会话兼容净化（{@link sanitizeSessionRightSide}）所需的只读环境快照。
 */
export interface SanitizeSessionRightSideContext {
  /** 当前会话有效的物理工作区根路径集合（`workspaceRoot` 与所有活跃挂载仓根路径）。 */
  readonly validRoots: readonly string[];
  /** 当前会话是否绑定工作区或存在有效挂载仓（`false` 表示自由无项目对话）。 */
  readonly hasWorkspaceOrMounts: boolean;
  /** 当前会话有效的挂载仓 ID 列表（已过滤 `detached`）。 */
  readonly validMountIds: readonly string[];
  /** 当前节点已注册且 `register === true` 的插件页签 ID 列表（`plugin:<pluginId>`）。 */
  readonly registeredPluginTabIds: readonly string[];
  /** 插件注册表是否已完成首轮初始化（为 `false` 时暂不裁剪插件页签，防冷启动误删）。 */
  readonly pluginsReady: boolean;
  /** 当前会话/工作区存活的后台终端任务 ID 列表。 */
  readonly validTerminalTaskIds: readonly string[];
  /** 后台终端任务列表是否已完成首轮初始化（为 `false` 时暂不裁剪 `active_task_id`）。 */
  readonly terminalTasksReady: boolean;
  /** 当前会话是否处于已归档只读状态。 */
  readonly isArchived: boolean;
  /** 外部只读文件哨兵根路径标识；缺省为 {@link EXTERNAL_WORKSPACE_ROOT}。 */
  readonly externalRootSentinel?: string;
  /**
   * 当前已连接节点是否宣告支持 `artifacts.v1` 能力位。
   *
   * @remarks
   * 仅当显式为 `false`（已确认连接旧版服务）时裁剪持久化的 `'artifacts'` 标签；
   * 缺省或 `undefined`（尚未握手完成或离线单元测试）时不提前误删。
   */
  readonly artifactsSupported?: boolean;
}

/**
 * 净化引擎返回的规范化载荷与只读降级元信息。
 */
export interface SanitizedSessionRightSideResult {
  /** 净化后的规范持久化载荷（可直接投影至运行时 Store 或序列化落盘）。 */
  readonly payload: SessionRightSideStatePayload;
  /** 净化过程是否修改了输入载荷。 */
  readonly changed: boolean;
  /** 归档只读会话标记：文件系统可写编辑入口应降级为只读查看态。 */
  readonly readOnlyFiles: boolean;
  /** 归档只读会话标记：禁用 AI Browser Use 写入绑定。 */
  readonly browserAutomationDisabled: boolean;
  /** 因插件未注册而被运行时视图剔除的插件页签 ID 列表。 */
  readonly prunedPluginTabIds: readonly `plugin:${string}`[];
  /** 因路径不在有效工作区根集合内而被剔除的孤儿文件标签条数。 */
  readonly prunedFileTabCount: number;
}

// ==============================
// 导出默认模板构造与净化纯函数
// ==============================

/**
 * 为首页欢迎态生成干净的默认空「启动台」Right Side 状态（`design/0102`）。
 *
 * @remarks
 * 冷启动始终默认收起（`right_open: false`）；首次手动展开呈现空白启动台
 * （`open_tabs: []`、`open_plugin_tabs: []`、`active_tab: ''`），零预开噪音。
 */
export function createDefaultWelcomeRightSide(
  fallbackBaseWidth?: number,
): SessionRightSideStatePayload {
  const baseWidth = clampBaseWidth(fallbackBaseWidth ?? RIGHT_BASE_WIDTH_DEFAULT);
  return {
    right_open: false,
    right_base_width: baseWidth,
    right_split: false,
    split_ratio: SPLIT_RATIO_DEFAULT,
    panes: [
      createEmptyPersistedPane({
        open_tabs: [],
        active_tab: '',
        fs_view_mode: 'source',
      }),
      createEmptyPersistedPane(),
    ],
    git: {
      sub_view: 'changes',
      diff_filter: 'all',
      diff_view_mode: 'auto',
    },
    terminal: {
      active_task_id: '',
    },
    workspace_context: {
      active_mount_id: '',
    },
    browser: {
      'pane-0': createEmptyPersistedBrowserPane(),
      'pane-1': createEmptyPersistedBrowserPane(),
    },
  };
}

/**
 * 为尚未落盘的新会话或迁移后的历史存量会话生成干净的默认 Right Side 状态。
 *
 * @remarks
 * - 项目对话（`hasWorkspaceOrMounts === true`）：
 *   - 内嵌看板下：`open_tabs: ['board', 'git', 'files']`、`active_tab: 'board'`、`right_open: true`；
 *   - 悬浮看板下：`open_tabs: ['git', 'files']`、`active_tab: 'git'`、`right_open: false`；
 * - 自由无项目对话（`hasWorkspaceOrMounts === false`）：
 *   - 内嵌看板下：`open_tabs: ['board', 'browser']`、`active_tab: 'board'`、`right_open: true`；
 *   - 悬浮看板下：`open_tabs: ['browser']`、`active_tab: 'browser'`、`right_open: false`；
 *   - 始终保持 `open_file_tabs: []`、`selected_item_path: ''`、`sheet_open: false`。
 */
export function createDefaultSessionRightSide(
  ctx: DefaultSessionRightSideContext,
): SessionRightSideStatePayload {
  const baseWidth = clampBaseWidth(ctx.fallbackBaseWidth ?? RIGHT_BASE_WIDTH_DEFAULT);
  const embedded = ctx.boardPlacement === 'embedded';

  let pane0OpenTabs: readonly RightSideModuleId[];
  let pane0ActiveTab: RightSideModuleId;
  let pane0FsViewMode: 'source' | 'diff' | 'render';
  let rightOpen: boolean;

  if (ctx.hasWorkspaceOrMounts) {
    pane0OpenTabs = embedded ? ['board', 'git', 'files'] : ['git', 'files'];
    pane0ActiveTab = embedded ? 'board' : 'git';
    pane0FsViewMode = 'diff';
    rightOpen = embedded;
  } else {
    pane0OpenTabs = embedded ? ['board', 'browser'] : ['browser'];
    pane0ActiveTab = embedded ? 'board' : 'browser';
    pane0FsViewMode = 'source';
    rightOpen = embedded;
  }

  return {
    right_open: rightOpen,
    right_base_width: baseWidth,
    right_split: false,
    split_ratio: SPLIT_RATIO_DEFAULT,
    panes: [
      createEmptyPersistedPane({
        open_tabs: pane0OpenTabs,
        active_tab: pane0ActiveTab,
        fs_view_mode: pane0FsViewMode,
      }),
      createEmptyPersistedPane(),
    ],
    git: {
      sub_view: 'changes',
      diff_filter: 'all',
      diff_view_mode: 'auto',
    },
    terminal: {
      active_task_id: '',
    },
    workspace_context: {
      active_mount_id: '',
    },
    browser: {
      'pane-0': createEmptyPersistedBrowserPane(),
      'pane-1': createEmptyPersistedBrowserPane(),
    },
  };
}

/**
 * 对原始会话 Right Side 载荷执行 7 条确定性跨会话兼容净化规则（`design/0063 §2`）。
 *
 * @param raw - 待净化的原始或服务端反序列化载荷
 * @param ctx - 当前会话的工作区根、挂载仓、插件注册表、终端任务与归档态上下文
 * @returns 净化后的规范载荷、变更标志与只读/受控降级元信息
 */
export function sanitizeSessionRightSide(
  raw: SessionRightSideStatePayload,
  ctx: SanitizeSessionRightSideContext,
): SanitizedSessionRightSideResult {
  const externalSentinel = ctx.externalRootSentinel ?? EXTERNAL_WORKSPACE_ROOT;
  const validRootSet = new Set<string>();
  for (const root of ctx.validRoots) {
    const normalized = normalizeRootForMatch(root);
    if (normalized) {
      validRootSet.add(normalized);
    }
  }
  const registeredPluginSet = new Set<string>(ctx.registeredPluginTabIds);

  const prunedPluginTabIds: `plugin:${string}`[] = [];
  let prunedFileTabCount = 0;

  const pane0Result = sanitizePane(raw.panes[0], {
    validRootSet,
    hasWorkspaceOrMounts: ctx.hasWorkspaceOrMounts,
    registeredPluginSet,
    pluginsReady: ctx.pluginsReady,
    externalSentinel,
    artifactsSupported: ctx.artifactsSupported,
  });
  prunedPluginTabIds.push(...pane0Result.prunedPluginTabIds);
  prunedFileTabCount += pane0Result.prunedFileTabCount;

  const pane1Result = sanitizePane(raw.panes[1], {
    validRootSet,
    hasWorkspaceOrMounts: ctx.hasWorkspaceOrMounts,
    registeredPluginSet,
    pluginsReady: ctx.pluginsReady,
    externalSentinel,
    artifactsSupported: ctx.artifactsSupported,
  });
  prunedPluginTabIds.push(...pane1Result.prunedPluginTabIds);
  prunedFileTabCount += pane1Result.prunedFileTabCount;

  let pane0 = pane0Result.pane;
  let pane1 = pane1Result.pane;
  let rightSplit = Boolean(raw.right_split);
  let browserPane0 = sanitizeBrowserPane(raw.browser?.['pane-0']);
  let browserPane1 = sanitizeBrowserPane(raw.browser?.['pane-1']);

  // 规则 4：双栏空态自动合栏；pane[1] 为空则结束分栏；pane[0] 为空且 pane[1] 非空则升为主栏。
  if (rightSplit) {
    const pane0Empty = isPersistedPaneEmpty(pane0);
    const pane1Empty = isPersistedPaneEmpty(pane1);
    if (pane1Empty) {
      rightSplit = false;
    } else if (pane0Empty) {
      pane0 = pane1;
      pane1 = createEmptyPersistedPane();
      rightSplit = false;
      if (browserPane0.tabs.length === 0 && browserPane1.tabs.length > 0) {
        browserPane0 = browserPane1;
        browserPane1 = createEmptyPersistedBrowserPane();
      }
    }
  }

  // 规则 5：active_mount_id 必须在有效挂载仓集合内，否则回退首个有效挂载仓或空串。
  let activeMountId = raw.workspace_context?.active_mount_id?.trim() ?? '';
  if (!ctx.hasWorkspaceOrMounts || ctx.validMountIds.length === 0) {
    activeMountId = '';
  } else if (!ctx.validMountIds.includes(activeMountId)) {
    activeMountId = ctx.validMountIds[0] ?? '';
  }

  // 规则 6：仅当终端任务表已就绪时裁剪已退出或不属于本会话的 active_task_id。
  let activeTaskId = raw.terminal?.active_task_id?.trim() ?? '';
  if (ctx.terminalTasksReady) {
    if (activeTaskId && !ctx.validTerminalTaskIds.includes(activeTaskId)) {
      activeTaskId = ctx.validTerminalTaskIds[0] ?? '';
    }
  }

  const nextPayload: SessionRightSideStatePayload = {
    right_open: Boolean(raw.right_open),
    right_base_width: clampBaseWidth(raw.right_base_width),
    right_split: rightSplit,
    split_ratio: clampSplitRatio(raw.split_ratio),
    panes: [pane0, pane1],
    git: {
      sub_view:
        raw.git?.sub_view === 'history' || raw.git?.sub_view === 'checkpoints'
          ? raw.git.sub_view
          : 'changes',
      diff_filter:
        raw.git?.diff_filter === 'staged' || raw.git?.diff_filter === 'unstaged'
          ? raw.git.diff_filter
          : 'all',
      diff_view_mode:
        raw.git?.diff_view_mode === 'unified' || raw.git?.diff_view_mode === 'split'
          ? raw.git.diff_view_mode
          : 'auto',
    },
    terminal: {
      active_task_id: activeTaskId,
    },
    workspace_context: {
      active_mount_id: activeMountId,
    },
    browser: {
      'pane-0': browserPane0,
      'pane-1': browserPane1,
    },
  };

  const changed = JSON.stringify(raw) !== JSON.stringify(nextPayload);

  return {
    payload: nextPayload,
    changed,
    readOnlyFiles: ctx.isArchived,
    browserAutomationDisabled: ctx.isArchived,
    prunedPluginTabIds,
    prunedFileTabCount,
  };
}

// ==============================
// 私有净化与归一化辅助函数
// ==============================

const VALID_MODULES = new Set<RightSideModuleId>([
  'git',
  'files',
  'artifacts',
  'board',
  'terminal',
  'browser',
]);

interface InternalPaneSanitizeContext {
  readonly validRootSet: ReadonlySet<string>;
  readonly hasWorkspaceOrMounts: boolean;
  readonly registeredPluginSet: ReadonlySet<string>;
  readonly pluginsReady: boolean;
  readonly externalSentinel: string;
  readonly artifactsSupported?: boolean;
}

function createEmptyPersistedPane(
  overrides?: Partial<PersistedSessionRightPaneState>,
): PersistedSessionRightPaneState {
  return {
    open_tabs: [],
    active_tab: '',
    open_plugin_tabs: [],
    active_plugin_tab_id: '',
    open_file_tabs: [],
    sheet_open: false,
    custom_sheet_width: null,
    selected_item_path: '',
    selected_item_root: '',
    fs_view_mode: 'source',
    fs_filter: '',
    ...overrides,
  };
}

function createEmptyPersistedBrowserPane(): PersistedBrowserPaneState {
  return {
    active_tab_id: '',
    preset: 'fill',
    tabs: [],
  };
}

function isPersistedPaneEmpty(pane: PersistedSessionRightPaneState): boolean {
  return pane.open_tabs.length === 0 && pane.open_plugin_tabs.length === 0;
}

function normalizeRootForMatch(root: string): string {
  const trimmed = root.trim();
  if (!trimmed) return '';
  if (trimmed === '/') return '/';
  return trimmed.replace(/[\\/]+$/, '');
}

function clampBaseWidth(width: number): number {
  if (!Number.isFinite(width)) return RIGHT_BASE_WIDTH_DEFAULT;
  return Math.max(RIGHT_MIN_WIDTH, Math.min(1600, Math.round(width)));
}

function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_RATIO_DEFAULT;
  const clamped = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, ratio));
  return Math.round(clamped * 1000) / 1000;
}

function sanitizePane(
  rawPane: PersistedSessionRightPaneState | undefined,
  ctx: InternalPaneSanitizeContext,
): {
  readonly pane: PersistedSessionRightPaneState;
  readonly prunedPluginTabIds: readonly `plugin:${string}`[];
  readonly prunedFileTabCount: number;
} {
  const source = rawPane ?? createEmptyPersistedPane();

  // 归一化内置模块页签并去重（旧版服务显式声明不支持 artifacts.v1 时静默过滤 'artifacts'）
  const openTabs: RightSideModuleId[] = [];
  for (const tab of source.open_tabs ?? []) {
    if (tab === 'artifacts' && ctx.artifactsSupported === false) {
      continue;
    }
    if (VALID_MODULES.has(tab) && !openTabs.includes(tab)) {
      openTabs.push(tab);
    }
  }

  // 规则 3：未注册插件页签（仅在 pluginsReady === true 时剔除）
  const openPluginTabs: `plugin:${string}`[] = [];
  const prunedPluginTabIds: `plugin:${string}`[] = [];
  for (const pid of source.open_plugin_tabs ?? []) {
    if (typeof pid !== 'string' || !pid.startsWith('plugin:') || pid.length <= 7) {
      continue;
    }
    if (ctx.pluginsReady && !ctx.registeredPluginSet.has(pid)) {
      prunedPluginTabIds.push(pid);
      continue;
    }
    if (!openPluginTabs.includes(pid)) {
      openPluginTabs.push(pid);
    }
  }

  let activePluginTabId: `plugin:${string}` | '' = source.active_plugin_tab_id ?? '';
  let activeTab: RightSideModuleId | '' =
    source.active_tab && openTabs.includes(source.active_tab) ? source.active_tab : '';
  let sheetOpen = Boolean(source.sheet_open);
  let selectedItemPath = typeof source.selected_item_path === 'string' ? source.selected_item_path : '';
  let selectedItemRoot = typeof source.selected_item_root === 'string' ? source.selected_item_root : '';
  // 提交历史选中态仅驻留内存，严禁以 `commit:` 前缀落盘或在恢复后撑开空壳 Sheet（design/0070）。
  if (selectedItemPath.startsWith('commit:')) {
    selectedItemPath = '';
    selectedItemRoot = '';
    sheetOpen = false;
  }

  if (activePluginTabId) {
    const validPlugin =
      activePluginTabId.startsWith('plugin:') &&
      activePluginTabId.length > 7 &&
      (!ctx.pluginsReady || ctx.registeredPluginSet.has(activePluginTabId));
    if (!validPlugin) {
      if (
        ctx.pluginsReady &&
        activePluginTabId.startsWith('plugin:') &&
        !prunedPluginTabIds.includes(activePluginTabId)
      ) {
        prunedPluginTabIds.push(activePluginTabId);
      }
      activePluginTabId = '';
      // 回退至同栏首个有效内置页签或空台
      activeTab = activeTab || openTabs[0] || '';
      if (!activeTab || activeTab === 'board') {
        sheetOpen = false;
        selectedItemPath = '';
        selectedItemRoot = '';
      }
    } else if (!openPluginTabs.includes(activePluginTabId)) {
      openPluginTabs.push(activePluginTabId);
    }
  }

  if (!activePluginTabId && !activeTab) {
    if (openTabs.length > 0) {
      activeTab = openTabs[0];
    } else if (openPluginTabs.length > 0) {
      activePluginTabId = openPluginTabs[0];
    }
  }

  // 规则 1：过滤 open_file_tabs（保留外部只读标签，剔除自由对话或不在 validRoots 的孤儿文件）
  const openFileTabs: PersistedRightFileTabEntry[] = [];
  const seenFileKeys = new Set<string>();
  const prunedPaths = new Set<string>();
  let prunedFileTabCount = 0;

  for (const entry of source.open_file_tabs ?? []) {
    if (!entry || !entry.path) {
      prunedFileTabCount += 1;
      continue;
    }
    const isExternal = entry.is_external === true || entry.root === ctx.externalSentinel;
    if (!isExternal) {
      const normalizedRoot = normalizeRootForMatch(entry.root);
      if (!ctx.hasWorkspaceOrMounts || !normalizedRoot || !ctx.validRootSet.has(normalizedRoot)) {
        prunedFileTabCount += 1;
        prunedPaths.add(entry.path);
        continue;
      }
    }
    const dedupeKey = `${isExternal ? ctx.externalSentinel : normalizeRootForMatch(entry.root)}::${entry.path}`;
    if (seenFileKeys.has(dedupeKey)) {
      continue;
    }
    if (openFileTabs.length >= MAX_PERSISTED_FILE_TABS_PER_PANE) {
      break;
    }
    seenFileKeys.add(dedupeKey);
    openFileTabs.push({
      root: isExternal ? ctx.externalSentinel : entry.root,
      path: entry.path,
      pinned: Boolean(entry.pinned),
      mode: entry.mode === 'diff' || entry.mode === 'render' ? entry.mode : 'source',
      is_external: isExternal,
    });
  }

  // 规则 2：selected_item_path / selected_item_root 与自由对话/挂载根兼容校验
  const isFileDomainActive = !activePluginTabId && (activeTab === 'files' || activeTab === 'git');
  const selectedIsExternal =
    selectedItemRoot === ctx.externalSentinel ||
    openFileTabs.some((tab) => tab.is_external && tab.path === selectedItemPath);

  if (isFileDomainActive) {
    if (selectedItemPath) {
      let selectionValid = false;
      if (selectedIsExternal) {
        // 外部临时只读文件仅允许在 files 模块打开，不得污染 git 变更视图
        selectionValid = activeTab === 'files';
      } else if (ctx.hasWorkspaceOrMounts) {
        if (selectedItemRoot) {
          selectionValid = ctx.validRootSet.has(normalizeRootForMatch(selectedItemRoot));
        } else {
          // 未记录 root 时：若该路径刚因孤儿根被剔除则判无效；否则有有效工作区时放行
          const survived = openFileTabs.some((tab) => tab.path === selectedItemPath);
          selectionValid = survived || (!prunedPaths.has(selectedItemPath) && ctx.validRootSet.size > 0);
        }
      }

      if (!selectionValid) {
        if (activeTab === 'files' && openFileTabs.length > 0) {
          selectedItemPath = openFileTabs[0].path;
          selectedItemRoot = openFileTabs[0].root;
        } else {
          selectedItemPath = '';
          selectedItemRoot = '';
          sheetOpen = false;
        }
      }
    } else if (!ctx.hasWorkspaceOrMounts) {
      selectedItemRoot = '';
      sheetOpen = false;
    }
  } else if (!ctx.hasWorkspaceOrMounts) {
    // 非文件域（如 browser/board/terminal/artifacts）且自由对话：清空残留的文件根，但不误伤浏览器 tabId 或产物 ID
    if (selectedItemRoot && selectedItemRoot !== ctx.externalSentinel) {
      selectedItemRoot = '';
    }
    if (!activePluginTabId && activeTab === 'board') {
      sheetOpen = false;
      selectedItemPath = '';
    }
  }

  const customSheetWidth =
    typeof source.custom_sheet_width === 'number' &&
    Number.isFinite(source.custom_sheet_width) &&
    source.custom_sheet_width > 0
      ? Math.max(RIGHT_MIN_WIDTH, Math.round(source.custom_sheet_width))
      : null;

  const fsFilterRaw = typeof source.fs_filter === 'string' ? source.fs_filter : '';
  const fsFilter =
    fsFilterRaw.length > MAX_PERSISTED_FS_FILTER_BYTES
      ? fsFilterRaw.slice(0, MAX_PERSISTED_FS_FILTER_BYTES)
      : fsFilterRaw;

  const fsViewMode: 'source' | 'diff' | 'render' =
    source.fs_view_mode === 'diff' || source.fs_view_mode === 'render'
      ? source.fs_view_mode
      : 'source';

  const openPluginViewTabs: PersistedRightPluginViewTabEntry[] = [];
  const seenPluginViewKeys = new Set<string>();
  const pluginViewCounts = new Map<string, number>();
  const openPluginIdSet = new Set(openPluginTabs.map((pid) => pid.slice('plugin:'.length)));
  for (const entry of source.open_plugin_view_tabs ?? []) {
    if (!entry || !entry.plugin_id || !entry.entity_key || !entry.view_id) continue;
    const pid = entry.plugin_id.trim();
    const tabId = `plugin:${pid}`;
    if (ctx.pluginsReady && !ctx.registeredPluginSet.has(tabId)) continue;
    if (openPluginIdSet.size > 0 && !openPluginIdSet.has(pid)) continue;
    const dedupeKey = `${pid}::${entry.entity_key}`;
    if (seenPluginViewKeys.has(dedupeKey)) continue;
    const count = pluginViewCounts.get(pid) ?? 0;
    if (count >= 16) continue;
    seenPluginViewKeys.add(dedupeKey);
    pluginViewCounts.set(pid, count + 1);
    openPluginViewTabs.push({
      plugin_id: pid,
      entity_key: entry.entity_key.trim(),
      view_id: entry.view_id.trim(),
      ...(entry.title ? { title: entry.title.slice(0, 200) } : {}),
      ...(entry.subtitle ? { subtitle: entry.subtitle.slice(0, 200) } : {}),
      ...(entry.entity_state ? { entity_state: entry.entity_state.slice(0, 32) } : {}),
      ...(entry.entity_kind ? { entity_kind: entry.entity_kind.slice(0, 32) } : {}),
      ...(entry.canonical_url && isPersistableBrowserUrl(entry.canonical_url)
        ? { canonical_url: entry.canonical_url.trim() }
        : {}),
      ...(entry.target_key ? { target_key: entry.target_key.slice(0, 256) } : {}),
    });
  }

  return {
    pane: {
      open_tabs: openTabs,
      active_tab: activeTab,
      open_plugin_tabs: openPluginTabs,
      active_plugin_tab_id: activePluginTabId,
      open_file_tabs: openFileTabs,
      ...(openPluginViewTabs.length > 0 ? { open_plugin_view_tabs: openPluginViewTabs } : {}),
      sheet_open: sheetOpen,
      custom_sheet_width: customSheetWidth,
      selected_item_path: selectedItemPath,
      selected_item_root: selectedItemRoot,
      fs_view_mode: fsViewMode,
      fs_filter: fsFilter,
    },
    prunedPluginTabIds,
    prunedFileTabCount,
  };
}

function sanitizeBrowserPane(
  rawPane: PersistedBrowserPaneState | undefined,
): PersistedBrowserPaneState {
  const preset: BrowserViewportPreset = rawPane?.preset === 'mobile_390' ? 'mobile_390' : 'fill';
  const tabs: PersistedBrowserTabEntry[] = [];
  const seenIds = new Set<string>();

  for (const tab of rawPane?.tabs ?? []) {
    if (tabs.length >= MAX_PERSISTED_BROWSER_TABS_PER_PANE) {
      break;
    }
    if (!tab) continue;
    const id = typeof tab.id === 'string' ? tab.id.trim() : '';
    const url = typeof tab.url === 'string' ? tab.url.trim() : '';
    if (!id || seenIds.has(id) || !isPersistableBrowserUrl(url)) {
      continue;
    }
    seenIds.add(id);
    const faviconUrl = isPersistableBrowserFaviconUrl(tab.favicon_url)
      ? tab.favicon_url.trim()
      : undefined;
    tabs.push({
      id,
      url,
      title: typeof tab.title === 'string' ? tab.title.slice(0, 256) : '',
      preset: tab.preset === 'mobile_390' ? 'mobile_390' : 'fill',
      ...(faviconUrl ? { favicon_url: faviconUrl } : {}),
    });
  }

  const rawActiveId = typeof rawPane?.active_tab_id === 'string' ? rawPane.active_tab_id.trim() : '';
  const activeTabId = seenIds.has(rawActiveId) ? rawActiveId : (tabs[0]?.id ?? '');

  return {
    active_tab_id: activeTabId,
    preset,
    tabs,
  };
}
