import { create } from 'zustand';
import type {
  DesktopPreferences,
  PersistedRightPaneState,
  RightSideFsViewMode,
  RightSideModuleId,
} from '@shared/types/index';
import type { RuntimeKind } from '@/platform/capabilities';
import { getZephyrClient, setSimulatedRuntimeOverride } from '@/platform/runtime';

export type { RightSideModuleId, RightSideFsViewMode, PersistedRightPaneState };

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type MotionMode = 'system' | 'full' | 'reduced' | 'off';
export type ResolvedMotionMode = 'full' | 'reduced' | 'off';

export type PluginTabId = `plugin:${string}`;
export type RightSideTabId = RightSideModuleId | PluginTabId;
export type PluginSheetPolicy = 'locked-compact' | 'sheet-on-select' | 'sheet-on-open';
export type RightModuleSheetPolicy = PluginSheetPolicy;
export type SidebarSessionIndicator = 'approval_needed' | 'running' | 'unread' | 'idle';

export interface UiToast {
  readonly id: string;
  readonly level: 'info' | 'warning' | 'error';
  readonly message: string;
  readonly createdUnixMs: number;
}

export interface RightSideModuleMeta {
  readonly id: RightSideModuleId;
  readonly label: string;
  readonly description: string;
  readonly lucideIcon:
    | 'git-branch'
    | 'folder-tree'
    | 'activity'
    | 'kanban'
    | 'square-terminal'
    | 'globe';
  readonly policy: 'sheet-on-select' | 'locked-compact';
  readonly postDesign: boolean;
}

/**
 * Contract for `ui.right_side@v1` plugin slot registration (spec/0005 & design/0014 §4.1).
 */
export interface PluginRightSideSheetConfig {
  readonly enabled: boolean;
  readonly policy: PluginSheetPolicy;
  /** Requested width ratio relative to viewport width; host clamps to [0.45, 0.80] (default 0.75). */
  readonly defaultWidthRatio?: number;
}

export interface RightSidePluginSlot {
  readonly pluginId: string;
  readonly tabId: PluginTabId;
  /** When false, the plugin MUST NOT appear in Right Side tab bar, `+` menu, or Launchpad. */
  readonly register: boolean;
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
  readonly sheet: PluginRightSideSheetConfig;
}

export interface RightSidePluginSlotInput {
  readonly pluginId: string;
  readonly register: boolean;
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
  readonly sheet?: Partial<PluginRightSideSheetConfig>;
}

export interface RightPaneState {
  openTabs: RightSideModuleId[];
  activeTab: RightSideModuleId | null;
  /** Registered plugin tabs currently open in this pane (`plugin:<plugin-id>`). */
  openPluginTabs: PluginTabId[];
  /** Active plugin tab in this pane (mutually exclusive with built-in `activeTab` rendering). */
  activePluginTabId: PluginTabId | null;
  sheetOpen: boolean;
  /** null 表示按屏幕大小自适应占满至默认宽（内置 3/4 屏 / 插件 defaultWidthRatio）；用户拖拽左缘后记录自定义宽度 */
  customSheetWidth: number | null;
  selectedItemPath: string | null;
  fsViewMode: 'content' | 'diff';
  fsFilter: string;
}

export const SIDEBAR_WIDTH_DEFAULT = 264;
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 340;

export const RIGHT_MIN_WIDTH = 340;
export const RIGHT_BASE_WIDTH_DEFAULT = 340;
export const RIGHT_BASE_WIDTH_MAX = 720;
export const FLOATING_EDGE_GAP = 10;
export const MOBILE_BREAKPOINT_PX = 768;

/** design/0008: 1/4 viewport left reserve for 3/4 screen adaptive Sheet sizing. */
export const SHEET_LEFT_RESERVE_RATIO = 0.25;
export const SHEET_LEFT_RESERVE_MIN = 88;
export const SHEET_LEFT_RESERVE_MAX = 560;
/** @deprecated Replaced by SHEET_LEFT_RESERVE_MAX (560) & computeSheetLeftReserve. */
export const ADAPTIVE_RESERVE_MAX = SHEET_LEFT_RESERVE_MAX;

/** spec/0005 & design/0014 §4.1: Plugin Sheet width ratio safety clamp. */
export const PLUGIN_SHEET_WIDTH_RATIO_MIN = 0.45;
export const PLUGIN_SHEET_WIDTH_RATIO_MAX = 0.8;
export const PLUGIN_SHEET_WIDTH_RATIO_DEFAULT = 0.75;

export const SPLIT_RATIO_DEFAULT = 0.52;
export const SPLIT_RATIO_MIN = 0.28;
export const SPLIT_RATIO_MAX = 0.72;

/** Legacy aliases retained for incremental migration. */
export const INSPECTOR_WIDTH_DEFAULT = RIGHT_BASE_WIDTH_DEFAULT;
export const INSPECTOR_WIDTH_MIN = RIGHT_MIN_WIDTH;
export const INSPECTOR_WIDTH_MAX = RIGHT_BASE_WIDTH_MAX;

