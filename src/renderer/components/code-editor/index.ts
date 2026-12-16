/**
 * `[Renderer]` 统一代码编辑器懒加载唯一出口（`design/0059 §三.1`）。
 */

import UnifiedCodeEditor from './UnifiedCodeEditor';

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
