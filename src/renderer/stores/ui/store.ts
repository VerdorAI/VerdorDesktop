/**
 * `[Renderer]` 组合桌面壳层初始状态、偏好/侧栏切片与右侧分栏切片的 UI Store 装配入口。
 */

import { create } from 'zustand';
import { BOARD_CARD_ORDER, BOARD_STATUS_MIN } from '@shared/board-preferences';
import { SIDEBAR_GROUP_LIMIT_DEFAULT } from '@shared/sidebar-preferences';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '@shared/types/notifications';
import { getActiveRendererLocale } from '@/i18n';
import { resolveFontState, syncDocumentFonts } from '@/lib/fonts';
import {
  FILES_TREE_WIDTH_DEFAULT,
  INITIAL_AMBIENT_BACKGROUND_MODE,
  INITIAL_ARTIFACT_WEB_OFFLINE_ONLY,
  INITIAL_TIMELINE_PREFERENCES,
  INITIAL_CODE_WRAP,
  INITIAL_COLOR_PALETTE,
  INITIAL_FILES_TREE_COLLAPSED,
  INITIAL_FONT_PREFERENCES,
  INITIAL_LOCAL_LAUNCH_MODE,
  INITIAL_MARKDOWN_AUTO_SAVE,
  INITIAL_MARKDOWN_SCALE,
  INITIAL_MOTION_MODE,
  INITIAL_RENDER_FRAME_RATE_MODE,
  INITIAL_RUNNING_SEND_MODE,
  INITIAL_SOURCE_AUTO_SAVE,
  INITIAL_THEME_MODE,
  INITIAL_UI_LANGUAGE,
  INITIAL_WEB_PREVIEW_ENABLED,
  MARKET_DETAIL_WIDTH_DEFAULT,
  PLUGIN_RAIL_WIDTH_DEFAULT,
  RIGHT_BASE_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_DEFAULT,
  SPLIT_RATIO_DEFAULT,
} from './constants';
import {
  resolveMotionMode,
  resolveTheme,
  syncDocumentThemeAndMotion,
} from './geometry-helpers';
import { createInitialRightPanes } from './pane-helpers';
import {
  clearPendingSessionReadPersistence,
  createPreferencesSidebarSlice,
  loadPersistedCustomKeybindings,
} from './preferences-sidebar.slice';
import { createRightPanesSlice, resetRightDragDirtyFlags } from './right-panes.slice';
import type { UiStoreState } from './types';

// ==============================
// 导出 UI Store 实例
// ==============================

/**
 * 幽篁桌面端壳层布局、主题动效、侧栏及右侧双分栏容器的全局 Zustand Store。
 *
 * @remarks
 * - **选择器稳定性**：订阅状态时建议按基础字段或稳定引用切片选择（例如
 *   `useUiStore((s) => s.sidebarOpen)`），避免在选择器内每次构造新对象；
 * - **渲染外调用**：在快捷键回调、路由守卫或跨 Store 协调（如 `Providers`、`WorkbenchShell`、
 *   `useWorkspaceStore`）中应使用 `useUiStore.getState()` 直接调用动作；
 * - **重置与 DOM 同步**：调用 `reset()` 会将主题与动效属性重新同步至 `document.documentElement`。
 */
const SIDEBAR_VIEW_MODE_STORAGE_KEY = 'verdor.sidebarViewMode';
const GIT_CHANGES_VIEW_MODE_STORAGE_KEY = 'verdor.gitChangesViewMode';

function readInitialSidebarViewMode(): 'status' | 'workspace' | 'free' {
  if (typeof window === 'undefined') return 'status';
  try {
    const raw = window.localStorage?.getItem(SIDEBAR_VIEW_MODE_STORAGE_KEY);
    if (raw === 'workspace' || raw === 'free') return raw;
    return 'status';
  } catch {
    return 'status';
  }
}

function readInitialGitChangesViewMode(): 'tree' | 'list' {
  if (typeof window === 'undefined') return 'tree';
  try {
    const raw = window.localStorage?.getItem(GIT_CHANGES_VIEW_MODE_STORAGE_KEY);
    if (raw === 'list' || raw === 'tree') return raw;
    return 'tree';
  } catch {
    return 'tree';
  }
}

