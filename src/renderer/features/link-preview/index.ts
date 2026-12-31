/**
 * `[Renderer]` 幽篁桌面端会话链接五路智能路由、三段式行内 Label、缺省编号跨仓胶囊、SSRF 预检、LRU 缓存与统一悬浮预览体系入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），统一承载对话消息、时间轴与输入舱中的行内引用与超链接交互，
 * 遵循 `design/0015`、`design/0023`、`design/0059`、`design/0078`（v2.1 缺省 `#编号` 跨仓消歧与插件直开）、
 * `design/0086`（Quick Look 大图/文件预览与 `blob:file:///` 安全白名单）、`spec/0005`、`spec/0008`
 * 及 `incidents/0015`（精确单目录切片订阅）、`incidents/0017`（有界片段与链接缓存）约束。
 *
 * ## 核心能力分组
 *
 * - **五路路由与安全预检**：{@link classifyLinkTarget}、{@link parseLocalFileHref}、
 *   {@link parseLocalFolderHref}、{@link isLexicalFolderPath}、
 *   {@link matchPluginLinkRules}、{@link compilePluginPattern}、{@link matchBuiltinEntityHref}、
 *   {@link isPreviewablePublicWebUrl}、{@link isIncompleteStreamdownHref}、
 *   {@link extractDisplayHost}、{@link stripUrlFragment}；
 * - **可插拔三段式行内 Label 与缺省编号胶囊**：{@link InlineLabel}、{@link BareRepoRefChip}、
 *   {@link resolveLabelPresentation}、{@link createInlineLabelPresentation}、{@link enforceInlineLabelTrailingPolicy}；
 * - **卡片预览缓存、环境探测与视口预取**：{@link LinkPreviewCache}、{@link linkPreviewCache}、
 *   {@link LINK_PREVIEW_CACHE_CAPACITY}、{@link MOBILE_HOVER_BREAKPOINT_PX}、
 *   {@link buildLinkPreviewCacheKey}、{@link stripUrlHash}、{@link isPrefetchableRouteKind}、
 *   {@link isCoarsePointerDevice}、{@link isMobileViewport}、{@link isHoverCardDisabledEnvironment}、
 *   {@link useHoverCardDisabled}、{@link useLinkPreviewEntry}、{@link useLinkPreviewPrefetch}；
 * - **本地文件/Diff 与图片原生预览**：{@link FileHoverCard}（复用主力 CodeMirror 6 / Lezer 高亮与 `DiffViewer`）、
 *   {@link ImageHoverCard}（单层无嵌套满幅预览与 Quick Look 大图模式）、{@link isLocalImageFilePath}、
 *   {@link FileSnippetCache}、{@link defaultFileSnippetCache}、{@link sliceFilePreviewWindow}；
 * - **六模板通用卡片与跨行虚拟锚点**：{@link SmartThreadLink}、{@link PluginLinkRulesContext}、
 *   {@link LinkHoverCard}、{@link LinkContextMenu}、{@link deriveLinkCitationText}、
 *   {@link UniversalLinkCard}、{@link getLinkCardToneStyle}、{@link deriveAuthorInitials}、
 *   {@link parseCustomCanvasSduiDocument}、{@link buildSafePluginCanvasIframeSrc}、
 *   {@link createInlineVirtualAnchor}、{@link clusterClientRectsByLine}、{@link resolveInlineAnchorRect}。
 *
 * @packageDocumentation
 */

export {
  classifyLinkTarget,
  compilePluginPattern,
  extractDisplayHost,
  isIncompleteStreamdownHref,
  isLexicalFolderPath,
  isPreviewablePublicWebUrl,
  matchBuiltinEntityHref,
  matchPluginLinkRules,
  openShellTaskLink,
  parseLocalFileHref,
  parseLocalFolderHref,
  parseShellTaskHref,
  stripUrlFragment,
  type BuiltinLinkTarget,
  type ClassifiedLinkTarget,
  type ClassifyLinkOptions,
  type FileLinkTarget,
  type FolderLinkTarget,
  type LinkRouteKind,
  type PluginLinkMatch,
  type ShellLinkTarget,
} from './linkRouter';

export {
  ShellRefHoverCard,
  type ShellRefHoverCardProps,
} from './ShellRefHoverCard';

export {
  SkillRefHoverCard,
  resolveSkillChipInfo,
  type ResolvedSkillChipInfo,
  type SkillRefHoverCardProps,
} from './SkillRefHoverCard';

export {
  clusterClientRectsByLine,
  createInlineVirtualAnchor,
  resolveInlineAnchorRect,
  type InlineVirtualElement,
  type PointerCoords,
  type RectLike,
} from './inlineAnchor';

