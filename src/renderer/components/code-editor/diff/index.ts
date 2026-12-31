/**
 * `[Renderer]` JetBrains 风格连接带代码差异与三栏合并视图懒加载唯一出口（`design/0103`）。
 *
 * @remarks
 * 严格将全部 `@codemirror/*` 依赖收口在 `src/renderer/components/code-editor/` 目录内；
 * 业务面板（`FileConflictDiffDialog`、`FilePreviewSheet`、`GitDiffSheet`）须通过 `React.lazy()`
 * 经本模块按需异步分包加载，避免拉大首屏包体。
 *
 * @packageDocumentation
 */

export { RibbonDiffEditor } from './RibbonDiffEditor';
export { ThreeWayMergeEditor } from './ThreeWayMergeEditor';
export { RibbonDiffErrorBoundary, type RibbonDiffErrorBoundaryProps } from './RibbonDiffErrorBoundary';
export { OverviewRuler, type OverviewRulerProps } from './OverviewRuler';
export {
  RibbonCanvas,
  buildBezierCurveEdge,
  buildBezierRibbonPath,
  type RibbonCanvasProps,
  type RibbonColorVariant,
  type RibbonFoldGeometry,
  type RibbonHunkGeometry,
} from './RibbonCanvas';
export type {
  DiffComputedModel,
  DiffDisplayRow,
  DiffHunk,
  DiffHunkKind,
  DiffLayoutMode,
  DiffSideIndex,
  HunkInlineMarks,
  InlineCharSpan,
  KnotPoint,
  KnotPoint3,
  LineEnding,
  LineRange,
  Merge3Model,
  MergeSlot,
  MergeSlotKind,
  MergeSlotResolution,
  OpenFoldMarker,
  RibbonDiffEditorHandle,
  RibbonDiffEditorProps,
  ThreeWayMergeEditorProps,
} from './types';
