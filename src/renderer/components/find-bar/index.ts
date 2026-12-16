/**
 * `[Renderer]` 统一悬浮查找与替换模块导出入口（BUG 0139）。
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
