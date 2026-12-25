/**
 * `[Renderer]` 幽篁桌面端物理随风摇曳 Label 拖拽动画与顶部悬浮回收坞模块统一出口。
 *
 * @packageDocumentation
 */

export { LabelDragOverlay } from './LabelDragOverlay';
export { LabelTrashDropDock, type LabelTrashDropDockProps } from './LabelTrashDropDock';
export {
  OVERLAY_SHEET_BOTTOM_ESCAPE_MARGIN_PX,
  OVERLAY_SHEET_LEFT_ESCAPE_MARGIN_PX,
  buildBrowserTabLabelDragDescriptor,
  buildFileLabelDragDescriptor,
  getDragFileBasename,
  isDraggableImageFilePath,
  isFileOrFolderDragPayload,
  lookupCachedMarkdownContentForDrop,
  prefetchMarkdownTitleForDrag,
  shouldAutoCollapseOverlaySheetOnDrag,
  type BrowserTabLabelDragDescriptor,
  type BuildBrowserTabLabelDragParams,
  type BuildFileLabelDragParams,
  type FileLabelDragDescriptor,
} from './fileDragAdapter';
export {
  computeRelativeOrAbsoluteDropPath,
  extractMarkdownDocumentTitle,
  isMarkdownDocumentPath,
  resolveEditorDropText,
} from './editorDrop';
export {
  cancelActiveLabelDrag,
  dismissActiveLabelDiscardUndo,
  getActiveLabelDiscardUndoSnapshot,
  getActiveLabelDragSnapshot,
  hasActiveDropZoneOfKind,
  registerLabelDropZone,
  resetLabelDragManagerForTests,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  subscribeLabelDrag,
  triggerActiveLabelDiscardUndo,
  useActiveLabelDiscardUndo,
  useActiveLabelDrag,
  useIsLabelDragSource,
  useLabelDropZone,
} from './manager';
export {
  DRAG_LIFT_SCALE,
  DRAG_OVER_TARGET_SCALE,
  LABEL_DRAG_THRESHOLD_PX,
  MAX_WIND_SKEW_X_DEG,
  MAX_WIND_SWAY_ROTATE_DEG,
  computeSwayTransformOrigin,
  computeWindSwayState,
  hasExceededDragThreshold,
  isPointInsideRect,
  type WindSwayInput,
  type WindSwayOutput,
} from './physics';
export type {
  ActiveLabelDiscardUndoEntry,
  ActiveLabelDragSession,
  DragPoint,
  DragRect,
  DraggableLabelChipPayload,
  DraggableLabelDiscardDescriptor,
  DraggableLabelSource,
  DraggablePluginEntityPayload,
  LabelDiscardKind,
  LabelDiscardResult,
  LabelDiscardUndoFn,
  LabelDragOutcome,
  LabelDragPhase,
  LabelDropZoneKind,
  LabelDropZoneRegistration,
} from './types';