export const RIGHT_SIDE_MODULES: readonly RightSideModuleMeta[] = [
  {
    id: 'git',
    label: 'Git',
    description: '变更文件列表与 Diff 审阅（支持弹出 Sheet）',
    lucideIcon: 'git-branch',
    policy: 'sheet-on-select',
    postDesign: true,
  },
  {
    id: 'files',
    label: '文件系统',
    description: '工作区目录与只读预览（支持弹出 Sheet）',
    lucideIcon: 'folder-tree',
    policy: 'sheet-on-select',
    postDesign: true,
  },
  {
    id: 'board',
    label: '实况看板',
    description: '运行态总览与跨模块联动（锁定紧凑）',
    lucideIcon: 'activity',
    policy: 'locked-compact',
    postDesign: true,
  },
  {
    id: 'terminal',
    label: '终端',
    description: '双类后台 PTY 与 Shell 终端（锁定紧凑）',
    lucideIcon: 'square-terminal',
    policy: 'locked-compact',
    postDesign: true,
  },
  {
    id: 'browser',
    label: '浏览器',
    description: '内嵌预览与调试浏览器（锁定紧凑）',
    lucideIcon: 'globe',
    policy: 'locked-compact',
    postDesign: true,
  },
] as const;

const MODULE_META_MAP: Record<RightSideModuleId, RightSideModuleMeta> = {
  git: RIGHT_SIDE_MODULES[0],
  files: RIGHT_SIDE_MODULES[1],
  board: RIGHT_SIDE_MODULES[2],
  terminal: RIGHT_SIDE_MODULES[3],
  browser: RIGHT_SIDE_MODULES[4],
};

export function toPluginTabId(pluginId: string): PluginTabId {
  return `plugin:${pluginId.trim()}`;
}

export function isPluginTabId(id: string | null | undefined): id is PluginTabId {
  return typeof id === 'string' && id.startsWith('plugin:') && id.length > 'plugin:'.length;
}

export function isBuiltInRightSideModule(id: string | null | undefined): id is RightSideModuleId {
  return typeof id === 'string' && id in MODULE_META_MAP;
}

export function getEffectiveActiveTab(pane: RightPaneState): RightSideTabId | null {
  return pane.activePluginTabId ?? pane.activeTab;
}

export function getRightSideModuleMeta(moduleId: RightSideModuleId): RightSideModuleMeta {
  return MODULE_META_MAP[moduleId];
}

export function isSheetAllowedModule(moduleId: RightSideModuleId | null): boolean {
  if (!moduleId) return false;
  return MODULE_META_MAP[moduleId].policy === 'sheet-on-select';
}

export function clampPluginSheetWidthRatio(ratio: number | undefined | null): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    return PLUGIN_SHEET_WIDTH_RATIO_DEFAULT;
  }
  const clamped = Math.max(
    PLUGIN_SHEET_WIDTH_RATIO_MIN,
    Math.min(PLUGIN_SHEET_WIDTH_RATIO_MAX, ratio),
  );
  return Math.round(clamped * 1000) / 1000;
}

export function normalizePluginSlot(input: RightSidePluginSlotInput): RightSidePluginSlot {
  const pluginId = input.pluginId.trim();
  const sheetEnabled = Boolean(input.sheet?.enabled);
  const rawPolicy = input.sheet?.policy ?? 'locked-compact';
  const policy: PluginSheetPolicy = sheetEnabled
    ? rawPolicy === 'sheet-on-open' || rawPolicy === 'sheet-on-select'
      ? rawPolicy
      : 'sheet-on-select'
    : 'locked-compact';

  return {
    pluginId,
    tabId: toPluginTabId(pluginId),
    register: Boolean(input.register),
    title: input.title.trim() || pluginId,
    ...(input.description ? { description: input.description.trim() } : {}),
    ...(input.icon ? { icon: input.icon.trim() } : {}),
    sheet: {
      enabled: sheetEnabled,
      policy,
      defaultWidthRatio: clampPluginSheetWidthRatio(input.sheet?.defaultWidthRatio),
    },
  };
}

export function getRightSideTabPolicy(
  tabId: RightSideTabId | null,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>> = {},
): PluginSheetPolicy {
  if (!tabId) return 'locked-compact';
  if (isBuiltInRightSideModule(tabId)) {
    return MODULE_META_MAP[tabId].policy;
  }
  const slot = pluginSlots[tabId];
  if (!slot || !slot.register || !slot.sheet.enabled) {
    return 'locked-compact';
  }
  return slot.sheet.policy;
}

export function isSheetAllowedTab(
  tabId: RightSideTabId | null,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>> = {},
): boolean {
  const policy = getRightSideTabPolicy(tabId, pluginSlots);
  return policy === 'sheet-on-select' || policy === 'sheet-on-open';
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampRatio(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return SPLIT_RATIO_DEFAULT;
  return Math.max(min, Math.min(max, Math.round(value * 1000) / 1000));
}

/**
 * design/0008 §1: Computes the 1/4 viewport left-side reserve for 3/4 screen Sheet expansion:
 * `computeSheetLeftReserve(vw) = clamp(round(vw * 0.25), 88, 560)`
 * Never adds Sidebar width on top, ensuring generous ~75% Sheet width across all resolutions.
 */
export function computeSheetLeftReserve(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return SHEET_LEFT_RESERVE_MIN;
  }
  return clamp(
    Math.round(viewportWidth * SHEET_LEFT_RESERVE_RATIO),
    SHEET_LEFT_RESERVE_MIN,
    SHEET_LEFT_RESERVE_MAX,
  );
}

