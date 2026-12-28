/**
 * `[Renderer]` 统一一体化代码编辑器、语法高亮与语言元数据模块懒加载唯一出口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，基于 CodeMirror 6 + Lezer + 动态 OKLCH 算色与
 * 18 语法家族专属 CSS 渲染器实现统一源码预览与编辑体验；外部模块应通过 `React.lazy()`
 * 经本入口按需分包加载，避免拉大首屏包体。
 * 对应设计与规范见 `design/0059`、`spec/0008` 与 `spec/0011`。
 *
 * ## 核心能力分组
 *
 * - **编辑器与只读预览组件**：{@link UnifiedCodeEditor}（默认与命名导出）、{@link CodeSourcePreview}；
 * - **语法高亮与选区辅助**：{@link highlightCodeLines}、{@link verdorSyntaxHighlighting}、
 *   {@link verdorTagHighlighter}、{@link ExternalSyncAnnotation}、{@link computeLineRangeFromOffsets}；
 * - **语言识别与注册表**：{@link LANGUAGE_REGISTRY}、{@link LANGUAGE_METADATA_LIST}、
 *   {@link resolveLanguageMetadata}、{@link resolveLanguageMetadataForSource}、{@link resolveLanguageProfile}。
 *
 * @packageDocumentation
 */

import UnifiedCodeEditor from './UnifiedCodeEditor';

/** 默认导出的一体化代码编辑器组件（等价于 {@link UnifiedCodeEditor}）。 */
export default UnifiedCodeEditor;
export {
  CodeSourcePreview,
  type CodeSourcePreviewProps,
} from './CodeSourcePreview';
export {
  UnifiedCodeEditor,
  type CodeEditorFindHandle,
  type UnifiedCodeEditorProps,
} from './UnifiedCodeEditor';
export {
  computeLineRangeFromOffsets,
  ExternalSyncAnnotation,
  verdorSyntaxHighlighting,
  verdorTagHighlighter,
  type SourceLineRange,
} from './extensions/highlighter';
export {
  highlightCodeLines,
  type HighlightCodeLinesOptions,
  type HighlightedCodeLinesResult,
  type HighlightedCodeSpan,
} from './highlightLines';
export {
  LANGUAGE_METADATA_LIST,
  LANGUAGE_REGISTRY,
  extractFirstLine,
  resolveLanguageMetadata,
  resolveLanguageMetadataByHint,
  resolveLanguageMetadataForSource,
  resolveLanguageProfile,
  type LanguageMetadata,
  type LanguageProfile,
  type SupportedLanguageId,
} from './languages/registry';
