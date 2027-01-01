/**
 * `[Renderer]` 桌面壳层布局、主题动效、侧栏与右侧双分栏状态库统一门面入口。
 *
 * @remarks
 * 本文件对 `src/renderer/stores/ui/` 子目录下的类型、几何常量、纯辅助函数与
 * {@link useUiStore} 进行向后兼容的重导出，确保外部所有 `@/stores/ui.store` 引用零破坏。
 */

// ==============================
// 导出公共类型与契约重导出
// ==============================

export type {
  AiOutputLocalePreference,
  AmbientBackgroundMode,
  BoardPlacement,
  ColorPalette,
  CanonicalRightSideFsViewMode,
  CodeFontScale,
  DesktopFontPreferences,
  ExecutedPluginNavigateRecord,
  ExtensionsSubTabId,
  FontDomain,
  FontPreferenceValue,
  LegacySettingsSectionAlias,
  MarkdownReadingScale,
  MotionMode,
  OpenPluginInPaneOptions,
  OverlayOcclusionSnapshot,
  PersistedRightPaneState,
  PluginRightSideSheetConfig,
  PluginRightSideSlot,
  PluginSheetPolicy,
  PluginTabId,
  PushToastOptions,
  ResolvedFontState,
  ResolvedMotionMode,
  ResolvedTheme,
  RightFileTabEntry,
  RightModuleSheetPolicy,
  RightPaneState,
  RightPluginViewTabEntry,
  RightSideFsViewMode,
  RightSideModuleId,
  RightSideModuleMeta,
  RightSidePluginSlot,
  RightSidePluginSlotInput,
  RightSideTabId,
  SettingsScope,
  SettingsSectionId,
  SettingsSectionInput,
  SidebarKindFilter,
  SidebarSessionIndicator,
  SidebarViewMode,
  GitChangesViewMode,
  SupportedLocale,
  ThemeMode,
  UiLanguagePreference,
  UiStoreState,
  UiToast,
  UiToastAction,
  UiToastLevel,
  UpdateToastPatch,
} from './ui/types';

// ==============================
// 导出布局几何常量与模块目录
// ==============================

export {
  ADAPTIVE_RESERVE_MAX,
  CHAT_CONTENT_HORIZONTAL_GUTTER_PX,
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
  FLOATING_EDGE_GAP,
  INSPECTOR_WIDTH_DEFAULT,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  MARKET_DETAIL_WIDTH_DEFAULT,
  MARKET_DETAIL_WIDTH_MAX,
  MARKET_DETAIL_WIDTH_MIN,
  MOBILE_BREAKPOINT_PX,
  PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT,
  PLUGIN_DETAIL_CONTENT_WIDTH_MAX,
  PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
  PLUGIN_DETAIL_HORIZONTAL_GUTTER_PX,
  PLUGIN_RAIL_WIDTH_DEFAULT,
  PLUGIN_RAIL_WIDTH_MAX,
  PLUGIN_RAIL_WIDTH_MIN,
  PLUGIN_SHEET_WIDTH_RATIO_DEFAULT,
  PLUGIN_SHEET_WIDTH_RATIO_MAX,
  PLUGIN_SHEET_WIDTH_RATIO_MIN,
  RIGHT_BASE_CHAT_MIN_RESERVE,
  RIGHT_BASE_WIDTH_DEFAULT,
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_INLINE_DETAIL_MIN_WIDTH,
  RIGHT_MIN_WIDTH,
  RIGHT_SIDE_MODULES,
  SHEET_LEFT_RESERVE_MAX,
  SHEET_LEFT_RESERVE_MIN,
  SHEET_LEFT_RESERVE_RATIO,
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './ui/constants';

// ==============================
// 导出几何计算与面板辅助函数
// ==============================

export {
  clampChatContentWidth,
  computeAdaptiveReserve,
  computeCorridorInsets,
  computePluginDefaultSheetWidth,
  computeRightBaseMaxWidth,
  computeSheetLeftReserve,
  computeSheetMaxWidth,
  deriveSidebarSessionIndicator,
  getDefaultChatContentWidth,
  isRightBaseInlineDetail,
  isRightInlineDetailWidth,
  resolveChatContentWidthBounds,
  resolveEffectiveChatContentWidth,
  resolveEffectiveRightBaseWidth,
  resolveMotionMode,
  resolveTheme,
  selectGlobalOverlayOccluded,
  selectPaneOccludedForBrowser,
  syncDocumentThemeAndMotion,
  type ChatContentWidthBounds,
  type ResolvedChatContentWidth,
} from './ui/geometry-helpers';

export {
  clampPluginSheetWidthRatio,
  createDefaultPane,
  createInitialRightPanes,
  getEffectiveActiveTab,
  getRightSideModuleMeta,
  getRightSideTabPolicy,
  isBuiltInRightSideModule,
  isPluginTabId,
  isSheetAllowedModule,
  isSheetAllowedTab,
  normalizeFsViewMode,
  normalizePluginSlot,
  selectVisibleRightSideModules,
  toPluginTabId,
} from './ui/pane-helpers';

// ==============================
// 导出 UI Store 实例
// ==============================

export {
  hasActiveRightSideSession,
  matchPluginRegisteredView,
  registerOptimisticPluginSheetSink,
  setFileTabLeaveGuard,
  setRightSideActiveSessionProbe,
  setRightSideWelcomeManagedProbe,
  type FileTabLeaveGuard,
  type FileTabLeaveReason,
  type OptimisticPluginSheetSink,
} from './ui/right-panes.slice';

export {
  MAX_TOAST_QUEUE_LENGTH,
  clearPendingSessionReadForNode,
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  makeScopedSessionKey,
  parseScopedSessionKey,
  resolveDefaultToastDurationMs,
} from './ui/preferences-sidebar.slice';

export {
  MAX_PLUGIN_VIEW_TABS_PER_PLUGIN,
  computeHorizontalTabInsertIndex,
  derivePluginViewTabInitialState,
  isNoopHorizontalTabReorder,
  mergePreferredPluginViewId,
  normalizePluginViewTabIdentity,
  reorderPluginViewTabs,
  resolvePluginViewTabEntityDragInfo,
  sanitizePluginViewTabTitle,
  upsertPluginViewTab,
  type NormalizedPluginViewTabIdentity,
  type PluginViewTabDragEntityInfo,
  type PluginViewTabEntityKind,
} from './ui/plugin-view-tabs';

export { useUiStore } from './ui/store';