/**
 * @deprecated Use `computeSheetLeftReserve(viewportWidth)` directly.
 */
export function computeAdaptiveReserve(viewportWidth: number): number {
  return computeSheetLeftReserve(viewportWidth);
}

/**
 * Computes the dynamic maximum allowed width for an expanded Right Side Sheet:
 * `sheetMax = max(RIGHT_MIN_WIDTH(340), vw - computeSheetLeftReserve(vw) - FLOATING_EDGE_GAP(10))`
 * Guarantees at least 88px left-side outside-collapse safety corridor without counting Sidebar width.
 */
export function computeSheetMaxWidth(
  viewportWidth: number,
  _sidebarOpen?: boolean,
  _sidebarWidth?: number,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return RIGHT_MIN_WIDTH;
  }
  const reserve = computeSheetLeftReserve(viewportWidth);
  return Math.max(
    RIGHT_MIN_WIDTH,
    Math.round(viewportWidth - reserve - FLOATING_EDGE_GAP),
  );
}

/**
 * Computes a plugin Sheet's default pixel width from its clamped `defaultWidthRatio` in `[0.45, 0.80]`,
 * bounded within `[RIGHT_MIN_WIDTH(340), sheetMax]` so the >= 88px left safety reserve is never violated.
 */
export function computePluginDefaultSheetWidth(
  viewportWidth: number,
  defaultWidthRatio?: number | null,
): number {
  const sheetMax = computeSheetMaxWidth(viewportWidth);
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return RIGHT_MIN_WIDTH;
  }
  const clampedRatio = clampPluginSheetWidthRatio(defaultWidthRatio);
  const desired = Math.round(viewportWidth * clampedRatio);
  return Math.max(RIGHT_MIN_WIDTH, Math.min(sheetMax, desired));
}

/**
 * Computes the Left Side safe corridor horizontal insets driven exclusively by the
 * base widths of Sidebar and Right Side (never affected by floating Sheet overlays or Hover Peek).
 */
export function computeCorridorInsets(params: {
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightOpen: boolean;
  rightBaseWidth: number;
  viewportWidth?: number;
}): { left: number; right: number } {
  const vw = params.viewportWidth ?? 1440;
  if (vw < 1024) {
    return { left: 0, right: 0 };
  }
  const left = params.sidebarOpen
    ? clamp(params.sidebarWidth, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX) + FLOATING_EDGE_GAP
    : 0;
  const right = params.rightOpen
    ? Math.max(RIGHT_MIN_WIDTH, Math.round(params.rightBaseWidth)) + FLOATING_EDGE_GAP
    : 0;
  return { left, right };
}

/**
 * Pure selector deriving mutually exclusive status dot priority for a sidebar conversation row:
 * `approval_needed` > `running` > `unread` > `idle`.
 */
export function deriveSidebarSessionIndicator(params: {
  sessionId: string;
  activeSessionId: string | null;
  pendingApprovalCount: number;
  isStreaming: boolean;
  latestSeq: number;
  lastReadSeq: number;
}): SidebarSessionIndicator {
  if (params.pendingApprovalCount > 0) return 'approval_needed';
  if (params.isStreaming) return 'running';
  if (params.sessionId !== params.activeSessionId && params.latestSeq > params.lastReadSeq) {
    return 'unread';
  }
  return 'idle';
}

export interface OverlayOcclusionSnapshot {
  readonly commandPaletteOpen: boolean;
  readonly popoverOpenCount: number;
  readonly modalOpenCount: number;
  readonly rightDragging: boolean;
  readonly hoverCardOpen: boolean;
  readonly rightSplit: boolean;
  readonly panes: readonly [RightPaneState, RightPaneState];
}

/**
 * Pure selector aggregating global floating overlays that must occlude native Electron
 * surfaces (e.g. WebContentsView in design/0013) via capturePage() freeze.
 */
export function selectGlobalOverlayOccluded(state: OverlayOcclusionSnapshot): boolean {
  return (
    state.commandPaletteOpen ||
    state.popoverOpenCount > 0 ||
    state.modalOpenCount > 0 ||
    state.rightDragging ||
    state.hoverCardOpen
  );
}

/**
 * Pure selector determining whether a specific Right Side pane is occluded either by a
 * global overlay (⌘K, Popover, Modal, HoverCard, drag) OR by the sibling split pane's
 * Z-25 full-height Sheet.
 */
export function selectPaneOccludedForBrowser(
  state: OverlayOcclusionSnapshot,
  paneIdx: 0 | 1,
): boolean {
  if (selectGlobalOverlayOccluded(state)) {
    return true;
  }
  if (!state.rightSplit) {
    return false;
  }
  const siblingIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
  return Boolean(state.panes[siblingIdx]?.sheetOpen);
}

