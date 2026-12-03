/**
 * `[Renderer]` 组合桌面壳层初始状态、偏好/侧栏切片与右侧分栏切片的 UI Store 装配入口。
 */

import { create } from 'zustand';
import { setSimulatedRuntimeOverride } from '@/platform/runtime';
import {
  INITIAL_CODE_WRAP,
  INITIAL_LOCAL_LAUNCH_MODE,
  INITIAL_MOTION_MODE,
  INITIAL_THEME_MODE,
  INITIAL_WEB_PREVIEW_ENABLED,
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
import { createPreferencesSidebarSlice } from './preferences-sidebar.slice';
import { createRightPanesSlice } from './right-panes.slice';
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
 * - **重置与 DOM 同步**：调用 `reset()` 会同时清除模拟运行时覆盖并把主题与动效属性重新同步至 `document.documentElement`。
 */
export const useUiStore = create<UiStoreState>((set, get, api) => ({
  theme: INITIAL_THEME_MODE,
  resolvedTheme: resolveTheme(INITIAL_THEME_MODE),
  motionMode: INITIAL_MOTION_MODE,
  resolvedMotionMode: resolveMotionMode(INITIAL_MOTION_MODE),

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
  boardPlacement: 'embedded',
  floatingOverlayHeightPct: 30,
  panes: createInitialRightPanes(),

  rightSidePluginSlots: {},

  commandPaletteOpen: false,
  popoverOpenCount: 0,
  modalOpenCount: 0,
  rightDragging: false,
  hoverCardOpen: false,

  codeWrap: INITIAL_CODE_WRAP,
  webPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
  webLinkPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
  onboardingCompleted: false,
  localLaunchMode: INITIAL_LOCAL_LAUNCH_MODE,

  inspectorOpen: false,
  inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,

  isWindowVisible: true,
  simulatedRuntime: null,
  toasts: [],

  ...createPreferencesSidebarSlice(set, get, api),
  ...createRightPanesSlice(set, get, api),

  reset: () => {
    setSimulatedRuntimeOverride(null);
    const resolvedTheme = resolveTheme(INITIAL_THEME_MODE);
    const resolvedMotionMode = resolveMotionMode(INITIAL_MOTION_MODE);
    set({
      theme: INITIAL_THEME_MODE,
      resolvedTheme,
      motionMode: INITIAL_MOTION_MODE,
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
      boardPlacement: 'embedded',
      floatingOverlayHeightPct: 30,
      panes: createInitialRightPanes(),
      rightSidePluginSlots: {},
      inspectorOpen: false,
      inspectorWidth: RIGHT_BASE_WIDTH_DEFAULT,
      commandPaletteOpen: false,
      popoverOpenCount: 0,
      modalOpenCount: 0,
      rightDragging: false,
      hoverCardOpen: false,
      codeWrap: INITIAL_CODE_WRAP,
      webPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
      webLinkPreviewEnabled: INITIAL_WEB_PREVIEW_ENABLED,
      onboardingCompleted: false,
      localLaunchMode: INITIAL_LOCAL_LAUNCH_MODE,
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