export const useUiStore = create<UiStoreState>((set, get, api) => ({
  theme: INITIAL_THEME_MODE,
  resolvedTheme: resolveTheme(INITIAL_THEME_MODE),
  colorPalette: INITIAL_COLOR_PALETTE,
  uiLanguage: INITIAL_UI_LANGUAGE,
  resolvedLocale: getActiveRendererLocale(),
  localeChangeSeq: 0,
  motionMode: INITIAL_MOTION_MODE,
  resolvedMotionMode: resolveMotionMode(INITIAL_MOTION_MODE),

  sidebarOpen: true,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  sidebarPeekOpen: false,
  sidebarQuery: '',
  sidebarViewMode: readInitialSidebarViewMode(),
  sidebarWorkspaceGroupLimit: SIDEBAR_GROUP_LIMIT_DEFAULT,
  sidebarWorkspaceOrder: [],
  sidebarKindFilter: 'all',
  sidebarRepoFilter: null,
  pinnedSessionIds: [],
  localSessionAliases: {},
  sessionReadSeq: {},

  rightOpen: false,
  gitChangesViewMode: readInitialGitChangesViewMode(),
  rightBaseWidth: RIGHT_BASE_WIDTH_DEFAULT,
  rightSplit: false,
  splitRatio: SPLIT_RATIO_DEFAULT,
  boardPlacement: 'embedded',
  floatingBoardVisible: true,
  floatingOverlayCompact: false,
  floatingOverlayHeightPct: 30,
  floatingBoardWidthPx: 356,
  boardCardOrder: BOARD_CARD_ORDER,
  boardStatusLimit: BOARD_STATUS_MIN,
  subagentRevealSeq: 0,
  sessionBoardRevealSeq: 0,
  startupIntroPending: false,
  panes: createInitialRightPanes(),
  lastTabTransfer: null,

  rightSidePluginSlots: {},
  rightSideContextKind: 'session',
  lastPluginNavigateTarget: null,

  commandPaletteOpen: false,
  diagnosticsModalOpen: false,
  exportLogsModalOpen: false,
  settingsModalOpen: false,
  settingsActiveSection: 'appearance',
  settingsExtensionsTab: 'plugins',
  settingsFocusRowId: null,
  customKeybindings: loadPersistedCustomKeybindings(),
  editSessionModalId: null,
  editSessionModalFocusCreateTag: false,
  filePreviewMaximizedPane: null,
  popoverOpenCount: 0,
  modalOpenCount: 0,
  sidebarDragging: false,
  rightDragging: false,
  hoverCardOpenCount: 0,
  hoverCardOpen: false,

  codeWrap: INITIAL_CODE_WRAP,
  webPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
  webLinkPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
  markdownScale: INITIAL_MARKDOWN_SCALE,
  markdownAutoSave: INITIAL_MARKDOWN_AUTO_SAVE,
  sourceAutoSave: INITIAL_SOURCE_AUTO_SAVE,
  filesTreeCollapsed: INITIAL_FILES_TREE_COLLAPSED,
  filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT,
  artifactWebOfflineOnly: INITIAL_ARTIFACT_WEB_OFFLINE_ONLY,
  renderFrameRateMode: INITIAL_RENDER_FRAME_RATE_MODE,
  ambientBackgroundMode: INITIAL_AMBIENT_BACKGROUND_MODE,
  ...INITIAL_TIMELINE_PREFERENCES,
  runningSendMode: INITIAL_RUNNING_SEND_MODE,
  realtimeDeliveryEnabled: true,
  chatContentMaxWidthPx: null,
  chatContentWidthDraftPx: null,
  pluginDetailContentMaxWidthPx: null,
  pluginDetailContentWidthDraftPx: null,
  pluginRailWidthPx: PLUGIN_RAIL_WIDTH_DEFAULT,
  marketDetailWidthPx: MARKET_DETAIL_WIDTH_DEFAULT,
  fontPreferences: { ...INITIAL_FONT_PREFERENCES },
  resolvedFonts: resolveFontState(INITIAL_FONT_PREFERENCES),
  onboardingCompleted: false,
  localLaunchMode: INITIAL_LOCAL_LAUNCH_MODE,
  notifications: sanitizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),

  inspectorOpen: false,
  inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,

  isWindowVisible: true,
  isWindowFullscreen: false,
  isWindowMaximized: false,
  toasts: [],

  ...createPreferencesSidebarSlice(set, get, api),
  ...createRightPanesSlice(set, get, api),

  markStartupIntroPending: () => {
    if (!get().startupIntroPending) {
      set({ startupIntroPending: true });
    }
  },

  clearStartupIntroPending: () => {
    if (get().startupIntroPending) {
      set({ startupIntroPending: false });
    }
  },

  reset: () => {
    clearPendingSessionReadPersistence();
    resetRightDragDirtyFlags();
    const resolvedTheme = resolveTheme(INITIAL_THEME_MODE);
    const resolvedMotionMode = resolveMotionMode(INITIAL_MOTION_MODE);
    const initialFonts = { ...INITIAL_FONT_PREFERENCES };
    const resolvedFonts = resolveFontState(initialFonts);
    set({
      theme: INITIAL_THEME_MODE,
      resolvedTheme,
      colorPalette: INITIAL_COLOR_PALETTE,
      uiLanguage: INITIAL_UI_LANGUAGE,
      resolvedLocale: getActiveRendererLocale(),
      localeChangeSeq: 0,
      motionMode: INITIAL_MOTION_MODE,
      resolvedMotionMode,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      sidebarPeekOpen: false,
      sidebarQuery: '',
      sidebarViewMode: 'status',
      sidebarWorkspaceGroupLimit: SIDEBAR_GROUP_LIMIT_DEFAULT,
      sidebarWorkspaceOrder: [],
      sidebarKindFilter: 'all',
      sidebarRepoFilter: null,
      pinnedSessionIds: [],
      localSessionAliases: {},
      sessionReadSeq: {},
      rightOpen: false,
      gitChangesViewMode: 'tree',
      rightBaseWidth: RIGHT_BASE_WIDTH_DEFAULT,
      rightSplit: false,
      splitRatio: SPLIT_RATIO_DEFAULT,
      boardPlacement: 'embedded',
      floatingBoardVisible: true,
      floatingOverlayCompact: false,
      floatingOverlayHeightPct: 30,
      floatingBoardWidthPx: 356,
      boardCardOrder: BOARD_CARD_ORDER,
      boardStatusLimit: BOARD_STATUS_MIN,
      subagentRevealSeq: 0,
      sessionBoardRevealSeq: 0,
      startupIntroPending: false,
      panes: createInitialRightPanes(),
      lastTabTransfer: null,
      rightSidePluginSlots: {},
      rightSideContextKind: 'session',
      lastPluginNavigateTarget: null,
      inspectorOpen: false,
      inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,
      commandPaletteOpen: false,
      diagnosticsModalOpen: false,
      exportLogsModalOpen: false,
      settingsModalOpen: false,
      settingsActiveSection: 'appearance',
      settingsExtensionsTab: 'plugins',
      settingsFocusRowId: null,
      customKeybindings: {},
      editSessionModalId: null,
      editSessionModalFocusCreateTag: false,
      filePreviewMaximizedPane: null,
      popoverOpenCount: 0,
      modalOpenCount: 0,
      sidebarDragging: false,
      rightDragging: false,
      hoverCardOpenCount: 0,
      hoverCardOpen: false,
      codeWrap: INITIAL_CODE_WRAP,
      webPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
      webLinkPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
      markdownScale: INITIAL_MARKDOWN_SCALE,
      markdownAutoSave: INITIAL_MARKDOWN_AUTO_SAVE,
      sourceAutoSave: INITIAL_SOURCE_AUTO_SAVE,
      filesTreeCollapsed: INITIAL_FILES_TREE_COLLAPSED,
      filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT,
      artifactWebOfflineOnly: INITIAL_ARTIFACT_WEB_OFFLINE_ONLY,
      renderFrameRateMode: INITIAL_RENDER_FRAME_RATE_MODE,
      ambientBackgroundMode: INITIAL_AMBIENT_BACKGROUND_MODE,
      ...INITIAL_TIMELINE_PREFERENCES,
      runningSendMode: INITIAL_RUNNING_SEND_MODE,
      realtimeDeliveryEnabled: true,
      chatContentMaxWidthPx: null,
      chatContentWidthDraftPx: null,
      pluginDetailContentMaxWidthPx: null,
      pluginDetailContentWidthDraftPx: null,
      pluginRailWidthPx: PLUGIN_RAIL_WIDTH_DEFAULT,
      marketDetailWidthPx: MARKET_DETAIL_WIDTH_DEFAULT,
      fontPreferences: initialFonts,
      resolvedFonts,
      onboardingCompleted: false,
      localLaunchMode: INITIAL_LOCAL_LAUNCH_MODE,
      notifications: sanitizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),
      isWindowVisible: true,
      isWindowFullscreen: false,
      isWindowMaximized: false,
      toasts: [],
    });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      colorPalette: INITIAL_COLOR_PALETTE,
      resolvedMotionMode,
      isWindowVisible: true,
    });
    syncDocumentFonts(resolvedFonts);
  },
}));