export function createDefaultPane(
  openTabs: RightSideModuleId[],
  activeTab: RightSideModuleId | null,
  fsViewMode: 'content' | 'diff' = 'content',
): RightPaneState {
  return {
    openTabs: [...openTabs],
    activeTab,
    openPluginTabs: [],
    activePluginTabId: null,
    sheetOpen: false,
    customSheetWidth: null,
    selectedItemPath: null,
    fsViewMode,
    fsFilter: '',
  };
}

export function createInitialRightPanes(): [RightPaneState, RightPaneState] {
  return [
    createDefaultPane(['git', 'files'], 'git', 'diff'),
    createDefaultPane(['files'], 'files', 'content'),
  ];
}

function toPersistedRightPanes(
  panes: [RightPaneState, RightPaneState],
): [PersistedRightPaneState, PersistedRightPaneState] {
  return [
    {
      openTabs: [...panes[0].openTabs],
      activeTab: panes[0].activeTab,
      fsViewMode: panes[0].fsViewMode,
    },
    {
      openTabs: [...panes[1].openTabs],
      activeTab: panes[1].activeTab,
      fsViewMode: panes[1].fsViewMode,
    },
  ];
}

function hydratePaneFromPersisted(
  persisted: PersistedRightPaneState | undefined,
  fallback: RightPaneState,
): RightPaneState {
  if (!persisted || !Array.isArray(persisted.openTabs)) {
    return fallback;
  }
  const openTabs = persisted.openTabs.filter(
    (tab, idx, arr): tab is RightSideModuleId =>
      tab in MODULE_META_MAP && arr.indexOf(tab) === idx,
  );
  const activeTab: RightSideModuleId | null =
    persisted.activeTab === null
      ? null
      : persisted.activeTab && openTabs.includes(persisted.activeTab)
        ? persisted.activeTab
        : (openTabs[0] ?? null);
  return {
    openTabs,
    activeTab,
    openPluginTabs: [],
    activePluginTabId: null,
    sheetOpen: false,
    customSheetWidth: null,
    selectedItemPath: null,
    fsViewMode: persisted.fsViewMode === 'diff' ? 'diff' : 'content',
    fsFilter: '',
  };
}

function querySystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function querySystemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  if (theme === 'dark' || theme === 'light') return theme;
  return querySystemPrefersDark() ? 'dark' : 'light';
}

export function resolveMotionMode(motionMode: MotionMode): ResolvedMotionMode {
  if (motionMode === 'full' || motionMode === 'reduced' || motionMode === 'off') {
    return motionMode;
  }
  return querySystemPrefersReducedMotion() ? 'reduced' : 'full';
}

/**
 * Synchronizes `html.dark`, `html[data-theme]`, `html[data-motion]`, and
 * `html[data-window-visible]` attributes on `document.documentElement`.
 * Safe no-op in non-DOM (Node/Vitest) environments.
 */
export function syncDocumentThemeAndMotion(state: {
  resolvedTheme: ResolvedTheme;
  resolvedMotionMode: ResolvedMotionMode;
  isWindowVisible: boolean;
}): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.classList.toggle('dark', state.resolvedTheme === 'dark');
  root.dataset.theme = state.resolvedTheme;
  root.dataset.motion = state.isWindowVisible ? state.resolvedMotionMode : 'off';
  root.dataset.windowVisible = state.isWindowVisible ? 'true' : 'false';
}