export {
  LINK_PREVIEW_CACHE_CAPACITY,
  MOBILE_HOVER_BREAKPOINT_PX,
  PLUGIN_LINK_PREVIEW_HOVER_TTL_MS,
  PLUGIN_LINK_PREVIEW_SOFT_TTL_MS,
  LinkPreviewCache,
  buildLinkPreviewCacheKey,
  isCoarsePointerDevice,
  isHoverCardDisabledEnvironment,
  isMobileViewport,
  isPrefetchableRouteKind,
  linkPreviewCache,
  stripUrlHash,
  useHoverCardDisabled,
  useLinkPreviewEntry,
  useLinkPreviewPrefetch,
  type LinkPreviewEntry,
  type LinkPreviewEntryStatus,
  type PreviewLinkFetcher,
  type UseLinkPreviewPrefetchOptions,
} from './useLinkPreviewCache';

export {
  buildLiveSnapshotsFromBoardItems,
  doPluginEntityIdentitiesMatch,
  doesSyncHostMatch,
  emitLivePluginEntitySnapshots,
  extractPluginEntityIdentity,
  isBoardCiRatioText,
  normalizeLiveEntityState,
  patchLinkCardWithLiveSnapshot,
  subscribeLivePluginEntitySnapshots,
  type LivePluginEntitySnapshot,
  type LivePluginEntitySyncEvent,
  type LivePluginEntitySyncListener,
  type NormalizedLiveEntityState,
  type PluginEntityIdentity,
} from './pluginEntitySync';

export {
  CUSTOM_CANVAS_IFRAME_TIMEOUT_MS,
  UniversalLinkCard,
  buildSafePluginCanvasIframeSrc,
  deriveAuthorInitials,
  getLinkCardToneStyle,
  parseCustomCanvasSduiDocument,
  type LinkCardCandidateOption,
  type LinkCardCandidateSwitcher,
  type LinkCardToneTokens,
  type UniversalLinkCardProps,
} from './UniversalLinkCard';

export {
  BareRepoRefChip,
  parseBareRefLookupPayload,
  sortBareRefCandidates,
  type BareRepoRefCandidate,
  type BareRepoRefChipProps,
} from './BareRepoRefChip';

export {
  buildFocusedDiffHunks,
  computeMarkdownDiffBlocks,
  extractEditChangeSetFromToolCall,
  splitUnifiedDiffIntoHunks,
  type EditTextReplacement,
  type FocusedDiffHunk,
  type MarkdownDiffBlockPlan,
  type MarkdownDiffBlockStatus,
  type MarkdownDiffRenderItem,
  type MarkdownDiffStop,
  type ToolEditChangeSet,
} from './editDiffModel';

export {
  FILE_PREVIEW_CACHE_MAX_BYTES,
  FILE_PREVIEW_CACHE_MAX_ENTRIES,
  FILE_PREVIEW_CACHE_TTL_MS,
  FILE_PREVIEW_CONTEXT_BEFORE_LINES,
  FILE_PREVIEW_MAX_CHARS,
  FILE_PREVIEW_MAX_LINES,
  FILE_PREVIEW_MAX_LINE_CHARS,
  FileHoverCard,
  FileSnippetCache,
  classifySnippetReadError,
  closeDanglingMarkdownFences,
  defaultFileSnippetCache,
  defaultSessionFileSnippetSource,
  formatFileReference,
  getFileSnippetSource,
  readSnippetOutcomeFromSource,
  setFileSnippetSource,
  sliceFilePreviewWindow,
  type FileHoverCardProps,
  type FilePreviewWindow,
  type FileSnippetFailureReason,
  type FileSnippetOutcome,
  type FileSnippetReadParams,
  type FileSnippetResult,
  type FileSnippetSource,
  type FileSnippetUnavailable,
  type SliceFilePreviewOptions,
  type SlicedFileLine,
} from './FileHoverCard';

export {
  ImageHoverCard,
  isLocalImageFilePath,
  isSafeImagePreviewSrc,
  type ImageHoverCardProps,
} from './ImageHoverCard';

export {
  InlineLabel,
  type InlineLabelProps,
} from './InlineLabel';

export {
  createInlineLabelPresentation,
  enforceInlineLabelTrailingPolicy,
  resolvePluginLeadingIconState,
  type PluginLeadingIconState,
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
  isBareUrlLabelText,
  resolveLabelPresentation,
  shouldRenderExternalLinkBaseline,
  type ResolveLabelPresentationInput,
} from './resolveLabelPresentation';

export {
  LinkContextMenu,
  deriveLinkCitationText,
  type LinkContextMenuProps,
} from './LinkContextMenu';

export {
  FALLBACK_TOOLTIP_CLOSE_DELAY_MS,
  FALLBACK_TOOLTIP_DELAY_MS,
  HOVER_CARD_CLOSE_DELAY_MS,
  HOVER_CARD_OPEN_DELAY_MS,
  LinkHoverCard,
  type HoverCardAlign,
  type HoverCardSide,
  type LinkHoverCardProps,
} from './LinkHoverCard';

export {
  PluginLinkRulesContext,
  SmartThreadLink,
  type SmartThreadLinkProps,
} from './SmartThreadLink';

export {
  useResolvedWorkspaceLink,
  type ResolvedWorkspaceLinkResult,
  type UseResolvedWorkspaceLinkOptions,
} from './useResolvedWorkspaceLink';
