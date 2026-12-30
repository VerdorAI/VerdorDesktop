/**
 * `[Shared]` 会话级 Right Side 状态持久化载荷与 RPC 输入/输出契约（`design/0063`）。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与零依赖归一化/序列化工具，运行于 `[Shared]` 共享层，
 * 严禁引入 Node、Electron 或 DOM 运行时依赖。
 * 与 `VerdorDaemon` SQLite Migration `v24`（`session_right_sides`）的 `schema_version = 1` 契约严格对齐。
 */

import type { BrowserPaneKey, BrowserViewportPreset } from './browser';
import type { RightSideFsViewMode, RightSideModuleId } from './preferences';

// ==============================
// 持久化常量与上限保护
// ==============================

/** 会话级 Right Side 持久化结构当前版本号（`design/0063 §数据与接口`）。 */
export const SESSION_RIGHT_SIDE_SCHEMA_VERSION = 1;

/** 单个会话 `state_json` 允许落盘的 UTF-8 最大字节数（256 KiB）。 */
export const SESSION_RIGHT_SIDE_MAX_BYTES = 256 * 1024;

/** 单个分栏允许持久化的最大已打开文件标签条数。 */
export const MAX_PERSISTED_FILE_TABS_PER_PANE = 32;

/** 单个分栏允许持久化的最大手动浏览器标签条数。 */
export const MAX_PERSISTED_BROWSER_TABS_PER_PANE = 16;

/** 文件/变更过滤词最大字节长度。 */
export const MAX_PERSISTED_FS_FILTER_BYTES = 256;

/** 单个持久化浏览器标签 URL 最大字节长度。 */
export const MAX_PERSISTED_BROWSER_URL_BYTES = 4096;

/** 单个持久化浏览器标签图标 Data URL 最大字符长度（8 KiB）。 */
export const MAX_PERSISTED_BROWSER_FAVICON_BYTES = 8192;

// ==============================
// 持久化 JSON 载荷结构（schema_version = 1）
// ==============================

/** 持久化至 `session_right_sides.state_json` 的单条文件预览标签记录。 */
export interface PersistedRightFileTabEntry {
  /** 归属工作区物理根路径（外部只读文件为 `EXTERNAL_WORKSPACE_ROOT` 标记）。 */
  readonly root: string;
  /** 规范相对路径或外部文件绝对路径。 */
  readonly path: string;
  /** 是否为已固定常驻标签。 */
  readonly pinned: boolean;
  /** 该文件标签记忆的预览模式（`'source' | 'diff' | 'render'`）。 */
  readonly mode: 'source' | 'diff' | 'render';
  /** 是否为当前选中仓库之外的外部临时只读文件标签。 */
  readonly is_external: boolean;
}

/** 持久化至 `session_right_sides.state_json` 的单条插件多视图详情标签记录。 */
export interface PersistedRightPluginViewTabEntry {
  /** 归属插件唯一标识（如 `'verdor-github'`）。 */
  readonly plugin_id: string;
  /** 归一化唯一实体键（如 `'entity:owner/repo#973'`）。 */
  readonly entity_key: string;
  /** 绑定的规范插件视图 ID（如 `'pr-owner/repo#973'`）。 */
  readonly view_id: string;
  /** 可选展示标题。 */
  readonly title?: string;
  /** 可选副标题。 */
  readonly subtitle?: string;
  /** 可选实体状态（如 `'open'` / `'merged'` / `'closed'` / `'draft'`）。 */
  readonly entity_state?: string;
  /** 可选实体类别（如 `'pr'` / `'issue'`）。 */
  readonly entity_kind?: string;
  /** 可选规范化外部链接。 */
  readonly canonical_url?: string;
  /** 可选插件实体目标键。 */
  readonly target_key?: string;
}

