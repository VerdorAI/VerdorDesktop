/**
 * `[Renderer]` 右侧栏模块元数据查询、插件页签槽位归一化与分栏持久化转换辅助函数。
 */

import {
  hasArtifactsV1Capability,
  type PersistedRightPaneState,
  type RightSideFsViewMode,
  type RightSideModuleId,
} from '@shared/types/index';
import {
  MODULE_META_MAP,
  PLUGIN_SHEET_WIDTH_RATIO_DEFAULT,
  PLUGIN_SHEET_WIDTH_RATIO_MAX,
  PLUGIN_SHEET_WIDTH_RATIO_MIN,
  RIGHT_SIDE_MODULES,
} from './constants';
import type {
  CanonicalRightSideFsViewMode,
  PluginSheetPolicy,
  PluginTabId,
  RightModuleSheetPolicy,
  RightPaneState,
  RightSideModuleMeta,
  RightSidePluginSlot,
  RightSidePluginSlotInput,
  RightSideTabId,
} from './types';

// ==============================
// 导出页签识别与模块元信息查询
// ==============================

/**
 * 将原始插件 ID 转换为右侧栏标准页签标识符 `plugin:<pluginId>`。
 *
 * @param pluginId - 原始插件标识符
 * @returns 带 `plugin:` 前缀的标准页签 ID
 */
export function toPluginTabId(pluginId: string): PluginTabId {
  return `plugin:${pluginId.trim()}`;
}

/**
 * 判断传入字符串是否为合法的插件页签标识符（以 `plugin:` 开头且包含非空插件 ID）。
 *
 * @param id - 待检测的页签 ID
 * @returns 若符合 {@link PluginTabId} 格式则返回 `true`
 */
export function isPluginTabId(id: string | null | undefined): id is PluginTabId {
  return typeof id === 'string' && id.startsWith('plugin:') && id.length > 'plugin:'.length;
}

const RIGHT_SIDE_MODULES_WITHOUT_ARTIFACTS: readonly RightSideModuleMeta[] =
  RIGHT_SIDE_MODULES.filter((mod) => mod.id !== 'artifacts');

/**
 * 依据当前已连接服务端握手宣告的能力位过滤可见的右侧内置模块列表。
 *
 * @remarks
 * 仅当 `daemonCapabilities` 包含 `artifacts.v1` 时才展示「产物」模块，连接旧版服务或未连接时自动隐藏。
 * 返回模块级稳定只读数组引用，可直接用于组件渲染而无多余重绘。
 */
export function selectVisibleRightSideModules(
  daemonCapabilities?: readonly string[] | null,
): readonly RightSideModuleMeta[] {
  return hasArtifactsV1Capability(daemonCapabilities)
    ? RIGHT_SIDE_MODULES
    : RIGHT_SIDE_MODULES_WITHOUT_ARTIFACTS;
}

/**
 * 判断传入标识符是否属于官方支持的内置右侧模块 ID。
 *
 * @param id - 待校验的标识符
 * @returns 若在内置模块注册表中存在则返回 `true`
 */
export function isBuiltInRightSideModule(id: string | null | undefined): id is RightSideModuleId {
  return typeof id === 'string' && id in MODULE_META_MAP;
}

/**
 * 读取指定分栏当前实际处于激活态的页签（插件页签优先级高于内置页签）。
 *
 * @param pane - 右侧单分栏状态对象
 * @returns 当前生效的内置或插件页签 ID；无激活页签（Launchpad 空台）时返回 `null`
 */
export function getEffectiveActiveTab(pane: RightPaneState): RightSideTabId | null {
  return pane.activePluginTabId ?? pane.activeTab;
}

/**
 * 获取内置右侧模块的完整元数据。
 *
 * @param moduleId - 内置模块 ID
 * @returns 对应的 {@link RightSideModuleMeta} 描述对象
 */
export function getRightSideModuleMeta(moduleId: RightSideModuleId): RightSideModuleMeta {
  return MODULE_META_MAP[moduleId];
}

/**
 * 判断指定内置右侧模块是否允许弹出全高详情 Sheet。
 *
 * @param moduleId - 内置模块 ID；传 `null` 时直接返回 `false`
 * @returns 模块策略为 `'sheet-on-select'`（如 `git`、`files`、`browser`）或 `'sheet-optional'`（`terminal`）时返回 `true`
 */
export function isSheetAllowedModule(moduleId: RightSideModuleId | null): boolean {
  if (!moduleId) return false;
  const policy = MODULE_META_MAP[moduleId].policy;
  return policy === 'sheet-on-select' || policy === 'sheet-optional';
}

// ==============================
// 导出插件槽位归一化与策略计算
// ==============================

/**
 * 将插件声明的 Sheet 视口宽度比例限幅到 `[0.45, 0.80]` 闭区间内，非法数值回退至 `0.75`。
 *
 * @param ratio - 原始声明的宽度比例
 * @returns 保留三位小数的合法比例数值
 */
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

