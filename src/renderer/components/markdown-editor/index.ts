/**
 * `[Renderer]` 懒加载 Markdown 混合块级所见即所得编辑器与段落审阅批注单点导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，严禁聊天时间线组件导入本目录；仅允许右侧文件预览面板
 * 通过 `React.lazy()` 按需分包加载。对应设计与规范见 `design/0055`、`design/0023`、`spec/0008` 与 `spec/0011`。
 *
 * ## 核心能力分组
 *
 * - **主编辑器与段落批注 UI**：{@link MarkdownWysiwygEditor}、{@link ReadonlyParagraphGutter}、
 *   {@link ParagraphGutter}、{@link ReviewDraftPopover}；
 * - **混合块模型与列表拆分**：{@link parseMarkdownToBlocks}、{@link assembleMarkdownFromBlocks}、
 *   {@link splitListBlockIntoTopItems}、{@link detectEditingBlockVisualMeta}、{@link BLOCK_KIND_LABELS}；
 * - **ProseMirror 文档序列化与批注锚定**：{@link parseMarkdownToEditorDoc}、
 *   {@link serializeEditorDocToMarkdown}、{@link matchCommentsToBlocks}、{@link computeBlockTextHash}。
 *
 * @packageDocumentation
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