/** 持久化至 `session_right_sides.state_json` 的单个右侧分栏状态（`panes[0]` 或 `panes[1]`）。 */
export interface PersistedSessionRightPaneState {
  /** 当前分栏已打开的内置模块页签有序列表。 */
  readonly open_tabs: readonly RightSideModuleId[];
  /** 当前激活的内置模块页签（为空串表示无激活内置页签）。 */
  readonly active_tab: RightSideModuleId | '';
  /** 当前分栏已打开的插件页签标识列表（`plugin:<pluginId>`）。 */
  readonly open_plugin_tabs: readonly `plugin:${string}`[];
  /** 当前激活的插件页签标识（为空串表示未激活插件页签）。 */
  readonly active_plugin_tab_id: `plugin:${string}` | '';
  /** 文件系统模块已打开的多文件标签列表（最多 32 条）。 */
  readonly open_file_tabs: readonly PersistedRightFileTabEntry[];
  /** 插件模块已打开的多视图详情标签列表（按会话隔离持久，单插件最多 16 条）。 */
  readonly open_plugin_view_tabs?: readonly PersistedRightPluginViewTabEntry[];
  /** 是否已弹出全高自适应 Sheet 覆盖层。 */
  readonly sheet_open: boolean;
  /** 用户主动拖拽后记录的自定义 Sheet 宽度（像素），为 `null` 表示使用默认宽。 */
  readonly custom_sheet_width: number | null;
  /** 当前选中用于在 Sheet 中审阅或预览的文件/条目路径（空串表示无选中）。 */
  readonly selected_item_path: string;
  /** 当前选中文件/条目归属的工作区根路径（空串表示未指定）。 */
  readonly selected_item_root: string;
  /** 文件与 Diff 视图模式。 */
  readonly fs_view_mode: 'source' | 'diff' | 'render';
  /** 文件或变更列表的过滤关键字。 */
  readonly fs_filter: string;
}

/** Git 模块局部视图持久化状态。 */
export interface PersistedGitViewState {
  /** 当前激活的 Git 子视图（历史残留 `'worktrees'` 将在解析与净化阶段回落 `'changes'`）。 */
  readonly sub_view: 'changes' | 'history' | 'checkpoints';
  /** 变更列表筛选模式。 */
  readonly diff_filter: 'all' | 'staged' | 'unstaged';
  /** Diff 阅读模式。 */
  readonly diff_view_mode: 'auto' | 'unified' | 'split';
}

/** 终端模块局部视图持久化状态。 */
export interface PersistedTerminalViewState {
  /** 当前选中的受管 PTY 任务 ID（空串表示无选中）。 */
  readonly active_task_id: string;
}

/** 多仓虚拟项目工作区上下文持久化状态。 */
export interface PersistedWorkspaceContextState {
  /** 当前选中的挂载仓 ID（空串表示未指定）。 */
  readonly active_mount_id: string;
}

/** 持久化至 `session_right_sides.state_json` 的单条手动浏览器标签记录（严禁落盘 AI 隔离标签）。 */
export interface PersistedBrowserTabEntry {
  /** 稳定标签 ID。 */
  readonly id: string;
  /** 仅允许 `http:` / `https:` 协议的非空 URL。 */
  readonly url: string;
  /** 最近已知页面标题。 */
  readonly title: string;
  /** 标签记忆的视口预设。 */
  readonly preset: BrowserViewportPreset;
  /** 可选最近缓存的网站图标 Data URL（仅放行 `data:image/` 且 `<= 8 KiB`）。 */
  readonly favicon_url?: string;
}

/** 单个分栏内的手动浏览器标签持久化快照。 */
export interface PersistedBrowserPaneState {
  /** 当前选中的手动标签 ID（空串表示无选中）。 */
  readonly active_tab_id: string;
  /** 分栏默认视口预设。 */
  readonly preset: BrowserViewportPreset;
  /** 持久化手动标签列表（最多 16 条）。 */
  readonly tabs: readonly PersistedBrowserTabEntry[];
}

