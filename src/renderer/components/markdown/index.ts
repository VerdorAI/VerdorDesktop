/**
 * `[Renderer]` 幽篁统一 Markdown 渲染引擎公共导出入口（`design/0023`）。
 */

// ==============================
// 导出核心组件、策略表与类型契约
// ==============================

export { VerdorMarkdown } from './VerdorMarkdown';
export { MARKDOWN_PROFILES, getMarkdownProfileConfig } from './profiles';
export type {
  CodeFenceMeta,
  FrontmatterEntry,
  MarkdownAlertKind,
  MarkdownDocumentMeta,
  MarkdownProfileConfig,
  MarkdownProfileId,
  MarkdownReadingScale,
  MarkdownStreamingStyle,
  MarkdownTypographyPreset,
  ParsedFrontmatter,
  TocHeading,
  VerdorMarkdownProps,
} from './types';

// ==============================
// 导出预处理、流速控制与独立块组件
// ==============================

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
export { AlertBlock, type AlertBlockProps } from './blocks/AlertBlock';
export { DocumentTocPopover, type DocumentTocPopoverProps } from './blocks/DocumentTocPopover';
export {
  FencedCodeRouter,
  isUnifiedDiffContent,
  parseCodeFenceMeta,
  type FencedCodeRouterProps,
} from './blocks/FencedCodeRouter';
export { FrontmatterCard, type FrontmatterCardProps } from './blocks/FrontmatterCard';
export {
  SafeMarkdownImage,
  resolveSafeMarkdownImageTarget,
  resolveSafeWorkspaceImagePath,
  type SafeMarkdownImageProps,
  type SafeMarkdownImageTarget,
} from './blocks/SafeMarkdownImage';