export interface UiStoreState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  motionMode: MotionMode;
  resolvedMotionMode: ResolvedMotionMode;

  sidebarOpen: boolean;
  sidebarWidth: number;
  sidebarPeekOpen: boolean;
  sidebarQuery: string;
  /** Pinned conversation IDs only (folders/projects are strictly forbidden from pinning). */
  pinnedSessionIds: string[];
  /** Local fallback aliases when Daemon does not implement UpdateSessionMetadata. */
  localSessionAliases: Record<string, string>;
  /** Latest read sequence number per session for unread dot calculation. */
  sessionReadSeq: Record<string, number>;

  /** v2 Right Side container state. */
  rightOpen: boolean;
  rightBaseWidth: number;
  rightSplit: boolean;
  splitRatio: number;
  panes: [RightPaneState, RightPaneState];

  /** Registered `ui.right_side@v1` plugin slots keyed by `plugin:<plugin-id>`. */
  rightSidePluginSlots: Record<string, RightSidePluginSlot>;

  /** Global overlay occlusion signals (⌘K / Popover / Modal / Drag / HoverCard). */
  commandPaletteOpen: boolean;
  popoverOpenCount: number;
  modalOpenCount: number;
  rightDragging: boolean;
  hoverCardOpen: boolean;

  /** design/0015: Whether public Web URL OG link preview is enabled. */
  webLinkPreviewEnabled: boolean;

  /** Legacy v1 mirrors kept synchronized. */
  inspectorOpen: boolean;
  inspectorWidth: number;

  isWindowVisible: boolean;
  simulatedRuntime: RuntimeKind | null;
  toasts: UiToast[];

  hydrateFromPreferences: () => Promise<DesktopPreferences | null>;
  setTheme: (theme: ThemeMode) => void;
  setMotionMode: (motionMode: MotionMode) => void;
  setWebLinkPreviewEnabled: (enabled: boolean) => void;

  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setSidebarPeekOpen: (open: boolean) => void;
  setSidebarQuery: (query: string) => void;
  togglePinSession: (sessionId: string) => void;
  setLocalSessionAlias: (sessionId: string, alias: string) => void;
  markSessionRead: (sessionId: string, seq: number) => void;

  setRightOpen: (open: boolean) => void;
  toggleRight: () => void;
  setRightBaseWidth: (width: number) => void;
  toggleRightSplit: () => void;
  setRightSplit: (split: boolean) => void;
  setSplitRatio: (ratio: number) => void;

  openModuleInPane: (paneIdx: 0 | 1, moduleId: RightSideModuleId) => void;
  closeTabInPane: (paneIdx: 0 | 1, moduleId: RightSideModuleId) => void;
  openPluginInPane: (paneIdx: 0 | 1, pluginIdOrTabId: string) => boolean;
  closePluginTabInPane: (paneIdx: 0 | 1, pluginIdOrTabId: string) => void;
  registerRightSidePluginSlot: (input: RightSidePluginSlotInput) => RightSidePluginSlot;
  unregisterRightSidePluginSlot: (pluginIdOrTabId: string) => void;
  requestPluginSheetOpen: (paneIdx: 0 | 1, pluginIdOrTabId: string, itemPath?: string | null) => boolean;

  selectItemForSheet: (paneIdx: 0 | 1, itemPath: string) => void;
  setPaneSheetWidth: (paneIdx: 0 | 1, width: number | null) => void;
  collapsePaneSheet: (paneIdx: 0 | 1) => void;
  collapseAllSheets: () => void;
  setPaneFsViewMode: (paneIdx: 0 | 1, mode: 'content' | 'diff') => void;
  setPaneFsFilter: (paneIdx: 0 | 1, filter: string) => void;

  /** Global occlusion state actions. */
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  adjustPopoverOpenCount: (delta: number) => void;
  setPopoverOpen: (open: boolean) => void;
  adjustModalOpenCount: (delta: number) => void;
  setModalOpen: (open: boolean) => void;
  setRightDragging: (dragging: boolean) => void;
  setHoverCardOpen: (open: boolean) => void;

  /** Legacy v1 action aliases bridging to v2 Right Side actions. */
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorWidth: (width: number) => void;

  setWindowVisible: (visible: boolean) => void;
  setSimulatedRuntime: (runtime: RuntimeKind | null) => void;
  syncSystemMediaQueries: () => void;
  pushToast: (message: string, level?: UiToast['level']) => string;
  dismissToast: (id: string) => void;
  reset: () => void;
}

const initialTheme: ThemeMode = 'dark';
const initialMotion: MotionMode = 'system';

