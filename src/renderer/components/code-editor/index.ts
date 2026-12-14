/**
 * `[Renderer]` 统一代码编辑器懒加载唯一出口（`design/0059 §三.1`）。
 */

import UnifiedCodeEditor from './UnifiedCodeEditor';

export default UnifiedCodeEditor;
export { UnifiedCodeEditor, type UnifiedCodeEditorProps } from './UnifiedCodeEditor';
export {
  computeLineRangeFromOffsets,
  ExternalSyncAnnotation,
  verdorSyntaxHighlighting,
  verdorTagHighlighter,
  type SourceLineRange,
} from './extensions/highlighter';
export {
  LANGUAGE_REGISTRY,
  resolveLanguageProfile,
  type LanguageProfile,
  type SupportedLanguageId,
} from './languages/registry';
