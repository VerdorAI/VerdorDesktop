/**
 * `[Renderer]` 幽篁全仓统一 Markdown 渲染引擎公共导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，集成 Streamdown、GFM、CJK 标点微调、代码差异路由与
 * 路径安全校验，零 Node 与 Electron 主进程依赖。
 * 对应设计与规范见 `design/0023`（含嵌套代码围栏容错升格与 Markdown 围栏源码/预览双模切换）、
 * `design/0024`、`design/0086`（本地图片链接与内联图点击直进全屏查看器）、`spec/0008` 与 `spec/0011`。
 *
 * ## 核心能力分组
 *
 * - **主渲染组件与场景策略**：{@link VerdorMarkdown}、{@link MARKDOWN_PROFILES}、{@link getMarkdownProfileConfig}；
 * - **流式节奏、围栏容错与语义预处理**：{@link createStreamPacer}、{@link splitMarkdownByCodeFences}、{@link preprocessMarkdown}、{@link decodeFenceMetaPayload}；
 * - **独立富块渲染器**：{@link AdaptiveMarkdownTable}、{@link AlertBlock}、{@link DocumentTocPopover}、
 *   {@link FencedCodeRouter}、{@link FencedMarkdownBlock}、{@link FrontmatterCard}、{@link SafeMarkdownImage}。
 *
 * @packageDocumentation
 */

// ==============================
// 导出核心组件、策略表与类型契约
// ==============================

export { VerdorMarkdown } from './VerdorMarkdown';
export { MARKDOWN_PROFILES, getMarkdownProfileConfig } from './profiles';
export type {
  CodeFenceMeta,
  FrontmatterEntry,
  FrontmatterFormat,
  MarkdownAlertKind,
  MarkdownDocumentMeta,
  MarkdownProfileConfig,
  MarkdownProfileId,
  MarkdownReadingScale,
  ParsedFrontmatter,
  TocHeading,
  VerdorMarkdownProps,
} from './types';

// ==============================
// 导出预处理、流速控制与独立块组件
// ==============================

export {
  MAX_FRONTMATTER_SCAN_LINES,
  extractFrontmatterDocument,
  parseFrontmatterEntries,
  parseTomlFrontmatterEntries,
  parseYamlFrontmatterEntries,
  type ExtractedFrontmatterDocument,
} from './frontmatter';
export {
  isImplicitMetaFirstToken,
  splitMarkdownByCodeFences,
  type MarkdownTextChunk,
  type SplitMarkdownCodeFencesOptions,
} from './fenceRepair';
export {
  VERDOR_FENCE_META_DELIMITER,
  decodeFenceMetaPayload,
  encodeFenceMetaPayload,
  preprocessMarkdown,
  slugifyHeading,
  type PreprocessMarkdownResult,
} from './preprocessor';
export { createStreamPacer, type StreamPacer, type StreamPacerOptions } from './streamPacer';
export {
  InlineRefChipLink,
  MarkdownRenderRuntimeContext,
  VERDOR_ALLOWED_TAGS,
  VERDOR_CONTROLS_MINIMAL,
  VERDOR_CONTROLS_WITH_TABLE,
  VERDOR_LITERAL_TAG_CONTENT,
  VERDOR_PLUGINS_CJK_ONLY,
  VERDOR_PLUGINS_WITH_MATH,
  VERDOR_RAW_CODE_LANGUAGES,
  VERDOR_REHYPE_PLUGINS,
  VERDOR_STREAMDOWN_ICONS,
  VERDOR_STREAMDOWN_TRANSLATIONS,
  buildMarkdownComponents,
  getStableMarkdownComponents,
} from './streamdownConfig';
export {
  AdaptiveMarkdownTable,
  STACKED_TABLE_CELL_CHAR_THRESHOLD,
  STACKED_TABLE_ROW_CHAR_THRESHOLD,
  measureTableVisualWidth,
  resolveDefaultTableMode,
  type AdaptiveMarkdownTableProps,
  type MarkdownTableDisplayMode,
} from './blocks/AdaptiveMarkdownTable';
export {
  DEFAULT_STACKED_CONTAINER_WIDTH_EM,
  STACKED_LABEL_ABSOLUTE_MAX_EM,
  STACKED_LABEL_FONT_SCALE,
  STACKED_LABEL_MAX_RATIO_COMPACT,
  STACKED_LABEL_MAX_RATIO_REGULAR,
  buildStackedTableStyleVars,
  estimateStackedHeaderWidthEm,
  estimateStackedTextWidthEm,
  estimateStackedWrappedLines,
  measureHeaderWidthsEmInBrowser,
  solveStackedLabelWidth,
  type BrowserHeaderMeasurement,
  type StackedTableLayoutInput,
  type StackedTableLayoutResult,
} from './blocks/stackedTableLayout';
export { AlertBlock, type AlertBlockProps } from './blocks/AlertBlock';
export { DocumentTocPopover, type DocumentTocPopoverProps } from './blocks/DocumentTocPopover';
export {
  FencedMarkdownBlock,
  type FencedMarkdownBlockProps,
} from './blocks/FencedMarkdownBlock';
export {
  DEFAULT_MARKDOWN_HOST_RUNTIME_CONTEXT,
  DEFAULT_MARKDOWN_PREVIEW_CONTEXT,
  MarkdownHostRuntimeContext,
  MarkdownPreviewContext,
  useMarkdownHostRuntimeContext,
  useMarkdownPreviewContext,
  type MarkdownHostRuntimeContextValue,
  type MarkdownPreviewContextValue,
} from './blocks/markdownPreviewContext';
export {
  QUICK_SHELL_ALLOWED_LANGUAGES,
  QUICK_SHELL_TRUSTED_PROFILES,
  QuickShellCodeBlockHeaderActions,
  QuickShellInlineDrawer,
  evaluateQuickShellGuard,
  extractConsoleShellCommands,
  hasHiddenBidiChars,
  isConsoleSessionLanguage,
  isHighRiskShellCommand,
  isQuickShellLanguageSupported,
  isQuickShellProfileTrusted,
  sanitizeQuickShellDir,
  type QuickShellCodeBlockHeaderActionsProps,
  type QuickShellGuardReason,
  type QuickShellGuardResult,
  type QuickShellInlineDrawerProps,
} from './blocks/QuickShellInlineDrawer';
export {
  FencedCodeRouter,
  isUnifiedDiffContent,
  parseCodeFenceMeta,
  type FencedCodeRouterProps,
} from './blocks/FencedCodeRouter';
export {
  FrontmatterCard,
  type FrontmatterCardProps,
  type FrontmatterCardVariant,
} from './blocks/FrontmatterCard';
export {
  ArtifactImageResolverContext,
  RemoteImageResolverContext,
  SafeMarkdownImage,
  resolveSafeMarkdownImageTarget,
  resolveSafeWorkspaceImagePath,
  type ArtifactImageResolverContextValue,
  type RemoteImageResolverContextValue,
  type ResolvedArtifactImageAsset,
  type ResolvedRemoteImageAsset,
  type SafeMarkdownImageProps,
  type SafeMarkdownImageTarget,
} from './blocks/SafeMarkdownImage';
export {
  MarkdownEntityRefChip,
  MarkdownEntityRefContext,
  type MarkdownEntityRefChipProps,
  type MarkdownEntityRefContextValue,
  type ResolvedEntityRefHoverInfo,
  type ResolvedEntityUserHoverInfo,
} from './blocks/entityRefContext';
