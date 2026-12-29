/**
 * `[Renderer]` 幽篁桌面端物理随风摇曳 Label 拖拽动画与顶部悬浮回收坞模块统一出口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载行内引用芯片、磁盘文件/文件夹、浏览器标签与
 * 实况看板插件实体的指针拖拽生命周期管理、风摆物理计算、拖拽幽灵浮层及可移除标签的顶部居中
 * 悬浮回收坞（`LabelTrashDropDock`）。常态隐藏零占位，仅当起拖源显式声明 `discard` 契约时
 * 唤醒回收坞，从源头杜绝误删只读历史消息或宿主机物理文件。
 * 对应设计与规范见 `design/0078`、`design/0084`、`design/0086`、`spec/0007`、`spec/0008` 与 `spec/0020`。
 *
 * ## 核心能力分组
 *
 * - **全局浮层与顶部回收坞**：{@link LabelDragOverlay}、{@link LabelTrashDropDock}；
 * - **拖拽状态机与投放区注册**：{@link startPendingLabelDrag}、{@link useLabelDropZone}、
 *   {@link useActiveLabelDrag}、{@link useActiveLabelDiscardUndo}；
 * - **适配与物理纯函数**：{@link buildFileLabelDragDescriptor}、{@link buildBrowserTabLabelDragDescriptor}、
 *   {@link resolveEditorDropText}、{@link computeWindSwayState}。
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
  buildTerminalTaskLabelDragDescriptor,
  getDragFileBasename,
  isDraggableImageFilePath,
  isFileOrFolderDragPayload,
  lookupCachedMarkdownContentForDrop,
  prefetchMarkdownTitleForDrag,
  shouldAutoCollapseOverlaySheetOnDrag,
  type BrowserTabLabelDragDescriptor,
  type BuildBrowserTabLabelDragParams,
  type BuildFileLabelDragParams,
  type BuildTerminalTaskLabelDragParams,
  type FileLabelDragDescriptor,
  type TerminalTaskLabelDragDescriptor,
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