/**
 * `session_right_sides.state_json` 的顶层规范载荷结构（`schema_version = 1`）。
 */
export interface SessionRightSideStatePayload {
  /** Right Side 面板是否展开。 */
  readonly right_open: boolean;
  /** 用户期望的右侧基础宽度（px，跨分辨率加载时实时钳制，仅主动拖拽覆写）。 */
  readonly right_base_width: number;
  /** 是否开启上下/左右双分栏。 */
  readonly right_split: boolean;
  /** 分栏比例（`[0.28, 0.72]`）。 */
  readonly split_ratio: number;
  /** 双分栏状态元组（`[主栏, 副栏]`）。 */
  readonly panes: readonly [PersistedSessionRightPaneState, PersistedSessionRightPaneState];
  /** Git 模块子视图与 Diff 展示态。 */
  readonly git: PersistedGitViewState;
  /** 终端模块选中态。 */
  readonly terminal: PersistedTerminalViewState;
  /** 多仓工作区活跃挂载仓上下文。 */
  readonly workspace_context: PersistedWorkspaceContextState;
  /** 双分栏手动浏览器标签持久化映射。 */
  readonly browser: Readonly<Record<BrowserPaneKey, PersistedBrowserPaneState>>;
}

// ==============================
// RPC 输入与返回契约
// ==============================

/** 发起 `UpsertSessionRightSideState` RPC 时的强类型输入。 */
export interface UpsertSessionRightSideStateInput {
  /** 目标会话 ID。 */
  readonly sessionId: string;
  /** 载荷结构版本号（默认 {@link SESSION_RIGHT_SIDE_SCHEMA_VERSION}）。 */
  readonly schemaVersion?: number;
  /** 可选乐观并发基线：`0` 表示无条件覆盖，`>0` 时校验服务端当前 revision。 */
  readonly expectedRevision?: number;
  /** 已序列化并经前端体积预检的 `state_json` 字符串。 */
  readonly stateJson: string;
  /** 发起写入的客户端稳定实例 ID（用于多端通知回声过滤）。 */
  readonly clientId?: string;
}

/** `GetSessionRightSideState` / `UpsertSessionRightSideState` 归一化后的服务端记录。 */
export interface SessionRightSideRecordDto {
  /** 会话 ID。 */
  readonly sessionId: string;
  /** 载荷结构版本号。 */
  readonly schemaVersion: number;
  /** 单调递增修订号。 */
  readonly revision: number;
  /** 原始 JSON 字符串。 */
  readonly stateJson: string;
  /** 最近写入方客户端 ID。 */
  readonly updatedByClientId: string;
  /** 最近更新毫秒时间戳。 */
  readonly updatedUnixMs: number;
}

/** `UpsertSessionRightSideState` RPC 归一化结果。 */
export interface UpsertSessionRightSideStateResult {
  /** 写入后或冲突时服务端返回的权威记录。 */
  readonly state: SessionRightSideRecordDto | null;
  /** 当传入 `expectedRevision > 0` 且落后于服务端修订号时为 `true`。 */
  readonly conflict: boolean;
}

// ==============================
// 纯工具函数（解析与安全校验）
// ==============================

const VALID_MODULE_IDS = new Set<RightSideModuleId>([
  'git',
  'files',
  'artifacts',
  'board',
  'terminal',
  'browser',
]);

const VALID_FS_VIEW_MODES = new Set<RightSideFsViewMode>(['source', 'diff', 'render', 'content']);

/** 校验持久化浏览器标签 URL 是否为合法的 `http:` / `https:` 网址且不超长。 */
export function isPersistableBrowserUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_PERSISTED_BROWSER_URL_BYTES) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('javascript:') || lower.startsWith('file:')) {
    return false;
  }
  return lower.startsWith('http://') || lower.startsWith('https://');
}