export const useUiStore = create<UiStoreState>((set, get) => ({
  theme: initialTheme,
  resolvedTheme: resolveTheme(initialTheme),
  motionMode: initialMotion,
  resolvedMotionMode: resolveMotionMode(initialMotion),

  sidebarOpen: true,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  sidebarPeekOpen: false,
  sidebarQuery: '',
  pinnedSessionIds: [],
  localSessionAliases: {},
  sessionReadSeq: {},

  rightOpen: false,
  rightBaseWidth: RIGHT_BASE_WIDTH_DEFAULT,
  rightSplit: false,
  splitRatio: SPLIT_RATIO_DEFAULT,
  panes: createInitialRightPanes(),

  rightSidePluginSlots: {},

  commandPaletteOpen: false,
  popoverOpenCount: 0,
  modalOpenCount: 0,
  rightDragging: false,
  hoverCardOpen: false,

  webLinkPreviewEnabled: true,

  inspectorOpen: false,
  inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,

  isWindowVisible: true,
  simulatedRuntime: null,
  toasts: [],

  hydrateFromPreferences: async () => {
    try {
      const prefs = await getZephyrClient().getPreferences();
      const theme: ThemeMode = prefs.theme ?? get().theme;
      const motionMode: MotionMode = prefs.motionMode ?? get().motionMode;
      const resolvedTheme = resolveTheme(theme);
      const resolvedMotionMode = resolveMotionMode(motionMode);

      const rightOpen = prefs.rightOpen ?? prefs.inspectorOpen ?? false;
      const rawRightWidth = prefs.rightBaseWidth ?? prefs.inspectorWidth ?? RIGHT_BASE_WIDTH_DEFAULT;
      const rightBaseWidth = clamp(rawRightWidth, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
      const defaultPanes = createInitialRightPanes();
      const panes: [RightPaneState, RightPaneState] = prefs.rightPanes
        ? [
            hydratePaneFromPersisted(prefs.rightPanes[0], defaultPanes[0]),
            hydratePaneFromPersisted(prefs.rightPanes[1], defaultPanes[1]),
          ]
        : defaultPanes;

      const nextState = {
        theme,
        resolvedTheme,
        motionMode,
        resolvedMotionMode,
        webLinkPreviewEnabled: prefs.webLinkPreviewEnabled ?? true,
        sidebarOpen: prefs.sidebarOpen ?? true,
        sidebarWidth: clamp(
          prefs.sidebarWidth || SIDEBAR_WIDTH_DEFAULT,
          SIDEBAR_WIDTH_MIN,
          SIDEBAR_WIDTH_MAX,
        ),
        rightOpen,
        rightBaseWidth,
        rightSplit: prefs.rightSplit ?? false,
        splitRatio: clampRatio(
          prefs.splitRatio ?? SPLIT_RATIO_DEFAULT,
          SPLIT_RATIO_MIN,
          SPLIT_RATIO_MAX,
        ),
        panes,
        inspectorOpen: rightOpen,
        inspectorWidth: rightBaseWidth,
        pinnedSessionIds: Array.isArray(prefs.pinnedSessionIds) ? [...prefs.pinnedSessionIds] : [],
        localSessionAliases:
          prefs.localSessionAliases && typeof prefs.localSessionAliases === 'object'
            ? { ...prefs.localSessionAliases }
            : {},
      };

      set(nextState);
      syncDocumentThemeAndMotion({
        resolvedTheme,
        resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      return prefs;
    } catch {
      syncDocumentThemeAndMotion({
        resolvedTheme: get().resolvedTheme,
        resolvedMotionMode: get().resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      return null;
    }
  },

  setTheme: (theme) => {
    const resolvedTheme = resolveTheme(theme);
    set({ theme, resolvedTheme });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getZephyrClient()
      .updatePreferences({ theme })
      .catch(() => {});
  },

  setMotionMode: (motionMode) => {
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ motionMode, resolvedMotionMode });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getZephyrClient()
      .updatePreferences({ motionMode })
      .catch(() => {});
  },

  setWebLinkPreviewEnabled: (webLinkPreviewEnabled) => {
    set({ webLinkPreviewEnabled });
    void getZephyrClient()
      .updatePreferences({ webLinkPreviewEnabled })
      .catch(() => {});
  },

  setSidebarOpen: (sidebarOpen) => {
    set((prev) => ({
      sidebarOpen,
      sidebarPeekOpen: sidebarOpen ? false : prev.sidebarPeekOpen,
    }));
    void getZephyrClient()
      .updatePreferences({ sidebarOpen })
      .catch(() => {});
  },

  toggleSidebar: () => {
    get().setSidebarOpen(!get().sidebarOpen);
  },

  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX);
    set({ sidebarWidth });
    void getZephyrClient()
      .updatePreferences({ sidebarWidth })
      .catch(() => {});
  },

  setSidebarPeekOpen: (sidebarPeekOpen) => {
    set({ sidebarPeekOpen });
  },

  setSidebarQuery: (sidebarQuery) => {
    set({ sidebarQuery });
  },

  togglePinSession: (sessionId) => {
    const id = sessionId.trim();
    if (!id) return;
    const current = get().pinnedSessionIds;
    const pinnedSessionIds = current.includes(id)
      ? current.filter((item) => item !== id)
      : [id, ...current];
    set({ pinnedSessionIds });
    void getZephyrClient()
      .updatePreferences({ pinnedSessionIds })
      .catch(() => {});
  },

  setLocalSessionAlias: (sessionId, alias) => {
    const id = sessionId.trim();
    if (!id) return;
    const trimmed = alias.trim().slice(0, 160);
    const nextAliases = { ...get().localSessionAliases };
    if (trimmed) {
      nextAliases[id] = trimmed;
    } else {
      delete nextAliases[id];
    }
    set({ localSessionAliases: nextAliases });
    void getZephyrClient()
      .updatePreferences({ localSessionAliases: nextAliases })
      .catch(() => {});
  },

  markSessionRead: (sessionId, seq) => {
    if (!sessionId || !Number.isFinite(seq)) return;
    const prevSeq = get().sessionReadSeq[sessionId] ?? 0;
    if (seq <= prevSeq) return;
    set((prev) => ({
      sessionReadSeq: {
        ...prev.sessionReadSeq,
        [sessionId]: seq,
      },
    }));
  },

  setRightOpen: (rightOpen) => {
    set((prev) => ({
      rightOpen,
      inspectorOpen: rightOpen,
      panes: rightOpen
        ? prev.panes
        : [
            { ...prev.panes[0], sheetOpen: false },
            { ...prev.panes[1], sheetOpen: false },
          ],
    }));
    void getZephyrClient()
      .updatePreferences({ rightOpen, inspectorOpen: rightOpen })
      .catch(() => {});
  },

  toggleRight: () => {
    get().setRightOpen(!get().rightOpen);
  },

  setRightBaseWidth: (width) => {
    const rightBaseWidth = clamp(width, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
    set({ rightBaseWidth, inspectorWidth: rightBaseWidth });
    void getZephyrClient()
      .updatePreferences({ rightBaseWidth, inspectorWidth: rightBaseWidth })
      .catch(() => {});
  },

  setRightSplit: (rightSplit) => {
    set((prev) => ({
      rightSplit,
      panes: [
        { ...prev.panes[0], sheetOpen: false },
        { ...prev.panes[1], sheetOpen: false },
      ],
    }));
    void getZephyrClient()
      .updatePreferences({ rightSplit })
      .catch(() => {});
  },

  toggleRightSplit: () => {
    get().setRightSplit(!get().rightSplit);
  },

  setSplitRatio: (ratio) => {
    const splitRatio = clampRatio(ratio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX);
    set({ splitRatio });
    void getZephyrClient()
      .updatePreferences({ splitRatio })
      .catch(() => {});
  },

  openModuleInPane: (paneIdx, moduleId) => {
    const prev = get();
    const target = prev.panes[paneIdx];
    const openTabs = target.openTabs.includes(moduleId)
      ? target.openTabs
      : [...target.openTabs, moduleId];
    const allowSheet = isSheetAllowedModule(moduleId);
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab: moduleId,
      activePluginTabId: null,
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet ? target.selectedItemPath : null,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
    void getZephyrClient()
      .updatePreferences({
        rightOpen: true,
        inspectorOpen: true,
        rightPanes: toPersistedRightPanes(nextPanes),
      })
      .catch(() => {});
  },

  closeTabInPane: (paneIdx, moduleId) => {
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
    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const allowSheet = isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots);
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab,
      activePluginTabId,
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet ? target.selectedItemPath : null,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({ panes: nextPanes });
    void getZephyrClient()
      .updatePreferences({ rightPanes: toPersistedRightPanes(nextPanes) })
      .catch(() => {});
  },

  registerRightSidePluginSlot: (input) => {
    const normalized = normalizePluginSlot(input);
    set((prev) => {
      if (!normalized.register) {
        // Unmount if previously registered and now register=false
        const nextSlots = { ...prev.rightSidePluginSlots };
        delete nextSlots[normalized.tabId];
        const cleanPane = (pane: RightPaneState): RightPaneState => {
          const openPluginTabs = pane.openPluginTabs.filter((t) => t !== normalized.tabId);
          const wasActive = pane.activePluginTabId === normalized.tabId;
          const activePluginTabId = wasActive ? (openPluginTabs[0] ?? null) : pane.activePluginTabId;
          const activeTab =
            wasActive && !activePluginTabId ? (pane.openTabs[0] ?? null) : pane.activeTab;
          return {
            ...pane,
            openPluginTabs,
            activePluginTabId,
            activeTab,
            sheetOpen: wasActive ? false : pane.sheetOpen,
            selectedItemPath: wasActive ? null : pane.selectedItemPath,
          };
        };
        return {
          rightSidePluginSlots: nextSlots,
          panes: [cleanPane(prev.panes[0]), cleanPane(prev.panes[1])],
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
      const cleanPane = (pane: RightPaneState): RightPaneState => {
        const openPluginTabs = pane.openPluginTabs.filter((t) => t !== tabId);
        const wasActive = pane.activePluginTabId === tabId;
        const activePluginTabId = wasActive ? (openPluginTabs[0] ?? null) : pane.activePluginTabId;
        const activeTab =
          wasActive && !activePluginTabId ? (pane.openTabs[0] ?? null) : pane.activeTab;
        return {
          ...pane,
          openPluginTabs,
          activePluginTabId,
          activeTab,
          sheetOpen: wasActive ? false : pane.sheetOpen,
          selectedItemPath: wasActive ? null : pane.selectedItemPath,
        };
      };
      return {
        rightSidePluginSlots: nextSlots,
        panes: [cleanPane(prev.panes[0]), cleanPane(prev.panes[1])],
      };
    });
  },

  openPluginInPane: (paneIdx, pluginIdOrTabId) => {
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

    const shouldAutoOpenSheet = slot.sheet.enabled && slot.sheet.policy === 'sheet-on-open';
    const allowSheet = slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';

    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      sheetOpen: shouldAutoOpenSheet ? true : allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet ? target.selectedItemPath : null,
    };

    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState =
      shouldAutoOpenSheet && other.sheetOpen ? { ...other, sheetOpen: false } : other;

    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
    return true;
  },

  closePluginTabInPane: (paneIdx, pluginIdOrTabId) => {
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

    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const allowSheet = isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots);
    const nextPane: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId,
      activeTab,
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet ? target.selectedItemPath : null,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({ panes: nextPanes });
  },

  requestPluginSheetOpen: (paneIdx, pluginIdOrTabId, itemPath = null) => {
    const prev = get();
    const tabId = isPluginTabId(pluginIdOrTabId)
      ? pluginIdOrTabId
      : toPluginTabId(pluginIdOrTabId);
    const slot = prev.rightSidePluginSlots[tabId];
    // spec/0005 redline: block open_sheet if not registered or sheet.enabled === false / locked-compact
    if (!slot || !slot.register || !slot.sheet.enabled || slot.sheet.policy === 'locked-compact') {
      return false;
    }

    const target = prev.panes[paneIdx];
    const openPluginTabs = target.openPluginTabs.includes(tabId)
      ? target.openPluginTabs
      : [...target.openPluginTabs, tabId];

    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      sheetOpen: true,
      selectedItemPath: itemPath ?? target.selectedItemPath,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    const nextOther: RightPaneState = other.sheetOpen ? { ...other, sheetOpen: false } : other;
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
    return true;
  },

  selectItemForSheet: (paneIdx, itemPath) => {
    const prev = get();
    const target = prev.panes[paneIdx];
    const effectiveTab = getEffectiveActiveTab(target);
    if (!isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots)) {
      return;
    }
    const nextTarget: RightPaneState = {
      ...target,
      sheetOpen: true,
      selectedItemPath: itemPath,
    };
    const otherIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
    const other = prev.panes[otherIdx];
    // Mutually exclusive full-height sheet expansion when split is active
    const nextOther: RightPaneState = other.sheetOpen ? { ...other, sheetOpen: false } : other;

    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
  },

  setPaneSheetWidth: (paneIdx, width) => {
    set((prev) => {
      const target = prev.panes[paneIdx];
      const customSheetWidth =
        width === null ? null : Math.max(RIGHT_MIN_WIDTH, Math.round(width));
      const nextPane: RightPaneState = { ...target, customSheetWidth };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  collapsePaneSheet: (paneIdx) => {
    set((prev) => {
      const target = prev.panes[paneIdx];
      if (!target.sheetOpen) return prev;
      const nextPane: RightPaneState = { ...target, sheetOpen: false };
      const panes: [RightPaneState, RightPaneState] =
        paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
      return { panes };
    });
  },

  collapseAllSheets: () => {
    set((prev) => {
      if (!prev.panes[0].sheetOpen && !prev.panes[1].sheetOpen) return prev;
      return {
        panes: [
          { ...prev.panes[0], sheetOpen: false },
          { ...prev.panes[1], sheetOpen: false },
        ],
      };
    });
  },

  setPaneFsViewMode: (paneIdx, mode) => {
    const prev = get();
    const target = prev.panes[paneIdx];
    const nextPane: RightPaneState = { ...target, fsViewMode: mode };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
    set({ panes: nextPanes });
    void getZephyrClient()
      .updatePreferences({ rightPanes: toPersistedRightPanes(nextPanes) })
      .catch(() => {});
  },

  setPaneFsFilter: (paneIdx, filter) => {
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

  setCommandPaletteOpen: (commandPaletteOpen) => {
    set({ commandPaletteOpen });
  },

  toggleCommandPalette: () => {
    set((prev) => ({ commandPaletteOpen: !prev.commandPaletteOpen }));
  },

  adjustPopoverOpenCount: (delta) => {
    set((prev) => ({
      popoverOpenCount: Math.max(0, prev.popoverOpenCount + delta),
    }));
  },

  setPopoverOpen: (open) => {
    set((prev) => ({
      popoverOpenCount: open ? prev.popoverOpenCount + 1 : Math.max(0, prev.popoverOpenCount - 1),
    }));
  },

  adjustModalOpenCount: (delta) => {
    set((prev) => ({
      modalOpenCount: Math.max(0, prev.modalOpenCount + delta),
    }));
  },

  setModalOpen: (open) => {
    set((prev) => ({
      modalOpenCount: open ? prev.modalOpenCount + 1 : Math.max(0, prev.modalOpenCount - 1),
    }));
  },

  setRightDragging: (rightDragging) => {
    set({ rightDragging });
  },

  setHoverCardOpen: (hoverCardOpen) => {
    set({ hoverCardOpen });
  },

  setWindowVisible: (isWindowVisible) => {
    if (get().isWindowVisible === isWindowVisible) return;
    set({ isWindowVisible });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible,
    });
  },

  setSimulatedRuntime: (simulatedRuntime) => {
    setSimulatedRuntimeOverride(simulatedRuntime);
    set({ simulatedRuntime });
  },

  syncSystemMediaQueries: () => {
    const { theme, motionMode, isWindowVisible } = get();
    const resolvedTheme = resolveTheme(theme);
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ resolvedTheme, resolvedMotionMode });
    syncDocumentThemeAndMotion({ resolvedTheme, resolvedMotionMode, isWindowVisible });
  },

  pushToast: (message, level = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((prev) => ({
      toasts: [...prev.toasts.slice(-2), { id, level, message, createdUnixMs: Date.now() }],
    }));
    return id;
  },

  dismissToast: (id) => {
    set((prev) => ({
      toasts: prev.toasts.filter((t) => t.id !== id),
    }));
  },

  reset: () => {
    setSimulatedRuntimeOverride(null);
    const resolvedTheme = resolveTheme(initialTheme);
    const resolvedMotionMode = resolveMotionMode(initialMotion);
    set({
      theme: initialTheme,
      resolvedTheme,
      motionMode: initialMotion,
      resolvedMotionMode,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      sidebarPeekOpen: false,
      sidebarQuery: '',
      pinnedSessionIds: [],
      localSessionAliases: {},
      sessionReadSeq: {},
      rightOpen: false,
      rightBaseWidth: RIGHT_BASE_WIDTH_DEFAULT,
      rightSplit: false,
      splitRatio: SPLIT_RATIO_DEFAULT,
      panes: createInitialRightPanes(),
      rightSidePluginSlots: {},
      inspectorOpen: false,
      inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,
      commandPaletteOpen: false,
      popoverOpenCount: 0,
      modalOpenCount: 0,
      rightDragging: false,
      hoverCardOpen: false,
      webLinkPreviewEnabled: true,
      isWindowVisible: true,
      simulatedRuntime: null,
      toasts: [],
    });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      resolvedMotionMode,
      isWindowVisible: true,
    });
  },
}));
