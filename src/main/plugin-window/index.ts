/**
 * `[Main]` Electron 插件独立多窗口与悬浮表面引擎模块入口（`design/0091`）。
 *
 * @remarks
 * 本目录运行于 Electron `main` 主进程，统一提供：
 * - {@link PluginWindowManager}：多设备 `(nodeId, pluginId, windowKey)` 独立 `panel` × `overlay` 生命周期引擎；
 * - {@link PluginWindowPlacementStore}：按 `(daemonId, pluginId, windowKey)` `250ms` 防抖几何记忆与多屏重投影；
 * - {@link PluginWindowDragController}：主进程 `setPosition` 驱动指针拖拽与 Windows 混合 DPI 防漂移重锁；
 * - {@link PluginWindowPointerTracker}：权限门控 `<= 20Hz` / `2.5s` 停表的脱敏相对光标极角推送；
 * - {@link PluginPopoverWindowController}：按屏幕象限自动翻转锚定的独立无头次级弹出卡。
 *
 * @packageDocumentation
 */

export {
  DEFAULT_DRAG_POLL_INTERVAL_MS,
  DEFAULT_SNAP_EDGE_THRESHOLD_PX,
  PluginWindowDragController,
  type DraggableWindowLike,
  type DragScreenLike,
  type StartDragOptions,
} from './drag-controller';

export {
  buildAutoPopupSuppressionKey,
  buildPlacementKey,
  clampBoundsToDisplays,
  clampPluginWindowSize,
  computeNormalizedPlacement,
  DEFAULT_PLACEMENT_DEBOUNCE_MS,
  NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX,
  NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX,
  NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
  NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
  OVERLAY_DEFAULT_HEIGHT_PX,
  OVERLAY_DEFAULT_WIDTH_PX,
  OVERLAY_MAX_EDGE_PX,
  OVERLAY_MIN_EDGE_PX,
  OVERLAY_MULTI_DEVICE_CASCADE_STEP_PX,
  PANEL_DEFAULT_HEIGHT_PX,
  PANEL_DEFAULT_WIDTH_PX,
  PANEL_MAX_WORKAREA_RATIO,
  PANEL_MIN_HEIGHT_PX,
  PANEL_MIN_WIDTH_PX,
  pickBestDisplayForRect,
  PluginWindowPlacementStore,
  resolveInitialPluginWindowBounds,
  type DisplayLike,
  type ResolveInitialBoundsParams,
  type WindowRect,
} from './placement-store';

export {
  computeRelativePointerVector,
  DEFAULT_POINTER_REFERENCE_RADIUS_PX,
  MIN_POINTER_TRACK_INTERVAL_MS,
  POINTER_DEADZONE_PX,
  POINTER_IDLE_STOP_MS,
  PluginWindowPointerTracker,
  type PointerCursorSourceLike,
  type PointerTrackerTarget,
} from './pointer-tracker';

export {
  computePopoverBounds,
  DEFAULT_POPOVER_GAP_PX,
  PluginPopoverWindowController,
  POPOVER_DEFAULT_HEIGHT_PX,
  POPOVER_DEFAULT_WIDTH_PX,
  POPOVER_MAX_HEIGHT_PX,
  POPOVER_MAX_WIDTH_PX,
  POPOVER_MIN_HEIGHT_PX,
  POPOVER_MIN_WIDTH_PX,
  type PluginPopoverWindowControllerOptions,
  type PopoverPreferredPlacement,
} from './popover-window';

export {
  ALL_ZERO_HIT_BITMAP_FALLBACK_MS,
  AUTO_POPUP_COOLDOWN_MS,
  buildPluginWindowRuntimeKey,
  FALLBACK_SAFE_HIT_ZONE_PX,
  isAllZeroHitBitmap,
  isCloseWindowShortcut,
  isLinuxWaylandSession,
  isPointInCenterFallbackZone,
  MAX_GLOBAL_OVERLAY_WINDOWS,
  MAX_GLOBAL_PANEL_WINDOWS,
  MAX_HIT_BITMAP_BYTES,
  MAX_HIT_BITMAP_DIM,
  MAX_OVERLAYS_PER_PLUGIN,
  MAX_WINDOWS_PER_PLUGIN,
  PluginWindowManager,
  type PluginWindowManagerOptions,
  type PluginWindowScreenApi,
} from './window-manager';