/** 校验持久化浏览器标签图标是否为合规且体积受限的 `data:image/` Data URL。 */
export function isPersistableBrowserFaviconUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_PERSISTED_BROWSER_FAVICON_BYTES) {
    return false;
  }
  return /^data:image\/(?:png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(
    trimmed,
  );
}

/**
 * 安全解析并宽松归一化服务端下发的 `state_json` 字符串。
 *
 * @remarks
 * 遇到非法 JSON、非对象根节点或缺失字段时返回 `null` 或补齐安全默认值，绝不抛异常。
 */
export function parseSessionRightSideStatePayload(rawJson: string): SessionRightSideStatePayload | null {
  if (!rawJson || typeof rawJson !== 'string') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const rawPanes = Array.isArray(obj.panes) ? obj.panes : [];
  const pane0 = normalizePersistedPane(rawPanes[0]);
  const pane1 = normalizePersistedPane(rawPanes[1]);

  const rawWidth = typeof obj.right_base_width === 'number' && Number.isFinite(obj.right_base_width)
    ? Math.round(obj.right_base_width)
    : 380;
  const rawSplitRatio = typeof obj.split_ratio === 'number' && Number.isFinite(obj.split_ratio)
    ? Math.min(0.72, Math.max(0.28, obj.split_ratio))
    : 0.5;

  const rawGit = (obj.git && typeof obj.git === 'object' ? obj.git : {}) as Record<string, unknown>;
  const subView =
    rawGit.sub_view === 'history' || rawGit.sub_view === 'checkpoints' ? rawGit.sub_view : 'changes';
  const diffFilter =
    rawGit.diff_filter === 'staged' || rawGit.diff_filter === 'unstaged' ? rawGit.diff_filter : 'all';
  const diffViewMode =
    rawGit.diff_view_mode === 'unified' || rawGit.diff_view_mode === 'split'
      ? rawGit.diff_view_mode
      : 'auto';

  const rawTerminal = (obj.terminal && typeof obj.terminal === 'object'
    ? obj.terminal
    : {}) as Record<string, unknown>;
  const rawWsCtx = (obj.workspace_context && typeof obj.workspace_context === 'object'
    ? obj.workspace_context
    : {}) as Record<string, unknown>;
  const rawBrowser = (obj.browser && typeof obj.browser === 'object'
    ? obj.browser
    : {}) as Record<string, unknown>;

  return {
    right_open: Boolean(obj.right_open),
    right_base_width: Math.max(240, Math.min(1600, rawWidth)),
    right_split: Boolean(obj.right_split),
    split_ratio: rawSplitRatio,
    panes: [pane0, pane1],
    git: {
      sub_view: subView,
      diff_filter: diffFilter,
      diff_view_mode: diffViewMode,
    },
    terminal: {
      active_task_id: typeof rawTerminal.active_task_id === 'string' ? rawTerminal.active_task_id.trim() : '',
    },
    workspace_context: {
      active_mount_id:
        typeof rawWsCtx.active_mount_id === 'string' ? rawWsCtx.active_mount_id.trim() : '',
    },
    browser: {
      'pane-0': normalizePersistedBrowserPane(rawBrowser['pane-0']),
      'pane-1': normalizePersistedBrowserPane(rawBrowser['pane-1']),
    },
  };
}

// ==============================
// 内部归一化辅助函数
// ==============================

function normalizeFsViewMode(raw: unknown): 'source' | 'diff' | 'render' {
  if (typeof raw === 'string' && VALID_FS_VIEW_MODES.has(raw as RightSideFsViewMode)) {
    return raw === 'content' ? 'source' : (raw as 'source' | 'diff' | 'render');
  }
  return 'source';
}