/**
 * 将外部插件槽位注册输入归一化为安全的 {@link RightSidePluginSlot} 配置。
 *
 * @remarks
 * 当 `sheet.enabled` 为 `false` 时，强制将 `policy` 锁定为 `'locked-compact'`，
 * 防止未开放 Sheet 的插件意外触发展开。
 *
 * @param input - 插件槽位注册原始输入
 * @returns 规范化后的槽位注册条目
 */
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
    chromeMode: input.chromeMode === 'edge' ? 'edge' : 'default',
    keepAlive: Boolean(input.keepAlive),
    registeredViews: input.registeredViews ? [...input.registeredViews] : [],
    supportsBoardTracking: Boolean(input.supportsBoardTracking),
    ...(input.activation ? { activation: input.activation } : {}),
  };
}

/**
 * 解析任意右侧栏页签（内置模块或插件页签）当前生效的 Sheet 策略。
 *
 * @param tabId - 目标页签 ID；为 `null` 时返回 `'locked-compact'`
 * @param pluginSlots - 已注册插件槽位映射表
 * @returns 该页签生效的 {@link PluginSheetPolicy}
 */
export function getRightSideTabPolicy(
  tabId: RightSideTabId | null,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>> = {},
): RightModuleSheetPolicy | PluginSheetPolicy {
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

/**
 * 判断指定右侧栏页签是否允许弹出全高详情 Sheet。
 *
 * @param tabId - 目标页签 ID
 * @param pluginSlots - 已注册插件槽位映射表
 * @returns 策略为 `'sheet-on-select'` 或 `'sheet-on-open'` 时返回 `true`
 */
export function isSheetAllowedTab(
  tabId: RightSideTabId | null,
  pluginSlots: Readonly<Record<string, RightSidePluginSlot>> = {},
): boolean {
  const policy = getRightSideTabPolicy(tabId, pluginSlots);
  return policy === 'sheet-on-select' || policy === 'sheet-optional' || policy === 'sheet-on-open';
}

// ==============================
// 导出默认分栏构造工厂
// ==============================

/**
 * 将历史或外部传入的 `fsViewMode` 归一化为 `'source' | 'diff' | 'render'`（旧值 `'content'` 映射为 `'source'`）。
 */
export function normalizeFsViewMode(
  mode: RightSideFsViewMode | undefined | null,
): CanonicalRightSideFsViewMode {
  if (mode === 'diff' || mode === 'render') return mode;
  return 'source';
}

/**
 * 创建单个右侧分栏的默认运行时状态快照。
 *
 * @param openTabs - 初始已打开的内置模块页签列表
 * @param activeTab - 初始激活的内置模块页签
 * @param fsViewMode - 初始文件查看模式，默认 `'source'`（兼容旧值 `'content'`）
 * @returns 初始化后的 {@link RightPaneState} 对象
 */
export function createDefaultPane(
  openTabs: RightSideModuleId[],
  activeTab: RightSideModuleId | null,
  fsViewMode: RightSideFsViewMode = 'source',
): RightPaneState {
  return {
    openTabs: [...openTabs],
    activeTab,
    openPluginTabs: [],
    activePluginTabId: null,
    openFileTabs: [],
    openPluginViewTabs: [],
    lastActivePluginViewByPlugin: {},
    sheetOpen: false,
    customSheetWidth: null,
    selectedItemPath: null,
    fsViewMode: normalizeFsViewMode(fsViewMode),
    fsFilter: '',
  };
}

/**
 * 创建首次启动或重置时使用的右侧双分栏初始状态元组（上栏 `git`/`files`，下栏 `files`）。
 *
 * @returns 包含 `[pane0, pane1]` 两个独立分栏状态对象的数组元组
 */
export function createInitialRightPanes(): [RightPaneState, RightPaneState] {
  return [
    createDefaultPane(['git', 'files'], 'git', 'diff'),
    createDefaultPane(['files'], 'files', 'source'),
  ];
}

// ==============================
// 内部持久化转换辅助（仅供 UI Store 子模块使用）
// ==============================

/**
 * 将内存中的双分栏完整状态精简转换为可写入磁盘偏好的持久化摘要元组。
 *
 * @internal
 */
export function toPersistedRightPanes(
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

/**
 * 从持久化快照安全水合单张右侧分栏状态（过滤未知模块 ID、忽略瞬态 Sheet 与插件状态）。
 *
 * @internal
 */
export function hydratePaneFromPersisted(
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
    openFileTabs: [],
    openPluginViewTabs: [],
    lastActivePluginViewByPlugin: {},
    sheetOpen: false,
    customSheetWidth: null,
    selectedItemPath: null,
    fsViewMode: normalizeFsViewMode(persisted.fsViewMode),
    fsFilter: '',
  };
}
