/**
 * `[Renderer]` 右侧预览与文档容器统一悬浮查找与替换模块导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，为只读源码、Markdown 预览、Diff 视图与编辑态提供
 * 一致的 `Mod+F` / `Mod+Option+F` 悬浮查找替换栏、纯函数匹配引擎及 CSS Custom Highlight API
 * DOM 高亮适配器。对应设计与规范见 `design/0055`、`design/0059`、`spec/0007`、`spec/0008` 与 `spec/0011`。
 *
 * ## 核心能力分组
 *
 * - **悬浮交互栏与编排 Hook**：{@link FloatingFindBar}、{@link useSheetFindController}；
 * - **纯函数文本匹配与替换引擎**：{@link compileFindPattern}、{@link findMatchesInText}、
 *   {@link buildReplaceAllChanges}、{@link applyReplaceChangesToText}、{@link stepFindIndex}；
 * - **DOM 高亮适配层**：{@link scanRenderedDomMatches}、{@link scanDiffDomMatches}、
 *   {@link applyDomFindHighlights}、{@link clearDomFindHighlights}、{@link scrollDomFindMatchIntoView}。
 *
 * @packageDocumentation
 */

export { FloatingFindBar, type FloatingFindBarProps } from './FloatingFindBar';
export {
  useSheetFindController,
  type SheetFindViewMode,
  type UseSheetFindControllerOptions,
  type UseSheetFindControllerResult,
} from './useSheetFindController';
export {
  DEFAULT_FIND_OPTIONS,
  applyReplaceChangesToText,
  buildReplaceAllChanges,
  compileFindPattern,
  computeReplacementText,
  escapeRegExpLiteral,
  findMatchesInText,
  findNearestMatchIndex,
  stepFindIndex,
  type CompiledFindPattern,
  type FindMatchesResult,
  type FindOptions,
  type FindRange,
  type ReplaceChange,
} from './findEngine';
export {
  FIND_HIGHLIGHT_ALL_NAME,
  FIND_HIGHLIGHT_CURRENT_NAME,
  applyDomFindHighlights,
  clearDomFindHighlights,
  scanDiffDomMatches,
  scanRenderedDomMatches,
  scrollDomFindMatchIntoView,
  type DomFindMatch,
  type DomFindScanResult,
} from './domFindAdapter';
