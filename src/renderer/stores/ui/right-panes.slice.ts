/**
 * `[Renderer]` 右侧浮动容器、1:2 分栏、内置/插件页签与全高互斥 Sheet 动作切片。
 */

import type { StateCreator } from 'zustand';
import { getVerdorClient } from '@/platform/runtime';
import {
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './constants';
import { clamp, clampRatio } from './geometry-helpers';
import {
  getEffectiveActiveTab,
  isPluginTabId,
  isSheetAllowedModule,
  isSheetAllowedTab,
  normalizeFsViewMode,
  normalizePluginSlot,
  toPersistedRightPanes,
  toPluginTabId,
} from './pane-helpers';
import type { PluginTabId, RightPaneState, RightSideTabId, UiStoreState } from './types';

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
  | 'setSplitRatio'
  | 'setBoardPlacement'
  | 'setFloatingOverlayHeightPct'
  | 'openModuleInPane'
  | 'closeTabInPane'
  | 'registerRightSidePluginSlot'
  | 'unregisterRightSidePluginSlot'
  | 'openPluginInPane'
  | 'closePluginTabInPane'
  | 'requestPluginSheetOpen'
  | 'selectItemForSheet'
  | 'selectFolderInFilesPane'
  | 'setPaneSheetWidth'
  | 'collapsePaneSheet'
  | 'collapseAllSheets'
  | 'setPaneFsViewMode'
  | 'setPaneFsFilter'
  | 'setInspectorOpen'
  | 'toggleInspector'
  | 'setInspectorWidth'
>;

/**
 * 判断跨右侧页签切换时是否可沿用当前 `selectedItemPath`。
 *
 * @remarks
 * 仅在同一页签内或同属工作区文件路径语义域（`git` ↔ `files`）切换时保留选中路径；
 * 跨 `browser`（标签 ID）或插件槽位（自定义条目 ID）切换时清空路径，避免跨语义串味，
 * 但绝不影响目标页签支持 Sheet 时的展开保持（`sheetOpen`）。
 */
function preservesSelectedItemAcrossSwitch(
  prevTab: RightSideTabId | null,
  nextTab: RightSideTabId | null,
): boolean {
  if (!prevTab || !nextTab) return false;
  if (prevTab === nextTab) return true;
  const isFileDomain = (tab: RightSideTabId) => tab === 'git' || tab === 'files';
  return isFileDomain(prevTab) && isFileDomain(nextTab);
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
    void getVerdorClient()
      .updatePreferences({ rightOpen, inspectorOpen: rightOpen })
      .catch(() => {});
  },

  toggleRight: () => {
    get().setRightOpen(!get().rightOpen);
  },

  setRightBaseWidth: (width) => {
    const rightBaseWidth = clamp(width, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
    set({ rightBaseWidth, inspectorWidth: rightBaseWidth });
    void getVerdorClient()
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
    void getVerdorClient()
      .updatePreferences({ rightSplit })
      .catch(() => {});
  },

  toggleRightSplit: () => {
    get().setRightSplit(!get().rightSplit);
  },

  setSplitRatio: (ratio) => {
    const splitRatio = clampRatio(ratio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX);
    set({ splitRatio });
    void getVerdorClient()
      .updatePreferences({ splitRatio })
      .catch(() => {});
  },

  setBoardPlacement: (boardPlacement) => {
    set({ boardPlacement });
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

  openModuleInPane: (paneIdx, moduleId) => {
    const prev = get();
    const target = prev.panes[paneIdx];
    const openTabs = target.openTabs.includes(moduleId)
      ? target.openTabs
      : [...target.openTabs, moduleId];
    const prevTab = getEffectiveActiveTab(target);
    const allowSheet = isSheetAllowedModule(moduleId);
    const keepsSelection = preservesSelectedItemAcrossSwitch(prevTab, moduleId);
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab: moduleId,
      activePluginTabId: null,
      // 已打开 Sheet 时切入支持 Sheet 的模块（git / files / browser）保持展开不收缩；
      // 切入不支持 Sheet 的模块（board / terminal）立即收缩。
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet && keepsSelection ? target.selectedItemPath : null,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
    void getVerdorClient()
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
    const prevTab = getEffectiveActiveTab(target);
    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const allowSheet = isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots);
    const keepsSelection = preservesSelectedItemAcrossSwitch(prevTab, effectiveTab);
    const nextPane: RightPaneState = {
      ...target,
      openTabs,
      activeTab,
      activePluginTabId,
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet && keepsSelection ? target.selectedItemPath : null,
    };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];

    set({ panes: nextPanes });
    void getVerdorClient()
      .updatePreferences({ rightPanes: toPersistedRightPanes(nextPanes) })
      .catch(() => {});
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

    const prevTab = getEffectiveActiveTab(target);
    const shouldAutoOpenSheet = slot.sheet.enabled && slot.sheet.policy === 'sheet-on-open';
    const allowSheet = slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
    const keepsSelection = preservesSelectedItemAcrossSwitch(prevTab, tabId);

    const nextTarget: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId: tabId,
      sheetOpen: shouldAutoOpenSheet ? true : allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet && keepsSelection ? target.selectedItemPath : null,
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

    const prevTab = getEffectiveActiveTab(target);
    const effectiveTab: RightSideTabId | null = activePluginTabId ?? activeTab;
    const allowSheet = isSheetAllowedTab(effectiveTab, prev.rightSidePluginSlots);
    const keepsSelection = preservesSelectedItemAcrossSwitch(prevTab, effectiveTab);
    const nextPane: RightPaneState = {
      ...target,
      openPluginTabs,
      activePluginTabId,
      activeTab,
      sheetOpen: allowSheet ? target.sheetOpen : false,
      selectedItemPath: allowSheet && keepsSelection ? target.selectedItemPath : null,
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
    // 遵守 spec/0005 红线：未注册、未启用 Sheet 或策略为 locked-compact 的插件禁止展开 Sheet。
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
    // 1:2 分屏激活时，上下分栏的全高 Sheet 必须严格保持互斥。
    const nextOther: RightPaneState = other.sheetOpen ? { ...other, sheetOpen: false } : other;

    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextTarget, nextOther] : [nextOther, nextTarget];

    set({
      rightOpen: true,
      inspectorOpen: true,
      panes: nextPanes,
    });
  },

  selectFolderInFilesPane: (paneIdx, folderPath) => {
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
      panes: nextPanes,
    });
    void getVerdorClient()
      .updatePreferences({
        rightOpen: true,
        inspectorOpen: true,
        rightPanes: toPersistedRightPanes(nextPanes),
      })
      .catch(() => {});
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
    const nextPane: RightPaneState = { ...target, fsViewMode: normalizeFsViewMode(mode) };
    const nextPanes: [RightPaneState, RightPaneState] =
      paneIdx === 0 ? [nextPane, prev.panes[1]] : [prev.panes[0], nextPane];
    set({ panes: nextPanes });
    void getVerdorClient()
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
});

// ==============================
// 私有分栏清理辅助函数
// ==============================

// 从指定分栏移除已注销或取消注册的插件页签，并按索引安全回退激活态。
function cleanPluginTabFromPane(pane: RightPaneState, tabId: PluginTabId): RightPaneState {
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
}