function normalizePersistedPane(raw: unknown): PersistedSessionRightPaneState {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const openTabs: RightSideModuleId[] = [];
  if (Array.isArray(obj.open_tabs)) {
    for (const item of obj.open_tabs) {
      if (typeof item === 'string' && VALID_MODULE_IDS.has(item as RightSideModuleId)) {
        const id = item as RightSideModuleId;
        if (!openTabs.includes(id)) {
          openTabs.push(id);
        }
      }
    }
  }
  const activeTabRaw = typeof obj.active_tab === 'string' ? obj.active_tab : '';
  const activeTab: RightSideModuleId | '' = VALID_MODULE_IDS.has(activeTabRaw as RightSideModuleId)
    ? (activeTabRaw as RightSideModuleId)
    : '';

  const openPluginTabs: `plugin:${string}`[] = [];
  if (Array.isArray(obj.open_plugin_tabs)) {
    for (const item of obj.open_plugin_tabs) {
      if (typeof item === 'string' && item.startsWith('plugin:') && item.length > 7) {
        const pid = item as `plugin:${string}`;
        if (!openPluginTabs.includes(pid)) {
          openPluginTabs.push(pid);
        }
      }
    }
  }
  const activePluginRaw =
    typeof obj.active_plugin_tab_id === 'string' ? obj.active_plugin_tab_id : '';
  const activePluginTabId: `plugin:${string}` | '' =
    activePluginRaw.startsWith('plugin:') && activePluginRaw.length > 7
      ? (activePluginRaw as `plugin:${string}`)
      : '';

  const openFileTabs: PersistedRightFileTabEntry[] = [];
  if (Array.isArray(obj.open_file_tabs)) {
    for (const rawEntry of obj.open_file_tabs) {
      if (openFileTabs.length >= MAX_PERSISTED_FILE_TABS_PER_PANE) {
        break;
      }
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        continue;
      }
      const e = rawEntry as Record<string, unknown>;
      const root = typeof e.root === 'string' ? e.root : '';
      const path = typeof e.path === 'string' ? e.path : '';
      if (!path) {
        continue;
      }
      openFileTabs.push({
        root,
        path,
        pinned: Boolean(e.pinned),
        mode: normalizeFsViewMode(e.mode),
        is_external: Boolean(e.is_external),
      });
    }
  }

  const openPluginViewTabs: PersistedRightPluginViewTabEntry[] = [];
  if (Array.isArray(obj.open_plugin_view_tabs)) {
    const seenKeys = new Set<string>();
    const countByPlugin = new Map<string, number>();
    for (const rawEntry of obj.open_plugin_view_tabs) {
      if (openPluginViewTabs.length >= 64) break;
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
      const e = rawEntry as Record<string, unknown>;
      const pluginId = typeof e.plugin_id === 'string' ? e.plugin_id.trim() : '';
      const entityKey = typeof e.entity_key === 'string' ? e.entity_key.trim() : '';
      const viewId = typeof e.view_id === 'string' ? e.view_id.trim() : '';
      if (!pluginId || !entityKey || !viewId) continue;
      const dedupeKey = `${pluginId}::${entityKey}`;
      if (seenKeys.has(dedupeKey)) continue;
      const pluginCount = countByPlugin.get(pluginId) ?? 0;
      if (pluginCount >= 16) continue;
      seenKeys.add(dedupeKey);
      countByPlugin.set(pluginId, pluginCount + 1);
      const title = typeof e.title === 'string' && e.title.trim() ? e.title.trim().slice(0, 200) : undefined;
      const subtitle =
        typeof e.subtitle === 'string' && e.subtitle.trim() ? e.subtitle.trim().slice(0, 200) : undefined;
      const entityState =
        typeof e.entity_state === 'string' && e.entity_state.trim()
          ? e.entity_state.trim().slice(0, 32)
          : undefined;
      const entityKind =
        typeof e.entity_kind === 'string' && e.entity_kind.trim()
          ? e.entity_kind.trim().slice(0, 32)
          : undefined;
      const canonicalUrl =
        typeof e.canonical_url === 'string' && isPersistableBrowserUrl(e.canonical_url)
          ? e.canonical_url.trim()
          : undefined;
      const targetKey =
        typeof e.target_key === 'string' && e.target_key.trim()
          ? e.target_key.trim().slice(0, 256)
          : undefined;
      openPluginViewTabs.push({
        plugin_id: pluginId,
        entity_key: entityKey,
        view_id: viewId,
        ...(title ? { title } : {}),
        ...(subtitle ? { subtitle } : {}),
        ...(entityState ? { entity_state: entityState } : {}),
        ...(entityKind ? { entity_kind: entityKind } : {}),
        ...(canonicalUrl ? { canonical_url: canonicalUrl } : {}),
        ...(targetKey ? { target_key: targetKey } : {}),
      });
    }
  }

  const customSheetWidth =
    typeof obj.custom_sheet_width === 'number' &&
    Number.isFinite(obj.custom_sheet_width) &&
    obj.custom_sheet_width > 0
      ? Math.round(obj.custom_sheet_width)
      : null;

  const fsFilterRaw = typeof obj.fs_filter === 'string' ? obj.fs_filter : '';
  const fsFilter =
    fsFilterRaw.length > MAX_PERSISTED_FS_FILTER_BYTES
      ? fsFilterRaw.slice(0, MAX_PERSISTED_FS_FILTER_BYTES)
      : fsFilterRaw;

  return {
    open_tabs: openTabs,
    active_tab: activeTab,
    open_plugin_tabs: openPluginTabs,
    active_plugin_tab_id: activePluginTabId,
    open_file_tabs: openFileTabs,
    ...(openPluginViewTabs.length > 0 ? { open_plugin_view_tabs: openPluginViewTabs } : {}),
    sheet_open: Boolean(obj.sheet_open),
    custom_sheet_width: customSheetWidth,
    selected_item_path: typeof obj.selected_item_path === 'string' ? obj.selected_item_path : '',
    selected_item_root: typeof obj.selected_item_root === 'string' ? obj.selected_item_root : '',
    fs_view_mode: normalizeFsViewMode(obj.fs_view_mode),
    fs_filter: fsFilter,
  };
}

