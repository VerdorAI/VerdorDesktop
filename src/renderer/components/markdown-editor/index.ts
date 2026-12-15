/**
 * `[Renderer]` 懒加载 Markdown 混合块级所见即所得编辑器单点导出入口（`design/0055` / `spec/0011`）。
 *
 * @remarks
 * 严禁聊天时间线组件导入本目录；仅允许右侧文件预览面板通过 `React.lazy()` 按需分包加载。
 */

export {
  MarkdownWysiwygEditor,
  default,
  type MarkdownWysiwygEditorProps,
} from './MarkdownWysiwygEditor';
export {
  ReadonlyParagraphGutter,
  type ReadonlyParagraphGutterProps,
} from './ReadonlyParagraphGutter';
export {
  ParagraphGutter,
  type GutterRowPosition,
  type ParagraphGutterProps,
} from './ParagraphGutter';
export {
  ReviewDraftPopover,
  type ParagraphReviewDraftTarget,
  type ReviewDraftPopoverProps,
} from './ReviewDraftPopover';
export {
  BLOCK_KIND_LABELS,
  assembleListItemsToRaw,
  assembleMarkdownFromBlocks,
  buildHighlightedEditorTokens,
  buildListSlicePreviewMarkdown,
  detectEditingBlockVisualMeta,
  detectListStyle,
  extractDocumentMetaFromBlocks,
  insertBlockAfterInDoc,
  parseMarkdownToBlocks,
  replaceBlockRawInDoc,
  replaceListItemInRaw,
  splitListBlockIntoTopItems,
  type EditingBlockVisualMeta,
  type HighlightedEditorToken,
  type MarkdownBlockKind,
  type MarkdownBlockSlice,
  type MarkdownListItemSlice,
  type MarkdownListStyle,
  type ParsedMarkdownBlockDoc,
} from './blockModel';
export {
  computeBlockTextHash,
  extractHeadingsFromDoc,
  extractNodePlainText,
  extractTopLevelBlocksFromDoc,
  matchCommentsToBlocks,
  parseMarkdownToEditorDoc,
  parseYamlEntries,
  serializeEditorDocToMarkdown,
  serializeFrontmatterBlock,
  toReadonlyFrontmatter,
  type MatchedBlockComments,
  type ParseMarkdownEditorResult,
  type ParsedEditorFrontmatter,
  type TopLevelBlockMeta,
} from './serializer';