function normalizePersistedBrowserPane(raw: unknown): PersistedBrowserPaneState {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const preset: BrowserViewportPreset = obj.preset === 'mobile_390' ? 'mobile_390' : 'fill';
  const tabs: PersistedBrowserTabEntry[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(obj.tabs)) {
    for (const rawTab of obj.tabs) {
      if (tabs.length >= MAX_PERSISTED_BROWSER_TABS_PER_PANE) {
        break;
      }
      if (!rawTab || typeof rawTab !== 'object' || Array.isArray(rawTab)) {
        continue;
      }
      const t = rawTab as Record<string, unknown>;
      const id = typeof t.id === 'string' ? t.id.trim() : '';
      const url = typeof t.url === 'string' ? t.url.trim() : '';
      if (!id || seenIds.has(id) || !isPersistableBrowserUrl(url)) {
        continue;
      }
      seenIds.add(id);
      const title = typeof t.title === 'string' ? t.title.slice(0, 256) : '';
      const tabPreset: BrowserViewportPreset = t.preset === 'mobile_390' ? 'mobile_390' : 'fill';
      const faviconUrl = isPersistableBrowserFaviconUrl(t.favicon_url) ? t.favicon_url.trim() : undefined;
      tabs.push({
        id,
        url,
        title,
        preset: tabPreset,
        ...(faviconUrl ? { favicon_url: faviconUrl } : {}),
      });
    }
  }
  const activeTabIdRaw = typeof obj.active_tab_id === 'string' ? obj.active_tab_id.trim() : '';
  const activeTabId = seenIds.has(activeTabIdRaw) ? activeTabIdRaw : (tabs[0]?.id ?? '');
  return {
    active_tab_id: activeTabId,
    preset,
    tabs,
  };
}
